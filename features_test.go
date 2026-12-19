package main

import (
	"strings"
	"testing"
)

func TestParseNoteCommandPathHeuristic(t *testing.T) {
	cmd, pat, rule, ok := parseNoteCommand("/remember fmt.Println 禁止在日志中直接输出敏感字段")
	if !ok || cmd != "remember" || pat != "*" || !strings.Contains(rule, "fmt.Println") {
		t.Fatalf("identifier-leading rule misparsed as path: %q %q %q %v", cmd, pat, rule, ok)
	}
	cmd, pat, rule, ok = parseNoteCommand("/remember config.yaml 修改配置需同步文档")
	if !ok || cmd != "remember" || pat != "config.yaml" || !strings.Contains(rule, "同步文档") {
		t.Fatalf("file path pattern not detected: %q %q %q %v", cmd, pat, rule, ok)
	}
	cmd, pat, rule, ok = parseNoteCommand("/remember 规则正文没有任何路径")
	if !ok || cmd != "remember" || pat != "*" || rule != "规则正文没有任何路径" {
		t.Fatalf("path-less remember command unexpected: %q %q %q %v", cmd, pat, rule, ok)
	}
}

func TestParseRedZoneConfigDefaults(t *testing.T) {
	cfg := parseRedZoneConfig(M{})
	if cfg.Enabled || cfg.EscalatePolicy != -1 || !cfg.CheckTestDeletion || len(cfg.Paths) == 0 {
		t.Fatalf("unexpected default redzone config: %+v", cfg)
	}
	cfg = parseRedZoneConfig(M{"redZone": M{"enabled": true, "paths": []any{"**/billing/**"}}})
	if !cfg.Enabled || cfg.EscalatePolicy != -1 || len(cfg.Paths) != 1 || cfg.Paths[0] != "**/billing/**" {
		t.Fatalf("unexpected enabled redzone config: %+v", cfg)
	}
}

func TestMatchGlobVariants(t *testing.T) {
	cases := []struct {
		pattern, file string
		want          bool
	}{
		{"**/pay/**", "internal/pay/settle.go", true},
		{"**/pay/**", "pay/refund.go", true},
		{"**/pay/**", "internal/payout/settle.go", false},
		{"internal/order/**", "internal/order/state.go", true},
		{"internal/order/**", "internal/orders/state.go", false},
		{"*.go", "main.go", true},
		{"*.go", "internal/main.go", true},
		{"**/*.go", "internal/main.go", true},
		{"*", "anything/file.txt", true},
	}
	for _, tc := range cases {
		if got := matchGlob(tc.pattern, tc.file); got != tc.want {
			t.Fatalf("matchGlob(%q, %q) = %v, want %v", tc.pattern, tc.file, got, tc.want)
		}
	}
}

func TestParseReviewOutputArchSummary(t *testing.T) {
	raw := `{"arch_summary":["拆分支付网关"," ","新增退款幂等约束"],"findings":[{"priority":"P1","category":"架构设计","location":"a.go:1","problem":"问题","fix":"修复"}],"resolved":[]}`
	findings, arch, err := parseReviewOutput(raw, "review", nil)
	if err != nil || len(findings) != 1 || len(arch) != 2 || arch[0] != "拆分支付网关" || arch[1] != "新增退款幂等约束" {
		t.Fatalf("parseReviewOutput unexpected: findings=%v arch=%v err=%v", findings, arch, err)
	}
}

func TestProgressUsageTotals(t *testing.T) {
	p := &Progress{}
	p.addUsage(100, 20, 30, 0, 0)
	u := p.getUsage()
	if u.TotalTokens != 150 || u.InputTokens != 100 || u.OutputTokens != 20 || u.CacheReadTokens != 30 {
		t.Fatalf("unexpected usage totals: %+v", u)
	}
}

