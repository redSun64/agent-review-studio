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
func assessIntervention(findings []any, partial bool, fileCount int, redZoneHits []string, highImpactSignals []string) (level, label, reason string) {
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

	highReasons := []string{}
	if p0 > 0 || p1 > 0 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项 P0/P1 高危问题", p0+p1))
	}
	if criticalP2 > 0 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项安全/架构设计类 P2 问题", criticalP2))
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
	if p2 > 0 {
		medReasons = append(medReasons, fmt.Sprintf("检出 %d 项 P2 问题", p2))
	}
	if p3 >= 3 {
		medReasons = append(medReasons, fmt.Sprintf("检出 %d 项 P3 问题（数量较多）", p3))
	}
	if fileCount > 15 {
		medReasons = append(medReasons, fmt.Sprintf("变更涉及 %d 个文件（改动面较大）", fileCount))
	}
	if len(highImpactSignals) > 0 {
		medReasons = append(medReasons, highImpactSignals[0])
	}
	if len(medReasons) > 0 {
		return "medium", "🟡 建议抽检", strings.Join(medReasons, "；")
	}

	if p3 > 0 {
		return "low", "🟢 常规放行", fmt.Sprintf("仅 %d 项低风险提示（P3），未命中高敏红区", p3)
	}
	return "low", "🟢 常规放行", "未发现中高风险问题，变更范围可控"
}
