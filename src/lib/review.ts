import type { Policy } from "@/types";

/** Mirror the backend's maxTurns/thinking defaults for policy summaries. */
export function policyTurns(
  r: Pick<Policy, "maxTurns" | "thinking" | "mode"> | null | undefined,
): number {
  return r?.maxTurns || (r?.mode === "深度" ? 20 : 6);
}

export function policyThinking(
  r: Pick<Policy, "maxTurns" | "thinking" | "mode"> | null | undefined,
): string {
  return r?.thinking || (r?.mode === "深度" ? "low" : "off");
}

export function policySummary(
  r: Pick<Policy, "maxTurns" | "thinking" | "mode"> | null | undefined,
): string {
  const parts = [`${policyTurns(r)} 轮`];
  const thinking = policyThinking(r);
  if (thinking && thinking !== "off") parts.push(`思考 ${thinking}`);
  return parts.join(" · ");
}
