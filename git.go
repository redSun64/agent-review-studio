package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
)

var repoLocksMu sync.Mutex
var repoLocks = map[string]*sync.Mutex{}

func getRepoLock(bareDir string) *sync.Mutex {
	repoLocksMu.Lock()
	defer repoLocksMu.Unlock()
	if m := repoLocks[bareDir]; m != nil {
		return m
	}
	m := &sync.Mutex{}
	repoLocks[bareDir] = m
	return m
}

func gitlabToken(h M) (string, error) {
	token := str(h["token"])
	if k := str(h["env"]); k != "" {
		token = os.Getenv(k)
	}
	if token == "" {
		return "", errors.New("未配置 GitLab Token")
	}
	return token, nil
}

func runGitOutput(ctx context.Context, dir, token string, args ...string) ([]byte, error) {
	cmdArgs := []string{}
	if token != "" {
		cmdArgs = append(cmdArgs, "-c", "http.extraHeader=PRIVATE-TOKEN: "+token)
	}
	cmdArgs = append(cmdArgs, args...)
	cmd := exec.CommandContext(ctx, "git", cmdArgs...)
	if dir != "" {
		cmd.Dir = dir
	}
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if token != "" {
			msg = strings.ReplaceAll(msg, token, "***")
		}
		if len(msg) > 300 {
			msg = msg[:300]
		}
		if msg != "" {
			return nil, fmt.Errorf("git %s failed: %s", args[0], msg)
		}
		return nil, fmt.Errorf("git %s failed: %w", args[0], err)
	}
	return stdout.Bytes(), nil
}

func runGit(ctx context.Context, dir, token string, args ...string) error {
	_, err := runGitOutput(ctx, dir, token, args...)
	return err
}

func repoURLForProject(ctx context.Context, h M, projectID int) (string, error) {
	var proj M
	if e := gl(ctx, h, fmt.Sprintf("/projects/%d", projectID), "GET", nil, &proj); e != nil {
		return "", e
	}
	repoURL := strings.TrimSpace(str(proj["http_url_to_repo"]))
	if repoURL == "" {
		return "", errors.New("无法获取 GitLab 仓库地址")
	}
	u, e := url.Parse(repoURL)
	if e != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return "", errors.New("不支持的 GitLab 仓库协议")
	}
	return repoURL, nil
}

// ensureBareRepo initializes or updates the persistent bare repository cache
// and ensures all requested SHAs are present locally.
func (j *Job) ensureBareRepo(ctx context.Context, mr M, shas ...string) (string, error) {
	if _, e := exec.LookPath("git"); e != nil {
		return "", errors.New("git 未安装")
	}
	token, e := gitlabToken(j.h)
	if e != nil {
		return "", e
	}
	projectID := num(mr["source_project_id"])
	if projectID < 1 {
		projectID = num(j.p["id"])
	}
	validSHAs := []string{}
	seen := map[string]bool{}
	for _, s := range shas {
		if shaPattern.MatchString(s) && !seen[s] {
			seen[s] = true
			validSHAs = append(validSHAs, s)
		}
	}
	if len(validSHAs) == 0 {
		return "", bad
	}
	reposRoot := filepath.Join(env("DATA_DIR", "data"), "repos")
	if e := os.MkdirAll(reposRoot, 0700); e != nil {
		return "", e
	}
	bareDir := filepath.Join(reposRoot, fmt.Sprintf("%d_%d.git", num(j.p["instance"]), projectID))

	lock := getRepoLock(bareDir)
	lock.Lock()
	defer lock.Unlock()

	if _, err := os.Stat(filepath.Join(bareDir, "HEAD")); os.IsNotExist(err) {
		repoURL, err := repoURLForProject(ctx, j.h, projectID)
		if err != nil {
			return "", err
		}
		if err := os.MkdirAll(bareDir, 0700); err != nil {
			return "", err
		}
		if err := runGit(ctx, "", token, "init", "--bare", bareDir); err != nil {
			return "", err
		}
		if err := runGit(ctx, bareDir, "", "remote", "add", "origin", repoURL); err != nil {
			return "", err
		}
	}

	// Only fetch SHAs not already present locally.
	missing := []string{}
	for _, s := range validSHAs {
		if runGit(ctx, bareDir, "", "cat-file", "-e", s+"^{commit}") != nil {
			missing = append(missing, s)
		}
	}
	if len(missing) > 0 {
		fetchArgs := append([]string{"fetch", "--no-tags", "--filter=blob:none", "origin"}, missing...)
		if err := runGit(ctx, bareDir, token, fetchArgs...); err != nil {
			fallbackArgs := append([]string{"fetch", "--no-tags", "origin"}, missing...)
			if err2 := runGit(ctx, bareDir, token, fallbackArgs...); err2 != nil {
				return "", err2
			}
		}
	}
	return bareDir, nil
}

