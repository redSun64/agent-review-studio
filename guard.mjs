import fs from "node:fs";

// Guard extension for native Pi read-only runs.
// Uses soft-braking so hitting turn/token limits forces graceful JSON output
// instead of abruptly aborting and discarding prior exploration work.
export default function (pi) {
  const budget = Number(process.env.CR_TOKENS || 0);
  const maxTurns = Number(process.env.CR_MAX_TURNS || 0);
  const limitFile = process.env.CR_LIMIT || "";
  const softFile = process.env.CR_SOFT_LIMIT || "";

  let usedTokens = 0;
  let turns = 0;
  let braking = false;
  let brakeTurns = 0;
  let brakeReason = "";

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

  pi.on("tool_call", async () => {
    if (braking) {
      return {
        block: true,
        reason: `${brakeReason}。请立即停止调用任何工具，直接基于你已掌握的全部信息输出最终 JSON 结果。`,
      };
    }
  });

  pi.on("turn_end", async (e, ctx) => {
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

    // Already braking: give the model up to 3 grace turns to stop calling tools
    // and emit the final JSON cleanly before hard-aborting.
    brakeTurns++;
    if (brakeTurns >= 3) {
      writeFileSafe(limitFile, `${brakeReason}，连续 ${brakeTurns} 轮未收敛已强制收尾`);
      ctx.abort();
    } else if (budget > 0 && usedTokens >= Math.ceil(budget * 1.15)) {
      writeFileSafe(limitFile, `Token 消耗超出预算上限（${usedTokens}/${budget}）`);
      ctx.abort();
    }
  });
}
