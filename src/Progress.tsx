import { useEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Minus,
  Maximize2,
  Minimize2,
  X,
  Wrench,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileCode2,
  Search,
  FolderTree,
  Sparkles,
  ArrowUpRight,
  Code2,
  Clock,
  Square,
  GitBranch,
  Layers,
} from "lucide-react";
import { Streamdown } from "streamdown";
import "streamdown/styles.css";
import { Button } from "@/components/ui/button";
import { formatElapsed } from "@/lib/format";
import type {
  MonitorTask,
  ParsedToolCall,
  TaskResult,
  TimelineLine,
} from "@/types";

const SCROLLBAR_CLS =
  "[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-300/75 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-400/90";

const PRIORITY_STYLE: Record<string, string> = {
  P0: "border-rose-200 bg-rose-50 text-rose-700",
  P1: "border-orange-200 bg-orange-50 text-orange-700",
  P2: "border-amber-200 bg-amber-50 text-amber-700",
  P3: "border-zinc-200 bg-zinc-100 text-zinc-700",
};

function parseToolCall(text: string): ParsedToolCall {
  const i = text.indexOf(" ");
  const name = i < 0 ? text.trim() : text.slice(0, i).trim();
  const rawArgs = i < 0 ? "" : text.slice(i + 1).trim();
  let args: Record<string, any> | null = null;
  if (rawArgs) {
    try {
      args = JSON.parse(rawArgs);
    } catch {
      args = null;
    }
  }
  return { name, rawArgs, args };
}

function summarizeTool(
  name: string,
  args: Record<string, any> | null,
  rawArgs: string,
): string {
  if (!args || typeof args !== "object") {
    return rawArgs ? rawArgs.slice(0, 80) : "";
  }
  if (name === "read" || name === "repo_read") {
    const p = args.path || args.file_path || "";
    const start = args.offset || args.line;
    const limit = args.limit;
    if (start && limit) return `${p} (L${start}–${start + limit - 1})`;
    if (start) return `${p} (L${start}+)`;
    return p;
  }
  if (name === "grep" || name === "repo_search") {
    const q = args.pattern || args.query || "";
    const p = args.path ? ` in ${args.path}` : "";
    return `"${q}"${p}`;
  }
  if (name === "find" || name === "ls") {
    const p = args.path || ".";
    const pat = args.pattern ? ` · ${args.pattern}` : "";
    return `${p}${pat}`;
  }
  if (name === "git_diff") {
    const paths = Array.isArray(args.paths) ? args.paths.filter(Boolean) : [];
    const suffix = args.stat ? " (--stat)" : args.context ? ` (-U${args.context})` : "";
    if (paths.length === 1) return `${paths[0]}${suffix}`;
    if (paths.length > 1) return `${paths[0]} 等 ${paths.length} 项${suffix}`;
    return args.stat ? "--stat" : "当前变更范围";
  }
  if (name === "git_log") {
    const paths = Array.isArray(args.paths) ? args.paths.filter(Boolean) : [];
    const limit = args.limit ? ` (最近 ${args.limit} 条)` : "";
    return paths.length ? `${paths.join(", ")}${limit}` : `MR 提交历史${limit}`;
  }
  if (name === "git_show") {
    const rev = args.rev ? `${String(args.rev).slice(0, 8)}:` : "";
    if (args.path) {
      const range = args.offset ? ` (L${args.offset}+)` : "";
      return `${rev}${args.path}${range}`;
    }
    return args.rev ? String(args.rev).slice(0, 12) : "提交详情";
  }
  if (name === "subagent") {
    const tasks = Array.isArray(args.tasks) ? args.tasks : [];
    const roles = tasks.map((t) => t?.role).filter(Boolean);
    return roles.length ? roles.join(" / ") : `${tasks.length} 个子任务`;
  }
  return rawArgs.slice(0, 90);
}

