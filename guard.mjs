import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

// Guard + structured submission + read-only subagent extension for Pi review runs.
// - Exposes `submit_review` as the only accepted final output channel (parent only).
// - Exposes `subagent` for read-only parallel delegation to isolated Pi subprocesses (parent only).
// - Soft-brakes exploration so the model converges cleanly instead of being hard-aborted.
export default function (pi) {
  const isSubagent = process.env.CR_IS_SUBAGENT === "1";
  const budget = Number(process.env.CR_TOKENS || 0);
  const maxTurns = Number(process.env.CR_MAX_TURNS || 0);
  const limitFile = process.env.CR_LIMIT || "";
  const softFile = process.env.CR_SOFT_LIMIT || "";
  const resultFile = process.env.CR_RESULT || "";

  let usedTokens = 0;
  let turns = 0;
  let braking = false;
  let brakeTurns = 0;
  let brakeReason = "";
  let submitted = false;

  const writeFileSafe = (file, reason) => {
    if (file) {
      try {
        fs.writeFileSync(file, reason);
      } catch {}
    }
  };

  const engageBrake = (reason) => {
    if (braking) return;
    braking = true;
    brakeReason = reason;
    writeFileSafe(softFile, reason);
  };

  const validateReview = (args) => {
    const errors = [];
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      return ["参数必须是对象"];
    }
    if (!Array.isArray(args.findings)) errors.push("findings 必须是数组");
    if (!Array.isArray(args.resolved)) errors.push("resolved 必须是数组");
    if (Array.isArray(args.findings)) {
      args.findings.forEach((f, i) => {
        if (!f || typeof f !== "object" || Array.isArray(f)) {
          errors.push(`findings[${i}] 必须是对象`);
          return;
        }
        if (!["P0", "P1", "P2", "P3"].includes(f.priority)) {
          errors.push(`findings[${i}].priority 必须是 P0/P1/P2/P3`);
        }
        for (const key of ["location", "problem", "fix"]) {
          if (typeof f[key] !== "string" || !f[key].trim()) {
            errors.push(`findings[${i}].${key} 必须是非空字符串`);
          }
        }
        if (f.id !== undefined && typeof f.id !== "string") {
          errors.push(`findings[${i}].id 必须是字符串`);
        }
        if (f.category !== undefined && typeof f.category !== "string") {
          errors.push(`findings[${i}].category 必须是字符串`);
        }
      });
    }
    if (Array.isArray(args.resolved)) {
      args.resolved.forEach((id, i) => {
        if (typeof id !== "string" || !id.trim()) {
          errors.push(`resolved[${i}] 必须是非空字符串`);
        }
      });
    }
    return errors;
  };

  const runReadOnlySubagent = (task, idx) =>
    new Promise((resolve) => {
      const role = String(task?.role || `子代理 #${idx + 1}`).trim();
      const taskPrompt = String(task?.prompt || "").trim();
      if (!taskPrompt) {
        resolve({ role, ok: false, toolCalls: 0, output: "子任务 prompt 不能为空" });
        return;
      }
      const piExe = process.env.CR_PI_EXE || "pi";
      const piScript = process.env.CR_PI_SCRIPT || "";
      const provider = process.env.CR_PROVIDER || "";
      const model = process.env.CR_MODEL || "";
      const thinking = process.env.CR_SUBAGENT_THINKING || process.env.CR_THINKING || "off";
      const skillDir = process.env.CR_SKILL_DIR || "";
      const extPath = process.env.CR_EXT_PATH || path.resolve("guard.mjs");
      const childTurns = Math.max(2, Math.min(12, Number(task?.maxTurns) || 8));

      const args = [];
      if (piScript) args.push(piScript);
      args.push(
        "--no-session",
        "--no-extensions",
        "--no-prompt-templates",
        "--thinking",
        thinking,
        "--provider",
        provider,
        "--model",
        model,
        "--extension",
        extPath,
        "--tools",
        "read,grep,find,ls",
        "--mode",
        "json",
        "-p",
      );
      if (skillDir) {
        args.splice(args.length - 3, 0, "--skill", skillDir);
      }

      const childEnv = {
        ...process.env,
        CR_IS_SUBAGENT: "1",
        CR_MAX_TURNS: String(childTurns),
        CR_TOKENS: "0",
        CR_LIMIT: "",
        CR_SOFT_LIMIT: "",
        CR_RESULT: "",
      };

      const child = spawn(piExe, args, {
        cwd: process.cwd(),
        env: childEnv,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let buf = "";
      let lastText = "";
      let toolCalls = 0;
      let errText = "";

      const handleLine = (line) => {
        const s = line.trim();
        if (!s || !s.startsWith("{")) return;
        try {
          const ev = JSON.parse(s);
          if (ev.type === "tool_execution_start") {
            toolCalls++;
          } else if (ev.type === "message_end" && ev.message?.role === "assistant") {
            const parts = Array.isArray(ev.message.content) ? ev.message.content : [];
            const txt = parts
              .filter((c) => c?.type === "text" && typeof c.text === "string")
              .map((c) => c.text)
              .join("");
            if (txt.trim()) lastText = txt.trim();
            if (ev.message.errorMessage) errText = ev.message.errorMessage;
          }
        } catch {}
      };

      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const ln of lines) handleLine(ln);
      });
      child.stderr.on("data", (chunk) => {
        if (errText.length < 400) errText += chunk.toString("utf8");
      });

      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {}
      }, 180000);

      child.on("close", (code) => {
        clearTimeout(timer);
        if (buf.trim()) handleLine(buf);
        const clipped = lastText.length > 16000 ? lastText.slice(0, 16000) + "\n…(已截断)" : lastText;
        if (clipped) {
          resolve({ role, ok: true, toolCalls, output: clipped });
        } else {
          resolve({
            role,
            ok: false,
            toolCalls,
            output: errText.trim() || `子代理退出异常 (code=${code})`,
          });
        }
      });

      const fullPrompt =
        `你是只读代码审查子代理（角色：${role}）。当前工作目录即目标提交的只读仓库，可按需使用 read / grep / find / ls 核实代码（最多 ${childTurns} 轮）。` +
        `禁止尝试修改文件或调用子代理。完成后请直接用简洁中文输出你负责维度的具体发现（含文件路径、行号、触发条件、影响与修复建议），供主代理汇总。\n\n` +
        taskPrompt;
      child.stdin.end(fullPrompt);
    });

  if (!isSubagent) {
    pi.registerTool({
      name: "subagent",
      label: "Run read-only subagents",
      description:
        "并行派生 1-4 个独立的只读子代理（例如分别负责代码规范、需求一致性、安全鉴权或不同模块），每个子代理拥有独立上下文和只读仓库工具（read/grep/find/ls），完成后返回各自结论供主代理汇总。",
      promptSnippet: "并行派生只读子代理拆分审查维度（1-4 个任务）",
      promptGuidelines: [
        "当启用了多个审查维度或 Skill 建议拆分独立视角（如规范审查、需求核对、安全审计）时，可调用 subagent 并行执行，再由你统一去重汇总后调用 submit_review。",
        "每个子任务的 prompt 需自包含（说明要检查的目标文件或 .pi-review-diff/ 补丁路径及关注点），单次最多 4 个并行任务。",
      ],
      parameters: {
        type: "object",
        properties: {
          tasks: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: {
              type: "object",
              properties: {
                role: {
                  type: "string",
                  description: "子代理角色名称，如「代码规范」「需求一致性」「安全审计」",
                },
                prompt: {
                  type: "string",
                  description: "自包含的子任务说明（包含需要关注的维度、文件路径或需求依据）",
                },
                maxTurns: {
                  type: "number",
                  description: "可选，子代理最大探索轮数（默认 8，上限 12）",
                },
              },
              required: ["role", "prompt"],
            },
          },
        },
        required: ["tasks"],
      },
      async execute(_toolCallId, params) {
        const list = Array.isArray(params?.tasks) ? params.tasks.slice(0, 4) : [];
        if (list.length === 0) {
          throw new Error("subagent 至少需要 1 个任务");
        }
        const results = await Promise.all(list.map((t, i) => runReadOnlySubagent(t, i)));
        const text = results
          .map(
            (r) =>
              `### [${r.role}] (${r.ok ? "完成" : "失败"} · ${r.toolCalls} 次工具调用)\n${r.output}`,
          )
          .join("\n\n---\n\n");
        return {
          content: [{ type: "text", text }],
          details: { count: results.length },
        };
      },
    });

    pi.registerTool({
      name: "submit_review",
      label: "Submit review",
      description:
        "提交最终代码审查结果。完成审查后必须调用一次；不要在聊天正文中输出 JSON。",
      promptSnippet: "提交最终代码审查结果（findings 与 resolved）",
      promptGuidelines: [
        "完成审查后必须调用 submit_review 工具提交最终结果，不要在聊天正文中输出 JSON。",
        "submit_review 必须包含 findings 和 resolved 两个数组；findings 每项包含 priority(P0-P3)、location、problem、fix（可选 category 标注维度如「代码规范」「需求一致性」「安全」），历史问题沿用原 id，新问题 id 留空。",
      ],
      parameters: {
        type: "object",
        properties: {
          findings: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: {
                  type: "string",
                  description: "历史问题沿用原 id；新问题留空字符串",
                },
                category: {
                  type: "string",
                  description: "可选，问题所属审查维度（如 代码规范 / 需求一致性 / 安全 / 性能）",
                },
                priority: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
                location: { type: "string" },
                problem: { type: "string" },
                fix: { type: "string" },
              },
              required: ["priority", "location", "problem", "fix"],
            },
          },
          resolved: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["findings", "resolved"],
      },
      async execute(_toolCallId, params) {
        if (submitted) {
          throw new Error("审查结果已经提交，无需重复提交。");
        }
        const errors = validateReview(params);
        if (errors.length) {
          throw new Error("submit_review 校验失败：" + errors.join("；"));
        }
        if (!resultFile) {
          throw new Error("未配置审查结果保存路径");
        }
        fs.writeFileSync(
          resultFile,
          JSON.stringify({
            findings: params.findings,
            resolved: params.resolved,
          }),
        );
        submitted = true;
        return {
          content: [
            {
              type: "text",
              text: "审查结果已提交并通过校验，请结束本次任务。",
            },
          ],
          details: { submitted: true },
          terminate: true,
        };
      },
    });
  }

  pi.on("tool_call", async (event) => {
    const name = event?.toolName || "";
    if (isSubagent && (name === "subagent" || name === "submit_review")) {
      return {
        block: true,
        reason: "子代理不可调用此工具，请直接输出中文审查结论。",
      };
    }
    if (submitted) {
      return {
        block: true,
        reason: "审查结果已提交，请停止调用工具并结束任务。",
        terminate: true,
      };
    }
    if (!isSubagent && name === "submit_review") return;
    if (braking) {
      return {
        block: true,
        reason: isSubagent
          ? `${brakeReason}。请立即停止调用工具，直接用简洁中文输出你已核实的审查结论。`
          : `${brakeReason}。请立即调用 submit_review 工具提交最终审查结果，不要继续调用其他工具，也不要在正文中输出 JSON。`,
      };
    }
  });

  pi.on("turn_end", async (e, ctx) => {
    if (submitted) {
      ctx.abort();
      return;
    }
    const u = e?.message?.usage || {};
    usedTokens += u.totalTokens || (u.input || 0) + (u.output || 0);
    turns++;

    if (!braking) {
      if (maxTurns > 0 && turns >= maxTurns) {
        engageBrake(`已达到最大探索轮次 ${maxTurns}`);
      } else if (budget > 0 && usedTokens >= Math.floor(budget * 0.85)) {
        engageBrake(`Token 消耗已达预算 85%（${usedTokens}/${budget}）`);
      }
      return;
    }

    // Already braking: give the model up to 3 grace turns to wrap up before hard-aborting.
    brakeTurns++;
    if (brakeTurns >= 3) {
      writeFileSafe(limitFile, `${brakeReason}，连续 ${brakeTurns} 轮未提交已强制收尾`);
      ctx.abort();
    } else if (budget > 0 && usedTokens >= Math.ceil(budget * 1.15)) {
      writeFileSafe(limitFile, `Token 消耗超出预算上限（${usedTokens}/${budget}）`);
      ctx.abort();
    }
  });
}
