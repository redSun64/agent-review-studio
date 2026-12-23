import {
  GitPullRequest,
  Gitlab,
  Plus,
  Check,
  ChevronRight,
  ShieldCheck,
  Upload,
} from "lucide-react";
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarInset,
  SidebarTrigger,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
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
import { Dashboard } from "@/Dashboard";
import { MemoriesPage } from "@/pages/MemoriesPage";
import { Progress } from "@/Progress";
import logo from "@/pi.svg";
import { Choice, Field, MUTED, CARD_GRID, NAV_ITEMS, NAV_GROUPS } from "@/lib/ui";
import {
  KIND_DASHBOARD,
  KIND_DETAIL,
  KIND_HOST,
  KIND_MEMORY,
  KIND_POLICY,
  KIND_PROJECT,
  KIND_PROVIDER,
  KIND_RUN,
  KIND_SKILL,
  PAGE_DESCRIPTIONS,
  PAGE_TITLES,
} from "@/lib/constants";
import { formatDateTime } from "@/lib/format";
import { policySummary } from "@/lib/review";
import { errorText } from "@/lib/api";
import { useStudio } from "@/pages/StudioProvider";
import { EditorSheet } from "@/pages/EditorSheet";
import type {
  MonitorTask,
  MrRow,
  Project,
  QueueJob,
  ReviewRecord,
} from "@/types";