function toolMeta(name: string): { icon: LucideIcon; label: string; iconBg: string } {
  switch (name) {
    case "read":
    case "repo_read":
      return {
        icon: FileCode2,
        label: "读取文件",
        iconBg: "bg-sky-50 text-sky-600 ring-sky-200/70",
      };
    case "grep":
    case "repo_search":
      return {
        icon: Search,
        label: "搜索代码",
        iconBg: "bg-violet-50 text-violet-600 ring-violet-200/70",
      };
    case "find":
    case "ls":
      return {
        icon: FolderTree,
        label: "浏览目录",
        iconBg: "bg-teal-50 text-teal-600 ring-teal-200/70",
      };
    case "git_diff":
      return {
        icon: GitBranch,
        label: "查看 Diff",
        iconBg: "bg-emerald-50 text-emerald-600 ring-emerald-200/70",
      };
    case "git_log":
      return {
        icon: Clock,
        label: "提交历史",
        iconBg: "bg-amber-50 text-amber-600 ring-amber-200/70",
      };
    case "git_show":
      return {
        icon: FileCode2,
        label: "历史版本",
        iconBg: "bg-cyan-50 text-cyan-600 ring-cyan-200/70",
      };
    case "subagent":
      return {
        icon: Layers,
        label: "并行子代理",
        iconBg: "bg-indigo-50 text-indigo-600 ring-indigo-200/70",
      };
    default:
      return {
        icon: Wrench,
        label: name,
        iconBg: "bg-zinc-100 text-zinc-600 ring-zinc-200/70",
      };
  }
}

