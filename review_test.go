package main

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"reflect"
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

func TestSplitDiffShards(t *testing.T) {
	makeChunk := func(file string, added int) string {
		var b bytes.Buffer
		b.WriteString("--- a/" + file + "\n+++ b/" + file + "\n@@ -1,1 +1,1 @@\n")
		for i := 0; i < added; i++ {
			b.WriteString("+line\n")
		}
		return b.String()
	}
	small := makeChunk("api/a.go", 20) + makeChunk("web/b.go", 20)
	if shards := splitDiffShards(small, 2000, 25000, 4); len(shards) != 1 {
		t.Fatalf("expected 1 shard for small diff, got %d", len(shards))
	}
	large := makeChunk("api/a.go", 900) + makeChunk("api/b.go", 800) + makeChunk("web/c.go", 700) + makeChunk("worker/d.go", 600) + makeChunk("pkg/util/e.go", 500)
	shards := splitDiffShards(large, 2000, 25000, 4)
	if len(shards) != 4 {
		t.Fatalf("expected 4 shards for large diff, got %d", len(shards))
	}
	totalFiles := 0
	for _, sh := range shards {
		totalFiles += sh.files
	}
	if totalFiles != 5 {
		t.Fatalf("expected 5 total files across shards, got %d", totalFiles)
	}
}

func TestMergeFindingsDedup(t *testing.T) {
	b1 := []any{M{"id": "111", "axis": "standards", "priority": "P1", "location": "api/a.go:10", "problem": "空指针", "fix": "判空"}}
	b2 := []any{
		M{"id": "222", "axis": "standards", "priority": "P1", "location": "API/A.GO:10", "problem": "空指针", "fix": "判空"},
		M{"id": "111", "axis": "standards", "priority": "P2", "location": "web/b.go:5", "problem": "未释放资源", "fix": "defer Close"},
	}
	got := mergeFindings([][]any{b1, b2})
	if len(got) != 2 {
		t.Fatalf("expected 2 merged findings, got %d: %v", len(got), got)
	}
	if obj(got[0])["id"] == obj(got[1])["id"] {
		t.Fatalf("expected distinct IDs after merge, got duplicate %v", obj(got[0])["id"])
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
