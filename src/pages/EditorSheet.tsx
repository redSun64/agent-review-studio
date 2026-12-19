import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ModelPicker } from "@/components/ModelPicker";
import { Choice, Field, MUTED, NAV_ITEMS } from "@/lib/ui";
import { PAGE_DESCRIPTIONS, PAGE_TITLES } from "@/lib/constants";
import { isDraftBlocked, isReadonly, parseMrIid } from "@/lib/draft";
import {
  DEFAULT_GRADING,
  GRADING_HIGH_OPTIONS,
  GRADING_MEDIUM_OPTIONS,
  policySummary,
  policyThinking,
  policyTurns,
} from "@/lib/review";
import { errorText } from "@/lib/api";
import { useStudio } from "@/pages/StudioProvider";
import type { DraftData, GradingConfig } from "@/types";

/**
 * Editor sheet for every studio entity (project, policy, skill, provider,
 * host, run and read-only review detail). Driven entirely by context state.
 */
export function EditorSheet() {
  const {
    draft,
    closeDraft,
    editDraft,
    updateField,
    saveDraft,
    busy,
    error,
    fail,
    wait,
    testMsg,
    testResult,
    projects,
    rules,
    packs,
    providers,
    hosts,
    repos,
    repoQuery,
    findRepo,
    duplicate,
    states,
    api,
  } = useStudio();

  if (!draft) return null;

  const active = draft;
  const { kind, data: d } = draft;
  const isNew = draft.index < 0;
  const readonly = isReadonly(kind, draft);
  const blocked = isDraftBlocked(kind, draft, duplicate, providers, rules);

  const input = (key: keyof DraftData, name: ReactNode, placeholder = "") => (
    <Field name={name}>
      <Input
        placeholder={placeholder}
        value={String(d[key] ?? "")}
        onChange={(e) => updateField(key, e.target.value)}
      />
    </Field>
  );

  const select = (
    key: keyof DraftData,
    name: ReactNode,
    items: readonly string[],
    numeric = false,
  ) => {
    const current = String(d[key] ?? "");
    return (
      <Field name={name}>
        <Choice
          label={String(name)}
          items={items}
          value={numeric ? Number(d[key] ?? 0) : items.indexOf(current)}
          change={(v) => updateField(key, numeric ? Number(v) : items[Number(v)])}
        />
      </Field>
    );
  };

  const check = (
    key: "repos" | "skills",
    value: string | number,
    label: string,
  ) => {
    const list = (d[key] ?? []) as (string | number)[];
    return (
      <Label key={String(value)} className="py-2">
        <Checkbox
          checked={list.includes(value)}
          onCheckedChange={(on) =>
            updateField(key, on ? [...list, value] : list.filter((x) => x !== value))
          }
        />
        {label}
      </Label>
    );
  };

  function renderFields() {
    if (kind === 6) {
      const project = projects[d.project ?? 0];
      const rule = rules[d.policy ?? 0];
      return (
        <>
          <Field name="项目">
            <Choice
              label="选择项目"
              value={d.project ?? 0}
              items={projects.map((p) => hosts[p.instance].name + " / " + p.name)}
              change={(v) =>
                editDraft({
                  ...active,
                  data: {
                    ...d,
                    project: Number(v),
                    iid: "",
                    policy: projects[Number(v)].policy,
                    mergedTest: false,
                    mrTitle: "",
                    mrState: "",
                  },
                })
              }
            />
          </Field>
          {d.mrTitle && (
            <div className="rounded-lg border bg-muted/40 p-3 text-sm">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="secondary">{d.mergedTest ? "已合并" : "未合并"}</Badge>
                <code>!{d.iid}</code>
              </div>
              <p className="mt-1">{d.mrTitle}</p>
            </div>
          )}
          {input("iid", "MR 编号", "例如 !145 或 145")}
          {(d.iid ?? "").trim() !== "" && !parseMrIid(d.iid) && (
            <p className="text-destructive text-xs">请输入正整数，可带 ! 前缀</p>
          )}
          {select("policy", "本次审查策略", rules.map((r) => r.name), true)}
          {project && (
            <p className={MUTED}>项目默认策略 · {rules[project.policy]?.name}</p>
          )}
          {rule && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>{policySummary(rule)}</CardTitle>
                <CardDescription>
                  {rule.provider} / {rule.model}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex gap-1 flex-wrap">
                {rule.skills.map((i) => (
                  <Badge key={i} variant="secondary">
                    {packs[i]?.name} @{packs[i]?.version}
                  </Badge>
                ))}
              </CardContent>
            </Card>
          )}
          {duplicate && (
            <p className="text-sm text-amber-700">
              该 MR 正在使用此策略审查，请选择其他策略。
            </p>
          )}
          <p className={MUTED}>
            {d.mergedTest
              ? "已合并 MR 仅保存 Studio 审查记录，不回写 GitLab 评论或复审基线。"
              : "审查当前 MR 最新提交，并按策略更新 GitLab 汇总评论。"}
          </p>
        </>
      );
    }

    if (kind === 0) {
      const host = hosts[d.instance ?? 0];
      const available = repos
        .map((r) => r.name)
        .filter((x) => x.toLowerCase().includes(repoQuery.toLowerCase()))
        .filter(
          (x) =>
            !projects.some((p) => p.instance === d.instance && p.name === x),
        );
      const rule = rules[d.policy ?? 0];
      return (
        <>
          {isNew ? (
            <>
              <Field name="GitLab 实例">
                <Choice
                  label="GitLab 实例"
                  value={d.instance ?? 0}
                  items={hosts.map((h) => h.name)}
                  change={(i) =>
                    editDraft({ ...active, data: { ...d, instance: Number(i), repos: [] } })
                  }
                />
              </Field>
              <Input
                placeholder="搜索仓库"
                value={repoQuery}
                onChange={(e) => findRepo(e.target.value)}
              />
              <Field name={"可接入项目 · 已选 " + (d.repos ?? []).length}>
                <Card size="sm">
                  <CardContent>
                    {available.map((x) => check("repos", x, x))}
                    {!available.length && (
                      <p className={MUTED}>暂无匹配的可接入仓库</p>
                    )}
                  </CardContent>
                </Card>
              </Field>
            </>
          ) : (
            host && (
              <p>
                {host.name} / {d.name}
              </p>
            )
          )}
          {select("policy", "审查策略", rules.map((r) => r.name), true)}
          {rule && (
            <Card size="sm" className="bg-muted/40">
              <CardContent className="space-y-2">
                <div>
                  {policySummary(rule)} · {rule.gate}
                </div>
                <code>
                  {rule.provider} / {rule.model}
                </code>
                <div className="flex flex-wrap gap-1">
                  {rule.skills.map((i) => (
                    <Badge variant="outline" key={i}>
                      {packs[i]?.name} @{packs[i]?.version}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
          {select("trigger", "触发方式", ["Webhook", "GitLab CI", "兼容"])}
          <p className={MUTED}>
            {d.trigger === "Webhook"
              ? "在 MR 创建和推送时接收事件，更新同一条汇总评论。"
              : d.trigger === "兼容"
                ? "同时接收 GitLab Webhook 和 CI 流水线触发。"
                : "由 MR 流水线调用，等待审查结果后执行门禁。"}
          </p>
          {d.trigger !== "GitLab CI" && (
            <Card size="sm" className="bg-muted/40">
              <CardContent className="space-y-3">
                <div>
                  <div className="text-sm font-medium">GitLab 项目 Webhook</div>
                  <p className={MUTED}>
                    在 GitLab 项目的 Settings → Webhooks 中添加以下地址，勾选 Merge request events。
                  </p>
                </div>
                <code className="block break-all">
                  {location.origin}/webhook?instance={d.instance}
                </code>
                <Field name="Webhook Secret Token">
                  <Input
                    type="password"
                    autoComplete="new-password"
                    value={d.secret || ""}
                    placeholder={
                      d.hasSecret
                        ? "已设置，留空保留"
                        : "填写 GitLab 项目 Webhook Secret Token"
                    }
                    onChange={(e) => updateField("secret", e.target.value)}
                  />
                </Field>
                <p className={MUTED}>
                  {d.hasSecret
                    ? "当前项目已设置独立 Webhook 密钥；留空保存将保留原密钥。"
                    : "请在 GitLab 项目 Settings → Webhooks 中设置相同的 Secret Token。"}
                </p>
              </CardContent>
            </Card>
          )}
          <Label>
            <Switch checked={Boolean(d.on)} onCheckedChange={(v) => updateField("on", v)} />
            启用自动审查
          </Label>
          <Separator />
          <Card size="sm" className="bg-muted/30">
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">红区扫描与策略升级（可选）</div>
                  <p className={MUTED}>
                    默认关闭。高敏或资金类项目开启后，命中高危路径或删减测试断言时自动标红并可升级强模型。
                  </p>
                </div>
                <Switch
                  checked={Boolean(d.redZone?.enabled)}
                  onCheckedChange={(on) =>
                    updateField("redZone", {
                      enabled: on,
                      paths: d.redZone?.paths?.length
                        ? d.redZone.paths
                        : ["**/migrations/**", "**/pay/**", "**/auth/**", "go.mod", "package.json", ".gitlab-ci.yml"],
                      checkTestDeletion: d.redZone?.checkTestDeletion ?? true,
                      escalatePolicy: d.redZone?.escalatePolicy ?? -1,
                    })
                  }
                />
              </div>
              {d.redZone?.enabled && (
                <>
                  <Field name="红区路径 Glob（逗号或换行分隔）">
                    <Input
                      value={(d.redZone.paths ?? []).join(", ")}
                      placeholder="**/migrations/**, **/pay/**, **/auth/**"
                      onChange={(e) =>
                        updateField("redZone", {
                          ...d.redZone,
                          paths: e.target.value
                            .split(/[,\n]/)
                            .map((x) => x.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </Field>
                  <Label>
                    <Switch
                      checked={d.redZone.checkTestDeletion !== false}
                      onCheckedChange={(v) =>
                        updateField("redZone", { ...d.redZone, checkTestDeletion: v })
                      }
                    />
                    检测测试文件断言/校验删减
                  </Label>
                  <Field name="命中红区时自动升级策略">
                    <Choice
                      label="红区升级策略"
                      items={["不升级（仅重点提醒并标红）", ...rules.map((r) => r.name)]}
                      value={(d.redZone.escalatePolicy ?? -1) >= 0 ? (d.redZone.escalatePolicy ?? -1) + 1 : 0}
                      change={(v) =>
                        updateField("redZone", {
                          ...d.redZone,
                          escalatePolicy: Number(v) === 0 ? -1 : Number(v) - 1,
                        })
                      }
                    />
                  </Field>
                </>
              )}
            </CardContent>
          </Card>
          <Card size="sm" className="bg-muted/30">
            <CardContent className="space-y-3">
              <div>
                <div className="text-sm font-medium">审查记忆直通权限（MR 评论指令）</div>
                <p className={MUTED}>
                  默认所有 MR 评论 /ignore、/remember 进入待审核；可按需配置 Maintainer 或白名单直通生效。
                </p>
              </div>
              <Field name="生效模式">
                <Choice
                  label="记忆生效模式"
                  items={["仅 Studio 管理员审核（默认）", "GitLab Maintainer/Owner 直通生效", "指定用户名白名单直通生效"]}
                  value={
                    d.memoryAutoApprove?.mode === "maintainers"
                      ? 1
                      : d.memoryAutoApprove?.mode === "whitelist"
                        ? 2
                        : 0
                  }
                  change={(v) => {
                    const mode = Number(v) === 1 ? "maintainers" : Number(v) === 2 ? "whitelist" : "off";
                    updateField("memoryAutoApprove", {
                      mode,
                      users: d.memoryAutoApprove?.users ?? [],
                    });
                  }}
                />
              </Field>
              {d.memoryAutoApprove?.mode === "whitelist" && (
                <Field name="白名单 GitLab 用户名（逗号分隔）">
                  <Input
                    value={(d.memoryAutoApprove.users ?? []).join(", ")}
                    placeholder="alice, bob"
                    onChange={(e) =>
                      updateField("memoryAutoApprove", {
                        mode: "whitelist",
                        users: e.target.value
                          .split(/[,\n]/)
                          .map((x) => x.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                </Field>
              )}
            </CardContent>
          </Card>
        </>
      );
    }

    if (kind === 1) {
      const provider = providers.find((x) => x.name === d.provider) ?? providers[0];
      const grading: GradingConfig = {
        highLevel: GRADING_HIGH_OPTIONS.some((x) => x.value === d.grading?.highLevel)
          ? d.grading!.highLevel
          : DEFAULT_GRADING.highLevel,
        mediumLevel: GRADING_MEDIUM_OPTIONS.some((x) => x.value === d.grading?.mediumLevel)
          ? d.grading!.mediumLevel
          : DEFAULT_GRADING.mediumLevel,
      };
      return (
        <>
          {input("name", "策略名称")}
          <Field name="最大探索轮数">
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={1}
                max={100}
                className="w-24"
                value={policyTurns(d)}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1));
                  updateField("maxTurns", n);
                }}
              />
              <div className="flex flex-wrap gap-1">
                {[
                  { n: 6, label: "6 轮 · 轻量" },
                  { n: 12, label: "12 轮 · 标准" },
                  { n: 20, label: "20 轮 · 深度" },
                ].map((p) => (
                  <Button
                    key={p.n}
                    type="button"
                    size="sm"
                    variant={policyTurns(d) === p.n ? "default" : "outline"}
                    onClick={() => updateField("maxTurns", p.n)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>
            <p className={MUTED}>
              统一在隔离 Git 工作区运行只读代码与 Git 工具（git_diff / git_log / git_show）；轮数越少越快，轮数越多越深入。
            </p>
          </Field>
          <Field name="思考深度">
            <Tabs value={policyThinking(d)} onValueChange={(v) => updateField("thinking", v)}>
              <TabsList>
                <TabsTrigger value="off">关闭</TabsTrigger>
                <TabsTrigger value="low">低</TabsTrigger>
                <TabsTrigger value="medium">中</TabsTrigger>
                <TabsTrigger value="high">高</TabsTrigger>
              </TabsList>
            </Tabs>
          </Field>
          <Field name="Provider">
            <Choice
              label="Provider"
              value={provider ? providers.indexOf(provider) : 0}
              items={providers.map((p) => p.name)}
              change={(i) => {
                const next = providers[Number(i)];
                editDraft({
                  ...active,
                  data: {
                    ...d,
                    provider: next.name,
                    model: next.models[0],
                  },
                });
              }}
            />
          </Field>
          {provider && select("model", "模型", provider.models)}
          <Field name="启用的 Skill 包">
            {packs.map((p, i) =>
              check("skills", i, (p.title || p.name) + " · v" + p.version),
            )}
          </Field>
          <Separator />
          <Label>
            <Switch
              checked={Boolean(d.follow)}
              onCheckedChange={(v) => updateField("follow", v)}
            />
            新提交自动复核历史问题
          </Label>
          {select("gate", "CI 门禁", ["仅报告", "阻断 P0", "阻断 P0 和 P1"])}
          <Card size="sm" className="bg-muted/30">
            <CardContent className="space-y-3">
              <div>
                <div className="text-sm font-medium">人工介入分级</div>
                <p className={MUTED}>
                  其余情况默认 🟢 常规放行；复核不完整或命中项目红区规则时始终触发 🔴 建议人工把关。
                </p>
              </div>
              <Field name="🔴 建议人工把关">
                <Choice
                  label="建议人工把关"
                  items={GRADING_HIGH_OPTIONS.map((x) => x.label)}
                  value={GRADING_HIGH_OPTIONS.findIndex((x) => x.value === grading.highLevel)}
                  change={(i) =>
                    updateField("grading", {
                      ...grading,
                      highLevel: GRADING_HIGH_OPTIONS[Number(i)].value,
                    })
                  }
                />
              </Field>
              <Field name="🟡 建议抽检">
                <Choice
                  label="建议抽检"
                  items={GRADING_MEDIUM_OPTIONS.map((x) => x.label)}
                  value={GRADING_MEDIUM_OPTIONS.findIndex((x) => x.value === grading.mediumLevel)}
                  change={(i) =>
                    updateField("grading", {
                      ...grading,
                      mediumLevel: GRADING_MEDIUM_OPTIONS[Number(i)].value,
                    })
                  }
                />
              </Field>
            </CardContent>
          </Card>
          <p className={MUTED}>
            保存将影响 {projects.filter((x) => x.policy === active.index).length}{" "}
            个关联项目。Webhook 仅发布评论。
          </p>
        </>
      );
    }

    if (kind === 2) {
      return (
        <>
          <h2>
            {d.mergedTest && <Badge variant="outline">已合并</Badge>}
            {d.incremental && <Badge variant="outline">增量复审</Badge>}
            {d.projectName} !{d.mrIid} · {d.mrTitle}
          </h2>
          <p>
            {d.policyName} · {d.model} · {states[d.status ?? ""] ?? d.status}
          </p>
          <code>{d.commitSha}</code>
          <div className="flex flex-wrap items-center gap-2">
            {d.interventionLabel && (
              <Badge variant="secondary">{d.interventionLabel}</Badge>
            )}
            {d.escalated && (
              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">
                红区已升级策略
              </Badge>
            )}
            {d.usage?.totalTokens ? (
              <Badge variant="outline" className="font-mono text-xs">
                {d.usage.totalTokens.toLocaleString()} tok
                {d.usage.estimatedCost ? ` · $${d.usage.estimatedCost.toFixed(4)}` : ""}
              </Badge>
            ) : null}
          </div>
          <p>{d.error || d.conclusion || d.stage}</p>
          {d.interventionReason && (
            <p className={MUTED}>判定依据：{d.interventionReason}</p>
          )}
          {(Boolean(d.archSummary?.length) || Boolean(d.redZoneHits?.length)) && (
            <Card size="sm" className="bg-muted/35">
              <CardHeader className="pb-1">
                <CardTitle className="text-sm">架构与变更地图</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-xs">
                {d.archSummary?.map((item, idx) => (
                  <p key={idx}>• {item}</p>
                ))}
                {d.redZoneHits?.map((hit, idx) => (
                  <p key={"rz" + idx} className="text-amber-800">
                    ⚠️ {hit}
                  </p>
                ))}
              </CardContent>
            </Card>
          )}
          {d.specSkipped && <p>无需求依据，已跳过 Spec</p>}
          {d.findings?.map((f) => (
            <Card key={f.id}>
              <CardHeader>
                <CardTitle>
                  {f.priority} ·{" "}
                  {f.category ||
                    (f.axis === "spec"
                      ? "需求一致性"
                      : f.axis === "standards"
                        ? "代码规范"
                        : "审查发现")}{" "}
                  · {f.location}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {f.problem}
                <p className={MUTED}>{f.fix}</p>
              </CardContent>
            </Card>
          ))}
          {d.resolved?.map((f) => (
            <p key={f.id}>✓ 已解决 · {f.problem}</p>
          ))}
          {d.url && /^https?:/.test(d.url) && (
            <Button variant="outline" asChild>
              <a href={d.url} target="_blank" rel="noreferrer">
                打开 GitLab MR
              </a>
            </Button>
          )}
        </>
      );
    }

    if (kind === 3) {
      return isNew ? (
        <>
          <Field name="Skill 压缩包">
            <Input
              type="file"
              accept=".zip"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                if (f.size > 2_000_000) {
                  fail("ZIP 不得超过 2 MB");
                  return;
                }
                const reader = new FileReader();
                reader.onload = () =>
                  editDraft({
                    ...active,
                    data: {
                      ...d,
                      name: f.name.slice(0, -4),
                      zip: String(reader.result).split(",")[1],
                    },
                  });
                reader.readAsDataURL(f);
              }}
            />
          </Field>
          {input("name", "包名", "例如 api-review")}
          {input("version", "版本")}
          {input("info", "用途")}
          <p className={MUTED}>
            以 SKILL.md 为入口，保留 references 和 scripts
            目录。只注入入口与文本参考资料，不执行脚本。
          </p>
        </>
      ) : (
        <>
          <Badge variant="outline">
            {d.name} · v{d.version}
          </Badge>
          {d.source && (
            <Button asChild variant="link">
              <a target="_blank" href={d.source} rel="noreferrer">
                查看原始仓库
              </a>
            </Button>
          )}
          <p>{Object.keys(d.files ?? {}).join(" · ")}</p>
          <pre className="whitespace-pre-wrap text-xs break-words">
            {(d.files ?? {})["SKILL.md"]}
          </pre>{" "}
          <Field name="引用策略">
            {rules
              .filter((x) => x.skills.includes(active.index))
              .map((x) => (
                <p key={x.name}>{x.name}</p>
              ))}
          </Field>
        </>
      );
    }

    // Provider (4) and GitLab host (5) share the connection form.
    if (kind === 4 || kind === 5) {
      const isProvider = kind === 4;
      const existingName = isProvider
        ? providers[active.index]?.url === d.url
        : hosts[active.index]?.url === d.url;
      const hasCredential = isProvider ? d.hasKey : d.hasToken;
      return (
        <>
          {isProvider && !isNew ? (
            <Field name="Provider ID">
              <Input readOnly value={d.name} />
            </Field>
          ) : (
            input("name", isProvider ? "Provider ID" : "实例名称")
          )}
          {isProvider &&
            select("api", "API 协议", [
              "OpenAI Completions",
              "OpenAI Responses",
              "Anthropic Messages",
            ])}
          {input("url", isProvider ? "Base URL" : "GitLab URL", "https://")}
          {isProvider ? (
            <Field name="API Key">
              <Input
                aria-label="API Key"
                type="password"
                autoComplete="new-password"
                value={d.apiKey || ""}
                placeholder={
                  hasCredential && existingName
                    ? "已配置，留空保留原密钥"
                    : "请输入 API Key"
                }
                onChange={(e) => updateField("apiKey", e.target.value)}
              />
            </Field>
          ) : (
            <Field name="GitLab Token">
              <Input
                aria-label="GitLab Token"
                type="password"
                autoComplete="new-password"
                value={d.token || ""}
                placeholder={
                  hasCredential && existingName
                    ? "已设置，留空保留"
                    : "请输入访问令牌"
                }
                onChange={(e) => updateField("token", e.target.value)}
              />
            </Field>
          )}
          {isProvider ? (
            <>
              <ModelPicker draft={active} api={api} update={updateField} />
              <div className="grid grid-cols-2 gap-3">
                <Field name="输入单价 ($/1M tok，选填)">
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    placeholder="例如 0.27"
                    value={d.inputPrice ?? ""}
                    onChange={(e) =>
                      updateField("inputPrice", e.target.value ? Number(e.target.value) : 0)
                    }
                  />
                </Field>
                <Field name="输出单价 ($/1M tok，选填)">
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    placeholder="例如 1.10"
                    value={d.outputPrice ?? ""}
                    onChange={(e) =>
                      updateField("outputPrice", e.target.value ? Number(e.target.value) : 0)
                    }
                  />
                </Field>
              </div>
            </>
          ) : (
            <p className={MUTED}>
              Webhook 地址和 Secret Token 请在对应项目的配置中查看和设置。
            </p>
          )}
        </>
      );
    }

    return null;
  }

  async function testHost() {
    if (!draft) return;
    wait(true);
    fail("");
    testResult("");
    try {
      const v = await api<{ ms: number }>("test", {
        kind,
        index: draft.index,
        url: d.url,
        token: d.token,
      });
      testResult("连接成功 · " + v.ms + " ms");
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }

  const title =
    kind === 6
      ? d.mergedTest
        ? "审查已合并 MR"
        : "发起 MR 审查"
      : draft.index < 0 || kind === 2
        ? PAGE_TITLES[kind]
        : (NAV_ITEMS[kind]?.[0] ?? "") + " · " + d.name;
  const description =
    kind === 6
      ? "审查结果使用简体中文。本次选择不会修改项目默认策略。"
      : PAGE_DESCRIPTIONS[kind];

  return (
    <Sheet open onOpenChange={(v) => !v && closeDraft()}>
      <SheetContent className="w-full sm:max-w-lg gap-0">
        <SheetHeader className="p-6 border-b">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {renderFields()}
          {kind === 5 && (
            <div className="space-y-2">
              <Button
                variant="outline"
                disabled={busy || !d.url || (!d.token && !d.hasToken)}
                onClick={testHost}
              >
                测试连接
              </Button>
              <p>{testMsg}</p>
            </div>
          )}
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </div>
        <SheetFooter className="border-t flex-row justify-end p-5">
          <Button variant="outline" onClick={closeDraft}>
            {readonly ? "关闭" : "取消"}
          </Button>
          {!readonly && (
            <Button disabled={blocked || busy} onClick={saveDraft}>
              {kind === 6 ? (d.mergedTest ? "开始审查" : "发起审查") : "保存"}
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
