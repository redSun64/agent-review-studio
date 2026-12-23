package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/joho/godotenv"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

var ready atomic.Bool
var version atomic.Uint64
var workerCtx, cancel = context.WithCancel(context.Background())
var jobs = map[string]*Job{}
var activeMRLocks = map[string]bool{}
var webhookTimers = map[string]*time.Timer{}
var runningCount int

func maxConcurrentJobs() int {
	return effectiveMaxConcurrentJobs(current())
}

var queue []*Job
var mu sync.Mutex
var wg sync.WaitGroup

type Job struct {
	position                     int
	live                         *Progress
	c                            Config
	p, h, rule, record           M
	key, lock, base, sha, taskID string
	policy                       int
	done                         chan struct{}
	ctx                          context.Context
	cancel                       context.CancelFunc
	stopped                      atomic.Bool
	superseded                   atomic.Bool
	supersededReason             string
}

func intEnv(key string, fallback int) int {
	v, e := strconv.Atoi(os.Getenv(key))
	if e != nil || v <= 0 {
		return fallback
	}
	return v
}

// optIntEnv allows 0 to explicitly disable a limit.
func optIntEnv(key string, fallback int) int {
	if raw := strings.TrimSpace(os.Getenv(key)); raw != "" {
		if v, e := strconv.Atoi(raw); e == nil && v >= 0 {
			return v
		}
	}
	return fallback
}
func (j *Job) save() error {
	if j.record["status"] == "queued" {
		j.live.add("", "stage", "排队中")
	} else if j.record["status"] == "running" {
		j.live.add("", "stage", str(j.record["stage"]))
	}
	_, e := db.Exec("INSERT INTO tasks VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body", j.record["id"], string(encode(j.record)))
	if e == nil {
		version.Add(1)
	}
	return e
}

// cancelMRJobs preempts running and queued non-mergedTest jobs matching lock (and policy when >= 0).
// Caller holds mu.
func cancelMRJobs(lock string, policy int, exceptKey, reason string) int {
	canceled := 0
	for k, job := range jobs {
		if job.lock != lock || k == exceptKey || job.record["mergedTest"] == true {
			continue
		}
		if policy >= 0 && job.policy != policy {
			continue
		}
		job.superseded.Store(true)
		job.supersededReason = reason
		if job.cancel != nil {
			job.cancel()
		}
		canceled++
		for idx, q := range queue {
			if q == job {
				copy(queue[idx:], queue[idx+1:])
				queue[len(queue)-1] = nil
				queue = queue[:len(queue)-1]
				delete(jobs, job.key)
				job.record["status"] = "superseded"
				job.record["error"] = reason
				job.record["finishedAt"] = time.Now().UTC()
				job.live.add("", "stage", reason)
				if e := job.save(); e != nil {
					log.Print(e)
				}
				wg.Done()
				close(job.done)
				break
			}
		}
	}
	return canceled
}

func stopWebhookTimerLocked(lock string) {
	if t := webhookTimers[lock]; t != nil {
		t.Stop()
		delete(webhookTimers, lock)
	}
}