func TestGradingConfig(t *testing.T) {
	g, err := gradingFromMap(M{})
	if err != nil || g != defaultGradingConfig() {
		t.Fatalf("default grading unexpected: %+v err=%v", g, err)
	}
	g, err = gradingFromMap(M{"grading": M{"highLevel": "p0", "mediumLevel": "off"}})
	if err != nil || g.HighLevel != "p0" || g.MediumLevel != "off" {
		t.Fatalf("custom grading unexpected: %+v err=%v", g, err)
	}
	if _, err := gradingFromMap(M{"grading": M{"highLevel": "invalid"}}); err == nil {
		t.Fatalf("expected invalid highLevel to be rejected")
	}
	if _, err := gradingFromMap(M{"grading": M{"mediumLevel": "invalid"}}); err == nil {
		t.Fatalf("expected invalid mediumLevel to be rejected")
	}
	// Legacy numeric config migrates cleanly without error.
	g, err = gradingFromMap(M{"grading": M{"highP0": float64(1), "highP1": float64(0), "highCriticalP2": float64(0), "mediumP2": float64(0), "mediumP3": float64(0), "largeFiles": float64(0)}})
	if err != nil || g.HighLevel != "p0" || g.MediumLevel != "off" {
		t.Fatalf("legacy grading migration unexpected: %+v err=%v", g, err)
	}
	// Legacy default config maps to p1 + p3_change.
	g, err = gradingFromMap(M{"grading": M{"highP0": float64(1), "highP1": float64(1), "highCriticalP2": float64(2), "mediumP2": float64(3), "mediumP3": float64(3), "largeFiles": float64(15)}})
	if err != nil || g.HighLevel != "p1" || g.MediumLevel != "p3_change" {
		t.Fatalf("legacy default grading migration unexpected: %+v err=%v", g, err)
	}
}

