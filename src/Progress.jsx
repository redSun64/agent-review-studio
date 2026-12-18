import React, { useEffect, useRef, useState } from "react";
import {
  Minus,
  Maximize2,
  Minimize2,
  X,
  Activity,
  Brain,
  Wrench,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { Streamdown } from "streamdown";
import "streamdown/styles.css";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

function ToolOutput({ text }) {
  const lines = text.split("\n");
  const long = lines.length > 10 || text.length > 1000;
  const [open, setOpen] = useState(!long);
  const err = text.startsWith("错误：");
  return (
    <div
      className={`rounded-lg border ${err ? "border-red-500/30 bg-red-500/5" : "border-zinc-800 bg-zinc-900/50"}`}
    >
      <button
        type="button"
        className={`flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] hover:bg-zinc-800/60 ${err ? "text-red-300" : "text-zinc-400"}`}
        onClick={() => long && setOpen(!open)}
      >
        {long ? (
          open ? (
            <ChevronDown className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" />
          )
        ) : (
          <span className="shrink-0 text-zinc-500">↳</span>
        )}
        <span className="flex-1">
          {err
            ? "工具错误"
            : open
              ? "工具结果"
              : `工具结果 · ${lines.length} 行 · ${text.length} 字符`}
        </span>
        {long && (
          <span className="text-[10px] text-zinc-500">
            {open ? "收起" : "展开"}
          </span>
        )}
      </button>
      {open && (
        <pre
          className={`max-h-64 overflow-auto whitespace-pre-wrap break-all border-t px-2.5 py-2 text-[11px] leading-5 ${err ? "border-red-500/20 text-red-200" : "border-zinc-800 text-zinc-300"}`}
        >
          {text}
        </pre>
      )}
    </div>
  );
}

function ToolCall({ text }) {
  const i = text.indexOf(" ");
  const name = i < 0 ? text : text.slice(0, i);
  const args = i < 0 ? "" : text.slice(i + 1);
  return (
    <div className="flex items-start gap-2 rounded-lg border border-sky-500/20 bg-sky-500/5 px-2.5 py-2">
      <Wrench className="size-3.5 mt-0.5 shrink-0 text-sky-400" />
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-sky-300">
          调用工具 <span className="font-semibold text-sky-200">{name}</span>
        </div>
        {args && (
          <code className="mt-0.5 block whitespace-pre-wrap break-all text-[11px] leading-5 text-sky-300/80">
            {args}
          </code>
        )}
      </div>
    </div>
  );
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
      const step = Math.max(1, Math.min(24, Math.ceil(remaining * 0.1)));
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
  return (
    <pre className={className}>{targetRef.current.slice(0, shown)}</pre>
  );
}

function PaneLine({ x, live }) {
  if (x.kind === "stage")
    return (
      <div className="flex items-center gap-2 py-1 text-[10px] text-zinc-500">
        <span className="h-px flex-1 bg-zinc-800" />
        <span className="shrink-0">{x.text}</span>
        <span className="h-px flex-1 bg-zinc-800" />
      </div>
    );
  if (x.kind === "thinking")
    return (
      <div className="border-l-2 border-amber-400/40 pl-3">
        <div className="flex items-center gap-1 text-[10px] text-amber-300/70">
          <Brain className="size-3" />
          思考
        </div>
        <StreamText
          text={x.text}
          className="mt-1 whitespace-pre-wrap break-words font-sans text-[12px] leading-6 text-zinc-400"
        />
      </div>
    );
  if (x.kind === "tool") return <ToolCall text={x.text} />;
  if (x.kind === "result") return <ToolOutput text={x.text} />;
  if (x.kind === "text")
    return (
      <Streamdown
        mode="streaming"
        animated
        isAnimating={live}
        parseIncompleteMarkdown
        className="break-words font-sans text-[13px] leading-6 text-zinc-100 [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-2 [&_ol]:my-2 [&_pre]:my-2 [&_table]:my-2"
      >
        {x.text}
      </Streamdown>
    );
  return (
    <div className="break-words text-[11px] text-zinc-400">{x.text}</div>
  );
}

function Pane({ axis, lines, live }) {
  const isSpec = axis === "spec" || axis.startsWith("spec#");
  const shardSuffix = axis.includes("#") ? ` · 分片 ${axis.split("#")[1]}` : "";
  const title = (isSpec ? "需求一致性" : "代码规范") + shardSuffix;
  const sub = (isSpec ? "Spec" : "Standards") + (axis.includes("#") ? ` #${axis.split("#")[1]}` : "");
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/30">
      <header className="flex items-center gap-2 border-b border-zinc-800 bg-zinc-900/70 px-3 py-2">
        <span
          className={`size-1.5 rounded-full ${isSpec ? "bg-sky-400" : "bg-emerald-400"}`}
        />
        <span className="text-[11px] font-semibold tracking-wide text-zinc-200">
          {title}
        </span>
        <span className="text-[10px] text-zinc-500">{sub}</span>
      </header>
      <div className="space-y-3 p-3">
        {!lines.length ? (
          <div className="text-[11px] text-zinc-600">等待模型输出…</div>
        ) : (
          lines.map((x, i) => <PaneLine key={i} x={x} live={live} />)
        )}
      </div>
    </section>
  );
}