// gitDiffFromBare builds a complete, non-collapsed unified diff directly from a local git repo.
// Whitespace-only diffs (-w), pure renames, mode-only changes, and empty files are skipped without marking partial.
func gitDiffFromBare(ctx context.Context, bareDir, fromSHA, toSHA string, ignoredFn func(string) bool, maxChars int) (diffText string, fileCount, skippedCount int, partial bool, skippedFiles []string, err error) {
	rawNames, err := runGitOutput(ctx, bareDir, "", "diff", "--name-status", "-z", fromSHA, toSHA)
	if err != nil {
		return "", 0, 0, false, nil, err
	}
	tokens := bytes.Split(rawNames, []byte{0})
	type entry struct {
		oldPath, newPath string
	}
	entries := []entry{}
	for i := 0; i < len(tokens); {
		status := string(tokens[i])
		if status == "" {
			i++
			continue
		}
		if (strings.HasPrefix(status, "R") || strings.HasPrefix(status, "C")) && i+2 < len(tokens) {
			entries = append(entries, entry{oldPath: string(tokens[i+1]), newPath: string(tokens[i+2])})
			i += 3
		} else if i+1 < len(tokens) {
			p := string(tokens[i+1])
			entries = append(entries, entry{oldPath: p, newPath: p})
			i += 2
		} else {
			break
		}
	}

	const maxSingleFileBytes = 512 * 1024
	var text strings.Builder
	chars := 0

	for _, ent := range entries {
		target := ent.newPath
		if target == "" {
			target = ent.oldPath
		}
		if ignoredFn != nil && ignoredFn(target) {
			skippedCount++
			continue
		}
		out, derr := runGitOutput(ctx, bareDir, "", "diff", "--no-ext-diff", "--no-color", "-w", "-U3", fromSHA, toSHA, "--", ent.oldPath, ent.newPath)
		if derr != nil {
			partial = true
			skippedCount++
			skippedFiles = append(skippedFiles, target+" (读取失败)")
			continue
		}
		s := strings.TrimSpace(string(out))
		// Skip binary patches, pure renames, whitespace-only, or mode-only changes cleanly without marking partial.
		if s == "" || !strings.Contains(s, "@@") {
			skippedCount++
			continue
		}
		if len(out) > maxSingleFileBytes {
			partial = true
			skippedCount++
			skippedFiles = append(skippedFiles, target+" (单文件差异超 512KB)")
			continue
		}
		chunk := s + "\n"
		n := len([]rune(chunk))
		if maxChars > 0 && chars+n > maxChars {
			partial = true
			skippedCount++
			skippedFiles = append(skippedFiles, target+" (超出总字符上限)")
			continue
		}
		fileCount++
		text.WriteString(chunk)
		chars += n
	}
	return text.String(), fileCount, skippedCount, partial, skippedFiles, nil
}

type diffFileChunk struct {
	file    string
	added   int
	deleted int
	content string
}

