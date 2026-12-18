import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Minus,
  Maximize2,
  Minimize2,
  X,
  Brain,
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
} from "lucide-react";
import { Streamdown } from "streamdown";
import "streamdown/styles.css";
import { Button } from "@/components/ui/button";

const SCROLLBAR_CLS =
  "[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-700/50 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-600/80";

const PRIORITY_STYLE = {
  P0: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  P1: "border-orange-500/40 bg-orange-500/15 text-orange-300",
  P2: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  P3: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
};

function parseToolCall(text) {
  const i = text.indexOf(" ");
  const name = i < 0 ? text.trim() : text.slice(0, i).trim();
  const rawArgs = i < 0 ? "" : text.slice(i + 1).trim();
  let args = null;
  if (rawArgs) {
    try {
      args = JSON.parse(rawArgs);
    } catch {
      args = null;
    }
  }
  return { name, rawArgs, args };
}

function summarizeTool(name, args, rawArgs) {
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
  return rawArgs.slice(0, 90);
}

function toolMeta(name) {
  switch (name) {
    case "read":
    case "repo_read":
      return { icon: FileCode2, label: "读取文件", accent: "text-sky-400" };
    case "grep":
    case "repo_search":
      return { icon: Search, label: "搜索代码", accent: "text-violet-400" };
    case "find":
    case "ls":
      return { icon: FolderTree, label: "浏览目录", accent: "text-cyan-400" };
    default:
      return { icon: Wrench, label: name, accent: "text-zinc-400" };
  }
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function StreamText({ text, className }) {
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

function SubmitReviewCard({ args, rawArgs, result, running }) {
  const [showRaw, setShowRaw] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const err = result?.text?.startsWith("错误：");
  const findings = Array.isArray(args?.findings) ? args.findings : [];
  const resolved = Array.isArray(args?.resolved) ? args.resolved : [];

  const counts = useMemo(() => {
    const map = { P0: 0, P1: 0, P2: 0, P3: 0 };
    for (const f of findings) {
      if (map[f?.priority] !== undefined) map[f.priority]++;
    }
    return map;
  }, [findings]);

  return (
    <div
      className={`overflow-hidden rounded-xl border transition-colors ${
        err
          ? "border-rose-500/35 bg-rose-950/20"
          : "border-emerald-500/25 bg-emerald-950/15"
      }`}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {running ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-emerald-400" />
          ) : err ? (
            <AlertCircle className="size-3.5 shrink-0 text-rose-400" />
          ) : (
            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-400" />
          )}
          <span
            className={`text-[12px] font-medium ${err ? "text-rose-200" : "text-emerald-200"}`}
          >
            {err ? "审查结果校验未通过" : "已提交结构化审查结果"}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {["P0", "P1", "P2", "P3"].map(
              (p) =>
                counts[p] > 0 && (
                  <span
                    key={p}
                    className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] leading-none ${PRIORITY_STYLE[p]}`}
                  >
                    {p} ×{counts[p]}
                  </span>
                ),
            )}
            {findings.length === 0 && !err && (
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] leading-none text-emerald-300">
                无新增问题
              </span>
            )}
            {resolved.length > 0 && (
              <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] leading-none text-sky-300">
                已解决 {resolved.length}
              </span>
            )}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] transition-colors ${
            showRaw
              ? "bg-zinc-800 text-zinc-200"
              : "text-zinc-500 hover:bg-zinc-800/70 hover:text-zinc-300"
          }`}
          title="查看原始 JSON"
        >
          <Code2 className="size-3" />
          JSON
        </button>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="rounded-md p-0.5 text-zinc-500 hover:bg-zinc-800/70 hover:text-zinc-300"
        >
          {expanded ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
        </button>
      </div>

      {err && (
        <div className="border-t border-rose-500/20 px-3 py-2 text-[11px] leading-5 text-rose-200/90">
          {result.text}
        </div>
      )}

      {expanded && showRaw && (
        <pre
          className={`max-h-60 overflow-auto whitespace-pre-wrap break-all border-t border-zinc-800/80 bg-zinc-950/70 px-3 py-2.5 font-mono text-[11px] leading-5 text-zinc-300 ${SCROLLBAR_CLS}`}
        >
          {args ? JSON.stringify(args, null, 2) : rawArgs}
        </pre>
      )}

      {expanded && !showRaw && findings.length > 0 && (
        <div className="divide-y divide-zinc-800/70 border-t border-zinc-800/70 bg-zinc-950/40">
          {findings.map((f, idx) => (
            <div key={idx} className="space-y-1.5 px-3 py-2.5">
              <div className="flex items-start gap-2">
                <span
                  className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none ${
                    PRIORITY_STYLE[f.priority] || PRIORITY_STYLE.P3
                  }`}
                >
                  {f.priority || "P3"}
                </span>
                <span className="min-w-0 flex-1 break-all font-mono text-[11px] text-zinc-300">
                  {f.location}
                </span>
              </div>
              <p className="font-sans text-[12px] leading-5 text-zinc-200">
                {f.problem}
              </p>
              {f.fix && (
                <p className="rounded-md bg-zinc-900/70 px-2.5 py-1.5 font-sans text-[11px] leading-5 text-zinc-400">
                  <span className="mr-1 font-medium text-zinc-300">建议：</span>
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

function ToolStepRow({ tool, result, running }) {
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

  const meta = toolMeta(name);
  const Icon = meta.icon;
  const summary = summarizeTool(name, args, rawArgs);
  const err = result?.text?.startsWith("错误：");
  const lineCount = result ? result.text.split("\n").length : 0;

  return (
    <div
      className={`overflow-hidden rounded-lg border transition-colors ${
        err
          ? "border-rose-500/30 bg-rose-950/15"
          : "border-zinc-800/80 bg-zinc-900/40 hover:border-zinc-700/80"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
      >
        <Icon className={`size-3.5 shrink-0 ${err ? "text-rose-400" : meta.accent}`} />
        <span className="shrink-0 text-[11px] font-medium text-zinc-300">
          {meta.label}
        </span>
        {summary && (
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500">
            {summary}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[10px]">
          {running && !result ? (
            <Loader2 className="size-3 animate-spin text-zinc-400" />
          ) : err ? (
            <span className="text-rose-400">失败</span>
          ) : result ? (
            <span className="text-zinc-500">{lineCount} 行</span>
          ) : null}
          {open ? (
            <ChevronDown className="size-3 text-zinc-500" />
          ) : (
            <ChevronRight className="size-3 text-zinc-500" />
          )}
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-zinc-800/80 bg-zinc-950/60 px-2.5 py-2">
          {rawArgs && (
            <div>
              <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">
                参数
              </div>
              <pre
                className={`max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-zinc-900/80 px-2 py-1.5 font-mono text-[11px] leading-5 text-zinc-300 ${SCROLLBAR_CLS}`}
              >
                {args ? JSON.stringify(args, null, 2) : rawArgs}
              </pre>
            </div>
          )}
          {result && (
            <div>
              <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">
                {err ? "错误" : "输出"}
              </div>
              <pre
                className={`max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md px-2 py-1.5 font-mono text-[11px] leading-5 ${
                  err
                    ? "bg-rose-950/30 text-rose-200"
                    : "bg-zinc-900/80 text-zinc-300"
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

function ThinkingBlock({ text, active }) {
  const [open, setOpen] = useState(active);
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) {
      setOpen(false);
    }
    wasActive.current = active;
  }, [active]);

  return (
    <div className="overflow-hidden rounded-lg border border-zinc-800/70 bg-zinc-900/30">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-zinc-800/40"
      >
        <Brain
          className={`size-3.5 shrink-0 ${
            active ? "animate-pulse text-amber-400" : "text-zinc-500"
          }`}
        />
        <span className="text-[11px] font-medium text-zinc-400">
          {active ? "正在思考…" : "思考过程"}
        </span>
        <span className="ml-auto flex items-center gap-1.5 text-[10px] text-zinc-500">
          <span>{text.length} 字</span>
          {open ? (
            <ChevronDown className="size-3" />
          ) : (
            <ChevronRight className="size-3" />
          )}
        </span>
      </button>
      {open && (
        <div
          className={`max-h-48 overflow-auto border-t border-zinc-800/70 px-3 py-2 ${SCROLLBAR_CLS}`}
        >
          <StreamText
            text={text}
            className="whitespace-pre-wrap break-words font-sans text-[12px] leading-5 text-zinc-400"
          />
        </div>
      )}
    </div>
  );
}

function groupTimeline(lines) {
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    if (cur.kind === "tool") {
      const next = lines[i + 1];
      if (next && next.kind === "result") {
        items.push({ kind: "tool_group", tool: cur, result: next });
        i++;
      } else {
        items.push({ kind: "tool_group", tool: cur, result: null });
      }
      continue;
    }
    items.push(cur);
  }
  return items;
}

function Pane({ axis, lines, live }) {
  const isSpec = axis === "spec" || axis.startsWith("spec#");
  const shardSuffix = axis.includes("#") ? ` · 分片 ${axis.split("#")[1]}` : "";
  const title = (isSpec ? "需求一致性" : "代码规范") + shardSuffix;
  const sub =
    (isSpec ? "Spec" : "Standards") +
    (axis.includes("#") ? ` #${axis.split("#")[1]}` : "");

  const items = useMemo(() => groupTimeline(lines), [lines]);
  const toolCount = useMemo(
    () => items.filter((it) => it.kind === "tool_group").length,
    [items],
  );

  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-900/25">
      <header className="flex items-center gap-2 border-b border-zinc-800/70 bg-zinc-900/60 px-3 py-2">
        <span
          className={`size-2 rounded-full ${
            isSpec ? "bg-sky-400" : "bg-emerald-400"
          } ${live ? "animate-pulse" : ""}`}
        />
        <span className="text-[12px] font-medium tracking-tight text-zinc-200">
          {title}
        </span>
        <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
          {sub}
        </span>
        {toolCount > 0 && (
          <span className="ml-auto text-[10px] text-zinc-500">
            {toolCount} 次调用
          </span>
        )}
      </header>
      <div className="space-y-2 p-2.5">
        {!items.length ? (
          <div className="flex items-center gap-2 py-2 text-[11px] text-zinc-500">
            <Loader2 className="size-3 animate-spin" />
            <span>等待模型响应…</span>
          </div>
        ) : (
          items.map((x, i) => {
            const isLast = i === items.length - 1;
            if (x.kind === "stage") {
              return (
                <div
                  key={i}
                  className="flex items-center gap-2 px-1 py-0.5 text-[11px] text-zinc-500"
                >
                  <span className="size-1 rounded-full bg-zinc-600" />
                  <span>{x.text}</span>
                </div>
              );
            }
            if (x.kind === "thinking") {
              return (
                <ThinkingBlock key={i} text={x.text} active={live && isLast} />
              );
            }
            if (x.kind === "tool_group") {
              return (
                <ToolStepRow
                  key={i}
                  tool={x.tool}
                  result={x.result}
                  running={live && isLast && !x.result}
                />
              );
            }
            if (x.kind === "result") {
              return (
                <pre
                  key={i}
                  className={`max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-zinc-800 bg-zinc-900/50 px-2.5 py-2 font-mono text-[11px] text-zinc-300 ${SCROLLBAR_CLS}`}
                >
                  {x.text}
                </pre>
              );
            }
            if (x.kind === "text") {
              return (
                <div
                  key={i}
                  className="rounded-lg border border-zinc-800/60 bg-zinc-950/50 px-3 py-2"
                >
                  <Streamdown
                    mode="streaming"
                    animated
                    isAnimating={live && isLast}
                    parseIncompleteMarkdown
                    className="break-words font-sans text-[12.5px] leading-6 text-zinc-200 [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-1.5 [&_ol]:my-1.5 [&_pre]:my-2"
                  >
                    {x.text}
                  </Streamdown>
                </div>
              );
            }
            return (
              <div key={i} className="break-words text-[11px] text-zinc-400">
                {x.text}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

export function Progress({ task, close, inspect, stop }) {
  const [mini, collapse] = useState(false);
  const [wide, setWide] = useState(false);
  const [lines, setLines] = useState([]);
  const [done, finish] = useState(null);
  const [retry, reconnect] = useState(0);
  const [error, fail] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const box = useRef(null);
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
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw Error();
        buffer += value;
        const split = buffer.split("\n\n");
        buffer = split.pop();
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
  const axes = [...new Set(lines.map((x) => x.axis).filter(Boolean))];
  axes.sort((a, b) => (a.startsWith("standards") ? -1 : b.startsWith("standards") ? 1 : a.localeCompare(b)));

  const statusTone = done
    ? done.status === "success"
      ? "bg-emerald-400"
      : done.status === "cancelled"
        ? "bg-amber-400"
        : "bg-rose-400"
    : error
      ? "bg-rose-400"
      : "bg-emerald-400 animate-pulse";

  const statusLabel = done
    ? done.status === "success"
      ? "已完成"
      : done.status === "cancelled"
        ? "已停止"
        : "失败"
    : error
      ? "已断开"
      : "运行中";

  return (
    <div
      role="region"
      aria-label="审查进度"
      className={`fixed bottom-4 right-4 z-40 flex flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-950/95 text-zinc-100 shadow-[0_24px_64px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.06] backdrop-blur-xl transition-all duration-200 ${
        mini
          ? "w-[min(420px,calc(100vw-32px))]"
          : wide
            ? "w-[min(1160px,calc(100vw-32px))]"
            : "w-[min(780px,calc(100vw-32px))]"
      }`}
    >
      {/* Header */}
      <div className="flex items-center gap-2.5 border-b border-zinc-800/80 bg-zinc-900/40 px-4 py-2.5">
        <span className={`size-2 shrink-0 rounded-full ${statusTone}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13px] font-semibold tracking-tight text-zinc-100">
              {task.name} !{task.mr}
            </span>
            <span className="shrink-0 rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
              {statusLabel}
            </span>
          </div>
          {!mini && (
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
              <span>{task.rule}</span>
              <span className="text-zinc-600">·</span>
              <span className="font-mono text-[10.5px] text-zinc-400">
                {task.model}
              </span>
              {!done && (
                <>
                  <span className="text-zinc-600">·</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-zinc-500">
                    <Clock className="size-3" />
                    {formatDuration(elapsed)}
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
              className="size-7 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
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
            className="size-7 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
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
            className="size-7 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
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
            <div className="flex items-center gap-2 border-b border-zinc-800/60 bg-zinc-900/20 px-4 py-1.5 text-[11px] text-zinc-400">
              <Sparkles className="size-3 shrink-0 text-emerald-400/80" />
              <span className="truncate">{latestStage}</span>
              {globalLines.length > 1 && (
                <span className="ml-auto shrink-0 text-[10px] text-zinc-600">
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
              wide ? "h-[min(74vh,780px)]" : "h-[min(460px,56vh)]"
            } overflow-auto px-3.5 py-3 ${SCROLLBAR_CLS}`}
          >
            {!lines.length && !done && (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-500">
                <Loader2 className="size-4 animate-spin text-zinc-400" />
                <span>正在连接实时审查流…</span>
              </div>
            )}

            {axes.length > 0 ? (
              <div
                className={`grid items-start gap-3 ${axes.length > 1 ? "md:grid-cols-2" : ""}`}
              >
                {axes.map((axis) => (
                  <Pane
                    key={axis}
                    axis={axis}
                    live={!done}
                    lines={lines.filter((x) => x.axis === axis)}
                  />
                ))}
              </div>
            ) : (
              globalLines.length > 0 && (
                <div className="space-y-1.5 py-1">
                  {globalLines.map((x, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-2 text-[11.5px] text-zinc-400"
                    >
                      <span className="size-1.5 rounded-full bg-emerald-400/70" />
                      <span>{x.text}</span>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-3 border-t border-zinc-800/80 bg-zinc-900/35 px-4 py-2.5">
            {error ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-zinc-700 bg-transparent text-xs text-zinc-200 hover:bg-zinc-800 hover:text-white"
                onClick={() => reconnect(retry + 1)}
              >
                {error}，重新连接
              </Button>
            ) : done ? (
              <>
                <div className="flex min-w-0 items-center gap-2">
                  {done.status === "success" ? (
                    <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertCircle className="size-4 shrink-0 text-rose-400" />
                  )}
                  <span className="truncate text-[12.5px] font-medium text-zinc-200">
                    {done.status === "success"
                      ? done.conclusion || "未发现问题"
                      : done.error || done.conclusion || done.stage || "审查结束"}
                  </span>
                </div>
                <Button
                  onClick={() => inspect(done)}
                  size="sm"
                  className="h-7 gap-1 rounded-lg bg-zinc-100 px-3 text-xs font-medium text-zinc-950 hover:bg-white"
                >
                  查看完整报告
                  <ArrowUpRight className="size-3.5" />
                </Button>
              </>
            ) : (
              <>
                <span className="truncate text-[11px] text-zinc-500">
                  实时轨迹预览 · 最终结果以结构化审查报告为准
                </span>
                {stop && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 gap-1.5 rounded-lg border-rose-500/35 bg-rose-500/10 px-2.5 text-xs text-rose-300 hover:bg-rose-500/20 hover:text-rose-200"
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
