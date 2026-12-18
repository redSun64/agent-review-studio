package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"
)

func draftProvider(c Config, b M) (M, error) {
	base := strings.TrimRight(strings.TrimSpace(str(b["url"])), "/")
	u, e := url.Parse(base)
	if e != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, errors.New("请填写完整的 HTTP(S) Base URL")
	}
	protocol := protocols[str(b["api"])]
	if protocol == "" {
		return nil, bad
	}
	key := strings.TrimSpace(str(b["apiKey"]))
	if old := at(c.Data[4], num(b["index"])); key == "" && old != nil && old["name"] == b["name"] && strings.TrimRight(str(old["url"]), "/") == base {
		key = str(obj(old["raw"])["apiKey"])
		if k := str(old["env"]); k != "" {
			key = os.Getenv(k)
			if key == "" {
				return nil, errors.New("原密钥不可用，请填写 API Key")
			}
		}
	}
	if strings.HasPrefix(key, "!") || strings.ContainsAny(key, "\r\n") {
		return nil, bad
	}

	raw := M{}
	if prior := at(c.Data[4], num(b["index"])); prior != nil && prior["name"] == b["name"] && strings.TrimRight(str(prior["url"]), "/") == base && obj(prior["raw"]) != nil {
		raw = clone(obj(prior["raw"]))
	}
	raw["apiKey"] = key
	return M{"name": "connection-test", "api": b["api"], "url": base, "raw": raw}, nil
}
func discoverModels(ctx context.Context, c Config, b M) ([]string, error) {
	provider, e := draftProvider(c, b)
	if e != nil {
		return nil, e
	}
	base := str(provider["url"])
	u, _ := url.Parse(base)
	protocol := protocols[str(provider["api"])]
	key := str(obj(provider["raw"])["apiKey"])
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	paths := []string{base + "/models"}
	if !strings.HasSuffix(u.Path, "/v1") {
		paths = append(paths, base+"/v1/models")
		if u.Path == "" {
			slices.Reverse(paths)
		}
	}
	ids := []string{}
	seen := map[string]bool{}
	for i, endpoint := range paths {
		cursor := ""
		for page := 0; page < 20; page++ {
			address := endpoint
			if cursor != "" {
				address += "?after_id=" + url.QueryEscape(cursor)
			}
			req, e := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
			if e != nil {
				return nil, bad
			}
			req.Header.Set("Accept", "application/json")
			if protocol == "anthropic-messages" {
				req.Header.Set("anthropic-version", "2023-06-01")
				if key != "" {
					req.Header.Set("x-api-key", key)
				}
			} else if key != "" {
				req.Header.Set("Authorization", "Bearer "+key)
			}
			res, e := client.Do(req)
			if e != nil {
				return nil, errors.New("无法连接模型网关，请检查地址、网络或证书")
			}
			var out struct {
				Data []struct{ ID string }
				More bool   `json:"has_more"`
				Last string `json:"last_id"`
			}
			e = json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&out)
			res.Body.Close()
			if res.StatusCode == 404 && page == 0 && i+1 < len(paths) {
				break
			}
			if res.StatusCode != 200 {
				return nil, fmt.Errorf("模型发现失败（HTTP %d），请检查协议、地址和密钥", res.StatusCode)
			}
			if e != nil || out.Data == nil {
				return nil, errors.New("网关未返回模型列表，可手动添加模型")
			}
			for _, m := range out.Data {
				id := strings.TrimSpace(m.ID)
				if id != "" && !seen[id] && !strings.HasPrefix(id, "-") {
					ids = append(ids, id)
					seen[id] = true
				}
			}
			if !out.More {
				if len(ids) == 0 {
					return nil, errors.New("未发现可用模型")
				}
				slices.Sort(ids)
				return ids, nil
			}
			if out.Last == "" || out.Last == cursor || page == 19 {
				return nil, errors.New("模型分页未完成，请手动添加模型")
			}
			cursor = out.Last
		}
	}
	return nil, bad
}

func deleteProvider(b M) (M, error) {
	configMu.Lock()
	defer configMu.Unlock()
	if num(b["revision"]) != config.Revision {
		return nil, errors.New("配置已变化，请刷新")
	}
	i := num(b["index"])
	c := clone(config)
	p := at(c.Data[4], i)
	if p == nil || str(b["name"]) != p["name"] {
		return nil, bad
	}
	var used []string
	for _, rule := range c.Data[1] {
		if rule["provider"] == p["name"] {
			used = append(used, str(rule["name"]))
		}
	}
	if len(used) > 0 {
		return nil, errors.New("请先更换以下策略的模型：" + strings.Join(used, "、"))
	}
	c.Data[4] = slices.Delete(c.Data[4], i, i+1)
	return commitConfig(c)
}
