package main

import (
	"path"
	"sort"
	"strings"
)

type diffChunk struct {
	file   string
	module string
	text   string
	lines  int
	chars  int
}

type diffShard struct {
	label string
	diff  string
	files int
	lines int
}

func parseDiffChunks(diff string) []diffChunk {
	rawLines := strings.Split(diff, "\n")
	var chunks []diffChunk
	var cur strings.Builder
	curFile := ""
	curLines := 0

	flush := func() {
		if cur.Len() == 0 {
			return
		}
		txt := cur.String()
		chunks = append(chunks, diffChunk{
			file:   curFile,
			module: moduleKey(curFile),
			text:   txt,
			lines:  curLines,
			chars:  len([]rune(txt)),
		})
		cur.Reset()
		curFile = ""
		curLines = 0
	}

	for _, line := range rawLines {
		if strings.HasPrefix(line, "--- a/") {
			flush()
		}
		if strings.HasPrefix(line, "+++ b/") && curFile == "" {
			curFile = strings.TrimPrefix(line, "+++ b/")
		} else if strings.HasPrefix(line, "--- a/") && curFile == "" {
			curFile = strings.TrimPrefix(line, "--- a/")
		}
		if strings.HasPrefix(line, "+") && !strings.HasPrefix(line, "+++") ||
			strings.HasPrefix(line, "-") && !strings.HasPrefix(line, "---") {
			curLines++
		}
		cur.WriteString(line)
		cur.WriteByte('\n')
	}
	flush()
	return chunks
}

func moduleKey(file string) string {
	dir := path.Dir(strings.TrimSpace(file))
	if dir == "." || dir == "/" || dir == "" {
		return "root"
	}
	parts := strings.Split(dir, "/")
	if len(parts) >= 2 {
		return parts[0] + "/" + parts[1]
	}
	return parts[0]
}

// splitDiffShards splits large unified diffs into up to maxShards module-coherent shards
// so deep reviews can run multiple native Pi processes concurrently.
func splitDiffShards(diff string, minLines, minChars, maxShards int) []diffShard {
	if maxShards <= 1 {
		return []diffShard{{label: "all", diff: diff}}
	}
	chunks := parseDiffChunks(diff)
	if len(chunks) <= 1 {
		return []diffShard{{label: "all", diff: diff}}
	}
	totalLines, totalChars := 0, 0
	for _, c := range chunks {
		totalLines += c.lines
		totalChars += c.chars
	}
	if totalLines < minLines && totalChars < minChars {
		return []diffShard{{label: "all", diff: diff, files: len(chunks), lines: totalLines}}
	}

	// Group chunks by module directory first so related files stay together.
	type group struct {
		module string
		chunks []diffChunk
		chars  int
		lines  int
	}
	byMod := map[string]*group{}
	for _, c := range chunks {
		g := byMod[c.module]
		if g == nil {
			g = &group{module: c.module}
			byMod[c.module] = g
		}
		g.chunks = append(g.chunks, c)
		g.chars += c.chars
		g.lines += c.lines
	}

	groups := make([]*group, 0, len(byMod))
	for _, g := range byMod {
		groups = append(groups, g)
	}
	sort.Slice(groups, func(i, j int) bool {
		if groups[i].chars != groups[j].chars {
			return groups[i].chars > groups[j].chars
		}
		return groups[i].module < groups[j].module
	})

	// If one module dominates, break it down into individual file chunks.
	var units []*group
	if len(groups) == 1 && len(groups[0].chunks) > 1 {
		for _, c := range groups[0].chunks {
			units = append(units, &group{
				module: c.file,
				chunks: []diffChunk{c},
				chars:  c.chars,
				lines:  c.lines,
			})
		}
		sort.Slice(units, func(i, j int) bool { return units[i].chars > units[j].chars })
	} else {
		units = groups
	}

	n := maxShards
	if len(units) < n {
		n = len(units)
	}
	type bucket struct {
		mods  []string
		b     strings.Builder
		files int
		lines int
		chars int
	}
	buckets := make([]*bucket, n)
	for i := range buckets {
		buckets[i] = &bucket{}
	}

	// Greedy load balancing by character count.
	for _, u := range units {
		best := 0
		for i := 1; i < len(buckets); i++ {
			if buckets[i].chars < buckets[best].chars {
				best = i
			}
		}
		buckets[best].mods = append(buckets[best].mods, u.module)
		for _, c := range u.chunks {
			buckets[best].b.WriteString(c.text)
			buckets[best].files++
			buckets[best].lines += c.lines
			buckets[best].chars += c.chars
		}
	}

	out := make([]diffShard, 0, len(buckets))
	for _, bk := range buckets {
		if bk.files == 0 {
			continue
		}
		label := bk.mods[0]
		if len(bk.mods) > 1 {
			label = bk.mods[0] + " 等"
		}
		out = append(out, diffShard{
			label: label,
			diff:  bk.b.String(),
			files: bk.files,
			lines: bk.lines,
		})
	}
	return out
}

func findingFingerprint(f M) string {
	loc := strings.ToLower(strings.TrimSpace(str(f["location"])))
	prob := strings.ToLower(strings.TrimSpace(str(f["problem"])))
	axis := strings.ToLower(strings.TrimSpace(str(f["axis"])))
	return axis + "|" + loc + "|" + prob
}

func mergeFindings(batches [][]any) []any {
	seen := map[string]bool{}
	usedIDs := map[string]bool{}
	out := []any{}
	for _, batch := range batches {
		for _, x := range batch {
			f := obj(x)
			if f == nil {
				continue
			}
			fp := findingFingerprint(f)
			if seen[fp] {
				continue
			}
			seen[fp] = true
			id := reviewID(f["id"])
			if id == "" || usedIDs[id] {
				id = uid()[:8]
				for usedIDs[id] {
					id = uid()[:8]
				}
				f = clone(f)
				f["id"] = id
			}
			usedIDs[id] = true
			out = append(out, f)
		}
	}
	return out
}