func TestAssessInterventionTiers(t *testing.T) {
	def := defaultGradingConfig() // highLevel=p1, mediumLevel=p2_change
	// Low tier: 0 findings
	lvl, _, _ := assessIntervention(nil, false, 3, nil, nil, def)
	if lvl != "low" {
		t.Fatalf("expected low for clean small MR, got %s", lvl)
	}
	// Default ignores P3 even with 3+ P3 findings.
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P3"}, M{"priority": "P3"}, M{"priority": "P3"},
	}, false, 4, nil, nil, def)
	if lvl != "low" {
		t.Fatalf("expected low for 3 P3 findings under default p2_change, got %s", lvl)
	}
	// Opt-in p3_change triggers medium on >= 3 P3.
	p3Mode := GradingConfig{HighLevel: "p1", MediumLevel: "p3_change"}
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P3"}, M{"priority": "P3"}, M{"priority": "P3"},
	}, false, 4, nil, nil, p3Mode)
	if lvl != "medium" {
		t.Fatalf("expected medium for 3 P3 findings under p3_change, got %s", lvl)
	}
	// Default medium: P2 or large file count or dependency manifest change.
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P2", "category": "逻辑缺陷"},
	}, false, 4, nil, nil, def)
	if lvl != "medium" {
		t.Fatalf("expected medium for P2 under default, got %s", lvl)
	}
	lvl, _, _ = assessIntervention(nil, false, 20, nil, nil, def)
	if lvl != "medium" {
		t.Fatalf("expected medium for >15 files under default, got %s", lvl)
	}
	lvl, _, _ = assessIntervention(nil, false, 2, nil, []string{"修改依赖清单：go.mod"}, def)
	if lvl != "medium" {
		t.Fatalf("expected medium for dependency change under default, got %s", lvl)
	}
	// P0/P1-only mode (mediumLevel=off): P2 (even security/arch), large files, and deps stay low.
	strictP0P1 := GradingConfig{HighLevel: "p1", MediumLevel: "off"}
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P2", "category": "架构设计"},
		M{"priority": "P2", "category": "安全"},
	}, false, 25, nil, []string{"修改依赖清单：go.mod"}, strictP0P1)
	if lvl != "low" {
		t.Fatalf("expected low when mediumLevel=off and only P2 findings exist, got %s", lvl)
	}
	// High tier: critical_p2 triggers high on security/architecture P2 only.
	critMode := GradingConfig{HighLevel: "critical_p2", MediumLevel: "p2"}
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P2", "category": "架构设计"},
	}, false, 2, nil, nil, critMode)
	if lvl != "high" {
		t.Fatalf("expected high for arch P2 under critical_p2, got %s", lvl)
	}
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P2", "category": "逻辑缺陷"},
	}, false, 2, nil, nil, critMode)
	if lvl != "medium" {
		t.Fatalf("expected medium for normal P2 under critical_p2+p2, got %s", lvl)
	}
	// High tier: all P2 when highLevel=p2.
	allP2 := GradingConfig{HighLevel: "p2", MediumLevel: "off"}
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P2", "category": "逻辑缺陷"},
	}, false, 2, nil, nil, allP2)
	if lvl != "high" {
		t.Fatalf("expected high for normal P2 under highLevel=p2, got %s", lvl)
	}
	// High tier: highLevel=p0 leaves P1 as medium when mediumLevel!=off, and low when off.
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P1", "category": "逻辑缺陷"},
	}, false, 2, nil, nil, GradingConfig{HighLevel: "p0", MediumLevel: "p2"})
	if lvl != "medium" {
		t.Fatalf("expected medium for P1 under highLevel=p0 + mediumLevel=p2, got %s", lvl)
	}
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P1", "category": "逻辑缺陷"},
	}, false, 2, nil, nil, GradingConfig{HighLevel: "p0", MediumLevel: "off"})
	if lvl != "low" {
		t.Fatalf("expected low for P1 under highLevel=p0 + mediumLevel=off, got %s", lvl)
	}
	// High tier: P1 / P0 under default
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P1", "category": "逻辑缺陷"},
	}, false, 2, nil, nil, def)
	if lvl != "high" {
		t.Fatalf("expected high for P1, got %s", lvl)
	}
	lvl, _, _ = assessIntervention([]any{
		M{"priority": "P0", "category": "逻辑缺陷"},
	}, false, 2, nil, nil, def)
	if lvl != "high" {
		t.Fatalf("expected high for P0, got %s", lvl)
	}
	// High tier: redZone hit & partial review always trigger high
	lvl, _, _ = assessIntervention(nil, false, 1, []string{"命中红区路径"}, nil, strictP0P1)
	if lvl != "high" {
		t.Fatalf("expected high for redZone hit, got %s", lvl)
	}
	lvl, _, _ = assessIntervention(nil, true, 1, nil, nil, strictP0P1)
	if lvl != "high" {
		t.Fatalf("expected high for partial review, got %s", lvl)
	}
}

func TestScanRedZone(t *testing.T) {
	diff := strings.Join([]string{
		"diff --git a/internal/pay/settle.go b/internal/pay/settle.go",
		"--- a/internal/pay/settle.go",
		"+++ b/internal/pay/settle.go",
		"@@ -1,2 +1,2 @@",
		"-amount := 10",
		"+amount := 20",
		"diff --git a/internal/order/order_test.go b/internal/order/order_test.go",
		"--- a/internal/order/order_test.go",
		"+++ b/internal/order/order_test.go",
		"@@ -10,3 +10,2 @@",
		"-require.Equal(t, 200, code)",
		"+// skipped",
	}, "\n")

	// Disabled returns nil
	if hits := scanRedZone(diff, RedZoneConfig{Enabled: false}); len(hits) != 0 {
		t.Fatalf("expected no hits when disabled, got %v", hits)
	}
	// Enabled detects both red-zone path and test assertion deletion
	hits := scanRedZone(diff, RedZoneConfig{
		Enabled:           true,
		Paths:             []string{"**/pay/**"},
		CheckTestDeletion: true,
	})
	if len(hits) != 2 {
		t.Fatalf("expected 2 red-zone hits, got %d: %v", len(hits), hits)
	}
}

