import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Archive,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Choice, Field, MUTED } from "@/lib/ui";
import { errorText } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useStudio } from "@/pages/StudioProvider";
import type { MemoryItem, MemoryStats } from "@/types";

interface MemoryForm {
  id: string;
  scope: "project" | "global";
  projectIndex: number;
  pathPattern: string;
  kind: "suppress" | "arch_rule";
  rule: string;
  rationale: string;
  status: "pending" | "active" | "archived";
}

export function MemoriesPage() {
  const { projects, hosts, api, notice, fail, setMemoryStats } = useStudio();
  const [rows, setRows] = useState<MemoryItem[]>([]);
  const [stats, setStats] = useState<MemoryStats>({
    total: 0,
    active: 0,
    pending: 0,
    archived: 0,
    totalHits: 0,
    ignoreCount: 0,
    archRuleCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [statusTab, setStatusTab] = useState("all");
  const [projectFilter, setProjectFilter] = useState("all");
  const [searchText, setSearchText] = useState("");
  const [editing, setEditing] = useState<MemoryForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportMd, setExportMd] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (statusTab !== "all") q.set("status", statusTab);
      if (projectFilter !== "all") q.set("project", projectFilter);
      const res = await api<{ rows: MemoryItem[]; stats: MemoryStats }>(
        "memories" + (q.toString() ? "?" + q.toString() : ""),
      );
      setRows(res.rows || []);
      if (res.stats) {
        setStats(res.stats);
        setMemoryStats(res.stats);
      }
    } catch (e) {
      fail(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [api, fail, projectFilter, setMemoryStats, statusTab]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((m) =>
      [m.rule, m.rationale, m.pathPattern, m.projectName, m.createdBy, m.id]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [rows, searchText]);

  function openNew() {
    setEditing({
      id: "",
      scope: projects.length > 0 ? "project" : "global",
      projectIndex: 0,
      pathPattern: "*",
      kind: "suppress",
      rule: "",
      rationale: "",
      status: "active",
    });
  }

  function openEdit(m: MemoryItem) {
    const pIdx = projects.findIndex(
      (p) => p.instance === m.instance && p.id === m.projectId,
    );
    setEditing({
      id: m.id,
      scope: m.scope === "global" ? "global" : "project",
      projectIndex: pIdx >= 0 ? pIdx : 0,
      pathPattern: m.pathPattern || "*",
      kind: m.kind === "arch_rule" ? "arch_rule" : "suppress",
      rule: m.rule,
      rationale: m.rationale || "",
      status: m.status,
    });
  }

  async function saveForm() {
    if (!editing) return;
    if (!editing.rule.trim()) {
      fail("请填写记忆规则内容");
      return;
    }
    const proj =
      editing.scope === "project" ? projects[editing.projectIndex] : undefined;
    if (editing.scope === "project" && !proj) {
      fail("请选择所属项目，或将作用域切换为全局");
      return;
    }
    setSaving(true);
    fail("");
    try {
      const res = await api<{ memory: MemoryItem; stats: MemoryStats }>(
        "memories/save",
        {
          id: editing.id,
          scope: editing.scope,
          projectIndex: editing.projectIndex,
          instance: proj?.instance ?? 0,
          projectId: proj?.id ?? 0,
          pathPattern: editing.pathPattern || "*",
          kind: editing.kind,
          rule: editing.rule,
          rationale: editing.rationale,
          status: editing.status,
          source: editing.id ? "" : "manual",
        },
      );
      if (res.stats) {
        setStats(res.stats);
        setMemoryStats(res.stats);
      }
      setEditing(null);
      notice(editing.id ? "已更新审查记忆" : "已添加审查记忆并立即生效");
      await load();
    } catch (e) {
      fail(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function quickStatus(m: MemoryItem, nextStatus: "active" | "archived") {
    fail("");
    try {
      const res = await api<{ stats: MemoryStats }>("memories/save", {
        ...m,
        status: nextStatus,
      });
      if (res.stats) {
        setStats(res.stats);
        setMemoryStats(res.stats);
      }
      notice(nextStatus === "active" ? "记忆已批准生效" : "记忆已停用归档");
      await load();
    } catch (e) {
      fail(errorText(e));
    }
  }

  async function removeItem(id: string) {
    fail("");
    try {
      const res = await api<{ stats: MemoryStats }>("memories/delete", { id });
      if (res.stats) {
        setStats(res.stats);
        setMemoryStats(res.stats);
      }
      notice("已删除审查记忆");
      await load();
    } catch (e) {
      fail(errorText(e));
    }
  }

  async function openExport() {
    fail("");
    setCopied(false);
    try {
      const q = projectFilter !== "all" ? "?project=" + projectFilter : "";
      const res = await api<{ markdown: string }>("memories/export" + q);
      setExportMd(res.markdown || "");
    } catch (e) {
      fail(errorText(e));
    }
  }

  const projectItems = [
    "全部项目",
    ...projects.map((p) => (hosts[p.instance]?.name ? hosts[p.instance].name + " / " : "") + p.name),
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card size="sm">
          <CardHeader className="pb-1">
            <CardDescription>已生效记忆</CardDescription>
            <div className="text-3xl font-semibold font-mono tabular-nums pt-1">
              {stats.active}
            </div>
          </CardHeader>
          <CardContent>
            <p className={MUTED}>
              误报例外 {stats.ignoreCount} · 架构红线 {stats.archRuleCount}
            </p>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader className="pb-1">
            <CardDescription>待审核记忆</CardDescription>
            <div className="text-3xl font-semibold font-mono tabular-nums pt-1 text-amber-700">
              {stats.pending}
            </div>
          </CardHeader>
          <CardContent>
            <p className={MUTED}>来自 MR 评论 /ignore 与 /remember</p>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader className="pb-1">
            <CardDescription>累计审查命中</CardDescription>
            <div className="text-3xl font-semibold font-mono tabular-nums pt-1">
              {stats.totalHits}
            </div>
          </CardHeader>
          <CardContent>
            <p className={MUTED}>按变更文件路径自动注入审查上下文</p>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader className="pb-1">
            <CardDescription>已归档</CardDescription>
            <div className="text-3xl font-semibold font-mono tabular-nums pt-1 text-muted-foreground">
              {stats.archived}
            </div>
          </CardHeader>
          <CardContent>
            <p className={MUTED}>停用后保留审计记录，随时可恢复</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={statusTab} onValueChange={setStatusTab}>
            <TabsList>
              <TabsTrigger value="all">全部 ({stats.total})</TabsTrigger>
              <TabsTrigger value="pending">
                待审核 {stats.pending > 0 ? `(${stats.pending})` : ""}
              </TabsTrigger>
              <TabsTrigger value="active">已生效 ({stats.active})</TabsTrigger>
              <TabsTrigger value="archived">已归档 ({stats.archived})</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="w-52">
            <Choice
              label="按项目筛选"
              items={projectItems}
              value={projectFilter === "all" ? 0 : Number(projectFilter) + 1}
              change={(v) => setProjectFilter(Number(v) === 0 ? "all" : String(Number(v) - 1))}
            />
          </div>
          <Input
            className="w-56"
            placeholder="搜索规则、路径或提交人"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={openExport}>
            <Download className="size-4" />
            导出 AGENTS.md
          </Button>
          <Button onClick={openNew}>
            <Plus className="size-4" />
            新建记忆
          </Button>
        </div>
      </div>

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="px-4 bg-muted/45">作用域 / 路径</TableHead>
              <TableHead className="px-4 bg-muted/45">类型与规则</TableHead>
              <TableHead className="px-4 bg-muted/45">来源</TableHead>
              <TableHead className="px-4 bg-muted/45">状态 / 命中</TableHead>
              <TableHead className="px-4 bg-muted/45 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  加载中…
                </TableCell>
              </TableRow>
            ) : !filtered.length ? (
              <TableRow>
                <TableCell colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  暂无符合条件的审查记忆。可在右上角手动新建，或在 GitLab MR 评论回复{" "}
                  <code>/ignore &lt;id&gt; 原因</code> 或 <code>/remember [路径] 规则</code>。
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="px-4 py-3 align-top">
                    <div className="font-medium text-sm">{m.projectName || "全局"}</div>
                    <code className="text-xs text-muted-foreground">{m.pathPattern}</code>
                  </TableCell>
                  <TableCell className="px-4 py-3 align-top max-w-md">
                    <div className="flex items-center gap-2 mb-1">
                      <Badge
                        variant="outline"
                        className={
                          m.kind === "arch_rule"
                            ? "border-blue-200 bg-blue-50 text-blue-800"
                            : "border-emerald-200 bg-emerald-50 text-emerald-800"
                        }
                      >
                        {m.kind === "arch_rule" ? "架构红线" : "误报例外"}
                      </Badge>
                      <span className="text-[11px] font-mono text-muted-foreground">{m.id}</span>
                    </div>
                    <p className="text-sm leading-relaxed whitespace-normal">{m.rule}</p>
                    {m.rationale && (
                      <p className={`${MUTED} mt-1 whitespace-normal`}>原因：{m.rationale}</p>
                    )}
                  </TableCell>
                  <TableCell className="px-4 py-3 align-top text-xs text-muted-foreground">
                    <div>
                      {m.source === "mr_comment"
                        ? `MR !${m.sourceMrIid}${m.sourceFindingId ? ` (${m.sourceFindingId})` : ""}`
                        : "Studio 手动录入"}
                    </div>
                    {m.createdBy && <div>提交人：{m.createdBy}</div>}
                    <div>{formatDateTime(m.updatedAt)}</div>
                  </TableCell>
                  <TableCell className="px-4 py-3 align-top">
                    <Badge
                      variant="secondary"
                      className={
                        m.status === "pending"
                          ? "bg-amber-100 text-amber-900"
                          : m.status === "active"
                            ? "bg-emerald-100 text-emerald-900"
                            : ""
                      }
                    >
                      {m.status === "pending"
                        ? "待审核"
                        : m.status === "active"
                          ? "已生效"
                          : "已归档"}
                    </Badge>
                    <div className={`${MUTED} mt-1`}>命中 {m.hitCount} 次</div>
                  </TableCell>
                  <TableCell className="px-4 py-3 align-top text-right">
                    <div className="flex items-center justify-end gap-1 flex-wrap">
                      {m.status === "pending" && (
                        <Button
                          size="sm"
                          variant="default"
                          onClick={() => quickStatus(m, "active")}
                        >
                          <Check className="size-3.5" />
                          批准生效
                        </Button>
                      )}
                      {m.status === "active" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => quickStatus(m, "archived")}
                        >
                          <Archive className="size-3.5" />
                          停用
                        </Button>
                      )}
                      {m.status === "archived" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => quickStatus(m, "active")}
                        >
                          <RotateCcw className="size-3.5" />
                          恢复
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => openEdit(m)}>
                        <Pencil className="size-3.5" />
                        编辑
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="sm" variant="ghost" className="text-destructive">
                            <Trash2 className="size-3.5" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>删除审查记忆</AlertDialogTitle>
                            <AlertDialogDescription>
                              确认永久删除记忆 {m.id}？删除后无法恢复。
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>取消</AlertDialogCancel>
                            <AlertDialogAction onClick={() => removeItem(m.id)}>
                              删除
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      {editing && (
        <Sheet open onOpenChange={(v) => !v && setEditing(null)}>
          <SheetContent className="w-full sm:max-w-lg gap-0">
            <SheetHeader className="p-6 border-b">
              <SheetTitle>{editing.id ? "编辑审查记忆" : "新建审查记忆"}</SheetTitle>
              <SheetDescription>
                管理员手动新建的记忆默认立即生效，按路径 Glob 自动注入后续审查。
              </SheetDescription>
            </SheetHeader>
            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              <Field name="作用域">
                <Choice
                  label="作用域"
                  items={["指定项目", "全局（所有项目）"]}
                  value={editing.scope === "global" ? 1 : 0}
                  change={(v) =>
                    setEditing({
                      ...editing,
                      scope: Number(v) === 1 ? "global" : "project",
                    })
                  }
                />
              </Field>
              {editing.scope === "project" && projects.length > 0 && (
                <Field name="所属项目">
                  <Choice
                    label="所属项目"
                    items={projects.map((p) => p.name)}
                    value={editing.projectIndex}
                    change={(v) => setEditing({ ...editing, projectIndex: Number(v) })}
                  />
                </Field>
              )}
              <Field name="类型">
                <Choice
                  label="记忆类型"
                  items={["误报例外（忽略无需报错的场景）", "架构红线（必须严格检查的约定）"]}
                  value={editing.kind === "arch_rule" ? 1 : 0}
                  change={(v) =>
                    setEditing({
                      ...editing,
                      kind: Number(v) === 1 ? "arch_rule" : "suppress",
                    })
                  }
                />
              </Field>
              <Field name="适用路径（Glob）">
                <Input
                  placeholder="例如 internal/order/** 或 *（全部文件）"
                  value={editing.pathPattern}
                  onChange={(e) => setEditing({ ...editing, pathPattern: e.target.value })}
                />
              </Field>
              <Field name="规则正文">
                <textarea
                  className="flex min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  placeholder="例如：上游 API 网关已完成鉴权与签名校验，internal/rpc 下接口无需重复鉴权"
                  value={editing.rule}
                  onChange={(e) => setEditing({ ...editing, rule: e.target.value })}
                />
              </Field>
              <Field name="原因说明（可选）">
                <Input
                  placeholder="例如：网关统一收敛鉴权逻辑"
                  value={editing.rationale}
                  onChange={(e) => setEditing({ ...editing, rationale: e.target.value })}
                />
              </Field>
              {editing.id && (
                <Field name="状态">
                  <Choice
                    label="状态"
                    items={["已生效", "待审核", "已归档"]}
                    value={
                      editing.status === "active"
                        ? 0
                        : editing.status === "pending"
                          ? 1
                          : 2
                    }
                    change={(v) =>
                      setEditing({
                        ...editing,
                        status:
                          Number(v) === 0
                            ? "active"
                            : Number(v) === 1
                              ? "pending"
                              : "archived",
                      })
                    }
                  />
                </Field>
              )}
            </div>
            <SheetFooter className="border-t flex-row justify-end p-5">
              <Button variant="outline" onClick={() => setEditing(null)}>
                取消
              </Button>
              <Button disabled={saving || !editing.rule.trim()} onClick={saveForm}>
                {saving ? "保存中…" : "保存"}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      )}

      {exportMd !== null && (
        <Sheet open onOpenChange={(v) => !v && setExportMd(null)}>
          <SheetContent className="w-full sm:max-w-xl gap-0">
            <SheetHeader className="p-6 border-b">
              <SheetTitle>导出为 AGENTS.md 片段</SheetTitle>
              <SheetDescription>
                复制后可直接合入代码仓库的 AGENTS.md，让本地 SOTA Coding Agent 从源头遵循团队约定。
              </SheetDescription>
            </SheetHeader>
            <div className="p-6 overflow-y-auto flex-1">
              <pre className="rounded-lg border bg-muted/40 p-4 text-xs whitespace-pre-wrap break-words font-mono">
                {exportMd}
              </pre>
            </div>
            <SheetFooter className="border-t flex-row justify-end p-5">
              <Button variant="outline" onClick={() => setExportMd(null)}>
                关闭
              </Button>
              <Button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(exportMd);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  } catch {
                    fail("复制失败，请手动选择文本复制");
                  }
                }}
              >
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                {copied ? "已复制" : "一键复制"}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
