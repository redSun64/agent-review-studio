# Architecture

## Overview

AgentReview Studio is a single Go service that serves the React UI and a subprocess-based agent runtime.

- **Backend**: Go (`main.go`, `gitlab.go`, `git.go`, `pi.go`, `progress.go`, `store.go`, `models.go`, `session.go`, `memory.go`, `redzone.go`; Pi guard extension `guard.mjs`).
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS + shadcn/ui + lucide-react (`src/`), Markdown streaming via Streamdown (`src/Progress.tsx`).
- **Agent**: Pi Coding Agent CLI, invoked once per review; the selected Skill may delegate up to two parallel read-only subagents for substantial changes.
- **Storage**: SQLite (`data/review.sqlite`) in WAL mode.

## Request and Job Flow

```text
GitLab Webhook/CI ──► auth + project match ──► submit job
Studio UI ──────────► POST /api/studio/run ──► submit job
                                                │
                         concurrent MR pool (per-MR serialized)
                                                │
                                            Job.run()
                                                │
                          ┌─────────────────────┴─────────────────────┐
                          │                                           │
              fetch MR + previous state                    reuse if same SHA/fingerprint
                          │                                     && not manual
                          ├─ incremental compare (if eligible)
                          │     └─ fallback to full MR diffs
                          ├─ deep: bare git cache + isolated worktree (archive fallback)
                          ├─ build prompt (skills + rules + old issues + diff)
                          ├─ spawn Pi CLI (--mode json) ──► Progress SSE
                          ├─ parse findings/resolved
                          ├─ carry over/resolve old findings
                          ├─ update GitLab MR comment (not for merged tests)
                          └─ persist task + review state
```

Up to `CR_MAX_CONCURRENT_JOBS` (default `3`) distinct MRs run concurrently, while tasks targeting the same MR (`j.lock`) are serialized. Newer commits automatically cancel in-flight and queued stale jobs for the same MR + policy (Cancel-on-Supersede), Webhook `close`/`merge`/`draft=true` events immediately stop active reviews, and rapid consecutive Webhook pushes are coalesced via `CR_WEBHOOK_DEBOUNCE_SEC` (default `5`s). Task records are persisted to SQLite, and tasks interrupted by a restart are marked failed on startup.

## Review Runtime & Policies

All reviews share one read-only Agent runtime:

- Maintains a persistent bare Git cache under `DATA_DIR/repos/<instance>_<projectId>.git`, incrementally fetches `head_sha`/`base_sha`, and checks out an isolated detached `git worktree` per job (with `archive.zip` extraction fallback if `git` is unavailable, then plain-diff fallback).
- Uses native Pi read-only tools directly inside the worktree (`read`, `grep`, `find`, `ls`, `subagent`, `submit_review`) plus read-only git tools (`git_diff`, `git_log`, `git_show` when a Git baseline is available); `guard.mjs` blocks shell/write access.
- Syncs selected Skill packs into `<taskDir>/skills/` and loads them natively via `--skill`, preserving repo `AGENTS.md` context discovery. When no worktree is available, `SKILL.md` text is injected into the prompt instead.
- `guard.mjs` enforces `CR_MAX_TURNS` and `CR_TOKEN_BUDGET` with soft-braking (triggers at `maxTurns` or 85% token budget, allowing grace turns to call `submit_review`; if still unfinished, `pi.go` runs a single no-tools wrap-up pass over collected notes so exploration work is never wasted).
- Every MR in a Git worktree receives a compact churn-sorted changed-file manifest and inspects diffs, commit history, and pre-change file versions on demand via the read-only Git tools (available to both the parent agent and `subagent` children).
- Policy profiles control model, Skill packs, turn limits, thinking level, CI gate, and follow-up behavior. The default `轻量审查` profile uses 6 turns / thinking `off`; `深度审查` uses 20 turns / thinking `low`. Both use the same engine; the built-in curated `code-review` Skill configures the two-axis review method (Architecture/Spec Alignment + Runtime Risk, Performance & Blast Radius, Security), while teams can import and select their own Skills.
- Before inference, `redzone.go` scans the diff for optional per-project sensitive path globs and deleted test assertions; hits are injected into the prompt, force the human-intervention tier to `high`, and may escalate the job to a configured stronger policy. Active review memories matching changed files are also injected as high-priority team constraints and their hit counters are incremented after a successful inference.

## Diff Collection and Incremental Re-review

`Job.diff` prefers a local unified diff generated from the persistent bare Git cache (`git diff --no-ext-diff --no-color -w -U3 <base> <head>`), with no default total-character cap (`MAX_DIFF_CHARS=0`); it falls back to GitLab `/merge_requests/:iid/diffs` pagination (`per_page=30`, max 67 pages) when local diff is unavailable. Pure renames, whitespace-only changes, mode-only changes and empty files are skipped without marking partial. Genuine failures (single file > 512KB, GitLab too-large/collapsed, explicit `MAX_DIFF_CHARS` overflow, or read failure) mark `partial=true` and record `skippedFiles`.

`Job.incrementalDiff` is used for non-manual reviews when a previous successful state exists for the same MR and policy:

- Requires same target `base_sha` and a different, valid previous `commitSha`.
- Calls GitLab repository compare (`from=<previous>&to=<current>&straight=true`).
- Falls back to full review when state is missing/partial, base changed, compare fails/overflows, or no reviewable changes are returned.

Reviews store the last `commitSha`, `baseSha`, `findings` and conclusion per MR + policy key. On re-review, old findings are passed by ID; confirmed fixes go to `resolved`, omitted old issues are conservatively kept open.

## Model Interaction and Findings Parsing

