package main

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"database/sql"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	_ "modernc.org/sqlite"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"unicode/utf8"
)

//go:embed builtin
var builtins embed.FS

type M = map[string]any
type Catalog [6][]M
type Config struct {
	Data     Catalog `json:"data"`
	Revision int     `json:"revision"`
	Options  M       `json:"options"`
}

var db *sql.DB
var config Config
var configMu sync.RWMutex
var bad = errors.New("配置项无效，请检查输入和引用关系")

func str(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}
func num(v any) int {
	switch x := v.(type) {
	case int:
		return x
	case float64:
		if x == float64(int(x)) {
			return int(x)
		}
	}
	return -1
}
func arr(v any) []any { a, _ := v.([]any); return a }
func obj(v any) M     { a, _ := v.(M); return a }
func at(a []M, i int) M {
	if i < 0 || i >= len(a) {
		return nil
	}
	return a[i]
}
func encode(v any) []byte {
	b, e := json.Marshal(v)
	if e != nil {
		panic(e)
	}
	return b
}
func clone[T any](v T) T {
	var x T
	if e := json.Unmarshal(encode(v), &x); e != nil {
		panic(e)
	}
	return x
}
func uid() string { var b [12]byte; rand.Read(b[:]); return fmt.Sprintf("%x", b) }
func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
func policyMaxTurns(rule M) int {
	if n := num(rule["maxTurns"]); n > 0 {
		return n
	}
	if str(rule["mode"]) == "快速" {
		return optIntEnv("CR_QUICK_MAX_TURNS", 6)
	}
	if str(rule["mode"]) == "深度" {
		return optIntEnv("CR_MAX_TURNS", 20)
	}
	return optIntEnv("CR_MAX_TURNS", 12)
}

func policyThinking(rule M) string {
	if s := strings.TrimSpace(str(rule["thinking"])); s != "" {
		return s
	}
	if str(rule["mode"]) == "深度" {
		return env("CR_THINKING", "low")
	}
	return env("CR_QUICK_THINKING", "off")
}

func effectiveMaxConcurrentJobs(c Config) int {
	if c.Options != nil {
		if raw, ok := c.Options["maxConcurrentJobs"]; ok && raw != nil {
			if n := num(raw); n >= 1 {
				if n > 20 {
					return 20
				}
				return n
			}
		}
	}
	v := intEnv("CR_MAX_CONCURRENT_JOBS", 1)
	if v < 1 {
		return 1
	}
	if v > 20 {
		return 20
	}
	return v
}
func current() Config { configMu.RLock(); defer configMu.RUnlock(); return config }
func view(c Config) M {
	d := c.Data
	d[0] = clone(d[0])
	d[4] = clone(d[4])
	d[5] = clone(d[5])
	for _, p := range d[0] {
		p["hasSecret"] = str(p["secret"]) != ""
		delete(p, "secret")
	}
	for _, p := range d[4] {
		p["hasKey"] = str(p["env"]) != "" || str(obj(p["raw"])["apiKey"]) != ""
		delete(p, "env")
		delete(p, "apiKey")
		delete(p, "raw")
	}
	for _, h := range d[5] {
		for _, k := range []string{"token", "secret"} {
			h["has"+strings.ToUpper(k[:1])+k[1:]] = str(h[k]) != ""
			delete(h, k)
		}
		if str(h["env"]) != "" {
			h["hasToken"] = true
		}
		delete(h, "env")
	}
	return M{
		"revision": c.Revision,
		"data":     d,
		"settings": M{"maxConcurrentJobs": effectiveMaxConcurrentJobs(c)},
	}
}
func loadJSON(file string, dst any) error {
	b, e := os.ReadFile(file)
	if os.IsNotExist(e) {
		return nil
	}
	if e != nil {
		return e
	}
	return json.Unmarshal(bytes.TrimPrefix(b, []byte{239, 187, 191}), dst)
}

var protocols = map[string]string{"OpenAI Completions": "openai-completions", "OpenAI Responses": "openai-responses", "Anthropic Messages": "anthropic-messages"}
var keyName = regexp.MustCompile(`^[A-Za-z_][A-Za-z_0-9]*$`)

const builtinCodeReviewVersion = "2.1.1"

