package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// Keep a bounded, transient stream for the admin-only progress view.
type TokenUsage struct {
	InputTokens     int     `json:"inputTokens"`
	OutputTokens    int     `json:"outputTokens"`
	CacheReadTokens int     `json:"cacheReadTokens"`
	TotalTokens     int     `json:"totalTokens"`
	ReportedCost    float64 `json:"reportedCost,omitempty"`
}

type Progress struct {
	mu     sync.Mutex
	chunks []M
	offset int
	usage  TokenUsage
}

func (p *Progress) addUsage(in, out, cacheRead, total int, cost float64) {
	if p == nil {
		return
	}
	if total <= 0 {
		total = in + out + cacheRead
	}
	if in <= 0 && out <= 0 && cacheRead <= 0 && total <= 0 && cost <= 0 {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.usage.InputTokens += in
	p.usage.OutputTokens += out
	p.usage.CacheReadTokens += cacheRead
	p.usage.TotalTokens += total
	p.usage.ReportedCost += cost
}

func (p *Progress) getUsage() TokenUsage {
	if p == nil {
		return TokenUsage{}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.usage
}

func (p *Progress) add(axis, kind, text string) {
	p.addCall(axis, kind, text, "")
}

func (p *Progress) addCall(axis, kind, text, callID string) {
	if text == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	n := len(p.chunks)
	if n >= 512 {
		p.chunks[0] = nil
		p.chunks = p.chunks[1:]
		p.offset++
	}
	chunk := M{"axis": axis, "kind": kind, "text": clip(text, 8192), "at": time.Now().UTC()}
	if callID != "" {
		chunk["callId"] = callID
	}
	p.chunks = append(p.chunks, chunk)
}
func (p *Progress) read(cursor int) ([]M, int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	end := p.offset + len(p.chunks)
	return append([]M{}, p.chunks[max(0, min(cursor, end)-p.offset):]...), end
}

func streamJob(w http.ResponseWriter, r *http.Request) error {
	id := r.URL.Query().Get("id")
	var job *Job
	mu.Lock()
	for _, j := range jobs {
		if j.taskID == id {
			job = j
			break
		}
	}
	mu.Unlock()
	f, ok := w.(http.Flusher)
	if !ok {
		return errors.New("不支持流式响应")
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(200)
	f.Flush()
	if job != nil {
		tick := time.NewTicker(40 * time.Millisecond)
		defer tick.Stop()
		cursor := 0
		keep := time.Now()
	loop:
		for {
			lines, next := job.live.read(cursor)
			if next != cursor {
				if _, e := fmt.Fprintf(w, "data: %s\n\n", encode(M{"lines": lines})); e != nil {
					return nil
				}
				cursor = next
				f.Flush()
			}
			if time.Since(keep) > 10*time.Second {
				fmt.Fprint(w, ": ping\n\n")
				f.Flush()
				keep = time.Now()
			}
			select {
			case <-r.Context().Done():
				return nil
			case <-tick.C:
			case <-job.done:
				break loop
			}
		}
		lines, _ := job.live.read(cursor)
		if len(lines) > 0 {
			fmt.Fprintf(w, "data: %s\n\n", encode(M{"lines": lines}))
		}
	}
	var data []byte
	var result M
	if db.QueryRowContext(r.Context(), "SELECT body FROM tasks WHERE id=?", id).Scan(&data) == nil {
		json.Unmarshal(data, &result)
	}
	fmt.Fprintf(w, "data: %s\n\n", encode(M{"done": true, "record": result}))
	f.Flush()
	return nil
}

func toolResultText(raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return "（无输出）"
	}
	var v struct {
		Content []struct{ Type, Text string } `json:"content"`
		Text    string                           `json:"text"`
	}
	if json.Unmarshal(raw, &v) == nil {
		var b strings.Builder
		for _, part := range v.Content {
			if part.Type == "text" && part.Text != "" {
				if b.Len() > 0 {
					b.WriteString("\n")
				}
				b.WriteString(part.Text)
			}
		}
		if b.Len() == 0 && v.Text != "" {
			b.WriteString(v.Text)
		}
		if b.Len() > 0 {
			return b.String()
		}
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	return string(raw)
}

func collectPi(ctx context.Context, cmd *exec.Cmd, axis string, p *Progress) (string, error) {
	pipe, e := cmd.StdoutPipe()
	if e != nil {
		return "", e
	}
	if e = cmd.Start(); e != nil {
		return "", e
	}
	scan := bufio.NewScanner(pipe)
	scan.Buffer(make([]byte, 65536), 16<<20)
	var output string
	var current strings.Builder
	var modelErr string
	turns := 0
	for scan.Scan() {
		var event struct {
			Type, ToolName        string
			ToolCallID            string `json:"toolCallId"`
			Args                  M
			Result                json.RawMessage
			IsError               bool
			AssistantMessageEvent struct{ Type, Delta string }
			Message               struct {
				Role, StopReason, ErrorMessage string
				Content                        []struct{ Type, Text string }
				Usage                          struct {
					Input       int `json:"input"`
					Output      int `json:"output"`
					CacheRead   int `json:"cacheRead"`
					TotalTokens int `json:"totalTokens"`
					Cost        struct {
						Total float64 `json:"total"`
					} `json:"cost"`
				} `json:"usage"`
			}
		}
		if json.Unmarshal(scan.Bytes(), &event) != nil {
			continue
		}
		switch event.Type {
		case "turn_start":
			turns++
			p.add(axis, "stage", fmt.Sprintf("第 %d 轮 · 等待模型响应", turns))
		case "message_start":
			if event.Message.Role == "assistant" {
				current.Reset()
			}
		case "message_update":
			delta := event.AssistantMessageEvent
			switch delta.Type {
			case "thinking_delta":
				p.add(axis, "thinking", delta.Delta)
			case "text_delta":
				current.WriteString(delta.Delta)
				p.add(axis, "text", delta.Delta)
			}
		case "tool_execution_start":
			text := event.ToolName
			if len(event.Args) > 0 {
				text += " " + string(encode(event.Args))
			}
			p.addCall(axis, "tool", text, event.ToolCallID)
		case "tool_execution_end":
			text := toolResultText(event.Result)
			if event.IsError {
				text = "错误：" + text
			}
			p.addCall(axis, "result", text, event.ToolCallID)
		case "message_end":
			if event.Message.Role != "assistant" {
				continue
			}
			u := event.Message.Usage
			p.addUsage(u.Input, u.Output, u.CacheRead, u.TotalTokens, u.Cost.Total)
			var full strings.Builder
			for _, part := range event.Message.Content {
				if part.Type == "text" {
					full.WriteString(part.Text)
				}
			}
			output = full.String()
			if output == "" {
				output = current.String()
			}
			if current.Len() == 0 && output != "" {
				p.add(axis, "text", output)
			}
			if event.Message.StopReason == "error" || event.Message.StopReason == "aborted" {
				modelErr = event.Message.ErrorMessage
				if modelErr == "" {
					modelErr = event.Message.StopReason
				}
				p.add(axis, "stage", "模型中止："+modelErr)
				output = ""
			} else if event.Message.StopReason == "length" && strings.TrimSpace(output) == "" {
				modelErr = "模型输出达到 token 上限"
				p.add(axis, "stage", modelErr)
			}
		}
	}
	if scan.Err() != nil {
		cmd.Process.Kill()
	}
	err := cmd.Wait()
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if scan.Err() != nil {
		return "", scan.Err()
	}
	if modelErr != "" {
		return "", errors.New("模型调用失败：" + modelErr)
	}
	return output, err
}