- Temporary `models.json` per run is generated from the stored Provider configuration (`baseUrl`, `api`, `apiKey`, selected model metadata).
- Pi runs with `--mode json`; `progress.go` parses `turn_start`, `message_update` (`thinking_delta`, `text_delta`), `tool_execution_start/end`, and `message_end` events. Model errors (`stopReason=error/aborted/length`) are propagated to the task error.
- Output is collected through the `submit_review` tool registered by `guard.mjs` (Tool-as-Output): the model submits `{ findings, resolved, arch_summary }` as structured tool arguments, `guard.mjs` validates priority/required fields and writes `<taskDir>/result.json`, and Go reads that file directly instead of parsing assistant message prose. Soft-braking blocks all exploration tools except `submit_review`. `collectPi()` also accumulates token usage and reported cost from Pi `message_end` events; the service derives estimated cost from provider input/output prices when available.
- `parse()` consumes the `submit_review` result (and remains tolerant as a fallback), normalizes IDs (quotes/brackets/#/whitespace), assigns fresh IDs to unknown/duplicate new findings, ignores duplicate resolved IDs, and conservatively retains omitted old findings.
- Each `findings` item has `priority` (P0–P3), optional `category` (`架构设计` / `需求一致性` / `性能风险` / `逻辑缺陷` / `影响面风险` / `安全`), `axis`, `location`, Chinese `problem`, `fix`, `id`. After inference, `assessIntervention()` computes a deterministic `high`/`medium`/`low` human-intervention tier and reason from finding severities, partial-review state, red-zone hits, file count, and dependency-manifest changes, using two per-policy selectors (`grading.highLevel`: `p0`/`p1`/`critical_p2`/`p2`, default `p1`; `grading.mediumLevel`: `off`/`p2`/`p2_change`/`p3_change`, default `p2_change`); the tier, reason, architecture summary, red-zone hits, and usage are stored on the task record and rendered in the MR comment and Studio detail drawer.

## Skill Injection

Skill packages are stored in SQLite (`config.Data[3]`). During inference, selected packs are synced into `<taskDir>/skills/` and loaded natively by Pi via `--skill`; when no worktree is available, their `SKILL.md` text is prepended to the prompt. Scripts are never executed. The built-in `code-review` pack is versioned and auto-upgraded on startup when its version or title changes.

## Progress Streaming

- `Progress` keeps a bounded ring (512 events) of transient events in memory.
- `GET /api/studio/progress?id=<taskId>` is an admin-authenticated SSE stream; polling loop sends new events at 40 ms intervals and a final `done` record.
- The UI renders `stage`, `thinking`, `text`, `tool`, and `result` events; `thinking`/`text` deltas are merged per axis and smoothed in the browser; assistant text uses Streamdown for streaming Markdown/code rendering.

## Webhooks and Authentication

- `POST /webhook?instance=<n>` and `POST /api/ci/review?instance=<n>` share project matching and secret validation.
- Webhook secret: a project-level Secret Token overrides the instance-level secret; if absent, the legacy instance secret is used. Comparison is constant-time.
- Only merge-request events trigger reviews: `open`, `reopen`, and `update` with an old revision or draft-to-ready. CI and Studio manual runs are separate paths.
- Studio API requires `X-Pi-Studio: 1` and either session cookie or `X-Admin-Token: <STUDIO_ADMIN_TOKEN>`.

## Storage and API Surface

`data/review.sqlite` tables:

- `studio`: single JSON config document (revisioned): projects (including optional red-zone and memory auto-approve settings), policies, skills, providers (including optional input/output token prices), GitLab instances, options.
- `tasks`: review/task records keyed by ID, including intervention tier/reason, architecture summary, red-zone hits, usage/cost, and memory hit IDs.
- `states`: per-MR/policy review baseline (last findings, commit SHA, base SHA, fingerprint).
- `memories`: review memories (`suppress` / `arch_rule`) with scope, project, path glob, rule/rationale, source (manual or MR comment), status (`pending` / `active` / `archived`), hit count, and timestamps; indexed by `(status, scope, instance, project_id)`. MR webhook `note` events are parsed asynchronously for `/ignore` and `/remember`, distilled via the project's model, deduplicated, optionally auto-approved by project role/username whitelist, and replied to on the MR.
- `sessions`: admin session digests with expiry.

Key Studio endpoints:

- `GET /api/studio/bootstrap`, `GET /api/studio/reviews`, `GET /api/studio/progress`
- `POST /api/studio/run`, `POST /api/studio/stop`
- `POST /api/studio/test`, `POST /api/studio/models/discover`, `POST /api/studio/models/delete`
- `POST /api/studio/save`
- `GET /api/studio/memories`, `POST /api/studio/memories/save`, `POST /api/studio/memories/delete`, `GET /api/studio/memories/export`
- `GET /api/studio/mrs?project=all&state=opened|merged&search=...`
- `GET /api/studio/repos`

## Safety and Limits

- Defaults for turn count, token budget and timeouts are unlimited so long reviews can complete; positive env values re-enable limits.
- `CR_JOB_SECONDS` / `CR_DEEP_TIMEOUT_MS` / `REVIEW_TIMEOUT_MS` / `CR_TOKEN_BUDGET` / `CR_MAX_TURNS` are optional.
- Running and queued jobs can be stopped via `POST /api/studio/stop`; running Pi subprocesses are cancelled via context, queued jobs are removed immediately, and status becomes `cancelled`.
- Published GitLab comments use a hidden legacy marker `<!-- pi-agent-cr:<policy> -->` and update the bot's existing summary note in place, so notes created by earlier releases keep being edited in place.
