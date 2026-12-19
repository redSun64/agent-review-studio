# Architecture

## Overview

AgentReview is a single Go service with an embedded React UI and a subprocess-based agent runtime.

- **Backend**: Go (`main.go`, `gitlab.go`, `git.go`, `pi.go`, `progress.go`, `store.go`, `models.go`, `session.go`; Pi guard extension `guard.mjs`).
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS + shadcn/ui + lucide-react (`src/`), Markdown streaming via Streamdown (`src/Progress.tsx`).
- **Agent**: Pi Coding Agent CLI, invoked once per review (or twice in parallel for two-axis deep reviews).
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

## Review Modes

### Quick (Fast Agent Profile)

- Shares the same isolated `git worktree` (reusing the bare cache already fetched for diffing), native `--skill` loading, `read,grep,find,ls,submit_review` tools, and Manifest-First large-diff mode as Deep.
- Optimized for low latency: skips GitLab `/commits` and `/issues` API calls, runs single-axis (`standards` only), defaults to `CR_QUICK_THINKING=off` and `CR_QUICK_MAX_TURNS=6`.

### Deep

- Maintains a persistent bare Git cache under `DATA_DIR/repos/<instance>_<projectId>.git`, incrementally fetches `head_sha`/`base_sha`, and checks out an isolated detached `git worktree` per job (with `archive.zip` extraction fallback if `git` is unavailable).
- Uses native Pi read-only tools directly inside the worktree: `--tools read,grep,find,ls --extension guard.mjs` (no `bash`/`write`/`edit`).
- Syncs selected Skill packs into `<taskDir>/skills/` and loads them natively via `--skill`, preserving repo `AGENTS.md` context discovery.
- `guard.mjs` enforces `CR_MAX_TURNS` (default `20`) and `CR_TOKEN_BUDGET` with soft-braking (triggers at `maxTurns` or 85% token budget, allowing 3 grace turns to call `submit_review`; if still unfinished, `pi.go` runs a single no-tools wrap-up pass over collected notes so exploration work is never wasted).
- Every MR in a Git worktree receives a compact churn-sorted changed-file manifest and inspects diffs, commit history, and pre-change file versions on demand via safe read-only Git tools (`git_diff`, `git_log`, `git_show`) registered in `guard.mjs` (available to both the parent agent and `subagent` children).
- Default thinking level is `low` (`CR_THINKING`); when Matt Pocock `code-review` is selected and a spec exists, `standards` and `spec` axes run in parallel.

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
- Output is collected through the `submit_review` tool registered by `guard.mjs` (Tool-as-Output): the model submits `{ findings, resolved }` as structured tool arguments, `guard.mjs` validates priority/required fields and writes `<taskDir>/result.json`, and Go reads that file directly instead of parsing assistant message prose. Soft-braking blocks all exploration tools except `submit_review`.
- `parse()` consumes the `submit_review` result (and remains tolerant as a fallback), normalizes IDs (quotes/brackets/#/whitespace), assigns fresh IDs to unknown/duplicate new findings, ignores duplicate resolved IDs, and conservatively retains omitted old findings.
- Each `findings` item has `priority` (P0–P3), `axis`, `location`, Chinese `problem`, `fix`, `id`.

## Skill Injection

Skill packages are stored in SQLite (`config.Data[3]`). During inference, the selected pack's `SKILL.md` and `references/*.{md,txt}` are prepended to the prompt (up to 100 KB). Scripts are never executed. Pi's own skill loader is disabled (`--no-skills`) so Studio controls injection and axis separation.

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

- `studio`: single JSON config document (revisioned): projects, policies, skills, providers, GitLab instances, options.
- `tasks`: review/task records keyed by ID.
- `states`: per-MR/policy review baseline (last findings, commit SHA, base SHA, fingerprint).
- `sessions`: admin session digests with expiry.

Key Studio endpoints:

- `GET /api/studio/bootstrap`, `GET /api/studio/reviews`, `GET /api/studio/progress`
- `POST /api/studio/run`, `POST /api/studio/stop`
- `POST /api/studio/test`, `POST /api/studio/models/discover`, `POST /api/studio/models/delete`
- `POST /api/studio/save`
- `GET /api/studio/mrs?project=all&state=opened|merged&search=...`
- `GET /api/studio/repos`

## Safety and Limits

- Defaults for turn count, token budget and timeouts are unlimited so long reviews can complete; positive env values re-enable limits.
- `CR_JOB_SECONDS` / `CR_DEEP_TIMEOUT_MS` / `REVIEW_TIMEOUT_MS` / `CR_TOKEN_BUDGET` / `CR_MAX_TURNS` are optional.
- Running and queued jobs can be stopped via `POST /api/studio/stop`; running Pi subprocesses are cancelled via context, queued jobs are removed immediately, and status becomes `cancelled`.
- Published GitLab comments use a hidden legacy marker `<!-- pi-agent-cr:<policy> -->` and update the bot's existing summary note in place, so notes created by earlier releases keep being edited in place.
