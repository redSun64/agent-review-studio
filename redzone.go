package main

import (
	"fmt"
	"path"
	"strings"
)

type RedZoneConfig struct {
	Enabled           bool
	Paths             []string
	CheckTestDeletion bool
	EscalatePolicy    int
}

var defaultRedZonePaths = []string{
	"**/migrations/**",
	"**/pay/**",
	"**/auth/**",
	"go.mod",
	"package.json",
	".gitlab-ci.yml",
}

var testAssertionTokens = []string{
	"assert",
	"expect(",
	"require.",
	"t.error",
	"t.fatal",
	"should.",
	"verify(",
}

var dependencyManifestFiles = map[string]bool{
	"go.mod":            true,
	"go.sum":            true,
	"package.json":      true,
	"package-lock.json": true,
	"pnpm-lock.yaml":    true,
	"yarn.lock":         true,
	"requirements.txt":  true,
	"pyproject.toml":    true,
	"pom.xml":           true,
	"build.gradle":      true,
	"cargo.toml":        true,
}

type GradingConfig struct {
	HighP0         int
	HighP1         int
	HighCriticalP2 int
	MediumP2       int
	MediumP3       int
	LargeFiles     int
}

func defaultGradingConfig() GradingConfig {
	return GradingConfig{
		HighP0:         1,
		HighP1:         1,
		HighCriticalP2: 2,
		MediumP2:       3,
		MediumP3:       3,
		LargeFiles:     15,
	}
}

func gradingFromMap(m M) (GradingConfig, error) {
	cfg := defaultGradingConfig()
	g := obj(m["grading"])
	if g == nil {
		return cfg, nil
	}
	fields := []struct {
		key string
		dst *int
	}{
		{"highP0", &cfg.HighP0},
		{"highP1", &cfg.HighP1},
		{"highCriticalP2", &cfg.HighCriticalP2},
		{"mediumP2", &cfg.MediumP2},
		{"mediumP3", &cfg.MediumP3},
		{"largeFiles", &cfg.LargeFiles},
	}
	for _, field := range fields {
		raw, ok := g[field.key]
		if !ok {
			continue
		}
		n := num(raw)
		if n < 0 || n > 100 {
			return cfg, fmt.Errorf("人工介入阈值需为 0 到 100 的整数：%s", field.key)
		}
		*field.dst = n
	}
	return cfg, nil
}

func parseGradingConfig(rule M) GradingConfig {
	cfg, _ := gradingFromMap(rule)
	return cfg
}

func gradingToMap(g GradingConfig) M {
	return M{
		"highP0":         g.HighP0,
		"highP1":         g.HighP1,
		"highCriticalP2": g.HighCriticalP2,
		"mediumP2":       g.MediumP2,
		"mediumP3":       g.MediumP3,
		"largeFiles":     g.LargeFiles,
	}
}

func parseRedZoneConfig(p M) RedZoneConfig {
	cfg := RedZoneConfig{
		Enabled:           false,
		Paths:             defaultRedZonePaths,
		CheckTestDeletion: true,
		EscalatePolicy:    -1,
	}
	rz := obj(p["redZone"])
	if rz == nil {
		return cfg
	}
	cfg.Enabled = rz["enabled"] == true
	if rawPaths := arr(rz["paths"]); len(rawPaths) > 0 {
		list := []string{}
		for _, item := range rawPaths {
			if s := strings.TrimSpace(str(item)); s != "" {
				list = append(list, s)
			}
		}
		if len(list) > 0 {
			cfg.Paths = list
		}
	}
	if _, ok := rz["checkTestDeletion"]; ok {
		cfg.CheckTestDeletion = rz["checkTestDeletion"] == true
	}
	if ep := num(rz["escalatePolicy"]); ep >= 0 {
		cfg.EscalatePolicy = ep
	}
	return cfg
}

// diffFilesAndDeletions extracts changed file paths and deleted lines per file from a unified diff.
func diffFilesAndDeletions(diff string) ([]string, map[string][]string) {
	files := []string{}
	seen := map[string]bool{}
	deleted := map[string][]string{}
	cur := ""
	for _, line := range strings.Split(diff, "\n") {
		if strings.HasPrefix(line, "+++ b/") {
			cur = strings.TrimSpace(strings.TrimPrefix(line, "+++ b/"))
			if cur != "" && cur != "/dev/null" && !seen[cur] {
				seen[cur] = true
				files = append(files, cur)
			}
			continue
		}
		if strings.HasPrefix(line, "diff --git ") {
			parts := strings.Fields(line)
			if len(parts) >= 4 {
				f := strings.TrimPrefix(parts[3], "b/")
				cur = f
				if f != "" && !seen[f] {
					seen[f] = true
					files = append(files, f)
				}
			}
			continue
		}
		if cur != "" && strings.HasPrefix(line, "-") && !strings.HasPrefix(line, "--- ") {
			deleted[cur] = append(deleted[cur], strings.TrimPrefix(line, "-"))
		}
	}
	return files, deleted
}

