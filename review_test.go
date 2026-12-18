package main

import (
	"archive/zip"
	"bytes"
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