// scheduleWebhookSubmit debounces rapid consecutive pushes on the same MR while immediately
// preempting any stale in-flight review so tokens and worker slots are never wasted.
func scheduleWebhookSubmit(c Config, i, iid int, sha string) error {
	p := at(c.Data[0], i)
	if p == nil || iid < 1 {
		return bad
	}
	h := at(c.Data[5], num(p["instance"]))
	if h == nil {
		return bad
	}
	lock := str(h["url"]) + fmt.Sprintf("/projects/%d/merge_requests/%d", num(p["id"]), iid)
	policy := num(p["policy"])
	key := fmt.Sprintf("%s:%d:%s:false", lock, policy, sha)

	debounceSec := optIntEnv("CR_WEBHOOK_DEBOUNCE_SEC", 5)
	if debounceSec <= 0 {
		_, err := submit(c, i, iid, -1, "Webhook", sha)
		return err
	}

	mu.Lock()
	if !ready.Load() {
		mu.Unlock()
		return errors.New("服务正在关闭")
	}
	// If the exact same SHA is already queued/running, treat as idempotent.
	if jobs[key] != nil {
		mu.Unlock()
		return nil
	}
	// Preempt stale older commits immediately instead of letting them burn tokens during debounce.
	cancelMRJobs(lock, policy, key, "检测到新提交，等待防抖后重新审查")
	stopWebhookTimerLocked(lock)
	instance := num(p["instance"])
	projectID := num(p["id"])
	var timer *time.Timer
	timer = time.AfterFunc(time.Duration(debounceSec)*time.Second, func() {
		mu.Lock()
		if webhookTimers[lock] == timer {
			delete(webhookTimers, lock)
		}
		if !ready.Load() {
			mu.Unlock()
			return
		}
		mu.Unlock()
		cfg := current()
		for idx, proj := range cfg.Data[0] {
			if num(proj["instance"]) == instance && num(proj["id"]) == projectID && proj["on"] == true {
				if _, err := submit(cfg, idx, iid, -1, "Webhook", sha); err != nil {
					log.Printf("debounced webhook submit failed (project=%d mr=%d): %v", projectID, iid, err)
				}
				return
			}
		}
	})
	webhookTimers[lock] = timer
	mu.Unlock()
	return nil
}

func submit(c Config, i, iid, id int, reason, sha string) (*Job, error) {
	p := at(c.Data[0], i)
	if p == nil || iid < 1 {
		return nil, bad
	}
	if id < 0 {
		id = num(p["policy"])
	}
	rule := at(c.Data[1], id)
	h := at(c.Data[5], num(p["instance"]))
	if rule == nil || h == nil {
		return nil, bad
	}
	base := fmt.Sprintf("/projects/%d/merge_requests/%d", num(p["id"]), iid)
	lock := str(h["url"]) + base
	key := fmt.Sprintf("%s:%d:%s:%t", lock, id, sha, reason == "manual:merged")
	mu.Lock()
	defer mu.Unlock()
	if !ready.Load() {
		return nil, errors.New("服务正在关闭")
	}
	if j := jobs[key]; j != nil {
		return j, nil
	}
	// Cancel older queued/running reviews for the same MR + policy when a newer review is submitted.
	if reason != "manual:merged" {
		stopWebhookTimerLocked(lock)
		cancelMRJobs(lock, id, key, "已有新提交或新审查触发，取代旧任务")
	}
	if len(jobs) >= 100 {
		return nil, errors.New("审查队列已满")
	}
	turns := policyMaxTurns(rule)
	r := M{
		"mergedTest":    reason == "manual:merged",
		"id":            uid(),
		"instance":      p["instance"],
		"projectId":     p["id"],
		"projectName":   p["name"],
		"origin":        h["url"],
		"policy":        id,
		"policyName":    rule["name"],
		"mrIid":         iid,
		"model":         rule["model"],
		"commitSha":     sha,
		"maxTurns":      turns,
		"triggerReason": reason,
		"status":        "queued",
		"createdAt":     time.Now().UTC(),
	}
	ctx, cancel := context.WithCancel(workerCtx)
	j := &Job{live: &Progress{}, c: c, p: p, h: h, rule: rule, record: r, key: key, lock: lock, base: base, sha: sha, taskID: str(r["id"]), policy: id, done: make(chan struct{}), ctx: ctx, cancel: cancel}
	if e := j.save(); e != nil {
		return nil, e
	}
	wg.Add(1)
	jobs[key] = j
	queue = append(queue, j)
	pump()
	return j, nil
}