func TestMemoryStoreMatchingAndCommands(t *testing.T) {
	t.Setenv("DATA_DIR", t.TempDir())
	t.Setenv("PI_AGENT_DIR", t.TempDir())
	t.Setenv("GITLAB_URL", "")
	if err := initStore(); err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	// Parse note commands
	cmd, id, reason, ok := parseNoteCommand("/ignore (a1b2c3d4) 上游网关已统一鉴权")
	if !ok || cmd != "ignore" || id != "a1b2c3d4" || !strings.Contains(reason, "上游网关") {
		t.Fatalf("parseNoteCommand ignore failed: %q %q %q %v", cmd, id, reason, ok)
	}
	cmd, pat, rule, ok := parseNoteCommand("/remember internal/order/** 必须通过状态机流转")
	if !ok || cmd != "remember" || pat != "internal/order/**" || !strings.Contains(rule, "状态机") {
		t.Fatalf("parseNoteCommand remember failed: %q %q %q %v", cmd, pat, rule, ok)
	}

	// Save manual (active) and mr_comment (pending) memories
	m1, err := saveMemory(Memory{
		Scope:       "project",
		Instance:    0,
		ProjectID:   42,
		PathPattern: "internal/order/**",
		Kind:        "arch_rule",
		Rule:        "订单状态变更必须走 StateMachine",
		Source:      "manual",
	})
	if err != nil || m1.Status != "active" {
		t.Fatalf("save manual memory failed: %v %+v", err, m1)
	}
	m2, err := saveMemory(Memory{
		Scope:       "project",
		Instance:    0,
		ProjectID:   42,
		PathPattern: "internal/rpc/**",
		Kind:        "suppress",
		Rule:        "内部 RPC 无需重复鉴权",
		Source:      "mr_comment",
	})
	if err != nil || m2.Status != "pending" {
		t.Fatalf("save mr_comment memory failed: %v %+v", err, m2)
	}

	// Match active memories only
	matched, err := matchMemoriesForFiles(0, 42, []string{"internal/order/service.go", "internal/rpc/handler.go"}, 10)
	if err != nil || len(matched) != 1 || matched[0].ID != m1.ID {
		t.Fatalf("expected only active order memory, got %+v err=%v", matched, err)
	}
	recordMemoryHits([]string{m1.ID})
	reloaded, err := getMemory(m1.ID)
	if err != nil || reloaded.HitCount != 1 {
		t.Fatalf("expected hitCount=1, got %+v err=%v", reloaded, err)
	}

	// Updating a memory keeps its source and hit statistics.
	m2.Status = "active"
	saved2, err := saveMemory(m2)
	if err != nil || saved2.Status != "active" || saved2.Source != "mr_comment" {
		t.Fatalf("approve memory unexpected: %+v err=%v", saved2, err)
	}
	updated1 := m1
	updated1.Rule = "订单状态变更必须通过 StateMachine 校验"
	updated1.Source = ""
	updated1.Status = ""
	updated1, err = saveMemory(updated1)
	if err != nil || updated1.HitCount != 1 || updated1.Source != "manual" {
		t.Fatalf("update memory lost metadata: %+v err=%v", updated1, err)
	}
	if _, err := saveMemory(Memory{Scope: "project", Rule: "缺少项目"}); err == nil {
		t.Fatalf("expected project-scope memory without projectId to be rejected")
	}

	// Global memories can be exported on their own.
	if _, err := saveMemory(Memory{Scope: "global", PathPattern: "*", Kind: "arch_rule", Rule: "全局规则"}); err != nil {
		t.Fatal(err)
	}
	globalMd, err := exportMemoriesMarkdown(current(), false, 0, 0, "")
	if err != nil || !strings.Contains(globalMd, "全局规则") || strings.Contains(globalMd, "StateMachine") {
		t.Fatalf("global-only export unexpected: %v\n%s", err, globalMd)
	}

	// Approve pending memory and verify project export includes it.
	md, err := exportMemoriesMarkdown(current(), true, 0, 42, "demo/repo")
	if err != nil || !strings.Contains(md, "StateMachine") || !strings.Contains(md, "内部 RPC") {
		t.Fatalf("exportMemoriesMarkdown unexpected: %v\n%s", err, md)
	}
}
