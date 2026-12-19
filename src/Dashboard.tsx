import { Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, CheckCircle2, GitPullRequest, History } from "lucide-react";
import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MUTED } from "@/lib/ui";
import { DAY_MS, formatDateTime, formatDuration } from "@/lib/format";
import type { MemoryStats, MonitorTask, MrRow, ReviewRecord } from "@/types";

/** P0-P3 presentation metadata shared by charts and risk badges. */
const PRIORITY_META = [
  { key: "P0", label: "P0 灾难", color: "#ef4444" },
  { key: "P1", label: "P1 严重", color: "#f59e0b" },
  { key: "P2", label: "P2 一般", color: "#3b82f6" },
  { key: "P3", label: "P3 低风险", color: "#8b5cf6" },
] as const;

type PriorityKey = (typeof PRIORITY_META)[number]["key"];
type PriorityCounts = Record<PriorityKey, number>;

interface Bucket {
  key: string;
  label: string;
  reviews: number;
  findings: number;
  resolved: number;
}

type Analytics = {
  scoped: ReviewRecord[];
  done: ReviewRecord[];
  latest: ReviewRecord[];
  risks: Finding[];
  counts: PriorityCounts;
  totalFound: number;
  openCount: number;
  resolvedCount: number;
  highCount: number;
  avgDuration: number;
  totalTokens: number;
  avgCost: number;
  pricedCount: number;
  projects: ProjectStat[];
  maxMr: number;
  buckets: Bucket[];
}

interface Finding {
  id: string;
  priority: string;
  location: string;
  problem: string;
  status: "待处理" | "已解决";
  review?: ReviewRecord;
}

interface ProjectStat {
  name: string;
  mrCount: number;
  issues: number;
}

const emptyCounts = (): PriorityCounts => ({ P0: 0, P1: 0, P2: 0, P3: 0 });

/** Aggregate review history into the dashboard metrics. */
function buildAnalytics(reviews: ReviewRecord[], range: string): Analytics {
  const now = Date.now();
  const days = range === "7" ? 7 : range === "30" ? 30 : null;
  const scoped = reviews.filter((r) => {
    const t = Date.parse(r.createdAt ?? "");
    if (!Number.isFinite(t)) return range === "all";
    if (!days) return true;
    return now - days * DAY_MS <= t && t <= now;
  });
  const done = scoped.filter((r) => r.status === "success");

  // Latest review per MR owns the open issue list.
  const latestMap = new Map<string, ReviewRecord>();
  for (const r of done) {
    const key = `${r.instance ?? 0}:${r.projectId}:${r.mrIid}`;
    if (!latestMap.has(key)) latestMap.set(key, r);
  }
  const latest = [...latestMap.values()];

  const issueMap = new Map<string, Finding>();
  for (const r of latest) {
    for (const f of r.findings || []) {
      if (!f.id) continue;
      issueMap.set(f.id, { ...f, problem: f.problem ?? "", location: f.location ?? "", status: "待处理", review: r });
    }
  }
  for (const r of done) {
    for (const f of r.resolved || []) {
      if (!f.id || issueMap.has(f.id)) continue;
      issueMap.set(f.id, {
        id: f.id,
        priority: "P3",
        location: "",
        problem: f.problem ?? "",
        status: "已解决",
        review: r,
      });
    }
  }
  const findings = [...issueMap.values()];
  const openIssues = findings.filter((f) => f.status === "待处理");
  const resolvedCount = findings.length - openIssues.length;

  const counts = emptyCounts();
  for (const f of findings) {
    const key = f.priority as PriorityKey;
    if (key in counts) counts[key]++;
  }
  const highCount = counts.P0 + counts.P1;

  const durations = done
    .map((r) => Date.parse(r.finishedAt ?? "") - Date.parse(r.createdAt ?? ""))
    .filter((n) => Number.isFinite(n) && n > 0);
  const avgDuration = durations.length
    ? durations.reduce((a, b) => a + b, 0) / durations.length
    : 0;
  let totalTokens = 0;
  let totalCost = 0;
  let pricedCount = 0;
  for (const r of done) {
    if (r.usage?.totalTokens) totalTokens += r.usage.totalTokens;
    if (r.usage?.estimatedCost && r.usage.estimatedCost > 0) {
      totalCost += r.usage.estimatedCost;
      pricedCount++;
    }
  }
  const avgCost = pricedCount > 0 ? totalCost / pricedCount : 0;

  const projects = buildProjectStats(done, findings);

  const buckets: Bucket[] = [];
  if (range === "all") {
    const byMonth = new Map<string, Bucket>();
    for (const r of done) {
      const d = new Date(r.createdAt ?? "");
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      let b = byMonth.get(key);
      if (!b) {
        b = { key, label: `${d.getMonth() + 1}月`, reviews: 0, findings: 0, resolved: 0 };
        byMonth.set(key, b);
      }
      b.reviews++;
      b.findings += (r.findings || []).length;
      b.resolved += (r.resolved || []).length;
    }
    buckets.push(...[...byMonth.values()].sort((a, b) => a.key.localeCompare(b.key)).slice(-8));
  } else if (days) {
    const n = range === "7" ? 7 : 4;
    const start = now - days * DAY_MS;
    const bucketMs = (days * DAY_MS) / n;
    for (let i = 0; i < n; i++) {
      const d = new Date(start + bucketMs * i);
      buckets.push({
        key: String(i),
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        reviews: 0,
        findings: 0,
        resolved: 0,
      });
    }
    for (const r of done) {
      const t = Date.parse(r.createdAt ?? "");
      if (!Number.isFinite(t)) continue;
      let idx = Math.floor((t - start) / bucketMs);
      idx = Math.min(Math.max(idx, 0), n - 1);
      const b = buckets[idx];
      b.reviews++;
      b.findings += (r.findings || []).length;
      b.resolved += (r.resolved || []).length;
    }
  }

  const risks = findings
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
    risks,
    counts,
    totalFound: findings.length,
    openCount: openIssues.length,
    resolvedCount,
    highCount,
    avgDuration,
    totalTokens,
    avgCost,
    pricedCount,
    projects,
    maxMr: Math.max(1, ...projects.map((p) => p.mrCount)),
    buckets,
  };
}