func loadBuiltinCodeReview() (M, error) {
	files := M{}
	e := fs.WalkDir(builtins, "builtin/code-review", func(f string, entry fs.DirEntry, e error) error {
		if e != nil {
			return e
		}
		if entry.IsDir() {
			return nil
		}
		data, e := builtins.ReadFile(f)
		files[strings.TrimPrefix(f, "builtin/code-review/")] = string(data)
		return e
	})
	if e != nil {
		return nil, e
	}
	return M{
		"name":    "code-review",
		"title":   "AgentReview · Spec & Risk",
		"version": builtinCodeReviewVersion,
		"info":    "需求一致性、架构设计与运行风险双轴审查（跳过代码风格）",
		"source":  "builtin/code-review",
		"files":   files,
	}, nil
}

func initStore() error {
	dir := env("DATA_DIR", "data")
	if e := os.MkdirAll(dir, 0700); e != nil {
		return e
	}
	var e error
	db, e = sql.Open("sqlite", filepath.Join(dir, "review.sqlite"))
	if e != nil {
		return e
	}
	db.SetMaxOpenConns(1)
	if _, e = db.Exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS sessions(digest BLOB PRIMARY KEY,expires INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS studio(id INTEGER PRIMARY KEY, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS states(id TEXT PRIMARY KEY,body TEXT NOT NULL); UPDATE tasks SET body=json_set(body,'$.status','failed','$.error','服务重启，请重试') WHERE json_extract(body,'$.status') IN ('queued','running');`); e != nil {
		return e
	}
	if e = initMemorySchema(db); e != nil {
		return e
	}
	builtinSkill, e := loadBuiltinCodeReview()
	if e != nil {
		return e
	}
	var b []byte
	e = db.QueryRow("SELECT body FROM studio WHERE id=1").Scan(&b)
	if e == nil {
		if e = json.Unmarshal(b, &config); e != nil {
			return e
		}
		for i, s := range config.Data[3] {
			if str(s["name"]) == "code-review" && (str(s["version"]) != builtinCodeReviewVersion || str(s["title"]) != str(builtinSkill["title"])) {
				config.Data[3][i] = builtinSkill
				_, e = commitConfig(config)
				return e
			}
		}
		return nil
	}
	if e != sql.ErrNoRows {
		return e
	}
	opts := M{"gitlabUrl": os.Getenv("GITLAB_URL"), "gitlabToken": os.Getenv("GITLAB_TOKEN"), "webhookSecret": os.Getenv("WEBHOOK_SECRET"), "postCommentToGitlab": true, "skipDrafts": true, "maxDiffChars": 35000, "ignorePatterns": []any{"*.lock", "*.min.js", "*.map", "*.png", "*.jpg", "*.svg", "*.pdf", "*.jar", "*.zip", "*.snap", "dist/**", "vendor/**", "build/**"}}
	var models, legacy, states M
	var history []M
	for f, dst := range map[string]any{"config.json": &opts, "skills.json": &legacy, "mr-state.json": &states, "reviews.json": &history} {
		if e = loadJSON(filepath.Join(dir, f), dst); e != nil {
			return e
		}
	}
	if e = loadJSON(filepath.Join(env("PI_AGENT_DIR", "pi-config"), "models.json"), &models); e != nil {
		return e
	}
	var d Catalog
	for i := range d {
		d[i] = []M{}
	}
	if str(opts["gitlabUrl"]) != "" {
		d[5] = append(d[5], M{"name": "GitLab", "url": strings.TrimRight(str(opts["gitlabUrl"]), "/"), "token": opts["gitlabToken"], "secret": opts["webhookSecret"]})
	}
	d[3] = append(d[3], builtinSkill)
	for _, a := range arr(legacy["extraSkills"]) {
		x := obj(a)
		d[3] = append(d[3], M{"name": x["id"], "title": x["name"], "version": "legacy", "info": x["description"], "files": M{"SKILL.md": x["content"]}})
	}
	for name, val := range obj(models["providers"]) {
		v := obj(val)
		ids := []any{}
		for _, m := range arr(v["models"]) {
			ids = append(ids, obj(m)["id"])
		}
		api := "OpenAI Completions"
		for a, id := range protocols {
			if v["api"] == id {
				api = a
			}
		}
		key := strings.TrimPrefix(str(v["apiKey"]), "$")
		if !keyName.MatchString(key) || strings.ToUpper(key) != key {
			key = ""
		}
		d[4] = append(d[4], M{"name": name, "url": v["baseUrl"], "api": api, "models": ids, "env": key, "raw": v})
	}
	var p M
	for _, v := range d[4] {
		if len(arr(v["models"])) > 0 && (p == nil || v["name"] == opts["standardsProvider"]) {
			p = v
		}
	}
	if p != nil {
		model := arr(p["models"])[0]
		for _, v := range arr(p["models"]) {
			if v == opts["standardsModel"] {
				model = v
			}
		}
		d[1] = append(d[1],
			M{"name": "轻量审查", "maxTurns": 6, "thinking": "off", "provider": p["name"], "model": model, "skills": []any{0}, "gate": "仅报告", "follow": true},
			M{"name": "深度审查", "maxTurns": 20, "thinking": "low", "provider": p["name"], "model": model, "skills": []any{0}, "gate": "仅报告", "follow": true},
		)
	}
	for _, item := range arr(opts["projects"]) {
		v := obj(item)
		i := 0
		if v["mode"] != "quick" {
			i = 1
		}
		if len(d[1]) < 2 {
			return errors.New("迁移已有项目需要先配置模型")
		}
		d[0] = append(d[0], M{"instance": 0, "policy": i, "name": v["name"], "on": v["enabled"], "id": v["id"], "trigger": "兼容"})
	}
	for _, k := range []string{"gitlabToken", "webhookSecret", "projects"} {
		delete(opts, k)
	}
	config = clone(Config{d, 1, opts})
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if _, e = tx.Exec("INSERT INTO studio VALUES(1,?)", string(encode(config))); e != nil {
		return e
	}
	for i := len(history) - 1; i >= 0; i-- {
		r := history[i]
		if r["status"] == "running" {
			r["status"] = "failed"
		}
		if _, e = tx.Exec("INSERT INTO tasks VALUES(?,?)", r["id"], string(encode(r))); e != nil {
			return e
		}
	}
	for k, v := range states {
		if _, e = tx.Exec("INSERT INTO states VALUES(?,?)", k, string(encode(v))); e != nil {
			return e
		}
	}
	return tx.Commit()
}
func unzip(data []byte, skill bool) (M, error) {
	z, e := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if e != nil {
		return nil, e
	}
	count, total := 60000, 80000000
	if skill {
		count, total = 250, 1500000
	}
	if len(z.File) > count {
		return nil, bad
	}
	files := M{}
	entry := ""
	for _, f := range z.File {
		if !f.Mode().IsRegular() {
			continue
		}
		name := f.Name
		if !fs.ValidPath(name) || strings.ContainsAny(name, "\\:") {
			return nil, bad
		}
		if !skill {
			_, name, _ = strings.Cut(name, "/")
			if f.UncompressedSize64 > 512000 || privateFile.MatchString(name) {
				continue
			}
		}
		if f.UncompressedSize64 > uint64(total) {
			return nil, errors.New("解压超过大小上限")
		}
		r, e := f.Open()
		if e != nil {
			return nil, e
		}
		b, e := io.ReadAll(io.LimitReader(r, int64(total)+1))
		r.Close()
		total -= len(b)
		if e != nil || total < 0 {
			return nil, bad
		}
		if bytes.IndexByte(b, 0) >= 0 || !utf8.Valid(b) {
			continue
		}
		if _, ok := files[name]; ok {
			return nil, bad
		}
		files[name] = string(b)
		if skill && path.Base(name) == "SKILL.md" {
			if entry != "" {
				return nil, bad
			}
			entry = name
		}
	}
	if !skill {
		return files, nil
	}
	if str(files[entry]) == "" {
		return nil, errors.New("ZIP 内需要一个 SKILL.md")
	}
	root := strings.TrimSuffix(entry, "SKILL.md")
	result := M{}
	for k, v := range files {
		if strings.HasPrefix(k, root) {
			result[strings.TrimPrefix(k, root)] = v
		}
	}
	return result, nil
}
func change(b M) (M, error) {
	k, i := num(b["kind"]), num(b["index"])
	v := obj(b["data"])
	if k < 0 || k == 2 || k > 5 || i < -1 || v == nil {
		return nil, bad
	}
	if k == 3 {
		buf, e := base64.StdEncoding.DecodeString(str(v["zip"]))
		if e != nil {
			return nil, bad
		}
		files, e := unzip(buf, true)
		if e != nil {
			return nil, e
		}
		v = M{"name": v["name"], "version": v["version"], "info": v["info"], "files": files}
	}
	configMu.Lock()
	defer configMu.Unlock()
	if num(b["revision"]) != config.Revision {
		return nil, errors.New("配置已变化，请刷新")
	}
	c := clone(config)
	d := &c.Data
	old := at(d[k], i)
	if i >= 0 && old == nil {
		return nil, bad
	}
	name := strings.TrimSpace(str(v["name"]))
	if k != 0 {
		v["name"] = name
		if name == "" {
			return nil, errors.New("请填写名称")
		}
		for j, r := range d[k] {
			if i != j && r["name"] == name && (k != 3 || v["version"] == r["version"]) {
				return nil, errors.New("名称或版本重复")
			}
		}
	}
	switch k {
	case 0:
		if at(d[5], num(v["instance"])) == nil || at(d[1], num(v["policy"])) == nil {
			return nil, bad
		}
		rows := arr(v["selected"])
		if old != nil {
			rows = []any{old}
			if old["instance"] != v["instance"] {
				return nil, bad
			}
		}
		if len(rows) == 0 {
			return nil, bad
		}
		for _, item := range rows {
			r := obj(item)
			if num(r["id"]) < 1 {
				return nil, bad
			}
			for j, p := range d[0] {
				if j != i && r["id"] == p["id"] && v["instance"] == p["instance"] {
					return nil, bad
				}
			}
			secret := strings.TrimSpace(str(v["secret"]))
			if strings.HasPrefix(secret, "!") || strings.ContainsAny(secret, "\r\n") {
				return nil, errors.New("Webhook 密钥格式无效")
			}
			if secret == "" && old != nil {
				secret = str(old["secret"])
			}
			x := M{"name": r["name"], "id": r["id"], "instance": v["instance"], "policy": v["policy"], "on": v["on"] == true, "trigger": v["trigger"]}
			if secret != "" {
				x["secret"] = secret
			}
			if rz := obj(v["redZone"]); rz != nil {
				rzPaths := []any{}
				for _, item := range arr(rz["paths"]) {
					if s := strings.TrimSpace(str(item)); s != "" {
						rzPaths = append(rzPaths, s)
					}
				}
				ep := num(rz["escalatePolicy"])
				if ep >= 0 && at(d[1], ep) == nil {
					return nil, errors.New("红区升级策略无效")
				}
				x["redZone"] = M{
					"enabled":           rz["enabled"] == true,
					"paths":             rzPaths,
					"checkTestDeletion": rz["checkTestDeletion"] != false,
					"escalatePolicy":    ep,
				}
			} else if old != nil && old["redZone"] != nil {
				x["redZone"] = old["redZone"]
			}
			if ma := obj(v["memoryAutoApprove"]); ma != nil {
				mode := strings.TrimSpace(str(ma["mode"]))
				if mode != "off" && mode != "maintainers" && mode != "whitelist" {
					mode = "off"
				}
				users := []any{}
				for _, item := range arr(ma["users"]) {
					if s := strings.TrimSpace(str(item)); s != "" {
						users = append(users, s)
					}
				}
				x["memoryAutoApprove"] = M{"mode": mode, "users": users}
			} else if old != nil && old["memoryAutoApprove"] != nil {
				x["memoryAutoApprove"] = old["memoryAutoApprove"]
			}
			if i < 0 {
				d[0] = append(d[0], x)
			} else {
				d[0][i] = x
			}
		}
	case 1:
		if v["gate"] != "仅报告" && v["gate"] != "阻断 P0" && v["gate"] != "阻断 P0 和 P1" {
			return nil, bad
		}
		ok := false
		for _, p := range d[4] {
			if p["name"] == v["provider"] {
				for _, m := range arr(p["models"]) {
					if m == v["model"] {
						ok = true
					}
				}
			}
		}
		if !ok || len(arr(v["skills"])) == 0 {
			return nil, bad
		}
		turns := num(v["maxTurns"])
		if turns <= 0 {
			turns = policyMaxTurns(v)
		}
		if turns < 1 || turns > 100 {
			return nil, errors.New("最大探索轮数需在 1 到 100 之间")
		}
		v["maxTurns"] = turns
		th := strings.TrimSpace(str(v["thinking"]))
		if th == "" {
			th = policyThinking(v)
		}
		if th != "off" && th != "low" && th != "medium" && th != "high" {
			return nil, errors.New("思考级别仅支持 off / low / medium / high")
		}
		v["thinking"] = th
		grading, err := gradingFromMap(v)
		if err != nil {
			return nil, err
		}
		v["grading"] = gradingToMap(grading)
		delete(v, "checkSpec")
		delete(v, "mode")
		for _, s := range arr(v["skills"]) {
			if at(d[3], num(s)) == nil {
				return nil, bad
			}
		}
	case 3:
		if i >= 0 || str(v["version"]) == "" {
			return nil, bad
		}
	case 4, 5:
		u, e := url.Parse(str(v["url"]))
		if e != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Scheme != "http" && u.Scheme != "https" {
			if k == 4 {
				return nil, errors.New("请填写有效的 Base URL")
			}
			return nil, errors.New("请填写有效的 GitLab URL")
		}
		delete(v, "env")
		if k == 5 {
			v["token"] = strings.TrimSpace(str(v["token"]))
			if v["token"] == "" {
				v["env"] = old["env"]
			}
		}
		if k == 4 {
			if !regexp.MustCompile(`^[\w.-]+$`).MatchString(name) {
				return nil, errors.New("Provider ID 只能包含字母、数字、下划线、点和短横线")
			}
			if old != nil && old["name"] != name {
				return nil, errors.New("Provider ID 创建后不可修改")
			}
			if protocols[str(v["api"])] == "" {
				return nil, errors.New("请选择有效的 API 协议")
			}
			if len(arr(v["models"])) == 0 {
				return nil, errors.New("请至少选择一个可用模型")
			}
			for _, m := range arr(v["models"]) {
				id, ok := m.(string)
				if !ok || strings.TrimSpace(id) == "" || strings.HasPrefix(id, "-") {
					return nil, errors.New("模型 ID 不能为空且不能以 - 开头")
				}
			}
			secret := strings.TrimSpace(str(v["apiKey"]))
			if strings.HasPrefix(secret, "!") || strings.ContainsAny(secret, "\r\n") {
				return nil, errors.New("密钥格式无效")
			}
			delete(v, "apiKey")
			delete(v, "env")
			delete(v, "raw")
			delete(v, "hasKey")
			raw := M{}
			if old != nil {
				if strings.TrimRight(str(old["url"]), "/") == strings.TrimRight(str(v["url"]), "/") {
					if prior := obj(old["raw"]); prior != nil {
						raw = prior
					}
					if secret == "" {
						v["env"] = old["env"]
					}
				} else if secret == "" && (str(old["env"]) != "" || str(obj(old["raw"])["apiKey"]) != "") {
					return nil, errors.New("更换 Base URL 后请重新填写 API Key")
				}
			}
			if secret != "" {
				raw["apiKey"] = secret
			}
			v["raw"] = raw
			for _, pk := range []string{"inputPrice", "outputPrice"} {
				if val, ok := v[pk].(float64); ok && val > 0 {
					v[pk] = val
				} else {
					delete(v, pk)
				}
			}
			for _, r := range d[1] {
				if r["provider"] == name {
					found := false
					for _, m := range arr(v["models"]) {
						if m == r["model"] {
							found = true
						}
					}
					if !found {
						return nil, errors.New("已有策略引用的模型不能取消，请先调整相关策略")
					}
				}
			}
		} else {
			if old != nil && old["url"] != v["url"] {
				return nil, errors.New("更换地址请新增实例")
			}
			for _, key := range []string{"token", "secret"} {
				if str(v[key]) == "" {
					v[key] = old[key]
				}
			}
			if str(v["env"]) == "" && str(v["token"]) == "" {
				return nil, errors.New("请指定 GitLab 访问令牌")
			}
			v["url"] = strings.TrimRight(str(v["url"]), "/")
		}
	}
	if k != 0 {
		if i < 0 {
			d[k] = append(d[k], v)
		} else {
			d[k][i] = v
		}
	}
	return commitConfig(c)
}
func updateSettings(b M) (M, error) {
	n := num(b["maxConcurrentJobs"])
	if n < 1 || n > 20 {
		return nil, errors.New("全局并发数需在 1 到 20 之间")
	}
	configMu.Lock()
	defer configMu.Unlock()
	if num(b["revision"]) != config.Revision {
		return nil, errors.New("配置已变化，请刷新")
	}
	c := clone(config)
	if c.Options == nil {
		c.Options = M{}
	}
	c.Options["maxConcurrentJobs"] = n
	return commitConfig(c)
}
func commitConfig(c Config) (M, error) {
	c.Revision++
	if _, e := db.Exec("UPDATE studio SET body=? WHERE id=1", string(encode(c))); e != nil {
		return nil, e
	}
	config = c
	return view(c), nil
}
