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

func runGit(ctx context.Context, dir, token string, args ...string) error {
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
	var stderr bytes.Buffer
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
			return fmt.Errorf("git %s failed: %s", args[0], msg)
		}
		return fmt.Errorf("git %s failed: %w", args[0], err)
	}
	return nil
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

func (j *Job) prepareWorktree(ctx context.Context, mr M, workDir string) (string, string, func(), error) {
	noop := func() {}
	if _, e := exec.LookPath("git"); e != nil {
		return "", "", noop, errors.New("git 未安装")
	}
	token, e := gitlabToken(j.h)
	if e != nil {
		return "", "", noop, e
	}
	projectID := num(mr["source_project_id"])
	if projectID < 1 {
		projectID = num(j.p["id"])
	}
	headSHA := str(mr["sha"])
	baseSHA := str(obj(mr["diff_refs"])["base_sha"])
	if !shaPattern.MatchString(headSHA) {
		return "", "", noop, bad
	}
	repoURL, e := repoURLForProject(ctx, j.h, projectID)
	if e != nil {
		return "", "", noop, e
	}
	reposRoot := filepath.Join(env("DATA_DIR", "data"), "repos")
	if e := os.MkdirAll(reposRoot, 0700); e != nil {
		return "", "", noop, e
	}
	bareDir := filepath.Join(reposRoot, fmt.Sprintf("%d_%d.git", num(j.p["instance"]), projectID))

	lock := getRepoLock(bareDir)
	lock.Lock()
	defer lock.Unlock()

	if _, err := os.Stat(filepath.Join(bareDir, "HEAD")); os.IsNotExist(err) {
		if err := os.MkdirAll(bareDir, 0700); err != nil {
			return "", "", noop, err
		}
		if err := runGit(ctx, "", token, "init", "--bare", bareDir); err != nil {
			return "", "", noop, err
		}
		if err := runGit(ctx, bareDir, "", "remote", "add", "origin", repoURL); err != nil {
			return "", "", noop, err
		}
	}

	// Fetch only the required commits to keep clones lightweight and fast.
	fetchTargets := []string{headSHA}
	if shaPattern.MatchString(baseSHA) && baseSHA != headSHA {
		fetchTargets = append(fetchTargets, baseSHA)
	}
	fetchArgs := append([]string{"fetch", "--no-tags", "--filter=blob:none", "origin"}, fetchTargets...)
	if err := runGit(ctx, bareDir, token, fetchArgs...); err != nil {
		// Fallback for GitLab servers that do not support partial clone filters.
		fallbackArgs := append([]string{"fetch", "--no-tags", "origin"}, fetchTargets...)
		if err2 := runGit(ctx, bareDir, token, fallbackArgs...); err2 != nil {
			return "", "", noop, err2
		}
	}

	if err := runGit(ctx, bareDir, "", "worktree", "add", "--detach", "--force", workDir, headSHA); err != nil {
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

	info, spec, err := j.collectContextFromWorktree(ctx, mr, workDir)
	if err != nil {
		cleanup()
		return "", "", noop, err
	}
	return info, spec, cleanup, nil
}

func (j *Job) collectContextFromWorktree(ctx context.Context, mr M, workDir string) (string, string, error) {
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

	standards := []string{}
	candidates := []string{"CODING_STANDARDS.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "STYLEGUIDE.md"}
	for _, f := range candidates {
		if st, err := os.Stat(filepath.Join(workDir, f)); err == nil && !st.IsDir() {
			standards = append(standards, f)
		}
	}
	slices.Sort(standards)
	return fmt.Sprintf("基准 %s..%s\n提交 %s\n规范文件 %s", str(obj(mr["diff_refs"])["base_sha"]), mr["sha"], clip(messages.String(), 4000), clip(strings.Join(standards, ", "), 1800)), clip(spec, 12000), nil
}

// extractArchiveToDir writes a GitLab archive.zip snapshot to workDir as a fallback
// when git is unavailable or clone/fetch fails.
func (j *Job) extractArchiveToDir(ctx context.Context, mr M, workDir string) (string, string, error) {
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
	return j.collectContextFromWorktree(ctx, mr, workDir)
}