func isTestFile(filePath string) bool {
	lower := strings.ToLower(filePath)
	base := path.Base(lower)
	return strings.Contains(base, "_test.") ||
		strings.Contains(base, ".test.") ||
		strings.Contains(base, ".spec.") ||
		strings.HasPrefix(lower, "test/") ||
		strings.HasPrefix(lower, "tests/") ||
		strings.Contains(lower, "/__tests__/")
}

func scanRedZone(diff string, cfg RedZoneConfig) []string {
	if !cfg.Enabled {
		return nil
	}
	files, deleted := diffFilesAndDeletions(diff)
	hits := []string{}
	seen := map[string]bool{}
	addHit := func(s string) {
		if !seen[s] {
			seen[s] = true
			hits = append(hits, s)
		}
	}
	for _, f := range files {
		for _, pattern := range cfg.Paths {
			if matchGlob(pattern, f) {
				addHit(fmt.Sprintf("命中红区路径 `%s`（匹配 `%s`）", f, pattern))
				break
			}
		}
		if cfg.CheckTestDeletion && isTestFile(f) {
			for _, delLine := range deleted[f] {
				low := strings.ToLower(delLine)
				matched := false
				for _, tok := range testAssertionTokens {
					if strings.Contains(low, tok) {
						matched = true
						break
					}
				}
				if matched {
					addHit(fmt.Sprintf("测试文件 `%s` 存在断言或校验删减", f))
					break
				}
			}
		}
	}
	return hits
}

func detectHighImpactSignals(diff string) []string {
	files, _ := diffFilesAndDeletions(diff)
	signals := []string{}
	for _, f := range files {
		base := strings.ToLower(path.Base(f))
		if dependencyManifestFiles[base] {
			signals = append(signals, fmt.Sprintf("涉及依赖清单变更（%s）", f))
			break
		}
	}
	return signals
}

// assessIntervention computes the deterministic 3-tier human intervention recommendation:
// high (🔴 建议人工把关), medium (🟡 建议抽检), low (🟢 常规放行).
func assessIntervention(findings []any, partial bool, fileCount int, redZoneHits []string, highImpactSignals []string, grading GradingConfig) (level, label, reason string) {
	p0, p1, p2, p3 := 0, 0, 0, 0
	criticalP2 := 0
	for _, item := range findings {
		f := obj(item)
		if f == nil {
			continue
		}
		pr := str(f["priority"])
		cat := strings.TrimSpace(str(f["category"]))
		switch pr {
		case "P0":
			p0++
		case "P1":
			p1++
		case "P2":
			p2++
			if cat == "安全" || cat == "架构设计" {
				criticalP2++
			}
		case "P3":
			p3++
		}
	}
	normalP2 := p2 - criticalP2

	highReasons := []string{}
	if grading.HighP0 > 0 && p0 >= grading.HighP0 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项 P0 问题（阈值 %d）", p0, grading.HighP0))
	}
	if grading.HighP1 > 0 && p1 >= grading.HighP1 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项 P1 问题（阈值 %d）", p1, grading.HighP1))
	}
	if grading.HighCriticalP2 > 0 && criticalP2 >= grading.HighCriticalP2 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项安全/架构设计类 P2 问题（阈值 %d）", criticalP2, grading.HighCriticalP2))
	}
	if partial {
		highReasons = append(highReasons, "存在大文件或超限跳过，复核不完整")
	}
	if len(redZoneHits) > 0 {
		highReasons = append(highReasons, fmt.Sprintf("命中 %d 项高敏红区规则", len(redZoneHits)))
	}
	if len(highReasons) > 0 {
		return "high", "🔴 建议人工把关", strings.Join(highReasons, "；")
	}

	medReasons := []string{}
	if criticalP2 > 0 {
		medReasons = append(medReasons, fmt.Sprintf("检出 %d 项安全/架构设计类 P2 问题（人工把关阈值 %d）", criticalP2, grading.HighCriticalP2))
	}
	if grading.MediumP2 > 0 && normalP2 >= grading.MediumP2 {
		medReasons = append(medReasons, fmt.Sprintf("检出 %d 项普通 P2 问题（阈值 %d）", normalP2, grading.MediumP2))
	}
	if grading.MediumP3 > 0 && p3 >= grading.MediumP3 {
		medReasons = append(medReasons, fmt.Sprintf("检出 %d 项 P3 问题（阈值 %d）", p3, grading.MediumP3))
	}
	if grading.LargeFiles > 0 && fileCount > grading.LargeFiles {
		medReasons = append(medReasons, fmt.Sprintf("变更涉及 %d 个文件（超过阈值 %d）", fileCount, grading.LargeFiles))
	}
	if len(highImpactSignals) > 0 {
		medReasons = append(medReasons, highImpactSignals[0])
	}
	if len(medReasons) > 0 {
		return "medium", "🟡 建议抽检", strings.Join(medReasons, "；")
	}

	if p3 > 0 {
		return "low", "🟢 常规放行", fmt.Sprintf("仅 %d 项低风险提示（P3），未触发人工把关或抽检阈值", p3)
	}
	return "low", "🟢 常规放行", "未发现中高风险问题，变更范围可控"
}
