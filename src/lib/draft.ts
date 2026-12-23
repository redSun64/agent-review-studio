import type { Draft, DraftData, Policy, Provider } from "@/types";

/** Blank form payload for each editor kind. */
export function emptyDraft(
  kind: number,
  providers: Provider[],
  selectedInstance: number,
): DraftData {
  switch (kind) {
    case 0:
      return {
        instance: selectedInstance,
        repos: [],
        policy: 0,
        trigger: "Webhook",
        on: true,
      };
    case 1:
      return {
        maxTurns: 12,
        thinking: "off",
        provider: providers[0]?.name,
        model: providers[0]?.models[0],
        skills: [0],
        gate: "仅报告",
        follow: true,
        name: "",
      };
    case 3:
      return { name: "", version: "1.0.0", info: "" };
    case 4:
      return { name: "", api: "OpenAI Completions", models: [], url: "" };
    case 5:
      return { name: "", url: "", repos: [] };
    default:
      return {};
  }
}

/**
 * Immutably set one editor field. Changing the connection URL invalidates any
 * typed-but-unsaved credential so a stale key is never sent to a new host.
 */
export function setDraftField(
  prev: Draft | null,
  key: string,
  value: unknown,
): Draft | null {
  if (!prev) return prev;
  const cleared: DraftData =
    key === "url" ? (prev.kind === 4 ? { apiKey: "" } : { token: "" }) : {};
  return {
    ...prev,
    data: { ...prev.data, ...cleared, [key]: value },
  };
}

/** Read-only sheets cannot be saved. */
export function isReadonly(kind: number, draft: Draft): boolean {
  return kind === 2 || (kind === 3 && draft.index >= 0);
}

/** Strip an optional `!` prefix and parse a positive MR IID, else 0. */
export function parseMrIid(value?: string): number {
  const raw = (value ?? "").trim().replace(/^!/, "");
  return /^[1-9][0-9]*$/.test(raw) ? Number(raw) : 0;
}

/** Whether the current sheet form is incomplete or invalid. */
export function isDraftBlocked(
  kind: number,
  draft: Draft,
  duplicate: boolean,
  providers: Provider[],
  rules: Policy[],
): boolean {
  const data = draft.data;
  if (kind === 6) {
    return duplicate || !parseMrIid(data.iid);
  }
  if (kind === 0) return draft.index < 0 && !(data.repos ?? []).length;
  if (!data.name?.trim()) return true;
  if (kind === 1 && !(data.skills ?? []).length) return true;
  if (kind === 4) {
    const models = data.models ?? [];
    if (!models.length || models.some((x) => !x.trim())) return true;
    if (providers.some((p, i) => i !== draft.index && p.name === data.name)) {
      return true;
    }
    if (rules.some((r) => r.provider === data.name && !models.includes(r.model))) {
      return true;
    }
  }
  if (kind >= 4 && !data.url) return true;
  return false;
}