func stopJob(id string) error {
	mu.Lock()
	var job *Job
	for _, j := range jobs {
		if j.taskID == id {
			job = j
			break
		}
	}
	if job == nil {
		mu.Unlock()
		return errors.New("任务已结束或不存在")
	}
	job.stopped.Store(true)
	if job.cancel != nil {
		job.cancel()
	}
	queued := false
	for idx, q := range queue {
		if q == job {
			copy(queue[idx:], queue[idx+1:])
			queue[len(queue)-1] = nil
			queue = queue[:len(queue)-1]
			queued = true
			break
		}
	}
	if queued {
		delete(jobs, job.key)
		job.record["status"] = "cancelled"
		job.record["error"] = "已手动停止"
		job.record["finishedAt"] = time.Now().UTC()
		job.live.add("", "stage", "已手动停止")
		if e := job.save(); e != nil {
			log.Print(e)
		}
		wg.Done()
		close(job.done)
		pump()
	}
	mu.Unlock()
	return nil
}

// Concurrent MR pool with per-MR mutual exclusion. Caller holds mu.
func pump() {
	limit := maxConcurrentJobs()
	for runningCount < limit {
		idx := -1
		for i, j := range queue {
			if !activeMRLocks[j.lock] {
				idx = i
				break
			}
		}
		if idx < 0 {
			break
		}
		j := queue[idx]
		copy(queue[idx:], queue[idx+1:])
		queue[len(queue)-1] = nil
		queue = queue[:len(queue)-1]
		activeMRLocks[j.lock] = true
		runningCount++
		go j.run()
	}
	for i, j := range queue {
		if j.position != i+1 {
			j.position = i + 1
			j.live.add("", "stage", fmt.Sprintf("排队第 %d 位", i+1))
		}
	}
}
func (j *Job) run() {
	defer wg.Done()
	defer func() {
		if x := recover(); x != nil {
			log.Printf("job %v: %v", j.record["id"], x)
			j.record["status"] = "failed"
			j.record["error"] = "审查异常"
		}
		j.record["finishedAt"] = time.Now().UTC()
		if e := j.save(); e != nil {
			log.Print(e)
			j.record["status"] = "failed"
		}
		mu.Lock()
		delete(jobs, j.key)
		delete(activeMRLocks, j.lock)
		runningCount--
		close(j.done)
		pump()
		mu.Unlock()
	}()
	ctx := j.ctx
	var stop context.CancelFunc
	if sec := optIntEnv("CR_JOB_SECONDS", 0); sec > 0 {
		ctx, stop = context.WithTimeout(ctx, time.Duration(sec)*time.Second)
		defer stop()
	}
	if j.cancel != nil {
		defer j.cancel()
	}
	j.record["status"] = "running"
	j.record["stage"] = "读取差异"
	if e := j.save(); e != nil {
		panic(e)
	}
	if e := j.review(ctx); j.stopped.Load() {
		j.record["error"] = "已手动停止"
		j.record["status"] = "cancelled"
	} else if j.superseded.Load() {
		mu.Lock()
		reason := j.supersededReason
		mu.Unlock()
		if reason == "" {
			reason = "已被新提交取代"
		}
		j.record["error"] = reason
		j.record["status"] = "superseded"
		j.live.add("", "stage", reason)
	} else if e != nil {
		j.record["error"] = e.Error()
		j.record["status"] = "failed"
	}
}
func history() ([]json.RawMessage, error) {
	rows, e := db.Query("SELECT body FROM tasks ORDER BY rowid DESC LIMIT 200")
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	result := []json.RawMessage{}
	for rows.Next() {
		var b []byte
		if e = rows.Scan(&b); e != nil {
			return nil, e
		}
		result = append(result, b)
	}
	return result, rows.Err()
}
func equal(a, b string) bool { return a != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }
func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
func api(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	route := r.URL.Path
	instance, e := strconv.Atoi(r.URL.Query().Get("instance"))
	if r.URL.Query().Has("instance") && (e != nil || instance < 0) {
		return bad
	}
	c := current()
	host := at(c.Data[5], instance)
	b := M{}
	if r.Method == "POST" {
		if e = json.NewDecoder(http.MaxBytesReader(w, r.Body, 3<<20)).Decode(&b); e != nil {
			return bad
		}
	}
	if strings.HasPrefix(route, "/api/studio/") {
		if ok, err := authorize(w, r); !ok {
			return err
		}
		switch r.Method + " " + strings.TrimPrefix(route, "/api/studio/") {
		case "GET bootstrap", "GET reviews":
			out := M{}
			stamp := strconv.FormatUint(version.Load(), 10)
			if strings.HasSuffix(route, "bootstrap") {
				out = view(c)
			}
			out["memoryStats"] = getMemoryStats()
			out["stamp"] = stamp
			if r.URL.Query().Get("since") != stamp {
				rows, e := history()
				if e != nil {
					return e
				}
				out["reviews"] = rows
			}
			reply(w, 200, out)
		case "POST models/discover":
			ids, e := discoverModels(r.Context(), c, b)
			if e != nil {
				return e
			}
			reply(w, 200, M{"models": ids})
		case "POST models/delete":
			v, e := deleteProvider(b)
			if e != nil {
				return e
			}
			reply(w, 200, v)
		case "POST test":
			start := time.Now()
			switch num(b["kind"]) {
			case 5:
				var user M
				target := strings.TrimRight(strings.TrimSpace(str(b["url"])), "/")
				token := strings.TrimSpace(str(b["token"]))
				u, err := url.Parse(target)
				if err != nil || u.Host == "" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || (u.Scheme != "http" && u.Scheme != "https") {
					return errors.New("请填写正确的 GitLab URL")
				}
				h := M{"url": target, "token": token}
				if token == "" {
					prior := at(c.Data[5], num(b["index"]))
					if prior == nil || target != prior["url"] {
						return errors.New("请填写 GitLab Token")
					}
					h = prior
				}
				if e := gl(r.Context(), h, "/user", "GET", nil, &user); e != nil {
					return e
				}
				if num(user["id"]) <= 0 {
					return errors.New("GitLab 用户认证失败")
				}
			case 4:
				provider, e := draftProvider(c, b)
				if e != nil {
					return e
				}
				model := strings.TrimSpace(str(b["model"]))
				if model == "" {
					ids, err := discoverModels(r.Context(), c, b)
					if err != nil {
						return err
					}
					reply(w, 200, M{"ms": time.Since(start).Milliseconds(), "models": ids})
					return nil
				}
				if strings.HasPrefix(model, "-") {
					return bad
				}
				dir, e := os.MkdirTemp("", "pi-check-")
				if e != nil {
					return e
				}
				defer os.RemoveAll(dir)
				ctx, stop := context.WithTimeout(r.Context(), 30*time.Second)
				defer stop()
				output, e := runPi(ctx, dir, "", provider, model, "只回复 OK", nil, "")
				if e != nil {
					return e
				}
				if output == "" {
					return bad
				}
			default:
				return bad
			}
			reply(w, 200, M{"ms": time.Since(start).Milliseconds()})
		case "POST save":
			v, e := change(b)
			if e != nil {
				return e
			}
			reply(w, 200, v)
		case "POST settings":
			v, e := updateSettings(b)
			if e != nil {
				return e
			}
			mu.Lock()
			pump()
			mu.Unlock()
			reply(w, 200, v)
		case "GET progress":
			return streamJob(w, r)
		case "POST stop":
			if str(b["id"]) == "" {
				return bad
			}
			if e := stopJob(str(b["id"])); e != nil {
				return e
			}
			reply(w, 200, M{"status": "stopped"})
		case "GET memories":
			statusFilter := strings.TrimSpace(r.URL.Query().Get("status"))
			projParam := strings.TrimSpace(r.URL.Query().Get("project"))
			hasProj := false
			instFilter, pidFilter := 0, 0
			if projParam != "" && projParam != "all" {
				idx, err := strconv.Atoi(projParam)
				if err != nil || at(c.Data[0], idx) == nil {
					return bad
				}
				hasProj = true
				pr := at(c.Data[0], idx)
				instFilter = num(pr["instance"])
				pidFilter = num(pr["id"])
			}
			rows, stats, err := listMemories(c, statusFilter, hasProj, instFilter, pidFilter)
			if err != nil {
				return err
			}
			reply(w, 200, M{"rows": rows, "stats": stats})
		case "POST memories/save":
			m := Memory{
				ID:          strings.TrimSpace(str(b["id"])),
				Scope:       strings.TrimSpace(str(b["scope"])),
				Instance:    num(b["instance"]),
				ProjectID:   num(b["projectId"]),
				PathPattern: strings.TrimSpace(str(b["pathPattern"])),
				Kind:        strings.TrimSpace(str(b["kind"])),
				Rule:        strings.TrimSpace(str(b["rule"])),
				Rationale:   strings.TrimSpace(str(b["rationale"])),
				Status:      strings.TrimSpace(str(b["status"])),
				Source:      strings.TrimSpace(str(b["source"])),
			}
			if m.Scope == "project" && m.ProjectID <= 0 {
				if projIdx := num(b["projectIndex"]); projIdx >= 0 {
					if pr := at(c.Data[0], projIdx); pr != nil {
						m.Instance = num(pr["instance"])
						m.ProjectID = num(pr["id"])
					}
				}
			}
			if m.ID == "" && m.Source == "" {
				m.Source = "manual"
			}
			saved, err := saveMemory(m)
			if err != nil {
				return err
			}
			version.Add(1)
			reply(w, 200, M{"memory": saved, "stats": getMemoryStats()})
		case "POST memories/delete":
			if err := deleteMemory(strings.TrimSpace(str(b["id"]))); err != nil {
				return err
			}
			version.Add(1)
			reply(w, 200, M{"ok": true, "stats": getMemoryStats()})
		case "GET memories/export":
			projParam := strings.TrimSpace(r.URL.Query().Get("project"))
			hasProj := false
			instFilter, pidFilter := 0, 0
			projName := ""
			if projParam != "" && projParam != "all" {
				idx, err := strconv.Atoi(projParam)
				if err != nil || at(c.Data[0], idx) == nil {
					return bad
				}
				hasProj = true
				pr := at(c.Data[0], idx)
				instFilter = num(pr["instance"])
				pidFilter = num(pr["id"])
				projName = str(pr["name"])
			}
			md, err := exportMemoriesMarkdown(c, hasProj, instFilter, pidFilter, projName)
			if err != nil {
				return err
			}
			reply(w, 200, M{"markdown": md})
		case "GET mrs":
			state := strings.TrimSpace(r.URL.Query().Get("state"))
			if state == "" {
				state = "opened"
			}
			if state != "opened" && state != "merged" && state != "all" {
				return bad
			}
			search := strings.TrimSpace(r.URL.Query().Get("search"))
			projectParam := strings.TrimSpace(r.URL.Query().Get("project"))
			indexes := []int{}
			if projectParam == "" || projectParam == "all" {
				for i := range c.Data[0] {
					indexes = append(indexes, i)
				}
			} else {
				i, err := strconv.Atoi(projectParam)
				if err != nil || at(c.Data[0], i) == nil {
					return bad
				}
				indexes = append(indexes, i)
			}
			items := []M{}
			for _, i := range indexes {
				p := at(c.Data[0], i)
				query := url.Values{"state": {state}, "order_by": {"updated_at"}, "sort": {"desc"}, "per_page": {"50"}}
				if search != "" {
					query.Set("search", search)
					query.Set("in", "title")
				}
				var rows []M
				if err := gl(r.Context(), at(c.Data[5], num(p["instance"])), fmt.Sprintf("/projects/%d/merge_requests?", num(p["id"]))+query.Encode(), "GET", nil, &rows); err != nil {
					return err
				}
				for _, v := range rows {
					if state != "all" && v["state"] != state {
						continue
					}
					items = append(items, M{"project": i, "instance": p["instance"], "projectId": p["id"], "projectName": p["name"], "iid": v["iid"], "title": v["title"], "state": v["state"], "draft": v["draft"], "url": v["web_url"], "updatedAt": v["updated_at"], "mergedAt": v["merged_at"], "createdAt": v["created_at"], "author": str(obj(v["author"])["name"]), "sourceBranch": v["source_branch"], "targetBranch": v["target_branch"]})
				}
			}
			if len(indexes) > 1 {
				sort.SliceStable(items, func(i, j int) bool { return str(items[i]["updatedAt"]) > str(items[j]["updatedAt"]) })
				if len(items) > 100 {
					items = items[:100]
				}
			}
			reply(w, 200, M{"rows": items})
		case "GET repos":
			var list []M
			rows := []M{}
			for page := 1; page <= 30; page++ {
				if e := gl(r.Context(), host, fmt.Sprintf("/projects?membership=true&simple=true&per_page=100&page=%d", page), "GET", nil, &list); e != nil {
					return e
				}
				for _, p := range list {
					rows = append(rows, M{"id": p["id"], "name": p["path_with_namespace"]})
				}
				if len(list) < 100 {
					break
				}
			}
			reply(w, 200, M{"rows": rows})
		case "POST run":
			reason := "manual:studio"
			if b["mergedTest"] == true {
				reason = "manual:merged"
			}
			j, e := submit(c, num(b["project"]), num(b["mr"]), num(b["policy"]), reason, "")
			if e != nil {
				return e
			}
			reply(w, 202, M{"status": "queued", "id": j.taskID})
		default:
			return bad
		}
		return nil
	}
	ci := route == "/api/ci/review"
	if r.Method != "POST" || !ci && route != "/webhook" && route != "/api/v1/gitlab_webhooks" && route != "/" {
		http.NotFound(w, r)
		return nil
	}
	id := num(obj(b["project"])["id"])
	secret := str(host["secret"])
	trigger := "Webhook"
	if ci {
		id = num(b["projectId"])
		prefix := "CI_REVIEW_TOKEN_"
		if instance > 0 {
			prefix += strconv.Itoa(instance) + "_"
		}
		secret = os.Getenv(prefix + strconv.Itoa(id))
		trigger = "GitLab CI"
	}
	provided := r.Header.Get("X-Gitlab-Token")
	if ci {
		if !equal(secret, provided) {
			reply(w, 401, M{"error": "Unauthorized"})
			return nil
		}
	} else {
		authorized := false
		for _, p := range c.Data[0] {
			if num(p["instance"]) != instance || num(p["id"]) != id || p["on"] != true || p["trigger"] != trigger && p["trigger"] != "兼容" {
				continue
			}
			expected := str(p["secret"])
			if expected == "" {
				expected = secret
			}
			if equal(expected, provided) {
				authorized = true
				break
			}
		}
		if !authorized {
			reply(w, 401, M{"error": "Unauthorized"})
			return nil
		}
	}
	for i, p := range c.Data[0] {
		if num(p["instance"]) != instance || num(p["id"]) != id || p["on"] != true || p["trigger"] != trigger && p["trigger"] != "兼容" {
			continue
		}
		if ci {
			sha := str(b["sha"])
			if !shaPattern.MatchString(sha) {
				return bad
			}
			j, e := submit(c, i, num(b["iid"]), -1, "ci", sha)
			if e != nil {
				return e
			}
			select {
			case <-r.Context().Done():
				return nil
			case <-j.done:
			}
			result := j.record
			blocked := false
			ps := []string{}
			for _, f := range arr(result["findings"]) {
				pr := str(obj(f)["priority"])
				ps = append(ps, pr)
				blocked = blocked || strings.Contains(str(j.rule["gate"]), pr)
			}
			code := 200
			if blocked || result["partial"] == true || result["status"] != "success" {
				code = 422
			}
			reply(w, code, M{"status": result["status"], "blocked": blocked, "priorities": ps, "conclusion": result["conclusion"]})
			return nil
		}
		m := obj(b["object_attributes"])
		if b["object_kind"] == "note" {
			pCopy := clone(p)
			bCopy := clone(b)
			go handleNoteWebhook(context.Background(), c, pCopy, bCopy)
			reply(w, 202, M{"status": "accepted"})
			return nil
		}
		if b["object_kind"] == "merge_request" {
			action := str(m["action"])
			changes := obj(b["changes"])
			draftChange := obj(changes["draft"])
			targetBranchChange := obj(changes["target_branch"])
			iid := num(m["iid"])
			if action == "close" || action == "merge" || (action == "update" && draftChange["current"] == true) {
				if h := at(c.Data[5], num(p["instance"])); h != nil && iid > 0 {
					lock := str(h["url"]) + fmt.Sprintf("/projects/%d/merge_requests/%d", num(p["id"]), iid)
					reason := "MR 已关闭或合并，自动终止审查"
					if action == "update" {
						reason = "MR 已转为草稿，自动终止审查"
					}
					mu.Lock()
					stopWebhookTimerLocked(lock)
					cancelMRJobs(lock, -1, "", reason)
					mu.Unlock()
				}
				e = nil
			} else if action == "open" || action == "reopen" || (action == "update" && (str(m["oldrev"]) != "" || draftChange["current"] == false || str(targetBranchChange["current"]) != "")) {
				e = scheduleWebhookSubmit(c, i, iid, str(obj(m["last_commit"])["id"]))
			} else {
				e = nil
			}
		} else {
			e = nil
		}
		if e != nil {
			return e
		}
		reply(w, 202, M{"status": "accepted"})
		return nil
	}
	if ci {
		reply(w, 403, M{"error": "项目未配置 CI"})
	} else {
		reply(w, 202, M{"status": "skipped"})
	}
	return nil
}
func main() {
	if e := godotenv.Load(); e != nil && !os.IsNotExist(e) {
		log.Fatal("无法加载 .env，请检查格式")
	}
	addr := env("HOST", "127.0.0.1") + ":" + env("PORT", "3000")
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		client := http.Client{Timeout: 3 * time.Second}
		res, e := client.Get("http://127.0.0.1:" + env("PORT", "3000") + "/readyz")
		if e != nil || res.StatusCode != 200 {
			os.Exit(1)
		}
		res.Body.Close()
		return
	}
	if os.Getenv("STUDIO_ADMIN_TOKEN") == "" {
		log.Fatal("STUDIO_ADMIN_TOKEN required")
	}
	if e := initStore(); e != nil {
		log.Fatal(e)
	}
	defer db.Close()

	version.Store(uint64(time.Now().UnixNano()))
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok") })
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if !ready.Load() || db.PingContext(r.Context()) != nil {
			http.Error(w, "not ready", 503)
			return
		}
		io.WriteString(w, "ok")
	})
	mux.HandleFunc("GET /assets/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public,max-age=31536000,immutable")
		http.FileServer(http.Dir("public")).ServeHTTP(w, r)
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if (r.Method == "GET" || r.Method == "HEAD") && (r.URL.Path == "/" || r.URL.Path == "/studio" || r.URL.Path == "/index.html") {
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFile(w, r, "public/index.html")
			return
		}
		if e := api(w, r); e != nil {
			reply(w, 400, M{"error": e.Error()})
		}
	})
	server := http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, WriteTimeout: 600 * time.Second}
	sig, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ready.Store(true)
	go func() {
		fmt.Println("AgentReview Studio", addr)
		if e := server.ListenAndServe(); e != nil && e != http.ErrServerClosed {
			log.Fatal(e)
		}
	}()
	<-sig.Done()
	mu.Lock()
	ready.Store(false)
	for lock := range webhookTimers {
		stopWebhookTimerLocked(lock)
	}
	mu.Unlock()
	ctx, end := context.WithTimeout(context.Background(), 25*time.Second)
	defer end()
	drained := make(chan struct{})
	go func() { wg.Wait(); close(drained) }()
	shutdown := make(chan struct{})
	go func() { defer close(shutdown); server.Shutdown(ctx) }()
	select {
	case <-drained:
	case <-ctx.Done():
		cancel()
		<-drained
	}
	cancel()
	<-shutdown
}