/** Live/queued review queue card for the given project rows. */
function ReviewQueue({ rows }: { rows: readonly Project[] }) {
  const {
    jobs,
    projects,
    monitor,
    stopTask,
    openDraft,
    maxConcurrentJobs,
    saveSettings,
    busy,
  } = useStudio();
  const active = jobs.filter(
    (j) => j.project >= 0 && j.project < projects.length && rows.includes(projects[j.project]),
  );
  const concurrencyOptions = Array.from(
    new Set([1, 2, 3, 4, 5, 8, 10, maxConcurrentJobs]),
  ).sort((a, b) => a - b);
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <CardTitle className="flex items-center gap-2">
            <GitPullRequest className="size-4 text-emerald-700" />
            MR 审查队列 <Badge variant="secondary">{active.length}</Badge>
          </CardTitle>
          <div className="flex items-center gap-2">
            <span className={MUTED}>全局并发</span>
            <Select
              value={String(maxConcurrentJobs)}
              disabled={busy}
              onValueChange={(v) => saveSettings({ maxConcurrentJobs: Number(v) })}
            >
              <SelectTrigger size="sm" className="w-32 text-xs" aria-label="全局并发">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {concurrencyOptions.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n === 1 ? "1 · 全局排队" : `${n} 并发`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {!active.length ? (
          <p className={MUTED}>当前没有运行或排队的审查任务</p>
        ) : (
          active.map((j, idx) => {
            const project = projects[j.project];
            return (
              <div
                key={j.id + idx}
                className="flex gap-3 items-center flex-wrap border-t py-2.5 last:pb-0"
              >
                <div className="flex-1 min-w-44">
                  <div className="font-medium">
                    {project.name} <code className="text-emerald-800">!{j.mr}</code>{" "}
                    {j.title}
                  </div>
                  <p className={MUTED}>
                    {j.source} · {j.rule.name} · {j.rule.model}
                  </p>
                </div>
                <Badge variant="secondary" className="text-emerald-800 bg-emerald-50">
                  {j.stage}
                </Badge>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    monitor({
                      ...j,
                      name: project.name,
                      rule: j.rule.name,
                      model: j.rule.model,
                    })
                  }
                >
                  查看进度
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => stopTask(j.id)}
                >
                  停止
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    openDraft(KIND_RUN, -1, {
                      project: j.project,
                      iid: String(j.mr),
                      mergedTest: Boolean(j.test),
                      policy: project.policy,
                    })
                  }
                >
                  换策略审查
                </Button>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

/** Latest review status button for one project row. */
function ProjectStatus({ project }: { project: Project }) {
  const { reviews, monitor, editDraft, states } = useStudio();
  const r = reviews.find(
    (x) => x.projectId === project.id && (x.instance ?? 0) === project.instance,
  );
  if (!r) return <span className={MUTED}>暂无记录</span>;
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() =>
        ["queued", "running"].includes(r.status)
          ? monitor({
              id: r.id,
              name: r.projectName ?? "",
              mr: r.mrIid ?? 0,
              test: r.mergedTest,
              rule: r.policyName ?? "",
              model: r.model ?? "",
            })
          : editDraft({ kind: KIND_DETAIL, index: -1, data: r })
      }
    >
      {r.mergedTest && <Badge variant="outline">已合并</Badge>}
      <code>!{r.mrIid}</code>
      <Badge variant="secondary">
        {r.status === "success" ? r.conclusion : states[r.status] || r.status}
      </Badge>
    </Button>
  );
}

function ProjectTable({
  rows,
  compact = false,
}: {
  rows: Project[];
  compact?: boolean;
}) {
  const { projects, hosts, rules, busy, persist, openDraft } = useStudio();
  const columns = compact
    ? ["项目", "策略", ""]
    : ["项目 / GitLab 实例", "审查策略", "触发方式", "最近审查", "启用", ""];
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((x) => (
              <TableHead className="px-4 bg-muted/45" key={x}>
                {x}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((p) => (
            <TableRow key={p.instance + p.name}>
              <TableCell className="px-4 py-4">
                <div className="font-medium">{p.name}</div>
                {!compact && <div className={MUTED}>{hosts[p.instance]?.name}</div>}
              </TableCell>
              <TableCell className="px-4">
                <Button
                  size="sm"
                  variant="link"
                  className="px-0"
                  onClick={() => openDraft(KIND_POLICY, p.policy)}
                >
                  {rules[p.policy]?.name}
                </Button>
              </TableCell>
              {!compact && (
                <>
                  <TableCell className="px-4">
                    <div>{p.trigger}</div>
                    {p.trigger !== "GitLab CI" && (
                      <code className="block text-[10px] text-muted-foreground">
                        /webhook?instance={p.instance}
                        {p.hasSecret ? " · 项目密钥" : " · 实例密钥"}
                      </code>
                    )}
                  </TableCell>
                  <TableCell>
                    <ProjectStatus project={p} />
                  </TableCell>
                  <TableCell className="px-4">
                    <Switch
                      aria-label={p.name}
                      checked={p.on}
                      disabled={busy}
                      onCheckedChange={(on) =>
                        persist(KIND_PROJECT, projects.indexOf(p), { ...p, on })
                      }
                    />
                  </TableCell>
                </>
              )}
              <TableCell className="pr-4 text-right">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openDraft(KIND_PROJECT, projects.indexOf(p))}
                >
                  配置
                </Button>
              </TableCell>
            </TableRow>
          ))}
          {!rows.length && (
            <TableRow>
              <TableCell colSpan={compact ? 3 : 6} className="text-center py-10">
                暂无匹配项目
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Card>
  );
}

function ProjectsPage() {
  const { hosts, visibleProjects, query, search, instanceFilter, limit } = useStudio();
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Input
          className="max-w-sm"
          placeholder="搜索项目路径"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className="w-48">
          <Choice
            label="实例筛选"
            items={["全部 GitLab 实例", ...hosts.map((h) => h.name)]}
            value={instanceFilter}
            change={limit}
          />
        </div>
      </div>
      <ReviewQueue rows={visibleProjects} />
      <ProjectTable rows={visibleProjects} />
    </>
  );
}

function MergeRequestsPage() {
  const {
    projects,
    hosts,
    reviews,
    mrRows,
    mrLoading,
    mrProject,
    setMrProject,
    mrState,
    setMrState,
    mrSearch,
    setMrSearch,
    monitor,
    stopTask,
    editDraft,
    openDraft,
    states,
  } = useStudio();

  if (!projects.length) {
    return <p>接入项目后即可在这里查看未合并和已合并的 MR。</p>;
  }
  const currentProject = mrProject >= 0 && mrProject < projects.length ? mrProject : -1;

  return (
    <>
      <ReviewQueue rows={projects} />
      <div className="flex flex-wrap gap-3 items-end">
        <div className="min-w-56 flex-1 max-w-md">
          <Field name="搜索 MR 标题">
            <Input
              value={mrSearch}
              onChange={(e) => setMrSearch(e.target.value)}
              placeholder="按标题搜索"
            />
          </Field>
        </div>
        <div className="w-full sm:w-80 min-w-0">
          <Field name="项目">
            <Choice
              label="项目"
              value={currentProject + 1}
              items={[
                "全部已接入项目",
                ...projects.map((p) => hosts[p.instance].name + " / " + p.name),
              ]}
              change={(v) => setMrProject(Number(v) - 1)}
            />
          </Field>
        </div>
        <Tabs value={mrState} onValueChange={setMrState}>
          <TabsList>
            <TabsTrigger value="opened">未合并</TabsTrigger>
            <TabsTrigger value="merged">已合并</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              {["项目 / MR", "最近审查", ""].map((x) => (
                <TableHead className="px-4 bg-muted/45" key={x}>
                  {x}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {mrLoading ? (
              <TableRow>
                <TableCell colSpan={3} className="text-center py-10">
                  正在获取 MR…
                </TableCell>
              </TableRow>
            ) : mrRows.length ? (
              mrRows.map((x: MrRow) => {
                const project = projects[x.project];
                const latest = reviews.find(
                  (r) =>
                    (r.instance ?? 0) === project.instance &&
                    r.projectId === x.projectId &&
                    r.mrIid === x.iid,
                );
                const active = latest && ["queued", "running"].includes(latest.status);
                return (
                  <TableRow key={x.projectId + ":" + x.iid}>
                    <TableCell className="px-4 py-3">
                      <div className="font-medium flex items-center gap-2 flex-wrap">
                        <span>{x.projectName}</span>
                        <code className="text-emerald-800">!{x.iid}</code>
                        {x.draft && <Badge variant="outline">草稿</Badge>}
                        <Badge variant="secondary">
                          {x.state === "merged" ? "已合并" : "未合并"}
                        </Badge>
                      </div>
                      <div className="mt-1">{x.title}</div>
                      <div className={MUTED}>
                        {x.author && x.author + " · "}
                        {x.sourceBranch}
                        {x.targetBranch ? " → " + x.targetBranch : ""}
                        {x.state === "merged" && x.mergedAt
                          ? " · " + formatDateTime(x.mergedAt) + " 合并"
                          : x.updatedAt
                            ? " · 更新 " + formatDateTime(x.updatedAt)
                            : ""}
                      </div>
                    </TableCell>
                    <TableCell className="px-4">
                      {latest ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="px-0 h-auto"
                          onClick={() =>
                            active
                              ? monitor({
                                  id: latest.id,
                                  name: latest.projectName ?? "",
                                  mr: latest.mrIid ?? 0,
                                  test: latest.mergedTest,
                                  rule: latest.policyName ?? "",
                                  model: latest.model ?? "",
                                })
                              : editDraft({ kind: KIND_DETAIL, index: -1, data: latest })
                          }
                        >
                          <Badge variant="secondary">
                            {latest.status === "success"
                              ? latest.conclusion
                              : states[latest.status] || latest.status}
                          </Badge>
                        </Button>
                      ) : (
                        <span className={MUTED}>暂无审查</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-4 text-right whitespace-nowrap">
                      {active && latest ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              monitor({
                                id: latest.id,
                                name: latest.projectName ?? "",
                                mr: latest.mrIid ?? 0,
                                test: latest.mergedTest,
                                rule: latest.policyName ?? "",
                                model: latest.model ?? "",
                              })
                            }
                          >
                            查看进度
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            onClick={() => stopTask(latest.id)}
                          >
                            停止
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            openDraft(KIND_RUN, -1, {
                              project: x.project,
                              iid: String(x.iid),
                              mergedTest: x.state === "merged",
                              policy: latest?.policy ?? project.policy,
                              mrTitle: x.title,
                              mrState: x.state,
                            })
                          }
                        >
                          {latest ? "重跑" : "审查"}
                        </Button>
                      )}
                      {x.url && /^https?:/.test(x.url) && (
                        <Button size="sm" variant="ghost" asChild>
                          <a href={x.url} target="_blank" rel="noreferrer">
                            GitLab
                          </a>
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            ) : (
              <TableRow>
                <TableCell colSpan={3} className="text-center py-10">
                  没有匹配的{mrState === "merged" ? "已合并" : "未合并"} MR
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}

function HostsPage() {
  const { hosts, projects, selected, pick, openDraft, hostProjects } = useStudio();
  if (!hosts.length) return <p>连接 GitLab 后即可选择多个项目。</p>;
  const host = hosts[selected] ?? hosts[0];
  return (
    <div className="grid gap-5 lg:grid-cols-[235px_1fr] 3xl:grid-cols-[280px_1fr]">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>已连接 · {hosts.length}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2">
          {hosts.map((h, i) => (
            <Button
              key={i}
              className="justify-start"
              variant={selected === i ? "secondary" : "ghost"}
              onClick={() => pick(i)}
            >
              <Gitlab className="text-orange-600" />
              {h.name}
              <Badge variant="outline" className="ml-auto">
                {projects.filter((p) => p.instance === i).length}
              </Badge>
            </Button>
          ))}
        </CardContent>
      </Card>
      <div className="grid gap-4 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="mr-auto">
            <h2 className="font-semibold">{host.name}</h2>
            <div className={MUTED}>{host.url}</div>
          </div>
          <Button variant="outline" onClick={() => openDraft(KIND_HOST, selected)}>
            连接设置
          </Button>
          <Button onClick={() => openDraft(KIND_PROJECT)}>
            <Plus />
            接入项目
          </Button>
        </div>
        <ReviewQueue rows={hostProjects} />
        <ProjectTable rows={hostProjects} compact />
      </div>
    </div>
  );
}

function RecordsPage() {
  const { projects, reviews, monitor, editDraft, states } = useStudio();
  const open = (r: ReviewRecord) => {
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
      editDraft({ kind: KIND_DETAIL, index: -1, data: r });
    }
  };
  return (
    <>
      <ReviewQueue rows={projects} />
      <Card>
        <CardContent>
          {!reviews.length && "暂无审查记录"}
          {reviews.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between gap-3 py-3 border-b last:border-b-0"
            >
              <div>
                {r.projectName} · {r.mrTitle}
                <p className={MUTED}>
                  {r.policyName} · {r.commitSha?.slice(0, 8)} ·{" "}
                  {formatDateTime(r.createdAt)}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => open(r)}>
                {r.mergedTest && <Badge variant="outline">已合并</Badge>}
                <code>!{r.mrIid}</code>
                <Badge variant="secondary">
                  {r.status === "success" ? r.conclusion : states[r.status] || r.status}
                </Badge>
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </>
  );
}

/** Card grid for policies (1), skill packs (3) and providers (4). */
function CatalogPage({ page }: { page: number }) {
  const {
    projects,
    rules,
    packs,
    providers,
    busy,
    openDraft,
    removeProvider,
  } = useStudio();
  if (page === KIND_PROVIDER) {
    return (
      <div className={CARD_GRID}>
        {providers.map((provider, i) => (
          <ProviderCard
            key={i}
            index={i}
            provider={provider}
            used={rules.filter((r) => r.provider === provider.name)}
            busy={busy}
            openDraft={openDraft}
            removeProvider={removeProvider}
          />
        ))}
      </div>
    );
  }
  const items = page === KIND_POLICY ? rules : packs;
  const Icon = NAV_ITEMS[page][1];

  return (
    <div className={CARD_GRID}>
      {items.map((item, i) => {
        const used =
          page === KIND_POLICY
            ? projects.filter((p) => p.policy === i)
            : rules.filter((r) => r.skills.includes(i));
        const title = item.title || item.name;
        return (
          <Card key={i}>
            <CardHeader>
              <CardDescription className="flex items-center gap-2">
                <Icon className="size-4" />
                {page === KIND_POLICY
                  ? policySummary(item as (typeof rules)[number])
                  : "v" + (item as { version: string }).version}
              </CardDescription>
              <CardTitle className="text-lg">{title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 flex-1">
              {page === KIND_POLICY ? (
                <PolicyCardBody policy={item as (typeof rules)[number]} packs={packs} />
              ) : (
                <SkillCardBody pack={item as (typeof packs)[number]} />
              )}
            </CardContent>
            <CardFooter className="gap-2 flex-wrap">
              <span className={`${MUTED} mr-auto`}>
                {used.length} 个{page === KIND_POLICY ? "项目" : "策略"}使用
              </span>
              <Button variant="outline" size="sm" onClick={() => openDraft(page, i)}>
                {page === KIND_SKILL ? "查看包" : "配置"}
                <ChevronRight />
              </Button>
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}

function PolicyCardBody({
  policy,
  packs,
}: {
  policy: { provider: string; model: string; skills: number[] };
  packs: { name: string; title?: string }[];
}) {
  return (
    <>
      <p className={MUTED}>{policy.provider}</p>
      <code>{policy.model}</code>
      <Separator />
      <div className="flex gap-1 flex-wrap">
        {policy.skills.map((id) => (
          <Badge key={id} variant="secondary">
            {packs[id]?.title || packs[id]?.name}
          </Badge>
        ))}
      </div>
    </>
  );
}

function SkillCardBody({
  pack,
}: {
  pack: { name: string; info?: string };
}) {
  return (
    <>
      <code>{pack.name}</code>
      <p className={MUTED}>{pack.info}</p>
    </>
  );
}

function ProviderCard({
  index,
  provider,
  used,
  busy,
  openDraft,
  removeProvider,
}: {
  index: number;
  provider: { name: string; api: string; models: string[] };
  used: { name: string }[];
  busy: boolean;
  openDraft: (kind: number, index?: number) => void;
  removeProvider: (index: number, name: string) => Promise<void>;
}) {
  const Icon = NAV_ITEMS[KIND_PROVIDER][1];
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center gap-2">
          <Icon className="size-4" />
          {provider.api}
        </CardDescription>
        <CardTitle className="text-lg">{provider.name}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 flex-1">
        {provider.models.slice(0, 6).map((x) => (
          <Badge key={x} variant="secondary" className="mr-1 mb-1 font-mono">
            {x}
          </Badge>
        ))}
        {provider.models.length > 6 && (
          <Badge variant="outline">+{provider.models.length - 6}</Badge>
        )}
      </CardContent>
      <CardFooter className="gap-2 flex-wrap">
        <span className={`${MUTED} mr-auto`}>{used.length} 个策略使用</span>
        <Button variant="outline" size="sm" onClick={() => openDraft(KIND_PROVIDER, index)}>
          配置
          <ChevronRight />
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" className="text-destructive" size="sm" disabled={busy}>
              删除
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {used.length ? "该 Provider 仍在使用" : "删除 " + provider.name + "？"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {used.length
                  ? "请先为以下策略更换 Provider：" + used.map((x) => x.name).join("、")
                  : "将移除此 Provider 和已选模型。历史审查记录会保留。"}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              {!used.length && (
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => removeProvider(index, provider.name)}
                >
                  确认删除
                </AlertDialogAction>
              )}
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardFooter>
    </Card>
  );
}

function DashboardView() {
  const {
    reviews,
    memoryStats,
    dashMerged,
    dashLoading,
    dashRange,
    monitor,
    editDraft,
    states,
    projects,
  } = useStudio();
  return (
    <>
      {reviews.some((r) => ["queued", "running"].includes(r.status)) && (
        <ReviewQueue rows={projects} />
      )}
      <Dashboard
        reviews={reviews}
        memoryStats={memoryStats}
        merged={dashMerged}
        loading={dashLoading}
        monitor={(task: MonitorTask | null) => monitor(task)}
        states={states}
        range={dashRange}
        onOpenRecord={(r) => editDraft({ kind: KIND_DETAIL, index: -1, data: r })}
      />
    </>
  );
}

function PageBody() {
  const { page } = useStudio();
  if (page === KIND_DASHBOARD) return <DashboardView />;
  if (page === KIND_PROJECT) return <ProjectsPage />;
  if (page === KIND_RUN) return <MergeRequestsPage />;
  if (page === KIND_HOST) return <HostsPage />;
  if (page === KIND_DETAIL) return <RecordsPage />;
  if (page === KIND_MEMORY) return <MemoriesPage />;
  return <CatalogPage page={page} />;
}

/** Sidebar + top bar shell; also hosts the editor sheet and progress overlay. */
export function StudioPage() {
  const {
    page,
    jobs,
    projects,
    memoryStats,
    monitor,
    navigate,
    openDraft,
    editDraft,
    fail,
    message,
    error,
    draft,
    watch,
    stopTask,
    logout,
    dashRange,
    setDashRange,
  } = useStudio();

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader className="h-16 border-b justify-center px-3 py-2 group-data-[collapsible=icon]:px-2">
          <div className="flex items-center gap-3 rounded-xl px-2 py-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
            <img
              alt="AgentReview Studio"
              className="size-9 shrink-0 rounded-xl shadow-sm"
              src={logo}
            />
            <div className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
              <div className="text-[15px] font-semibold tracking-tight whitespace-nowrap">
                AgentReview Studio
              </div>
              <div className="mt-0.5 text-[11px] font-normal text-muted-foreground whitespace-nowrap">
                AI 代码审查工作台
              </div>
            </div>
          </div>
        </SidebarHeader>
        <SidebarContent>
          {NAV_GROUPS.map(([title, ids]) => (
            <SidebarGroup key={title}>
              <SidebarGroupLabel>{title}</SidebarGroupLabel>
              <SidebarMenu>
                {ids.map((i) => {
                  const [name, Icon] = NAV_ITEMS[i];
                  return (
                    <SidebarMenuItem key={i}>
                      <SidebarMenuButton
                        isActive={page === i}
                        tooltip={name}
                        onClick={() => navigate(i)}
                        className="data-[active=true]:bg-emerald-50 data-[active=true]:text-emerald-900 h-9"
                      >
                        <Icon />
                        <span className="flex-1 truncate">{name}</span>
                        {i === KIND_MEMORY && memoryStats.pending > 0 && (
                          <Badge
                            variant="secondary"
                            className="ml-auto h-5 px-1.5 text-[10px] bg-amber-100 text-amber-900 group-data-[collapsible=icon]:hidden"
                          >
                            {memoryStats.pending}
                          </Badge>
                        )}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </SidebarContent>
        <SidebarFooter className="p-4 group-data-[collapsible=icon]:p-2 group-data-[collapsible=icon]:items-center">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-emerald-700" />
            <span className="flex items-center gap-2 group-data-[collapsible=icon]:hidden">
              超级管理员
              <Button
                size="sm"
                variant="ghost"
                onClick={() => logout().catch((e) => fail(errorText(e)))}
              >
                退出
              </Button>
            </span>
          </div>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="bg-muted/25">
        <div className="flex items-center justify-between gap-3 border-b bg-background px-5 h-16">
          <div className="flex items-center gap-3 min-w-0">
            <SidebarTrigger className="text-foreground border border-border/60 bg-background shadow-xs shrink-0" />
            <Separator orientation="vertical" className="max-h-4" />
            <span className={MUTED}>AgentReview Studio</span>
            <ChevronRight className="size-3" />
            <span className="truncate">{NAV_ITEMS[page][0]}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {jobs.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/70 gap-1.5"
                onClick={() => {
                  const j: QueueJob = jobs[0];
                  monitor({
                    id: j.id,
                    name: projects[j.project]?.name || "",
                    mr: j.mr,
                    test: j.test,
                    rule: j.rule.name,
                    model: j.rule.model,
                  });
                }}
              >
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {jobs.length} 个审查中
              </Button>
            )}
            {projects.length > 0 && (
              <Button
                size="sm"
                className="h-8 text-xs"
                onClick={() => openDraft(KIND_RUN, -1)}
              >
                发起 MR 审查
              </Button>
            )}
          </div>
        </div>
        <div className="w-full max-w-[1440px] 3xl:max-w-[1840px] 4xl:max-w-[2400px] mx-auto px-5 md:px-9 3xl:px-12 4xl:px-16 pt-8 pb-28 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">
                {NAV_ITEMS[page][0]}
              </h1>
              <p className="text-sm text-muted-foreground mt-2">
                {PAGE_DESCRIPTIONS[page]}
              </p>
            </div>
            {page === KIND_DASHBOARD ? (
              <Tabs value={dashRange} onValueChange={setDashRange}>
                <TabsList>
                  <TabsTrigger value="7">近 7 天</TabsTrigger>
                  <TabsTrigger value="30">近 30 天</TabsTrigger>
                  <TabsTrigger value="all">全部</TabsTrigger>
                </TabsList>
              </Tabs>
            ) : (
              ![KIND_DETAIL, KIND_RUN, KIND_MEMORY].includes(page) && (
                <Button onClick={() => openDraft(page)}>
                  {page === KIND_SKILL ? <Upload /> : <Plus />}
                  {PAGE_TITLES[page]}
                </Button>
              )
            )}
          </div>
          {message && (
            <Badge variant="secondary">
              <Check />
              {message}
            </Badge>
          )}
          {!draft && error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
          <PageBody />
        </div>
      </SidebarInset>
      <EditorSheet />
      {watch && (
        <Progress
          key={watch.id}
          task={watch}
          stop={() => stopTask(watch.id)}
          close={() => monitor(null)}
          inspect={(r) => {
            monitor(null);
            editDraft({ kind: KIND_DETAIL, index: -1, data: r as ReviewRecord });
          }}
        />
      )}
    </SidebarProvider>
  );
}