// splitDiffByFile splits a combined unified diff (local git or GitLab API format) into per-file chunks.
func splitDiffByFile(diff string) []diffFileChunk {
	lines := strings.Split(diff, "\n")
	var chunks []diffFileChunk
	var cur []string
	curFile := ""

	flush := func() {
		if len(cur) == 0 {
			return
		}
		body := strings.TrimSpace(strings.Join(cur, "\n"))
		if body == "" {
			cur = nil
			curFile = ""
			return
		}
		added, deleted := 0, 0
		for _, ln := range cur {
			if strings.HasPrefix(ln, "+") && !strings.HasPrefix(ln, "+++") {
				added++
			} else if strings.HasPrefix(ln, "-") && !strings.HasPrefix(ln, "---") {
				deleted++
			}
		}
		name := curFile
		if name == "" {
			name = fmt.Sprintf("file_%d", len(chunks)+1)
		}
		chunks = append(chunks, diffFileChunk{
			file:    name,
			added:   added,
			deleted: deleted,
			content: body + "\n",
		})
		cur = nil
		curFile = ""
	}

	for i, line := range lines {
		if strings.HasPrefix(line, "diff --git ") {
			flush()
			cur = append(cur, line)
			if idx := strings.LastIndex(line, " b/"); idx >= 0 {
				curFile = strings.TrimSpace(line[idx+3:])
			}
			continue
		}
		if strings.HasPrefix(line, "--- a/") && i+1 < len(lines) && strings.HasPrefix(lines[i+1], "+++ b/") {
			// Avoid double-splitting if already inside a `diff --git` header for the same file.
			if len(cur) > 0 && !strings.HasPrefix(cur[0], "diff --git ") {
				flush()
			} else if len(cur) > 0 && strings.HasPrefix(cur[0], "diff --git ") && strings.Contains(strings.Join(cur, "\n"), "@@") {
				flush()
			}
			if curFile == "" {
				curFile = strings.TrimPrefix(lines[i+1], "+++ b/")
			}
		}
		if curFile == "" && strings.HasPrefix(line, "+++ b/") {
			curFile = strings.TrimPrefix(line, "+++ b/")
		}
		cur = append(cur, line)
	}
	flush()
	return chunks
}

// writeDiffManifest writes per-file patches under <workDir>/.pi-review-diff/ and returns a compact
// Manifest-First index sorted by churn descending so the agent can inspect files on demand via read/grep.
func writeDiffManifest(workDir, diff string) (string, int, error) {
	chunks := splitDiffByFile(diff)
	if len(chunks) == 0 {
		return "", 0, nil
	}
	diffRoot := filepath.Join(workDir, ".pi-review-diff")
	if err := os.MkdirAll(diffRoot, 0700); err != nil {
		return "", 0, err
	}
	sort.SliceStable(chunks, func(i, j int) bool {
		return (chunks[i].added + chunks[i].deleted) > (chunks[j].added + chunks[j].deleted)
	})

	var manifest strings.Builder
	written := 0
	for idx, ch := range chunks {
		rel := filepath.Clean(filepath.FromSlash(strings.TrimPrefix(ch.file, "/")))
		if rel == "." || rel == "" || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
			rel = fmt.Sprintf("patch_%03d", idx+1)
		}
		patchRel := rel + ".patch"
		dst := filepath.Join(diffRoot, patchRel)
		if err := os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
			continue
		}
		if err := os.WriteFile(dst, []byte(ch.content), 0600); err != nil {
			continue
		}
		written++
		fmt.Fprintf(&manifest, "- `%s` (+%d / -%d) -> `.pi-review-diff/%s`\n", ch.file, ch.added, ch.deleted, filepath.ToSlash(patchRel))
	}
	return manifest.String(), written, nil
}

func (j *Job) gitDiffRange(ctx context.Context, mr M, fromSHA, toSHA string, incremental bool) (string, error) {
	bareDir, err := j.ensureBareRepo(ctx, mr, fromSHA, toSHA)
	if err != nil {
		return "", err
	}
	diffText, count, skipped, partial, skippedFiles, err := gitDiffFromBare(ctx, bareDir, fromSHA, toSHA, j.ignored, j.diffLimit())
	if err != nil {
		return "", err
	}
	if count == 0 {
		return "", errors.New("没有可审查的差异，请检查忽略规则和大小限制")
	}
	j.record["partial"] = partial
	j.record["fileCount"] = count
	j.record["skippedCount"] = skipped
	j.record["incremental"] = incremental
	if len(skippedFiles) > 0 {
		j.record["skippedFiles"] = skippedFiles
	} else {
		delete(j.record, "skippedFiles")
	}
	return diffText, nil
}

func (j *Job) prepareWorktree(ctx context.Context, mr M, workDir string, withSpec bool) (string, string, func(), error) {
	noop := func() {}
	headSHA := str(mr["sha"])
	baseSHA := str(obj(mr["diff_refs"])["base_sha"])
	bareDir, e := j.ensureBareRepo(ctx, mr, headSHA, baseSHA)
	if e != nil {
		return "", "", noop, e
	}

	lock := getRepoLock(bareDir)
	lock.Lock()
	err := runGit(ctx, bareDir, "", "worktree", "add", "--detach", "--force", workDir, headSHA)
	lock.Unlock()
	if err != nil {
		return "", "", noop, err
	}
	cleanup := func() {
		l := getRepoLock(bareDir)
		l.Lock()
		defer l.Unlock()
		_ = runGit(context.Background(), bareDir, "", "worktree", "remove", "--force", workDir)
		_ = runGit(context.Background(), bareDir, "", "worktree", "prune")
		_ = os.RemoveAll(workDir)
	}

	info, spec, err := j.collectContextFromWorktree(ctx, mr, workDir, withSpec)
	if err != nil {
		cleanup()
		return "", "", noop, err
	}
	return info, spec, cleanup, nil
}

