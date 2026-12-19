import type { Policy } from "@/types";

/** Default thresholds for deterministic human-intervention grading (0 disables a rule). */
export const DEFAULT_GRADING = {
  highP0: 1,
  highP1: 1,
  highCriticalP2: 2,
  mediumP2: 3,
  mediumP3: 3,
  largeFiles: 15,
} as const;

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