function buildProjectStats(done: ReviewRecord[], findings: Finding[]): ProjectStat[] {
  const byName = new Map<string, { mrs: Set<string>; issues: number }>();
  const ensure = (name: string) => {
    let item = byName.get(name);
    if (!item) {
      item = { mrs: new Set(), issues: 0 };
      byName.set(name, item);
    }
    return item;
  };
  for (const r of done) ensure(r.projectName || "未知项目").mrs.add(`${r.projectId}:${r.mrIid}`);
  for (const f of findings) ensure(f.review?.projectName || "未知项目").issues++;
  return [...byName.entries()]
    .map(([name, v]) => ({ name, mrCount: v.mrs.size, issues: v.issues }))
    .sort((a, b) => b.mrCount - a.mrCount || b.issues - a.issues)
    .slice(0, 6);
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

function TrendChart({ buckets }: { buckets: Bucket[] }) {
  const W = 760;
  const H = 260;
  const padL = 40;
  const padR = 44;
  const padT = 20;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxCount = Math.max(1, ...buckets.map((b) => Math.max(b.reviews, b.findings)));
  const groupW = plotW / Math.max(buckets.length, 1);
  const barW = Math.min(20, groupW * 0.25);
  const y = (v: number) => padT + plotH - (v / maxCount) * plotH;
  const yRate = (v: number) => padT + plotH - (v / 100) * plotH;
  const points = buckets.map((b, i) => {
    const cx = padL + groupW * i + groupW / 2;
    const total = b.findings + b.resolved;
    const rate = total ? Math.round((b.resolved / total) * 100) : 0;
    return { cx, y: yRate(rate), rate };
  });
  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.cx} ${p.y}`).join(" ");

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-end gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><i className="size-2 rounded-full bg-blue-600" />审查次数</span>
        <span className="flex items-center gap-1.5"><i className="size-2 rounded-full bg-emerald-600" />发现问题</span>
        <span className="flex items-center gap-1.5"><i className="h-0.5 w-3 rounded-full bg-violet-600" />问题解决率</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto min-h-56 max-h-[420px] overflow-visible"
        role="img"
        aria-label="审查产出与问题趋势"
      >
        {[0, 0.5, 1].map((t) => {
          const ty = padT + plotH * (1 - t);
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={W - padR}
                y1={ty}
                y2={ty}
                stroke="#e5e7eb"
                strokeDasharray={t === 0 ? "0" : "3 3"}
              />
              <text x={padL - 6} y={ty + 3} textAnchor="end" fontSize="10" fill="#9ca3af">{Math.round(maxCount * t)}</text>
              <text x={W - padR + 6} y={ty + 3} fontSize="10" fill="#9ca3af">{Math.round(t * 100)}%</text>
            </g>
          );
        })}
        {buckets.map((b, i) => {
          const cx = padL + groupW * i + groupW / 2;
          return (
            <g key={b.key}>
              <rect x={cx - barW - 1} y={y(b.reviews)} width={barW} height={Math.max(0, padT + plotH - y(b.reviews))} rx="3" fill="#2563eb">
                <title>{b.label}：审查 {b.reviews} 次</title>
              </rect>
              <rect x={cx + 1} y={y(b.findings)} width={barW} height={Math.max(0, padT + plotH - y(b.findings))} rx="3" fill="#059669">
                <title>{b.label}：发现 {b.findings} 个问题</title>
              </rect>
              <text x={cx} y={H - 8} textAnchor="middle" fontSize="10" fill="#9ca3af">{b.label}</text>
            </g>
          );
        })}
        {buckets.length > 0 && <path d={linePath} fill="none" stroke="#7c3aed" strokeWidth="2" />}
        {points.map((p, i) => (
          <g key={buckets[i].key}>
            <circle cx={p.cx} cy={p.y} r="3.5" fill="#7c3aed" stroke="#fff" strokeWidth="1.5">
              <title>{buckets[i].label}：解决率 {p.rate}%</title>
            </circle>
            <text x={p.cx} y={Math.max(10, p.y - 8)} textAnchor="middle" fontSize="10" fill="#7c3aed">{p.rate}%</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function DonutChart({ counts }: { counts: PriorityCounts }) {
  const total = PRIORITY_META.reduce((n, p) => n + (counts[p.key] || 0), 0);
  const R = 54;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const segments = PRIORITY_META.map((p) => {
    const value = counts[p.key] || 0;
    const len = total ? (value / total) * C : 0;
    const seg = { ...p, value, len, offset };
    offset += len;
    return seg;
  });

  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 140 140" className="size-32 lg:size-36 3xl:size-44 shrink-0" role="img" aria-label="问题级别分布">
        <circle cx="70" cy="70" r={R} fill="none" stroke="#f3f4f6" strokeWidth="16" />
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
        <text x="70" y="66" textAnchor="middle" fontSize="22" fontWeight="600" fill="var(--foreground)">{total}</text>
        <text x="70" y="84" textAnchor="middle" fontSize="10" fill="var(--muted-foreground)">发现问题</text>
      </svg>
      <div className="flex-1 space-y-2.5">
        {PRIORITY_META.map((p) => {
          const value = counts[p.key] || 0;
          const pct = total ? Math.round((value / total) * 100) : 0;
          return (
            <div key={p.key} className="flex items-center gap-2 text-sm">
              <i className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
              <span className="flex-1 text-muted-foreground">{p.label}</span>
              <span className="font-medium tabular-nums">{value}</span>
              <span className={`${MUTED} w-9 text-right tabular-nums`}>{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard page
// ---------------------------------------------------------------------------

export function Dashboard({
  reviews,
  memoryStats,
  merged,
  loading,
  monitor,
  states,
  range,
  onOpenRecord,
}: {
  reviews: ReviewRecord[];
  memoryStats?: MemoryStats;
  merged: MrRow[];
  loading: boolean;
  monitor: (task: MonitorTask | null) => void;
  states: Record<string, string>;
  range: string;
  onOpenRecord: (record: ReviewRecord) => void;
}) {
  const a = useMemo(() => buildAnalytics(reviews, range), [reviews, range]);
  const recent = a.scoped.slice(0, 5);
  const mergedList = useMemo(
    () =>
      [...merged]
        .sort((x, y) => String(y.mergedAt || "").localeCompare(String(x.mergedAt || "")))
        .slice(0, 6),
    [merged],
  );
  const latestFor = (m: MrRow) =>
    a.latest.find(
      (r) =>
        (r.instance ?? 0) === (m.instance ?? 0) &&
        r.projectId === m.projectId &&
        r.mrIid === m.iid,
    );
  const rate = a.totalFound ? Math.round((a.resolvedCount / a.totalFound) * 100) : 0;
  const openRecord = (r: ReviewRecord) => {
    if (["queued", "running"].includes(r.status)) {
      monitor({
        id: r.id,
        name: r.projectName ?? "",
        mr: r.mrIid ?? 0,
        test: r.mergedTest,
        rule: r.policyName ?? "",
        model: r.model ?? "",
      });
    } else {
      onOpenRecord(r);
    }
  };

  const stat = (label: string, value: number | string, sub: string) => (
    <Card size="sm" key={label}>
      <CardHeader className="pb-1">
        <CardDescription>{label}</CardDescription>
        <div className="text-3xl font-semibold tracking-tight font-mono tabular-nums pt-1">{value}</div>
      </CardHeader>
      <CardContent>
        <p className={MUTED}>{sub}</p>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 3xl:grid-cols-6">
        {stat("已审查 MR", a.latest.length, `完成 ${a.done.length} 次审查`)}
        {stat("累计发现问题", a.totalFound, `其中 P0/P1 高危 ${a.highCount} 项`)}
        {stat("问题解决率", rate + "%", `已解决 ${a.resolvedCount} · 待处理 ${a.openCount}`)}
        {stat("高危问题", a.highCount, "P0 灾难与 P1 严重问题")}
        {stat(
          "单次平均成本",
          a.pricedCount > 0 ? `$${a.avgCost.toFixed(4)}` : a.totalTokens > 0 ? `${Math.round(a.totalTokens / Math.max(1, a.done.length)).toLocaleString()} tok` : "—",
          a.totalTokens > 0 ? `累计 ${(a.totalTokens / 1000).toFixed(1)}k Token` : "在 Provider 填写单价后自动估算",
        )}
        {stat(
          "团队审查记忆",
          memoryStats?.active ?? 0,
          `累计命中 ${memoryStats?.totalHits ?? 0} 次 · 误报抑制 ${memoryStats?.ignoreCount ?? 0} · 待审核 ${memoryStats?.pending ?? 0}`,
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.45fr_1fr]">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="text-base">审查产出与问题收敛趋势</CardTitle>
                <CardDescription>按时间段统计已完成审查次数、发现问题和解决率</CardDescription>
              </div>
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                <Clock className="size-3.5" />
                平均审查耗时 {formatDuration(a.avgDuration)}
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
                  const meta = PRIORITY_META.find((p) => p.key === f.priority) ?? PRIORITY_META[2];
                  return (
                    <div key={f.id} className="flex items-start gap-3 border-b py-2.5 last:border-b-0 last:pb-0">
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
                        <div className={MUTED + " mt-1"}>
                          {f.review?.projectName} !{f.review?.mrIid} · {f.location}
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
                        {f.status === "已解决" && <CheckCircle2 className="size-3" />}
                        {f.status}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className={`${MUTED} py-8 text-center`}>当前范围内暂无高危问题</p>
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
                        style={{ width: `${Math.max(4, (p.mrCount / a.maxMr) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className={`${MUTED} py-8 text-center`}>暂无项目审查数据</p>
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
              <p className={`${MUTED} py-6 text-center`}>正在获取已合并 MR…</p>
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
                      <div className="mt-0.5 truncate text-sm" title={m.title}>
                        {m.title}
                      </div>
                      <div className={MUTED}>
                        {m.author ? m.author + " · " : ""}
                        {m.mergedAt ? formatDateTime(m.mergedAt) + " 合并" : ""}
                      </div>
                    </div>
                    {r ? (
                      <Button size="sm" variant="ghost" className="h-auto px-0" onClick={() => onOpenRecord(r)}>
                        <Badge variant="secondary">{r.conclusion || "已完成"}</Badge>
                      </Button>
                    ) : (
                      <Badge variant="outline">未审查</Badge>
                    )}
                  </div>
                );
              })
            ) : (
              <p className={`${MUTED} py-6 text-center`}>暂无已合并 MR</p>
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
                  onClick={() => openRecord(r)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">
                      {r.projectName} !{r.mrIid}
                    </span>
                    <span className={`block ${MUTED} mt-0.5`}>
                      {r.policyName} · {formatDateTime(r.createdAt)}
                    </span>
                  </span>
                  <Badge variant="secondary">
                    {r.status === "success" ? r.conclusion : states[r.status] || r.status}
                  </Badge>
                </Button>
              ))
            ) : (
              <p className={`${MUTED} py-6 text-center`}>暂无审查记录</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
