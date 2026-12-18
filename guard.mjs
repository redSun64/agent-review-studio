import fs from "node:fs";

// Guard + structured submission extension for Pi review runs.
// - Exposes submit_review as the only accepted output channel.
// - Soft-brakes exploration so the model can call submit_review instead of
//   being hard-aborted and losing prior analysis.
export default function (pi) {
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

  pi.registerTool({
    name: "submit_review",
    label: "Submit review",
    description:
      "提交最终代码审查结果。完成审查后必须调用一次；不要在聊天正文中输出 JSON。",
    promptSnippet: "提交最终代码审查结果（findings 与 resolved）",
    promptGuidelines: [
      "完成审查后必须调用 submit_review 工具提交最终结果，不要在聊天正文中输出 JSON。",
      "submit_review 必须包含 findings 和 resolved 两个数组；findings 每项包含 priority(P0-P3)、location、problem、fix，历史问题沿用原 id，新问题 id 留空。",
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

  pi.on("tool_call", async (event) => {
    const name = event?.toolName || "";
    if (submitted) {
      return {
        block: true,
        reason: "审查结果已提交，请停止调用工具并结束任务。",
        terminate: true,
      };
    }
    if (name === "submit_review") return;
    if (braking) {
      return {
        block: true,
        reason: `${brakeReason}。请立即调用 submit_review 工具提交最终审查结果，不要继续调用其他工具，也不要在正文中输出 JSON。`,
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

    // Already braking: give the model up to 3 grace turns to submit_review
    // before hard-aborting.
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
