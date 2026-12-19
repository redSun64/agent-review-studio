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

const (
	gradingLargeFileLimit = 15
	gradingMediumP3Limit  = 3
)

type GradingConfig struct {
	HighLevel   string // "p0" | "p1" | "critical_p2" | "p2"
	MediumLevel string // "off" | "p2" | "p2_change" | "p3_change"
}

func defaultGradingConfig() GradingConfig {
	return GradingConfig{
		HighLevel:   "p1",
		MediumLevel: "p2_change",
	}
}

func validHighLevel(v string) bool {
	switch v {
	case "p0", "p1", "critical_p2", "p2":
		return true
	}
	return false
}

func validMediumLevel(v string) bool {
	switch v {
	case "off", "p2", "p2_change", "p3_change":
		return true
	}
	return false
}

func gradingFromMap(m M) (GradingConfig, error) {
	cfg := defaultGradingConfig()
	g := obj(m["grading"])
	if g == nil {
		return cfg, nil
	}
	_, hasNewHigh := g["highLevel"]
	_, hasNewMed := g["mediumLevel"]
	if hasNewHigh || hasNewMed {
		if hasNewHigh {
			v := strings.TrimSpace(str(g["highLevel"]))
			if !validHighLevel(v) {
				return cfg, fmt.Errorf("无效的人工把关触发级别：%s", v)
			}
			cfg.HighLevel = v
		}
		if hasNewMed {
			v := strings.TrimSpace(str(g["mediumLevel"]))
			if !validMediumLevel(v) {
				return cfg, fmt.Errorf("无效的建议抽检触发级别：%s", v)
			}
			cfg.MediumLevel = v
		}
		return cfg, nil
	}
	// Backward compatibility for legacy numeric grading configs.
	h0, h1, hc := num(g["highP0"]), num(g["highP1"]), num(g["highCriticalP2"])
	switch {
	case h1 > 0:
		cfg.HighLevel = "p1"
	case hc > 0:
		cfg.HighLevel = "critical_p2"
	case h0 > 0:
		cfg.HighLevel = "p0"
	}
	if _, hasMP2 := g["mediumP2"]; hasMP2 {
		mp2, mp3, lf := num(g["mediumP2"]), num(g["mediumP3"]), num(g["largeFiles"])
		if mp2 == 0 && mp3 == 0 && lf == 0 {
			cfg.MediumLevel = "off"
		} else if mp3 > 0 {
			cfg.MediumLevel = "p3_change"
		} else if lf == 0 {
			cfg.MediumLevel = "p2"
		}
	}
	return cfg, nil
}

func parseGradingConfig(rule M) GradingConfig {
	cfg, _ := gradingFromMap(rule)
	return cfg
}

func gradingToMap(g GradingConfig) M {
	return M{
		"highLevel":   g.HighLevel,
		"mediumLevel": g.MediumLevel,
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
	if !validHighLevel(grading.HighLevel) {
		grading.HighLevel = defaultGradingConfig().HighLevel
	}
	if !validMediumLevel(grading.MediumLevel) {
		grading.MediumLevel = defaultGradingConfig().MediumLevel
	}

	highReasons := []string{}
	if p0 > 0 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项 P0 问题", p0))
	}
	if grading.HighLevel != "p0" && p1 > 0 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项 P1 问题", p1))
	}
	if grading.HighLevel == "critical_p2" && criticalP2 > 0 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项安全/架构设计类 P2 问题", criticalP2))
	}
	if grading.HighLevel == "p2" && p2 > 0 {
		highReasons = append(highReasons, fmt.Sprintf("检出 %d 项 P2 问题", p2))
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

	if grading.MediumLevel != "off" {
		medReasons := []string{}
		if p1 > 0 {
			medReasons = append(medReasons, fmt.Sprintf("检出 %d 项 P1 问题", p1))
		}
		if p2 > 0 {
			medReasons = append(medReasons, fmt.Sprintf("检出 %d 项 P2 问题", p2))
		}
		if grading.MediumLevel == "p3_change" && p3 >= gradingMediumP3Limit {
			medReasons = append(medReasons, fmt.Sprintf("检出 %d 项 P3 问题", p3))
		}
		if grading.MediumLevel == "p2_change" || grading.MediumLevel == "p3_change" {
			if fileCount > gradingLargeFileLimit {
				medReasons = append(medReasons, fmt.Sprintf("变更涉及 %d 个文件", fileCount))
			}
			if len(highImpactSignals) > 0 {
				medReasons = append(medReasons, highImpactSignals[0])
			}
		}
		if len(medReasons) > 0 {
			return "medium", "🟡 建议抽检", strings.Join(medReasons, "；")
		}
	}

	if p1+p2 > 0 {
		return "low", "🟢 常规放行", fmt.Sprintf("仅 %d 项问题，未触发当前人工把关或抽检规则", p1+p2+p3)
	}
	if p3 > 0 {
		return "low", "🟢 常规放行", fmt.Sprintf("仅 %d 项低风险提示（P3），未触发人工把关或抽检规则", p3)
	}
	return "low", "🟢 常规放行", "未发现中高风险问题，变更范围可控"
}