func (j *Job) collectContextFromWorktree(ctx context.Context, mr M, workDir string, withSpec bool) (string, string, error) {
	standards := []string{}
	candidates := []string{"CODING_STANDARDS.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "STYLEGUIDE.md"}
	for _, f := range candidates {
		if st, err := os.Stat(filepath.Join(workDir, f)); err == nil && !st.IsDir() {
			standards = append(standards, f)
		}
	}
	slices.Sort(standards)

	// Quick profile skips extra GitLab commits/issues API calls for minimal latency.
	if !withSpec {
		return fmt.Sprintf("基准 %s..%s\n规范文件 %s", str(obj(mr["diff_refs"])["base_sha"]), mr["sha"], clip(strings.Join(standards, ", "), 1800)), "", nil
	}

	var commits []M
	if e := gl(ctx, j.h, j.base+"/commits?per_page=100", "GET", nil, &commits); e != nil {
		return "", "", e
	}
	var messages strings.Builder
	for _, c := range commits {
		fmt.Fprintf(&messages, "%s %s\n", clip(str(c["id"]), 8), c["title"])
	}
	desc := strings.TrimSpace(str(mr["description"]))
	refs := desc + "\n" + messages.String()
	spec := desc
	for _, match := range issues.FindAllStringSubmatch(refs, 2) {
		var issue M
		if gl(ctx, j.h, fmt.Sprintf("/projects/%d/issues/%s", num(j.p["id"]), match[1]), "GET", nil, &issue) == nil {
			spec += "\n" + match[0] + " " + str(issue["title"]) + "\n" + str(issue["description"])
		}
	}
	for _, name := range append(docs.FindAllString(refs, 2), "specs/"+str(mr["source_branch"])+".md", "docs/"+str(mr["source_branch"])+".md") {
		clean := filepath.Clean(filepath.FromSlash(name))
		if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
			continue
		}
		if b, err := os.ReadFile(filepath.Join(workDir, clean)); err == nil && len(b) > 0 {
			spec += "\n" + clip(string(b), 12000)
		}
	}

	return fmt.Sprintf("基准 %s..%s\n提交 %s\n规范文件 %s", str(obj(mr["diff_refs"])["base_sha"]), mr["sha"], clip(messages.String(), 4000), clip(strings.Join(standards, ", "), 1800)), clip(spec, 12000), nil
}

// extractArchiveToDir writes a GitLab archive.zip snapshot to workDir as a fallback
// when git is unavailable or clone/fetch fails.
func (j *Job) extractArchiveToDir(ctx context.Context, mr M, workDir string, withSpec bool) (string, string, error) {
	id := num(mr["source_project_id"])
	if id < 1 {
		id = num(j.p["id"])
	}
	var buf []byte
	if e := gl(ctx, j.h, fmt.Sprintf("/projects/%d/repository/archive.zip?include_lfs_blobs=false&sha=%s", id, mr["sha"]), "GET", nil, &buf); e != nil {
		return "", "", e
	}
	files, e := unzip(buf, false)
	if e != nil {
		return "", "", e
	}
	if err := os.MkdirAll(workDir, 0700); err != nil {
		return "", "", err
	}
	var standards []string
	written := 0
	for rel, content := range files {
		if j.ignored(rel) {
			continue
		}
		clean := filepath.Clean(filepath.FromSlash(rel))
		if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
			continue
		}
		dst := filepath.Join(workDir, clean)
		if err := os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
			continue
		}
		if err := os.WriteFile(dst, []byte(str(content)), 0600); err != nil {
			continue
		}
		written++
		switch path.Base(rel) {
		case "CODING_STANDARDS.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "STYLEGUIDE.md":
			standards = append(standards, rel)
		}
	}
	if written == 0 {
		return "", "", errors.New("快照中无可读文件")
	}
	return j.collectContextFromWorktree(ctx, mr, workDir, withSpec)
}
