package main

import (
	"archive/zip"
	"bytes"
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestRecheck(t *testing.T) {
	old := []any{M{"id": "prev", "priority": "P2", "location": "a:1", "problem": "x", "fix": "y"}}
	for _, raw := range []string{`{"findings":[],"resolved":[]}`, `{"findings":[],"resolved":["other"]}`} {
		got, e := parse(raw, "standards", old)
		if e != nil || len(got) != 1 || obj(got[0])["id"] != "prev" {
			t.Fatal(raw, e, got)
		}
	}
	for _, raw := range []string{`{"findings":[],"resolved":["prev"]}`, `{"findings":[],"resolved":["prev","prev"]}`} {
		got, e := parse(raw, "standards", old)
		if e != nil || len(got) != 0 {
			t.Fatal(raw, e, got)
		}
	}
	got, e := parse(`{"findings":[{"id":"model-made-up","priority":"P2","location":"a:1","problem":"x","fix":"y"}],"resolved":[]}`, "standards", old)
	if e != nil || len(got) != 2 {
		t.Fatal(e, got)
	}
}
func TestZip(t *testing.T) {
	for _, v := range []struct {
		file string
		ok   bool
	}{{"foo/SKILL.md", true}, {"../SKILL.md", false}, {"foo/readme", false}} {
		var b bytes.Buffer
		w := zip.NewWriter(&b)
		f, _ := w.Create(v.file)
		f.Write([]byte("rule"))
		w.Close()
		files, e := unzip(b.Bytes(), true)
		if (e == nil) != v.ok || v.ok && files["SKILL.md"] != "rule" {
			t.Fatal(e, files)
		}
	}
}
func TestPersistence(t *testing.T) {
	t.Setenv("DATA_DIR", t.TempDir())
	t.Setenv("PI_AGENT_DIR", t.TempDir())
	t.Setenv("GITLAB_URL", "")
	if e := initStore(); e != nil {
		t.Fatal(e)
	}
	c := current()
	b := M{"kind": 5, "index": -1, "revision": c.Revision, "data": M{"name": "test", "url": "https://example.org", "token": "private", "secret": "private"}}
	output, e := change(b)
	if e != nil {
		t.Fatal(e)
	}
	if bytes.Contains(encode(output), []byte("private")) {
		t.Fatal("secret exposed")
	}
	if _, e = change(b); e == nil {
		t.Fatal("stale revision accepted")
	}
	db.Close()
	if e = initStore(); e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if !reflect.DeepEqual(view(current()), output) {
		t.Fatal("persistence")
	}
}

func TestBuildDiffManifest(t *testing.T) {
	diff := strings.Join([]string{
		"diff --git a/api/small.go b/api/small.go",
		"--- a/api/small.go",
		"+++ b/api/small.go",
		"@@ -1 +1,2 @@",
		" package api",
		"+func small() {}",
		"diff --git a/web/big.tsx b/web/big.tsx",
		"--- a/web/big.tsx",
		"+++ b/web/big.tsx",
		"@@ -1,2 +1,4 @@",
		"-const a = 1",
		"+const a = 2",
		"+const b = 3",
		"+const c = 4",
	}, "\n")
	manifest, count := buildDiffManifest(diff)
	if count != 2 {
		t.Fatalf("buildDiffManifest failed: count=%d", count)
	}
	// Larger churn file should appear first in manifest.
	if strings.Index(manifest, "web/big.tsx") > strings.Index(manifest, "api/small.go") {
		t.Fatalf("expected higher-churn file first in manifest:\n%s", manifest)
	}
}

func TestSyncSkills(t *testing.T) {
	dir := t.TempDir()
	catalog := []M{
		{"name": "code-review", "files": M{"SKILL.md": "# review", "references/rules.md": "rule1", "../escape.txt": "bad"}},
	}
	names, err := syncSkills(dir, catalog, []any{0})
	if err != nil || len(names) != 1 || names[0] != "code-review" {
		t.Fatalf("syncSkills failed: %v %v", names, err)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "skills", "code-review", "SKILL.md")); err != nil || string(b) != "# review" {
		t.Fatalf("missing synced SKILL.md: %v %q", err, string(b))
	}
	if _, err := os.Stat(filepath.Join(dir, "skills", "escape.txt")); err == nil {
		t.Fatalf("path traversal file should not be written")
	}
}

func TestParseReverseJSONWithLeadingBraces(t *testing.T) {
	raw := "Need to review diff. Example: const { a } = foo;\nFinal:\n{\"findings\":[{\"id\":\"\",\"priority\":\"P2\",\"location\":\"a.ts:10\",\"problem\":\"空值未判断\",\"fix\":\"增加判空\"}],\"resolved\":[]}"
	got, err := parse(raw, "standards", nil)
	if err != nil || len(got) != 1 {
		t.Fatalf("expected parse to recover trailing JSON, got err=%v items=%v", err, got)
	}
}