export function Progress({ task, close, inspect, stop }) {
  const [mini, collapse] = useState(false),
    [wide, setWide] = useState(false),
    [lines, setLines] = useState([]),
    [done, finish] = useState(null),
    [retry, reconnect] = useState(0),
    [error, fail] = useState("");
  const box = useRef(null),
    following = useRef(true);
  useEffect(() => {
    const ctl = new AbortController();
    fail("");
    setLines([]);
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
                if (
                  lastIndex >= 0 &&
                  out[lastIndex].kind === x.kind
                ) {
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
    if (box.current && following.current)
      box.current.scrollTop = box.current.scrollHeight;
  }, [lines, mini, wide, done]);
  const globalLines = lines.filter((x) => !x.axis);
  const axes = [...new Set(lines.map((x) => x.axis).filter(Boolean))];
  axes.sort((a, b) => (a === "standards" ? -1 : b === "standards" ? 1 : 0));
  return (
    <Card
      className={`fixed z-40 bottom-4 right-4 gap-2 border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl ${
        wide
          ? "w-[min(1150px,calc(100vw-32px))]"
          : "w-[min(820px,calc(100vw-32px))]"
      }`}
      aria-label="审查进度"
    >
      <CardHeader className="flex items-center gap-2 border-b border-zinc-800/80 pb-3">
        <Activity className="size-4 text-emerald-400 shrink-0" />
        <CardTitle className="truncate flex-1 text-zinc-100">
          {task.name} !{task.mr}
        </CardTitle>
        <Badge
          variant="outline"
          className="border-zinc-700 bg-transparent text-zinc-300"
        >
          {done
            ? "已结束"
            : error
              ? "连接中断"
              : task.test
                ? "已合并 MR"
                : "审查进度"}
        </Badge>
        {!mini && (
          <Button
            size="icon"
            variant="ghost"
            className="text-zinc-300 hover:bg-zinc-800 hover:text-white"
            aria-label={wide ? "还原窗口" : "放大窗口"}
            onClick={() => setWide(!wide)}
          >
            {wide ? <Minimize2 /> : <Maximize2 />}
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          className="text-zinc-300 hover:bg-zinc-800 hover:text-white"
          aria-label={mini ? "展开进度" : "收起进度"}
          onClick={() => collapse(!mini)}
        >
          {mini ? <Maximize2 /> : <Minus />}
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="text-zinc-300 hover:bg-zinc-800 hover:text-white"
          aria-label="关闭进度"
          onClick={close}
        >
          <X />
        </Button>
      </CardHeader>
      {!mini && (
        <CardContent className="space-y-3">
          <p className="text-xs text-zinc-400">
            {task.rule} · {task.model}
          </p>
          <div
            ref={box}
            onScroll={(e) => {
              const x = e.currentTarget;
              following.current =
                x.scrollHeight - x.scrollTop - x.clientHeight < 36;
            }}
            className={`${
              wide ? "h-[min(76vh,800px)]" : "h-[min(480px,58vh)]"
            } dark overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-zinc-100`}
          >
            {!lines.length && !done && (
              <div className="text-xs text-zinc-500">正在连接…</div>
            )}
            {globalLines.length > 0 && (
              <div className="mb-3 space-y-1.5">
                {globalLines.map((x, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-2 text-[10px] text-cyan-300/70"
                  >
                    <span className="h-px flex-1 bg-zinc-800" />
                    <span>{x.text}</span>
                    <span className="h-px flex-1 bg-zinc-800" />
                  </div>
                ))}
              </div>
            )}
            {axes.length > 0 && (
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
            )}
          </div>
          {error && (
            <Button
              variant="outline"
              className="border-zinc-700 bg-transparent text-zinc-200 hover:bg-zinc-800 hover:text-white"
              onClick={() => reconnect(retry + 1)}
            >
              {error}，重新连接
            </Button>
          )}
          {done ? (
            <div className="flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-3">
              <span className="text-sm break-all text-zinc-200">
                {done.status === "success"
                  ? "Review 完成 · " + (done.conclusion || "未发现问题")
                  : done.error || done.conclusion || done.stage || "审查结束"}
              </span>
              <Button onClick={() => inspect(done)} size="sm">
                查看结果
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] text-zinc-500">
                实时展示模型思考、正文与工具调用；中间内容可能未经验证，最终以中文审查结果为准。
              </p>
              {stop && (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0 border-red-500/40 bg-transparent text-red-300 hover:bg-red-500/10 hover:text-red-200"
                  onClick={stop}
                >
                  停止任务
                </Button>
              )}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
