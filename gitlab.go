package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

var shaPattern = regexp.MustCompile(`^[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$`)
var privateFile = regexp.MustCompile(`(?i)(^|/)(\.env.*|\.git|node_modules|dist|vendor|\.npmrc|.*\.(pem|key|png|jpg|woff2?|jar|zip|pdf|lock))($|/)`)
var client = &http.Client{Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func gl(ctx context.Context, h M, route, method string, body, out any) error {
	token := str(h["token"])
	if k := str(h["env"]); k != "" {
		token = os.Getenv(k)
	}
	if token == "" {
		return errors.New("未配置 GitLab Token")
	}
	var payload io.Reader
	if body != nil {
		payload = bytes.NewReader(encode(body))
	}
	req, e := http.NewRequestWithContext(ctx, method, str(h["url"])+"/api/v4"+route, payload)
	if e != nil {
		return e
	}
	req.Header.Set("PRIVATE-TOKEN", token)
	req.Header.Set("Content-Type", "application/json")
	res, e := client.Do(req)
	if e != nil {
		return e
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("GitLab %s %d", strings.Split(route, "?")[0], res.StatusCode)
	}
	if out == nil {
		io.Copy(io.Discard, io.LimitReader(res.Body, 1<<20))
		return nil
	}
	if b, ok := out.(*[]byte); ok {
		*b, e = io.ReadAll(io.LimitReader(res.Body, 64000001))
		if len(*b) > 64000000 {
			return errors.New("仓库快照超过 64 MB")
		}
		return e
	}
	return json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(out)
}
func (j *Job) ignored(f string) bool {
	if privateFile.MatchString(f) {
		return true
	}
	for _, p := range arr(j.c.Options["ignorePatterns"]) {
		pattern := str(p)
		if strings.HasSuffix(pattern, "/**") && strings.HasPrefix(f, strings.TrimSuffix(pattern, "**")) {
			return true
		}
		if ok, _ := path.Match(pattern, path.Base(f)); ok {
			return true
		}
		if ok, _ := path.Match(pattern, f); ok {
			return true
		}
	}
	return false
}
func (j *Job) collectChanges(changes []M, text *strings.Builder, limit int, count, skipped, chars *int, partial *bool, skippedFiles *[]string) {
	for _, d := range changes {
		f := str(d["new_path"])
		if f == "" {
			f = str(d["old_path"])
		}
		if j.ignored(f) {
			*skipped = *skipped + 1
			continue
		}
		diffBody := str(d["diff"])
		collapsed := d["collapsed"] == true
		tooLarge := d["too_large"] == true
		// Pure renames, mode-only changes, or empty files have empty diff without being truncated.
		if diffBody == "" && !collapsed && !tooLarge {
			*skipped = *skipped + 1
			continue
		}
		chunk := fmt.Sprintf("--- a/%s\n+++ b/%s\n%s\n", d["old_path"], f, diffBody)
		n := len([]rune(chunk))
		if collapsed || tooLarge || (limit > 0 && *chars+n > limit) {
			*partial = true
			*skipped = *skipped + 1
			if skippedFiles != nil {
				reason := "超出总字符上限"
				if tooLarge {
					reason = "GitLab 标记过大"
				} else if collapsed {
					reason = "GitLab 折叠差异"
				}
				*skippedFiles = append(*skippedFiles, f+" ("+reason+")")
			}
			continue
		}
		*count = *count + 1
		text.WriteString(chunk)
		*chars = *chars + n
	}
}

func (j *Job) diffLimit() int {
	// Default to unlimited (0) so large MRs are never prematurely dropped with partial=true.
	// Set MAX_DIFF_CHARS explicitly if a hard total-character cap is desired.
	return optIntEnv("MAX_DIFF_CHARS", 0)
}

func (j *Job) diff(ctx context.Context, mr M) (string, error) {
	baseSHA := str(obj(mr["diff_refs"])["base_sha"])
	headSHA := str(mr["sha"])
	if shaPattern.MatchString(baseSHA) && shaPattern.MatchString(headSHA) {
		if localDiff, err := j.gitDiffRange(ctx, mr, baseSHA, headSHA, false); err == nil {
			return localDiff, nil
		}
	}
	const (
		diffPageSize = 30
		maxDiffPages = 67
	)
	var text strings.Builder
	count, skipped, chars := 0, 0, 0
	partial := false
	skippedFiles := []string{}
	limit := j.diffLimit()
	for page := 1; page <= maxDiffPages; page++ {
		var changes []M
		if e := gl(ctx, j.h, fmt.Sprintf("%s/diffs?per_page=%d&page=%d", j.base, diffPageSize, page), "GET", nil, &changes); e != nil {
			if page == 1 {
				var fallback struct {
					Changes []M `json:"changes"`
				}
				if fe := gl(ctx, j.h, j.base+"/changes", "GET", nil, &fallback); fe == nil {
					j.collectChanges(fallback.Changes, &text, limit, &count, &skipped, &chars, &partial, &skippedFiles)
					break
				}
			}
			return "", e
		}
		j.collectChanges(changes, &text, limit, &count, &skipped, &chars, &partial, &skippedFiles)
		if len(changes) < diffPageSize {
			break
		}
		if page == maxDiffPages {
			partial = true
		}
	}
	if count == 0 {
		return "", errors.New("没有可审查的差异，请检查忽略规则和大小限制")
	}
	if n := str(mr["changes_count"]); n != "" && !strings.HasSuffix(n, "+") && n != fmt.Sprint(count+skipped) {
		partial = true
	}
	j.record["partial"] = partial
	j.record["fileCount"] = count
	j.record["skippedCount"] = skipped
	j.record["incremental"] = false
	if len(skippedFiles) > 0 {
		j.record["skippedFiles"] = skippedFiles
	} else {
		delete(j.record, "skippedFiles")
	}
	return text.String(), nil
}

func (j *Job) incrementalDiff(ctx context.Context, mr, last M) (string, bool, error) {
	prev, cur := str(last["commitSha"]), str(mr["sha"])
	prevBase := str(last["baseSha"])
	curBase := str(obj(mr["diff_refs"])["base_sha"])
	if prev == "" || prev == cur || !shaPattern.MatchString(prev) || !shaPattern.MatchString(cur) || last["status"] != "success" || last["partial"] == true || prevBase == "" || curBase == "" || prevBase != curBase {
		return "", false, nil
	}
	if localDiff, err := j.gitDiffRange(ctx, mr, prev, cur, true); err == nil {
		return localDiff, true, nil
	}
	id := num(mr["source_project_id"])
	if id < 1 {
		id = num(j.p["id"])
	}
	var cmp struct {
		Diffs          []M  `json:"diffs"`
		CompareTimeout bool `json:"compare_timeout"`
		Overflow       bool `json:"overflow"`
	}
	if e := gl(ctx, j.h, fmt.Sprintf("/projects/%d/repository/compare?from=%s&to=%s&straight=true", id, prev, cur), "GET", nil, &cmp); e != nil || cmp.CompareTimeout || cmp.Overflow || len(cmp.Diffs) == 0 {
		return "", false, nil
	}
	var text strings.Builder
	count, skipped, chars := 0, 0, 0
	partial := false
	skippedFiles := []string{}
	j.collectChanges(cmp.Diffs, &text, j.diffLimit(), &count, &skipped, &chars, &partial, &skippedFiles)
	if count == 0 {
		return "", false, nil
	}
	j.record["partial"] = partial
	j.record["fileCount"] = count
	j.record["skippedCount"] = skipped
	j.record["incremental"] = true
	if len(skippedFiles) > 0 {
		j.record["skippedFiles"] = skippedFiles
	} else {
		delete(j.record, "skippedFiles")
	}
	return text.String(), true, nil
}

var issues = regexp.MustCompile(`#([0-9]+)`)
var docs = regexp.MustCompile(`(?:docs|specs)/[\w./-]+\.md`)

func clip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return strings.ToValidUTF8(s[:n], "")
}
func (j *Job) prepare(ctx context.Context, mr M, target string) (string, string, error) {
	id := num(mr["source_project_id"])
	if id < 1 {
		id = num(j.p["id"])
	}
	var buf []byte
	var commits []M
	if e := gl(ctx, j.h, fmt.Sprintf("/projects/%d/repository/archive.zip?include_lfs_blobs=false&sha=%s", id, mr["sha"]), "GET", nil, &buf); e != nil {
		return "", "", e
	}
	files, e := unzip(buf, false)
	if e != nil {
		return "", "", e
	}
	var standards []string
	for f := range files {
		if j.ignored(f) {
			delete(files, f)
			continue
		}
		switch path.Base(f) {
		case "CODING_STANDARDS.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "STYLEGUIDE.md":
			standards = append(standards, f)
		}
	}
	if len(files) == 0 {
		return "", "", errors.New("快照中无可读文件")
	}
	if e = os.WriteFile(target, encode(files), 0600); e != nil {
		return "", "", e
	}
	if e = gl(ctx, j.h, j.base+"/commits?per_page=100", "GET", nil, &commits); e != nil {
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
		if v := str(files[name]); v != "" {
			spec += "\n" + v
		}
	}
	slices.Sort(standards)
	return fmt.Sprintf("基准 %s..%s\n提交 %s\n规范文件 %s", str(obj(mr["diff_refs"])["base_sha"]), mr["sha"], clip(messages.String(), 4000), clip(strings.Join(standards, ", "), 1800)), clip(spec, 12000), nil
}
func safe(v any) string {
	return "\u200b" + strings.NewReplacer("\r", " ", "\n", " ", "@", "＠", "<", "＜", ">", "＞", "`", "'").Replace(str(v))
}
func commentText(v any, limit int) string {
	s := strings.TrimSpace(str(v))
	r := []rune(s)
	if len(r) > limit {
		return safe(string(r[:limit])) + "…"
	}
	return safe(s)
}

