import type { GradingConfig, GradingHighLevel, GradingMediumLevel, Policy } from "@/types";

/** Default rules for deterministic human-intervention grading. */
export const DEFAULT_GRADING: GradingConfig = {
  highLevel: "p1",
  mediumLevel: "p2_change",
};

export const GRADING_HIGH_OPTIONS: { value: GradingHighLevel; label: string }[] = [
  { value: "p0", label: "仅 P0" },
  { value: "p1", label: "P0 和 P1" },
  { value: "critical_p2", label: "P0、P1 及安全/架构 P2" },
  { value: "p2", label: "P0、P1 和全部 P2" },
];

export const GRADING_MEDIUM_OPTIONS: { value: GradingMediumLevel; label: string }[] = [
  { value: "off", label: "关闭（仅保留人工把关 / 常规放行）" },
  { value: "p2", label: "存在未升红 P1 / P2" },
  { value: "p2_change", label: "P1/P2、大改动或依赖变更" },
  { value: "p3_change", label: "P1/P2、多项 P3 或大改动/依赖变更" },
];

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