function StreamText({ text, className }: { text: string; className?: string }) {
  const [shown, setShown] = useState(text.length);
  const targetRef = useRef(text);
  targetRef.current = text;
  const shownRef = useRef(shown);
  const rafRef = useRef(0);
  useEffect(() => {
    if (rafRef.current || shownRef.current >= targetRef.current.length) return;
    const tick = () => {
      const target = targetRef.current.length;
      const cur = shownRef.current;
      if (cur >= target) {
        rafRef.current = 0;
        return;
      }
      const remaining = target - cur;
      const step = Math.max(1, Math.min(28, Math.ceil(remaining * 0.14)));
      const next = Math.min(target, cur + step);
      shownRef.current = next;
      setShown(next);
      if (next >= target) {
        rafRef.current = 0;
      } else {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  });
  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );
  return <pre className={className}>{targetRef.current.slice(0, shown)}</pre>;
}

function SubmitReviewCard({
  args,
  rawArgs,
  result,
  running,
}: {
  args: Record<string, any> | null;
  rawArgs: string;
  result: TimelineLine | null;
  running: boolean;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const err = result?.text?.startsWith("错误：");
  const findings: any[] = Array.isArray(args?.findings) ? args.findings : [];
  const resolved: any[] = Array.isArray(args?.resolved) ? args.resolved : [];

  const counts = useMemo(() => {
    const map: Record<string, number> = { P0: 0, P1: 0, P2: 0, P3: 0 };
    for (const f of findings) {
      if (map[f?.priority] !== undefined) map[f.priority]++;
    }
    return map;
  }, [findings]);

  return (
    <div
      className={`overflow-hidden rounded-2xl border shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors ${
        err
          ? "border-rose-200 bg-rose-50/40"
          : "border-emerald-200/90 bg-white"
      }`}
    >
      <div
        className={`flex items-center gap-2.5 px-3.5 py-2.5 ${
          err ? "bg-rose-50/60" : "bg-emerald-50/55"
        }`}
      >
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {running ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-emerald-600" />
          ) : err ? (
            <AlertCircle className="size-4 shrink-0 text-rose-600" />
          ) : (
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
          )}
          <span
            className={`text-[12.5px] font-semibold ${
              err ? "text-rose-800" : "text-emerald-900"
            }`}
          >
            {err ? "审查结果校验未通过" : "已提交审查结论"}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {["P0", "P1", "P2", "P3"].map(
              (p) =>
                counts[p] > 0 && (
                  <span
                    key={p}
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-medium leading-none ${PRIORITY_STYLE[p]}`}
                  >
                    {p} ×{counts[p]}
                  </span>
                ),
            )}
            {findings.length === 0 && !err && (
              <span className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[10.5px] font-medium leading-none text-emerald-700">
                无新增问题
              </span>
            )}
            {resolved.length > 0 && (
              <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-medium leading-none text-sky-700">
                已解决 {resolved.length}
              </span>
            )}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium transition-colors ${
            showRaw
              ? "bg-zinc-900 text-white"
              : "text-zinc-500 hover:bg-white/80 hover:text-zinc-800"
          }`}
          title="查看原始 JSON"
        >
          <Code2 className="size-3" />
          JSON
        </button>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="rounded-lg p-1 text-zinc-500 hover:bg-white/80 hover:text-zinc-800"
        >
          {expanded ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
        </button>
      </div>

      {err && result && (
        <div className="border-t border-rose-200/80 px-3.5 py-2.5 text-[12px] leading-5 text-rose-700">
          {result.text}
        </div>
      )}

      {expanded && showRaw && (
        <pre
          className={`max-h-60 overflow-auto whitespace-pre-wrap break-all border-t border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 font-mono text-[11px] leading-5 text-zinc-700 ${SCROLLBAR_CLS}`}
        >
          {args ? JSON.stringify(args, null, 2) : rawArgs}
        </pre>
      )}

      {expanded && !showRaw && findings.length > 0 && (
        <div className="divide-y divide-zinc-100 border-t border-zinc-200/70 bg-white">
          {findings.map((f, idx) => (
            <div key={idx} className="space-y-1.5 px-3.5 py-3">
              <div className="flex items-start gap-2">
                <span
                  className={`mt-0.5 shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none ${
                    PRIORITY_STYLE[f.priority] || PRIORITY_STYLE.P3
                  }`}
                >
                  {f.priority || "P3"}
                </span>
                {f.category && (
                  <span className="mt-0.5 shrink-0 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium leading-none text-zinc-600">
                    {f.category}
                  </span>
                )}
                <span className="min-w-0 flex-1 break-all font-mono text-[11.5px] font-medium text-zinc-700">
                  {f.location}
                </span>
              </div>
              <p className="font-sans text-[12.5px] leading-relaxed text-zinc-800">
                {f.problem}
              </p>
              {f.fix && (
                <p className="rounded-xl bg-zinc-50 px-3 py-2 font-sans text-[11.5px] leading-relaxed text-zinc-600 ring-1 ring-inset ring-zinc-200/60">
                  <span className="mr-1 font-semibold text-zinc-700">建议：</span>
                  {f.fix}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SubagentStepCard({
  args,
  result,
  running,
}: {
  args: Record<string, any> | null;
  result: TimelineLine | null;
  running: boolean;
}) {
  const [open, setOpen] = useState(false);
  const tasks: any[] = Array.isArray(args?.tasks) ? args.tasks : [];
  const err = result?.text?.startsWith("错误：");

  return (
    <div
      className={`overflow-hidden rounded-xl border transition-colors ${
        err
          ? "border-rose-200 bg-rose-50/40"
          : "border-indigo-200/80 bg-indigo-50/35 hover:border-indigo-300/90"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left"
      >
        <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-indigo-100/80 text-indigo-600 ring-1 ring-inset ring-indigo-200/80">
          <Layers className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-medium text-zinc-800">
              并行子代理
            </span>
            {tasks.map((t, idx) => (
              <span
                key={idx}
                className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200/80"
              >
                {t.role || `子任务 ${idx + 1}`}
              </span>
            ))}
          </div>
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px]">
          {running && !result ? (
            <span className="inline-flex items-center gap-1 text-indigo-600">
              <Loader2 className="size-3 animate-spin" />
              运行中
            </span>
          ) : err ? (
            <span className="text-rose-600">失败</span>
          ) : result ? (
            <span className="text-zinc-500">已汇总</span>
          ) : null}
          {open ? (
            <ChevronDown className="size-3.5 text-zinc-400" />
          ) : (
            <ChevronRight className="size-3.5 text-zinc-400" />
          )}
        </span>
      </button>

      {open && (
        <div className="space-y-2.5 border-t border-indigo-200/60 bg-white px-3 py-2.5">
          {tasks.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-medium text-zinc-400">
                委派任务
              </div>
              {tasks.map((t, idx) => (
                <div
                  key={idx}
                  className="rounded-lg bg-zinc-50 px-2.5 py-1.5 text-[11.5px] leading-5 text-zinc-700 ring-1 ring-inset ring-zinc-200/60"
                >
                  <span className="mr-1.5 font-semibold text-indigo-700">
                    {t.role || `子任务 ${idx + 1}`}
                  </span>
                  <span className="text-zinc-600">{t.prompt}</span>
                </div>
              ))}
            </div>
          )}
          {result && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium text-zinc-400">
                子代理返回结论
              </div>
              <pre
                className={`max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-50 px-2.5 py-2 font-sans text-[11.5px] leading-5 text-zinc-700 ring-1 ring-inset ring-zinc-200/60 ${SCROLLBAR_CLS}`}
              >
                {result.text}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ToolStepRow({
  tool,
  result,
  running,
}: {
  tool: TimelineLine;
  result: TimelineLine | null;
  running: boolean;
}) {
  const { name, rawArgs, args } = useMemo(
    () => parseToolCall(tool.text),
    [tool.text],
  );
  const [open, setOpen] = useState(false);

  if (name === "submit_review") {
    return (
      <SubmitReviewCard
        args={args}
        rawArgs={rawArgs}
        result={result}
        running={running}
      />
    );
  }
  if (name === "subagent") {
    return <SubagentStepCard args={args} result={result} running={running} />;
  }

  const meta = toolMeta(name);
  const Icon = meta.icon;
  const summary = summarizeTool(name, args, rawArgs);
  const err = result?.text?.startsWith("错误：");
  const lineCount = result ? result.text.split("\n").length : 0;

  return (
    <div
      className={`overflow-hidden rounded-xl border transition-colors ${
        err
          ? "border-rose-200 bg-rose-50/40"
          : "border-zinc-200/80 bg-white hover:border-zinc-300/90"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left"
      >
        <span
          className={`flex size-6 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${
            err ? "bg-rose-50 text-rose-600 ring-rose-200" : meta.iconBg
          }`}
        >
          <Icon className="size-3.5" />
        </span>
        <span className="shrink-0 text-[12px] font-medium text-zinc-800">
          {meta.label}
        </span>
        {summary && (
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500">
            {summary}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px]">
          {running && !result ? (
            <Loader2 className="size-3.5 animate-spin text-blue-500" />
          ) : err ? (
            <span className="font-medium text-rose-600">失败</span>
          ) : result ? (
            <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500">
              {lineCount} 行
            </span>
          ) : null}
          {open ? (
            <ChevronDown className="size-3.5 text-zinc-400" />
          ) : (
            <ChevronRight className="size-3.5 text-zinc-400" />
          )}
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-zinc-100 bg-zinc-50/70 px-3 py-2.5">
          {rawArgs && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium text-zinc-400">
                调用参数
              </div>
              <pre
                className={`max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-white px-2.5 py-1.5 font-mono text-[11px] leading-5 text-zinc-700 ring-1 ring-inset ring-zinc-200/70 ${SCROLLBAR_CLS}`}
              >
                {args ? JSON.stringify(args, null, 2) : rawArgs}
              </pre>
            </div>
          )}
          {result && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium text-zinc-400">
                {err ? "错误信息" : "返回内容"}
              </div>
              <pre
                className={`max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg px-2.5 py-1.5 font-mono text-[11px] leading-5 ring-1 ring-inset ${
                  err
                    ? "bg-rose-50 text-rose-700 ring-rose-200/80"
                    : "bg-white text-zinc-700 ring-zinc-200/70"
                } ${SCROLLBAR_CLS}`}
              >
                {result.text}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Gemini-style collapsible thinking pill: always visible so the user sees live progress,
// collapsed by default, and stays expanded once clicked.
function ThinkingBlock({ text, active }: { text: string; active: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200/80 bg-zinc-50/70 transition-colors hover:border-zinc-300/80">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <Sparkles
          className={`size-3.5 shrink-0 ${
            active ? "animate-pulse text-blue-500" : "text-zinc-400"
          }`}
        />
        <span className="text-[12px] font-medium text-zinc-600">
          {active ? "正在思考分析…" : "显示思考过程"}
        </span>
        <span className="ml-auto flex items-center gap-1.5 text-[11px] text-zinc-400">
          <span>{text.length} 字</span>
          {open ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
        </span>
      </button>
      {open && (
        <div
          className={`max-h-52 overflow-auto border-t border-zinc-200/70 bg-white/80 px-3.5 py-2.5 ${SCROLLBAR_CLS}`}
        >
          <StreamText
            text={text}
            className="whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-zinc-600"
          />
        </div>
      )}
    </div>
  );
}

interface TimelineItem {
  kind: string;
  text?: string;
  tool?: TimelineLine;
  result?: TimelineLine | null;
}

function groupTimeline(lines: TimelineLine[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const pendingTools: TimelineItem[] = [];
  const byCallId = new Map<string, TimelineItem>();
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    if (cur.kind === "tool") {
      const entry: TimelineItem = { kind: "tool_group", tool: cur, result: null };
      items.push(entry);
      pendingTools.push(entry);
      if (cur.callId) {
        byCallId.set(cur.callId, entry);
      }
      continue;
    }
    if (cur.kind === "result") {
      if (cur.callId) {
        const matched = byCallId.get(cur.callId);
        if (matched) {
          matched.result = cur;
          byCallId.delete(cur.callId);
          const idx = pendingTools.indexOf(matched);
          if (idx >= 0) pendingTools.splice(idx, 1);
          continue;
        }
      }
      if (pendingTools.length > 0) {
        const entry = pendingTools.shift()!;
        entry.result = cur;
        if (entry.tool?.callId) {
          byCallId.delete(entry.tool.callId);
        }
        continue;
      }
      items.push({ kind: "orphan_result", result: cur });
      continue;
    }
    items.push(cur);
  }
  return items;
}

function TimelineBody({ items, live }: { items: TimelineItem[]; live: boolean }) {
  if (!items.length) {
    return (
      <div className="flex items-center gap-2 py-3 text-[12px] text-zinc-400">
        <Loader2 className="size-3.5 animate-spin text-blue-500" />
        <span>等待模型响应…</span>
      </div>
    );
  }
  return (
    <div className="relative min-w-0 space-y-2.5 pl-4 before:absolute before:bottom-3 before:left-[5px] before:top-3 before:w-px before:bg-zinc-200/80">
      {items.map((x, i) => {
        const isLast = i === items.length - 1;
        const dotCls =
          x.kind === "tool_group"
            ? live && isLast && !x.result
              ? "bg-blue-500 ring-blue-100 animate-pulse"
              : "bg-zinc-300 ring-white"
            : x.kind === "thinking"
              ? live && isLast
                ? "bg-blue-400 ring-blue-100 animate-pulse"
                : "bg-zinc-300 ring-white"
              : "bg-zinc-300 ring-white";

        return (
          <div key={i} className="relative min-w-0">
            <span
              className={`absolute -left-4 top-3 size-2.5 rounded-full ring-4 ${dotCls}`}
            />
            {x.kind === "stage" ? (
              <div className="py-1 text-[11.5px] font-medium text-zinc-500">
                {x.text}
              </div>
            ) : x.kind === "thinking" ? (
              <ThinkingBlock text={x.text ?? ""} active={live && isLast} />
            ) : x.kind === "tool_group" && x.tool ? (
              <ToolStepRow
                tool={x.tool}
                result={x.result ?? null}
                running={live && isLast && !x.result}
              />
            ) : x.kind === "orphan_result" && x.result ? (
              <ToolStepRow
                tool={{ kind: "tool", text: "工具输出" }}
                result={x.result}
                running={false}
              />
            ) : x.kind === "text" ? (
              <div className="rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <Streamdown
                  mode="streaming"
                  animated
                  isAnimating={live && isLast}
                  parseIncompleteMarkdown
                  className="break-words font-sans text-[13px] leading-6 text-zinc-800 [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-1.5 [&_ol]:my-1.5 [&_pre]:my-2 [&_code]:rounded [&_code]:bg-zinc-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[12px]"
                >
                  {x.text}
                </Streamdown>
              </div>
            ) : (
              <div className="break-words py-1 text-[12px] text-zinc-500">
                {x.text}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Pane({
  axis,
  lines,
  live,
  single,
}: {
  axis: string;
  lines: TimelineLine[];
  live: boolean;
  single: boolean;
}) {
  const isSpec = axis === "spec" || axis.startsWith("spec#");
  const isStandards = axis === "standards" || axis.startsWith("standards#");
  const title = isSpec ? "需求一致性" : isStandards ? "代码规范" : "审查轨迹";
  const items = useMemo(() => groupTimeline(lines), [lines]);
  const toolCount = useMemo(
    () => items.filter((it) => it.kind === "tool_group").length,
    [items],
  );

  if (single && !isSpec && !isStandards) {
    return <TimelineBody items={items} live={live} />;
  }

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-zinc-200/85 bg-zinc-50/40">
      <header className="flex items-center gap-2 border-b border-zinc-200/75 bg-white px-3.5 py-2">
        <span
          className={`size-2 rounded-full ${
            isSpec ? "bg-sky-500" : "bg-emerald-500"
          } ${live ? "animate-pulse" : ""}`}
        />
        <span className="text-[12.5px] font-semibold text-zinc-800">
          {title}
        </span>
        {toolCount > 0 && (
          <span className="ml-auto rounded-full bg-zinc-100 px-2 py-0.5 text-[10.5px] font-medium text-zinc-500">
            {toolCount} 步操作
          </span>
        )}
      </header>
      <div className="p-3">
        <TimelineBody items={items} live={live} />
      </div>
    </section>
  );
}

export function Progress({
  task,
  close,
  inspect,
  stop,
}: {
  task: MonitorTask;
  close: () => void;
  inspect: (record: TaskResult) => void;
  stop?: () => void;
}) {
  const [mini, collapse] = useState(false);
  const [wide, setWide] = useState(false);
  const [lines, setLines] = useState<TimelineLine[]>([]);
  const [done, finish] = useState<TaskResult | null>(null);
  const [retry, reconnect] = useState(0);
  const [error, fail] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    setElapsed(0);
    if (done) return;
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [task.id, done]);

  useEffect(() => {
    const ctl = new AbortController();
    fail("");
    setLines([]);
    finish(null);
    async function consume() {
      const res = await fetch(
        "/api/studio/progress?id=" + encodeURIComponent(task.id),
        { headers: { "X-Pi-Studio": "1" }, signal: ctl.signal },
      );
      if (!res.ok) throw Error();
      if (!res.body) throw Error();
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw Error();
        buffer += value;
        const split = buffer.split("\n\n");
        buffer = split.pop() ?? "";
        for (const event of split) {
          if (!event.startsWith("data: ")) continue;
          const msg = JSON.parse(event.slice(6));
          if (msg.done) {
            if (!msg.record) throw Error();
            finish(msg.record);
            return;
          }
          setLines((prev) => {
            const out = prev.slice();
            for (const x of msg.lines) {
              if (x.kind === "text" || x.kind === "thinking") {
                let lastIndex = -1;
                for (let i = out.length - 1; i >= 0; i--) {
                  if (out[i].axis === x.axis) {
                    lastIndex = i;
                    break;
                  }
                }
                if (lastIndex >= 0 && out[lastIndex].kind === x.kind) {
                  out[lastIndex] = {
                    ...out[lastIndex],
                    at: x.at,
                    text: (out[lastIndex].text + x.text).slice(-32000),
                  };
                  continue;
                }
              }
              out.push(x);
            }
            return out.slice(-600);
          });
        }
      }
    }
    consume().catch(() => {
      if (!ctl.signal.aborted) fail("进度连接中断");
    });
    return () => ctl.abort();
  }, [retry, task.id]);

  useEffect(() => {
    if (box.current && following.current) {
      box.current.scrollTop = box.current.scrollHeight;
    }
  }, [lines, mini, wide, done]);

  const globalLines = lines.filter((x) => !x.axis);
  const latestStage = globalLines[globalLines.length - 1]?.text || "";
  const axes: string[] = [
    ...new Set(lines.map((x) => x.axis).filter((x): x is string => Boolean(x))),
  ];
  axes.sort((a, b) =>
    a.startsWith("standards") ? -1 : b.startsWith("standards") ? 1 : a.localeCompare(b),
  );
  const totalTools = useMemo(
    () => lines.filter((x) => x.kind === "tool").length,
    [lines],
  );

  const statusBadge = done
    ? done.status === "success"
      ? {
          dot: "bg-emerald-500",
          cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
          label: "已完成",
        }
      : done.status === "cancelled" || done.status === "superseded"
        ? {
            dot: "bg-amber-500",
            cls: "border-amber-200 bg-amber-50 text-amber-700",
            label: done.status === "superseded" ? "已取代" : "已停止",
          }
        : {
            dot: "bg-rose-500",
            cls: "border-rose-200 bg-rose-50 text-rose-700",
            label: "失败",
          }
    : error
      ? {
          dot: "bg-rose-500",
          cls: "border-rose-200 bg-rose-50 text-rose-700",
          label: "已断开",
        }
      : {
          dot: "bg-blue-500 animate-pulse",
          cls: "border-blue-200 bg-blue-50 text-blue-700",
          label: "审查中",
        };

  return (
    <div
      role="region"
      aria-label="审查进度"
      className={`fixed bottom-4 right-4 z-40 flex flex-col overflow-hidden rounded-2xl border border-zinc-200/90 bg-white/95 text-zinc-900 shadow-[0_20px_56px_rgba(15,23,42,0.14),0_2px_8px_rgba(15,23,42,0.06)] backdrop-blur-xl transition-all duration-200 ${
        mini
          ? "w-[min(420px,calc(100vw-32px))]"
          : wide
            ? "w-[min(1120px,calc(100vw-32px))]"
            : "w-[min(740px,calc(100vw-32px))]"
      }`}
    >
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-zinc-100 bg-gradient-to-b from-zinc-50/80 to-white px-4 py-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 ring-1 ring-inset ring-blue-100">
          {done ? (
            <GitBranch className="size-4" />
          ) : (
            <Sparkles className="size-4 animate-pulse" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13.5px] font-semibold tracking-tight text-zinc-900">
              {task.name} !{task.mr}
            </span>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${statusBadge.cls}`}
            >
              <span className={`size-1.5 rounded-full ${statusBadge.dot}`} />
              {statusBadge.label}
            </span>
          </div>
          {!mini && (
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-zinc-500">
              <span className="font-medium text-zinc-600">{task.rule}</span>
              <span className="text-zinc-300">·</span>
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-600">
                {task.model}
              </span>
              {totalTools > 0 && (
                <>
                  <span className="text-zinc-300">·</span>
                  <span>{totalTools} 步工具调用</span>
                </>
              )}
              {!done && (
                <>
                  <span className="text-zinc-300">·</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400">
                    <Clock className="size-3" />
                    {formatElapsed(elapsed)}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {!mini && (
            <Button
              size="icon"
              variant="ghost"
              className="size-7 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
              aria-label={wide ? "还原窗口" : "放大窗口"}
              onClick={() => setWide(!wide)}
            >
              {wide ? (
                <Minimize2 className="size-3.5" />
              ) : (
                <Maximize2 className="size-3.5" />
              )}
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="size-7 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
            aria-label={mini ? "展开进度" : "收起进度"}
            onClick={() => collapse(!mini)}
          >
            {mini ? (
              <Maximize2 className="size-3.5" />
            ) : (
              <Minus className="size-3.5" />
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
            aria-label="关闭进度"
            onClick={close}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Body */}
      {!mini && (
        <>
          {latestStage && (
            <div className="flex items-center gap-2 border-b border-zinc-100 bg-zinc-50/70 px-4 py-1.5 text-[11.5px] text-zinc-600">
              {!done && (
                <Loader2 className="size-3 shrink-0 animate-spin text-blue-500" />
              )}
              <span className="truncate">{latestStage}</span>
              {globalLines.length > 1 && (
                <span className="ml-auto shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] text-zinc-400 ring-1 ring-inset ring-zinc-200/80">
                  阶段 {globalLines.length}
                </span>
              )}
            </div>
          )}

          <div
            ref={box}
            onScroll={(e) => {
              const x = e.currentTarget;
              following.current =
                x.scrollHeight - x.scrollTop - x.clientHeight < 36;
            }}
            className={`${
              wide ? "h-[min(74vh,780px)]" : "h-[min(470px,56vh)]"
            } overflow-y-auto overflow-x-hidden bg-[#fafafa] px-4 py-3.5 ${SCROLLBAR_CLS}`}
          >
            {!lines.length && !done && (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="size-4 animate-spin text-blue-500" />
                <span>正在连接实时审查流…</span>
              </div>
            )}

            {axes.length > 0 ? (
              <div
                className={`grid items-start gap-3 ${
                  axes.length > 1 ? "md:grid-cols-2" : ""
                }`}
              >
                {axes.map((axis) => (
                  <Pane
                    key={axis}
                    axis={axis}
                    live={!done}
                    single={axes.length === 1}
                    lines={lines.filter((x) => x.axis === axis)}
                  />
                ))}
              </div>
            ) : (
              globalLines.length > 0 && (
                <div className="relative space-y-2 pl-4 before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-px before:bg-zinc-200">
                  {globalLines.map((x, i) => (
                    <div
                      key={i}
                      className="relative text-[12px] text-zinc-600"
                    >
                      <span className="absolute -left-4 top-1.5 size-2.5 rounded-full bg-blue-400 ring-4 ring-[#fafafa]" />
                      <span>{x.text}</span>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-3 border-t border-zinc-100 bg-white px-4 py-2.5">
            {error ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 rounded-lg text-xs"
                onClick={() => reconnect(retry + 1)}
              >
                {error}，重新连接
              </Button>
            ) : done ? (
              <>
                <div className="flex min-w-0 items-center gap-2">
                  {done.status === "success" ? (
                    <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertCircle className="size-4 shrink-0 text-rose-500" />
                  )}
                  <span className="truncate text-[12.5px] font-medium text-zinc-800">
                    {done.status === "success"
                      ? done.conclusion || "未发现问题"
                      : done.error || done.conclusion || done.stage || "审查结束"}
                  </span>
                </div>
                <Button
                  onClick={() => inspect(done)}
                  size="sm"
                  className="h-7 gap-1 rounded-lg bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800"
                >
                  查看完整报告
                  <ArrowUpRight className="size-3.5" />
                </Button>
              </>
            ) : (
              <>
                <span className="truncate text-[11.5px] text-zinc-400">
                  实时步骤预览 · 思考过程默认折叠，点击可随时展开
                </span>
                {stop && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 gap-1.5 rounded-lg border-rose-200 bg-rose-50 px-2.5 text-xs text-rose-700 hover:bg-rose-100 hover:text-rose-800"
                    onClick={stop}
                  >
                    <Square className="size-2.5 fill-current" />
                    停止任务
                  </Button>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
