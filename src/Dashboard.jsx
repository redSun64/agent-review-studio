import React, { useMemo, useState } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  GitPullRequest,
  History,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from "lucide-react";

const muted = "text-muted-foreground text-xs";
const DAY = 86400000;
const PRIORITIES = [
  { key: "P0", label: "P0 灾难", color: "#ef4444" },
  { key: "P1", label: "P1 严重", color: "#f59e0b" },
  { key: "P2", label: "P2 一般", color: "#3b82f6" },
  { key: "P3", label: "P3 低风险", color: "#8b5cf6" },
];
const priorityMeta = Object.fromEntries(PRIORITIES.map((p) => [p.key, p]));

function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const sec = ms / 1000;
  if (sec < 60) return sec.toFixed(1) + "s";
  if (sec < 3600) return (sec / 60).toFixed(1) + "m";
  return (sec / 3600).toFixed(1) + "h";
}

function TrendChart({ buckets }) {
  const W = 680;
  const H = 240;
  const padL = 36;
  const padR = 42;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxCount = Math.max(
    1,
    ...buckets.map((b) => Math.max(b.reviews, b.findings)),
  );
  const groupW = plotW / Math.max(buckets.length, 1);
  const barW = Math.min(18, groupW * 0.25);
  const y = (v) => padT + plotH - (v / maxCount) * plotH;
  const yRate = (v) => padT + plotH - (v / 100) * plotH;
  const points = buckets.map((b, i) => {
    const cx = padL + groupW * i + groupW / 2;
    const total = b.findings + b.resolved;
    const rate = total ? Math.round((b.resolved / total) * 100) : 0;
    return { cx, x: cx, y: yRate(rate), rate };
  });
  const line = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
    .join(" ");
  const ticks = [0, 0.5, 1];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-end gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-blue-600" />
          审查次数
        </span>
        <span className="flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-emerald-600" />
          发现问题
        </span>
        <span className="flex items-center gap-1.5">
          <i className="h-0.5 w-3 rounded-full bg-violet-600" />
          问题解决率
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="审查产出与问题趋势"
      >
        {ticks.map((t) => {
          const val = maxCount * t;
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={W - padR}
                y1={padT + plotH * (1 - t)}
                y2={padT + plotH * (1 - t)}
                stroke="#e5e7eb"
                strokeDasharray={t === 0 ? "0" : "3 3"}
              />
              <text
                x={padL - 6}
                y={padT + plotH * (1 - t) + 3}
                textAnchor="end"
                fontSize="10"
                fill="#9ca3af"
              >
                {Math.round(val)}
              </text>
              <text
                x={W - padR + 6}
                y={padT + plotH * (1 - t) + 3}
                fontSize="10"
                fill="#9ca3af"
              >
                {Math.round(t * 100)}%
              </text>
            </g>
          );
        })}
        {buckets.map((b, i) => {
          const cx = padL + groupW * i + groupW / 2;
          const h1 = plotH - (y(b.reviews) - padT);
          const h2 = plotH - (y(b.findings) - padT);
          return (
            <g key={b.key}>
              <rect
                x={cx - barW - 1}
                y={y(b.reviews)}
                width={barW}
                height={Math.max(0, h1)}
                rx="3"
                fill="#2563eb"
              >
                <title>
                  {b.label}：审查 {b.reviews} 次
                </title>
              </rect>
              <rect
                x={cx + 1}
                y={y(b.findings)}
                width={barW}
                height={Math.max(0, h2)}
                rx="3"
                fill="#059669"
              >
                <title>
                  {b.label}：发现 {b.findings} 个问题
                </title>
              </rect>
              <text
                x={cx}
                y={H - 8}
                textAnchor="middle"
                fontSize="10"
                fill="#9ca3af"
              >
                {b.label}
              </text>
            </g>
          );
        })}
        {buckets.length > 0 && (
          <path d={line} fill="none" stroke="#7c3aed" strokeWidth="2" />
        )}
        {points.map((p, i) => (
          <g key={buckets[i].key}>
            <circle cx={p.x} cy={p.y} r="3.5" fill="#7c3aed" stroke="#fff" strokeWidth="1.5">
              <title>
                {buckets[i].label}：解决率 {p.rate}%
              </title>
            </circle>
            <text
              x={p.x}
              y={Math.max(10, p.y - 8)}
              textAnchor="middle"
              fontSize="10"
              fill="#7c3aed"
            >
              {p.rate}%
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function DonutChart({ counts }) {
  const total = PRIORITIES.reduce((n, p) => n + (counts[p.key] || 0), 0);
  const R = 54;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const segments = PRIORITIES.map((p) => {
    const value = counts[p.key] || 0;
    const len = total ? (value / total) * C : 0;
    const seg = { ...p, value, len, offset };
    offset += len;
    return seg;
  });
  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 140 140" className="size-36 shrink-0" role="img" aria-label="问题级别分布">
        <circle
          cx="70"
          cy="70"
          r={R}
          fill="none"
          stroke="#f3f4f6"
          strokeWidth="16"
        />
        {segments.map(
          (s) =>
            s.value > 0 && (
              <circle
                key={s.key}
                cx="70"
                cy="70"
                r={R}
                fill="none"
                stroke={s.color}
                strokeWidth="16"
                strokeDasharray={`${s.len} ${C - s.len}`}
                strokeDashoffset={-s.offset}
                transform="rotate(-90 70 70)"
              >
                <title>{`${s.label}：${s.value} 项`}</title>
              </circle>
            ),
        )}
        <text
          x="70"
          y="66"
          textAnchor="middle"
          fontSize="22"
          fontWeight="600"
          fill="var(--foreground)"
        >
          {total}
        </text>
        <text
          x="70"
          y="84"
          textAnchor="middle"
          fontSize="10"
          fill="var(--muted-foreground)"
        >
          发现问题
        </text>
      </svg>
      <div className="flex-1 space-y-2.5">
        {PRIORITIES.map((p) => {
          const value = counts[p.key] || 0;
          const pct = total ? Math.round((value / total) * 100) : 0;
          return (
            <div key={p.key} className="flex items-center gap-2 text-sm">
              <i
                className="size-2.5 rounded-full shrink-0"
                style={{ backgroundColor: p.color }}
              />
              <span className="flex-1 text-muted-foreground">{p.label}</span>
              <span className="font-medium tabular-nums">{value}</span>
              <span className={`${muted} w-9 text-right tabular-nums`}>
                {pct}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function buildAnalytics(reviews, range) {
  const now = Date.now();
  const days = range === "7" ? 7 : range === "30" ? 30 : null;
  const scoped = reviews.filter((r) => {
    const t = Date.parse(r.createdAt);
    if (!Number.isFinite(t)) return range === "all";
    if (!days) return true;
    return now - days * DAY <= t && t <= now;
  });
  const done = scoped.filter((r) => r.status === "success");
  const latestMap = new Map();
  for (const r of done) {
    const key = `${r.instance ?? 0}:${r.projectId}:${r.mrIid}`;
    if (!latestMap.has(key)) latestMap.set(key, r);
  }
  const latest = [...latestMap.values()];
  const issueMap = new Map();
  for (const r of latest) {
    for (const f of r.findings || []) {
      if (!f.id) continue;
      issueMap.set(f.id, { ...f, status: "待处理", review: r });
    }
  }
  for (const r of done) {
    for (const f of r.resolved || []) {
      if (!f.id || issueMap.has(f.id)) continue;
      issueMap.set(f.id, { ...f, status: "已解决", review: r });
    }
  }
  const issues = [...issueMap.values()];
  const openIssues = issues.filter((f) => f.status === "待处理");
  const resolvedCount = issues.length - openIssues.length;
  const counts = {};
  for (const f of issues) {
    counts[f.priority] = (counts[f.priority] || 0) + 1;
  }
  const highCount = (counts.P0 || 0) + (counts.P1 || 0);
  const durations = done
    .map((r) => Date.parse(r.finishedAt) - Date.parse(r.createdAt))
    .filter((n) => Number.isFinite(n) && n > 0);
  const avgDuration = durations.length
    ? durations.reduce((a, b) => a + b, 0) / durations.length
    : 0;

  const projectMap = new Map();
  for (const r of done) {
    const name = r.projectName || "未知项目";
    if (!projectMap.has(name)) {
      projectMap.set(name, { name, mrs: new Set(), issues: 0 });
    }
    const item = projectMap.get(name);
    item.mrs.add(`${r.projectId}:${r.mrIid}`);
  }
  for (const f of issues) {
    const name = f.review?.projectName || "未知项目";
    if (!projectMap.has(name)) {
      projectMap.set(name, { name, mrs: new Set(), issues: 0 });
    }
    projectMap.get(name).issues++;
  }
  const projects = [...projectMap.values()]
    .map((p) => ({ ...p, mrCount: p.mrs.size }))
    .sort((a, b) => b.mrCount - a.mrCount || b.issues - a.issues)
    .slice(0, 6);
  const maxMr = Math.max(1, ...projects.map((p) => p.mrCount));

  const buckets = [];
  if (range === "all") {
    const byMonth = new Map();
    for (const r of done) {
      const d = new Date(r.createdAt);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (!byMonth.has(key)) {
        byMonth.set(key, {
          key,
          label: `${d.getMonth() + 1}月`,
          reviews: 0,
          findings: 0,
          resolved: 0,
        });
      }
      const b = byMonth.get(key);
      b.reviews++;
      b.findings += (r.findings || []).length;
      b.resolved += (r.resolved || []).length;
    }
    buckets.push(
      ...[...byMonth.values()]
        .sort((a, b) => a.key.localeCompare(b.key))
        .slice(-8),
    );
  } else {
    const n = range === "7" ? 7 : 4;
    const start = now - days * DAY;
    const bucketMs = (days * DAY) / n;
    for (let i = 0; i < n; i++) {
      const startAt = start + bucketMs * i;
      const d = new Date(startAt);
      buckets.push({
        key: String(i),
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        startAt,
        endAt: start + bucketMs * (i + 1),
        reviews: 0,
        findings: 0,
        resolved: 0,
      });
    }
    for (const r of done) {
      const t = Date.parse(r.createdAt);
      let idx = Math.floor((t - start) / bucketMs);
      if (idx < 0 || idx >= n) idx = idx < 0 ? 0 : n - 1;
      const b = buckets[idx];
      b.reviews++;
      b.findings += (r.findings || []).length;
      b.resolved += (r.resolved || []).length;
    }
  }

  const risks = issues
    .filter((f) => f.priority === "P0" || f.priority === "P1")
    .sort(
      (a, b) =>
        String(a.priority).localeCompare(String(b.priority)) ||
        (a.status === b.status ? 0 : a.status === "待处理" ? -1 : 1),
    )
    .slice(0, 5);

  return {
    scoped,
    done,
    latest,
    issues,
    counts,
    totalFound: issues.length,
    openCount: openIssues.length,
    resolvedCount,
    highCount,
    avgDuration,
    projects,
    maxMr,
    buckets,
    risks,
  };
}

export function Dashboard({
  reviews,
  merged,
  loading,
  edit,
  monitor,
  states,
}) {
  const [range, setRange] = useState("30");
  const a = useMemo(() => buildAnalytics(reviews, range), [reviews, range]);
  const recent = a.scoped.slice(0, 5);
  const mergedList = [...merged]
    .sort((x, y) =>
      String(y.mergedAt || "").localeCompare(String(x.mergedAt || "")),
    )
    .slice(0, 6);
  const latestFor = (m) =>
    a.latest.find(
      (r) =>
        (r.instance ?? 0) === (m.instance ?? 0) &&
        r.projectId === m.projectId &&
        r.mrIid === m.iid,
    );
  const stat = (label, value, sub) => (
    <Card size="sm" key={label}>
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className={muted}>{sub}</p>
      </CardContent>
    </Card>
  );
  const rate = a.totalFound
    ? Math.round((a.resolvedCount / a.totalFound) * 100)
    : 0;
  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <Tabs value={range} onValueChange={setRange}>
          <TabsList>
            <TabsTrigger value="7">近 7 天</TabsTrigger>
            <TabsTrigger value="30">近 30 天</TabsTrigger>
            <TabsTrigger value="all">全部</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stat(
          "已审查 MR",
          a.latest.length,
          `完成 ${a.done.length} 次审查`,
        )}
        {stat(
          "累计发现问题",
          a.totalFound,
          `其中 P0/P1 高危 ${a.highCount} 项`,
        )}
        {stat(
          "问题解决率",
          rate + "%",
          `已解决 ${a.resolvedCount} · 待处理 ${a.openCount}`,
        )}
        {stat("高危问题", a.highCount, "P0 灾难与 P1 严重问题")}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.45fr_1fr]">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="text-base">审查产出与问题收敛趋势</CardTitle>
                <CardDescription>
                  按时间段统计已完成审查次数、发现问题和解决率
                </CardDescription>
              </div>
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                <Clock className="size-3.5" />
                平均审查耗时 {fmtDuration(a.avgDuration)}
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <TrendChart buckets={a.buckets} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">问题级别分布</CardTitle>
            <CardDescription>按 P0 - P3 统计发现的问题数量</CardDescription>
          </CardHeader>
          <CardContent>
            <DonutChart counts={a.counts} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <AlertTriangle className="size-4 text-amber-600" />
              高危与待处理问题
            </CardTitle>
            <CardDescription>最近的 P0 / P1 问题及解决状态</CardDescription>
          </CardHeader>
          <CardContent>
            {a.risks.length ? (
              <div className="space-y-1">
                {a.risks.map((f) => {
                  const meta = priorityMeta[f.priority] || priorityMeta.P2;
                  return (
                    <div
                      key={f.id}
                      className="flex items-start gap-3 border-b py-2.5 last:border-b-0 last:pb-0"
                    >
                      <Badge
                        variant="outline"
                        style={{
                          color: meta.color,
                          borderColor: meta.color + "55",
                          backgroundColor: meta.color + "12",
                        }}
                      >
                        {f.priority}
                      </Badge>
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm">{f.problem}</div>
                        <div className={muted + " mt-1"}>
                          {f.review?.projectName} !{f.review?.mrIid} ·{" "}
                          {f.location}
                        </div>
                      </div>
                      <Badge
                        variant={f.status === "已解决" ? "secondary" : "outline"}
                        className={
                          f.status === "已解决"
                            ? "bg-emerald-50 text-emerald-700"
                            : "text-amber-700 border-amber-200"
                        }
                      >
                        {f.status === "已解决" && (
                          <CheckCircle2 className="size-3" />
                        )}
                        {f.status}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className={`${muted} py-8 text-center`}>当前范围内暂无高危问题</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">项目审查排行</CardTitle>
            <CardDescription>按已审查 MR 数量排序</CardDescription>
          </CardHeader>
          <CardContent>
            {a.projects.length ? (
              <div className="space-y-4">
                {a.projects.map((p) => (
                  <div key={p.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate">{p.name}</span>
                      <span className="text-muted-foreground tabular-nums shrink-0">
                        {p.mrCount} 个 MR · {p.issues} 问题
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-400"
                        style={{
                          width: `${Math.max(4, (p.mrCount / a.maxMr) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className={`${muted} py-8 text-center`}>暂无项目审查数据</p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card className="py-0">
          <CardHeader className="border-b px-4 py-3">
            <CardTitle className="text-base flex items-center gap-2">
              <GitPullRequest className="size-4 text-emerald-700" />
              最近合并的 MR
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className={`${muted} py-6 text-center`}>正在获取已合并 MR…</p>
            ) : mergedList.length ? (
              mergedList.map((m) => {
                const r = latestFor(m);
                return (
                  <div
                    key={`${m.projectId}:${m.iid}`}
                    className="flex items-center gap-3 justify-between border-b py-3 last:border-b-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium">{m.projectName}</span>
                        <code className="text-emerald-800">!{m.iid}</code>
                      </div>
                      <div
                        className="mt-0.5 truncate text-sm"
                        title={m.title}
                      >
                        {m.title}
                      </div>
                      <div className={muted}>
                        {m.author ? m.author + " · " : ""}
                        {m.mergedAt
                          ? new Date(m.mergedAt).toLocaleString("zh-CN") +
                            " 合并"
                          : ""}
                      </div>
                    </div>
                    {r ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-auto px-0"
                        onClick={() => edit({ kind: 2, index: -1, data: r })}
                      >
                        <Badge variant="secondary">
                          {r.conclusion || "已完成"}
                        </Badge>
                      </Button>
                    ) : (
                      <Badge variant="outline">未审查</Badge>
                    )}
                  </div>
                );
              })
            ) : (
              <p className={`${muted} py-6 text-center`}>暂无已合并 MR</p>
            )}
          </CardContent>
        </Card>
        <Card className="py-0">
          <CardHeader className="border-b px-4 py-3">
            <CardTitle className="text-base flex items-center gap-2">
              <History className="size-4 text-emerald-700" />
              最近审查
            </CardTitle>
          </CardHeader>
          <CardContent>
            {recent.length ? (
              recent.map((r) => (
                <Button
                  key={r.id}
                  variant="ghost"
                  className="w-full h-auto justify-between gap-3 border-b rounded-none py-3 last:border-b-0 text-left"
                  onClick={() =>
                    ["queued", "running"].includes(r.status)
                      ? monitor({
                          id: r.id,
                          name: r.projectName,
                          mr: r.mrIid,
                          test: r.mergedTest,
                          rule: r.policyName,
                          model: r.model,
                        })
                      : edit({ kind: 2, index: -1, data: r })
                  }
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">
                      {r.projectName} !{r.mrIid}
                    </span>
                    <span className={`block ${muted} mt-0.5`}>
                      {r.policyName} ·{" "}
                      {new Date(r.createdAt).toLocaleString("zh-CN")}
                    </span>
                  </span>
                  <Badge variant="secondary">
                    {r.status === "success"
                      ? r.conclusion
                      : states[r.status] || r.status}
                  </Badge>
                </Button>
              ))
            ) : (
              <p className={`${muted} py-6 text-center`}>暂无审查记录</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