func TestCollectChangesPureRenameNotPartial(t *testing.T) {
	j := &Job{c: Config{Options: M{}}, record: M{"mode": "快速"}}
	var b strings.Builder
	count, skipped, chars := 0, 0, 0
	partial := false
	var skippedFiles []string
	j.collectChanges([]M{
		{"old_path": "a.go", "new_path": "b.go", "diff": ""},
		{"old_path": "c.go", "new_path": "c.go", "diff": "@@ -1 +1 @@\n-old\n+new\n"},
	}, &b, 0, &count, &skipped, &chars, &partial, &skippedFiles)
	if partial || count != 1 || skipped != 1 {
		t.Fatalf("pure rename should not mark partial: partial=%v count=%d skipped=%d", partial, count, skipped)
	}
}

func TestGitDiffFromBare(t *testing.T) {
	dir := t.TempDir()
	ctx := context.Background()
	if err := runGit(ctx, dir, "", "init"); err != nil {
		t.Skip("git unavailable:", err)
	}
	_ = runGit(ctx, dir, "", "config", "user.email", "test@example.com")
	_ = runGit(ctx, dir, "", "config", "user.name", "Test")
	os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\nfunc f() {}\n"), 0600)
	os.WriteFile(filepath.Join(dir, "rename.txt"), []byte("same\n"), 0600)
	os.WriteFile(filepath.Join(dir, "space.txt"), []byte("hello world\n"), 0600)
	_ = runGit(ctx, dir, "", "add", ".")
	_ = runGit(ctx, dir, "", "commit", "-m", "init")
	baseOut, _ := runGitOutput(ctx, dir, "", "rev-parse", "HEAD")
	baseSHA := strings.TrimSpace(string(baseOut))

	os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\nfunc f() { println(1) }\n"), 0600)
	os.WriteFile(filepath.Join(dir, "space.txt"), []byte("hello    world  \n"), 0600)
	_ = runGit(ctx, dir, "", "mv", "rename.txt", "renamed.txt")
	_ = runGit(ctx, dir, "", "add", ".")
	_ = runGit(ctx, dir, "", "commit", "-m", "change")
	headOut, _ := runGitOutput(ctx, dir, "", "rev-parse", "HEAD")
	headSHA := strings.TrimSpace(string(headOut))

	diff, count, skipped, partial, _, err := gitDiffFromBare(ctx, dir, baseSHA, headSHA, nil, 0)
	if err != nil || partial || count != 1 || skipped != 2 || !strings.Contains(diff, "println(1)") {
		t.Fatalf("unexpected gitDiffFromBare result: err=%v partial=%v count=%d skipped=%d diff=%q", err, partial, count, skipped, diff)
	}
}

func TestCancelMRJobsSupersedesQueued(t *testing.T) {
	t.Setenv("DATA_DIR", t.TempDir())
	t.Setenv("PI_AGENT_DIR", t.TempDir())
	t.Setenv("GITLAB_URL", "")
	if e := initStore(); e != nil {
		t.Fatal(e)
	}
	defer db.Close()

	lock := "https://gitlab.example/projects/1/merge_requests/10"
	ctx, cancelFn := context.WithCancel(context.Background())
	oldJob := &Job{
		live:   &Progress{},
		key:    lock + ":0:aaa:false",
		lock:   lock,
		policy: 0,
		record: M{"id": "old-1", "status": "queued", "mergedTest": false},
		done:   make(chan struct{}),
		ctx:    ctx,
		cancel: cancelFn,
	}
	mu.Lock()
	wg.Add(1)
	jobs[oldJob.key] = oldJob
	queue = append(queue, oldJob)
	n := cancelMRJobs(lock, 0, lock+":0:bbb:false", "已有新提交触发")
	_, stillInJobs := jobs[oldJob.key]
	mu.Unlock()

	if n != 1 || stillInJobs || oldJob.record["status"] != "superseded" || ctx.Err() == nil {
		t.Fatalf("expected queued job to be superseded: n=%d stillInJobs=%v status=%v ctxErr=%v", n, stillInJobs, oldJob.record["status"], ctx.Err())
	}
}

func TestUpdateSettingsMaxConcurrentJobs(t *testing.T) {
	t.Setenv("DATA_DIR", t.TempDir())
	t.Setenv("PI_AGENT_DIR", t.TempDir())
	t.Setenv("CR_MAX_CONCURRENT_JOBS", "")
	if e := initStore(); e != nil {
		t.Fatal(e)
	}
	defer db.Close()

	if got := maxConcurrentJobs(); got != 1 {
		t.Fatalf("expected default maxConcurrentJobs=1, got %d", got)
	}
	if _, e := updateSettings(M{"maxConcurrentJobs": 0, "revision": current().Revision}); e == nil {
		t.Fatal("expected error for maxConcurrentJobs=0")
	}
	if _, e := updateSettings(M{"maxConcurrentJobs": 21, "revision": current().Revision}); e == nil {
		t.Fatal("expected error for maxConcurrentJobs=21")
	}
	if _, e := updateSettings(M{"maxConcurrentJobs": 4.0, "revision": current().Revision}); e != nil {
		t.Fatalf("unexpected error updating maxConcurrentJobs: %v", e)
	}
	if got := maxConcurrentJobs(); got != 4 {
		t.Fatalf("expected maxConcurrentJobs=4 after update, got %d", got)
	}
	settings := obj(view(current())["settings"])
	if num(settings["maxConcurrentJobs"]) != 4 {
		t.Fatalf("expected view settings.maxConcurrentJobs=4, got %v", settings["maxConcurrentJobs"])
	}
}