func (j *Job) comment(ctx context.Context, axes []string) error {
	r := j.record
	marker := fmt.Sprintf("<!-- pi-agent-cr:%d -->", j.policy)
	var report strings.Builder
	policy := str(r["policyName"])
	mode := str(r["mode"])
	meta := safe(policy)
	if mode != "" && policy != mode && policy != mode+"审查" {
		meta += " · " + safe(mode) + "审查"
	}
	if r["incremental"] == true {
		meta += " · 增量复审"
	}
	fmt.Fprintf(&report, "%s\n## pi agent CR · %s\n%s · `%s` · %v 个文件，跳过 %v 个\n", marker, r["conclusion"], meta, clip(str(r["commitSha"]), 10), r["fileCount"], r["skippedCount"])
	if r["partial"] == true {
		if sf, ok := r["skippedFiles"].([]string); ok && len(sf) > 0 {
			shown := sf
			if len(shown) > 10 {
				shown = shown[:10]
			}
			report.WriteString("\n> 未完整审查文件：" + safe(strings.Join(shown, "、")) + "\n")
		}
	}
	for _, axis := range []string{"standards", "spec"} {
		if axis == "spec" && r["specSkipped"] == true {
			report.WriteString("\n### 需求一致性\n未找到需求依据，跳过本轮需求核对。\n")
		}
		var items []M
		for _, f := range arr(r["findings"]) {
			if obj(f)["axis"] == axis {
				items = append(items, obj(f))
			}
		}
		if !slices.Contains(axes, axis) && len(items) == 0 {
			continue
		}
		fmt.Fprintf(&report, "\n### %s · %d 项\n", map[string]string{"standards": "代码规范", "spec": "需求一致性"}[axis], len(items))
		slices.SortStableFunc(items, func(a, b M) int { return strings.Compare(str(a["priority"]), str(b["priority"])) })
		for _, f := range items {
			fmt.Fprintf(&report, "- **%s** `%s` (%s)\n  - 问题：%s\n  - 修复：%s\n", f["priority"], safe(f["location"]), safe(f["id"]), commentText(f["problem"], 600), commentText(f["fix"], 400))
		}
	}
	for _, x := range arr(r["resolved"]) {
		fmt.Fprintf(&report, "\n- ✅ 已解决 %s (%s)\n", safe(obj(x)["problem"]), safe(obj(x)["id"]))
	}
	var me M
	if e := gl(ctx, j.h, "/user", "GET", nil, &me); e != nil {
		return e
	}
	if num(me["id"]) < 1 {
		return bad
	}
	for page := 1; page <= 50; page++ {
		var notes []M
		if e := gl(ctx, j.h, fmt.Sprintf("%s/notes?per_page=100&page=%d", j.base, page), "GET", nil, &notes); e != nil {
			return e
		}
		method, route := "POST", j.base+"/notes"
		for _, n := range notes {
			if obj(n["author"])["id"] == me["id"] && strings.HasPrefix(str(n["body"]), marker) {
				method = "PUT"
				route += "/" + str(n["id"])
				break
			}
		}
		if method == "POST" && len(notes) >= 100 {
			continue
		}
		var head M
		if e := gl(ctx, j.h, j.base, "GET", nil, &head); e != nil {
			return e
		}
		if head["sha"] != r["commitSha"] || head["state"] != "opened" {
			r["status"] = "superseded"
			return nil
		}
		return gl(ctx, j.h, route, method, M{"body": report.String()}, nil)
	}
	return errors.New("无法确认原有评论")
}
func (j *Job) review(ctx context.Context) error {
	var mr M
	if e := gl(ctx, j.h, j.base, "GET", nil, &mr); e != nil {
		return e
	}
	r := j.record
	test := r["mergedTest"] == true
	if test {
		if mr["state"] != "merged" {
			return errors.New("已合并审查仅支持已合并的 MR")
		}
		if head := str(obj(mr["diff_refs"])["head_sha"]); head != "" {
			mr["sha"] = head
		}
	} else if mr["state"] != "opened" || j.c.Options["skipDrafts"] == true && (mr["draft"] == true || mr["work_in_progress"] == true) || j.sha != "" && j.sha != mr["sha"] {
		r["status"] = "skipped"
		return nil
	}
	if !shaPattern.MatchString(str(mr["sha"])) {
		return bad
	}
	r["commitSha"] = mr["sha"]
	r["mrTitle"] = mr["title"]
	r["url"] = mr["web_url"]
	r["baseSha"] = str(obj(mr["diff_refs"])["base_sha"])
	key := fmt.Sprintf("%s:%d", j.lock, j.policy)
	var data []byte
	var last M
	var e error
	if !test {
		e = db.QueryRow("SELECT body FROM states WHERE id=?", key).Scan(&data)
		if e == sql.ErrNoRows {
			e = db.QueryRow("SELECT body FROM states WHERE id=?", string(encode([]any{j.h["url"], j.p["id"], r["mrIid"]}))).Scan(&data)
		}
		if e != nil && e != sql.ErrNoRows {
			return e
		}
		if e == nil {
			if e = json.Unmarshal(data, &last); e != nil {
				return e
			}
		}
	}
	fingerprint := fmt.Sprintf("%x", sha256.Sum256(encode(j.rule)))
	if !strings.HasPrefix(str(r["triggerReason"]), "manual") && last["commitSha"] == mr["sha"] && last["fingerprint"] == fingerprint && last["partial"] != true {
		for _, k := range []string{"findings", "conclusion", "fileCount", "skippedCount", "specSkipped", "resolved"} {
			r[k] = last[k]
		}
		r["reused"] = true
		r["status"] = "success"
		return nil
	}
	var diff string
	incremental := false
	if !test && last["status"] == "success" && !strings.HasPrefix(str(r["triggerReason"]), "manual") {
		var ok bool
		diff, ok, e = j.incrementalDiff(ctx, mr, last)
		if e != nil {
			return e
		}
		incremental = ok
	}
	if !incremental {
		diff, e = j.diff(ctx, mr)
		if e != nil {
			return e
		}
	}
	dir, e := os.MkdirTemp("", "pi-cr-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(dir)

	deep := r["mode"] == "深度"
	r["stage"] = "准备 Git 工作区"
	if e = j.save(); e != nil {
		return e
	}
	workdir := filepath.Join(dir, "repo")
	info, spec, cleanup, e := j.prepareWorktree(ctx, mr, workdir, deep)
	if e != nil {
		j.live.add("", "stage", "Git 工作区不可用，回退归档解压："+e.Error())
		info, spec, e = j.extractArchiveToDir(ctx, mr, workdir, deep)
		if e != nil {
			if deep {
				return e
			}
			// Quick profile fallback: if both git worktree and archive fail, continue with inline diff only.
			j.live.add("", "stage", "归档解压失败，快速模式回退为纯 Diff 模式："+e.Error())
			workdir = ""
		}
	} else {
		defer cleanup()
	}

	r["stage"] = str(r["mode"]) + "审查中"
	if e = j.save(); e != nil {
		return e
	}
	var old []any
	if j.rule["follow"] == true {
		old = arr(last["findings"])
	}
	findings, axes, e := j.infer(ctx, dir, workdir, deep, info, spec, diff, old)
	if e != nil {
		return e
	}
	resolved := []any{}
	for _, x := range old {
		f := obj(x)
		if slices.ContainsFunc(findings, func(y any) bool { return obj(y)["id"] == f["id"] }) {
			continue
		}
		if r["partial"] == true || !slices.Contains(axes, str(f["axis"])) {
			r["partial"] = true
			findings = append(findings, x)
		} else {
			resolved = append(resolved, x)
		}
	}
	r["findings"] = findings
	r["resolved"] = resolved
	switch {
	case r["partial"] == true:
		r["conclusion"] = "复核不完整，待确认"
	case len(findings) > 0:
		r["conclusion"] = fmt.Sprintf("%d 项待处理", len(findings))
	case len(old) > 0:
		r["conclusion"] = "问题已收敛"
	default:
		r["conclusion"] = "未发现问题"
	}
	if test {
		r["status"] = "success"
		return nil
	}
	if j.c.Options["postCommentToGitlab"] != false {
		j.live.add("", "stage", "更新 GitLab 评论")
		if e = j.comment(ctx, axes); e != nil {
			return e
		}
		if r["status"] == "superseded" {
			return nil
		}
	}
	r["fingerprint"] = fingerprint
	r["status"] = "success"
	_, e = db.Exec("INSERT OR REPLACE INTO states VALUES(?,?)", key, string(encode(r)))
	return e
}
