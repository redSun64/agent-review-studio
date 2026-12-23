// Shared domain types. Backend payloads are loosely typed JSON maps, so only
// the fields the UI actually reads are modelled.

export type Priority = "P0" | "P1" | "P2" | "P3";

export interface Finding {
  id: string;
  priority: Priority | string;
  location: string;
  problem: string;
  fix?: string;
  category?: string;
  axis?: string;
}

export interface ResolvedFinding {
  id: string;
  problem: string;
}

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  totalTokens?: number;
  estimatedCost?: number;
}

export interface RedZoneConfig {
  enabled: boolean;
  paths: string[];
  checkTestDeletion: boolean;
  escalatePolicy: number;
}

export interface MemoryAutoApproveConfig {
  mode: "off" | "maintainers" | "whitelist";
  users: string[];
}

export interface MemoryItem {
  id: string;
  scope: "project" | "global";
  instance: number;
  projectId: number;
  projectName?: string;
  pathPattern: string;
  kind: "suppress" | "arch_rule";
  rule: string;
  rationale?: string;
  source?: string;
  sourceMrIid?: number;
  sourceFindingId?: string;
  sourceComment?: string;
  createdBy?: string;
  status: "pending" | "active" | "archived";
  hitCount: number;
  lastHitAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MemoryStats {
  total: number;
  active: number;
  pending: number;
  archived: number;
  totalHits: number;
  ignoreCount: number;
  archRuleCount: number;
}

export type GradingHighLevel = "p0" | "p1" | "critical_p2" | "p2";
export type GradingMediumLevel = "off" | "p2" | "p2_change" | "p3_change";

export interface GradingConfig {
  highLevel: GradingHighLevel;
  mediumLevel: GradingMediumLevel;
}

export interface ReviewRecord {
  id: string;
  status: string;
  projectId?: number;
  projectName?: string;
  instance?: number;
  mrIid?: number;
  mrTitle?: string;
  policy?: number;
  policyName?: string;
  model?: string;
  conclusion?: string;
  stage?: string;
  error?: string;
  commitSha?: string;
  createdAt?: string;
  finishedAt?: string;
  mergedTest?: boolean;
  triggerReason?: string;
  incremental?: boolean;
  partial?: boolean;
  specSkipped?: boolean;
  url?: string;
  interventionLevel?: string;
  interventionLabel?: string;
  interventionReason?: string;
  archSummary?: string[];
  redZoneHits?: string[];
  escalated?: boolean;
  escalateReason?: string;
  memoryHitIds?: string[];
  usage?: TokenUsage;
  findings?: Finding[];
  resolved?: ResolvedFinding[];
}

export interface Project {
  id?: number;
  instance: number;
  name: string;
  policy: number;
  trigger: string;
  on: boolean;
  repos?: string[];
  secret?: string;
  hasSecret?: boolean;
  redZone?: RedZoneConfig;
  memoryAutoApprove?: MemoryAutoApproveConfig;
}

export interface Policy {
  name: string;
  title?: string;
  maxTurns?: number;
  thinking?: string;
  mode?: string;
  provider: string;
  model: string;
  skills: number[];
  gate: string;
  follow: boolean;
  grading?: GradingConfig;
}

export interface SkillPack {
  name: string;
  title?: string;
  version: string;
  info?: string;
  source?: string;
  files?: Record<string, string>;
}

export interface Provider {
  name: string;
  api: string;
  url: string;
  models: string[];
  apiKey?: string;
  hasKey?: boolean;
  inputPrice?: number;
  outputPrice?: number;
}

export interface GitlabHost {
  name: string;
  url: string;
  token?: string;
  hasToken?: boolean;
}

/** `data` index order returned by `studio/bootstrap`. */
export type ConfigData = [
  Project[],
  Policy[],
  unknown[],
  SkillPack[],
  Provider[],
  GitlabHost[],
];

export interface StudioSettings {
  maxConcurrentJobs: number;
}

export interface StudioConfig {
  revision: number;
  stamp?: number;
  data: ConfigData;
  reviews: ReviewRecord[];
  memoryStats?: MemoryStats;
  settings?: StudioSettings;
}

export interface RepoOption {
  id?: number;
  name: string;
}

export interface MrRow {
  project: number;
  projectId: number;
  instance?: number;
  projectName?: string;
  iid: number;
  title: string;
  state: string;
  url?: string;
  author?: string;
  draft?: boolean;
  sourceBranch?: string;
  targetBranch?: string;
  mergedAt?: string;
  updatedAt?: string;
}

/** A running/queued review as shown in the queue card. */
export interface QueueJob {
  id: string;
  project: number;
  test?: boolean;
  mr: number;
  title?: string;
  source?: string;
  stage?: string;
  rule: { name: string; model: string };
}

/** Payload for the live progress window. */
export interface MonitorTask {
  id: string;
  name: string;
  mr: number;
  test?: boolean;
  rule: string;
  model: string;
}

/** Editable form payload; each editor kind fills a different subset. */
export interface DraftData {
  // Common editable fields (project / policy / skill / provider / host / run).
  name?: string;
  title?: string;
  version?: string;
  info?: string;
  url?: string;
  api?: string;
  apiKey?: string;
  hasKey?: boolean;
  token?: string;
  hasToken?: boolean;
  secret?: string;
  hasSecret?: boolean;
  models?: string[];
  instance?: number;
  repos?: string[];
  policy?: number;
  trigger?: string;
  on?: boolean;
  maxTurns?: number;
  thinking?: string;
  provider?: string;
  model?: string;
  skills?: number[];
  gate?: string;
  follow?: boolean;
  zip?: string;
  files?: Record<string, string>;
  source?: string;
  project?: number;
  iid?: string;
  mergedTest?: boolean;
  mrTitle?: string;
  mrState?: string;
  selected?: unknown;

  // Review detail (kind 2) rendered read-only.
  id?: string | number;
  status?: string;
  projectName?: string;
  mrIid?: number;
  policyName?: string;
  conclusion?: string;
  stage?: string;
  error?: string;
  commitSha?: string;
  incremental?: boolean;
  specSkipped?: boolean;
  redZone?: RedZoneConfig;
  memoryAutoApprove?: MemoryAutoApproveConfig;
  grading?: GradingConfig;
  inputPrice?: number;
  outputPrice?: number;
  interventionLevel?: string;
  interventionLabel?: string;
  interventionReason?: string;
  archSummary?: string[];
  redZoneHits?: string[];
  escalated?: boolean;
  escalateReason?: string;
  usage?: TokenUsage;
  findings?: Finding[];
  resolved?: ResolvedFinding[];
}

export interface Draft {
  kind: number;
  index: number;
  data: DraftData;
}

/** One streamed progress chunk from `studio/progress`. */
export interface TimelineLine {
  axis?: string;
  kind: string;
  text: string;
  callId?: string;
  at?: string;
}

/** Result payload of `studio/progress` (task record). */
export interface TaskResult {
  id: string;
  status: string;
  conclusion?: string;
  error?: string;
  stage?: string;
}

/** Tool call parsed from a streamed `tool` line. */
export interface ParsedToolCall {
  name: string;
  rawArgs: string;
  args: Record<string, any> | null;
}
