# Architecture

## Overview

Pi Review Studio is a single Go service with an embedded React UI and a subprocess-based agent runtime.

- **Backend**: Go (`main.go`, `gitlab.go`, `pi.go`, `progress.go`, `store.go`, `models.go`, `session.go`, `readonly.mjs`).
- **Frontend**: React 19 + Vite + Tailwind CSS + shadcn/ui + lucide-react (`src/`), Markdown streaming via Streamdown (`src/Progress.jsx`).
- **Agent**: Pi Coding Agent CLI, invoked once per review (or twice in parallel for two-axis deep reviews).
- **Storage**: SQLite (`data/review.sqlite`) in WAL mode.

## Request and Job Flow

```text
GitLab Webhook/CI ──► auth + project match ──► submit job
Studio UI ──────────► POST /api/studio/run ──► submit job
                                                │
                                         global FIFO queue
                                                │
                                            Job.run()
                                                │
                          ┌─────────────────────┴─────────────────────┐
                          │                                           │
              fetch MR + previous state                    reuse if same SHA/fingerprint
                          │                                     && not manual
                          ├─ incremental compare (if eligible)
                          │     └─ fallback to full MR diffs
                          ├─ deep: download repo archive snapshot
                          ├─ build prompt (skills + rules + old issues + diff)
                          ├─ spawn Pi CLI (--mode json) ──► Progress SSE
                          ├─ parse findings/resolved
                          ├─ carry over/resolve old findings
                          ├─ update GitLab MR comment (not for merged tests)
                          └─ persist task + review state
```

Only one review job runs globally at a time; queued jobs are kept in memory. Task records are persisted to SQLite, and tasks interrupted by a restart are marked failed on startup.

## Review Modes

### Quick

- Pi CLI: `--no-tools --no-session --no-extensions --no-skills --no-context-files --no-prompt-templates --thinking <CR_QUICK_THINKING|off>`
- Prompt contains injected Skill text, MR diff, rules and prior findings.
- No repository snapshot or tool access.

### Deep

- Downloads `repository/archive.zip` for the MR head SHA (limits: 64 MB download, 80 MB extracted, 512 KB per file).
- Writes a filtered snapshot JSON and exposes `readonly.mjs`, which registers only `repo_search` and `repo_read` over indexed strings; no paths from the model reach the filesystem APIs.
- `--no-builtin-tools --extension readonly.mjs --tools repo_search,repo_read`, thinking default `medium`.
- When the built-in Matt Pocock `code-review` pack is selected and a spec exists, runs two Pi processes in parallel: `standards` and `spec`.

## Diff Collection and Incremental Re-review

`Job.diff` fetches GitLab `/merge_requests/:iid/diffs` with pagination (`per_page=30`, max 67 pages), applying ignore/private-file rules and `maxDiffChars`. Missing/too-large/over-limit diffs mark the review `partial`; the result is `复核不完整，待确认`.

`Job.incrementalDiff` is used for non-manual reviews when a previous successful state exists for the same MR and policy:

- Requires same target `base_sha` and a different, valid previous `commitSha`.
- Calls GitLab repository compare (`from=<previous>&to=<current>&straight=true`).
- Falls back to full review when state is missing/partial, base changed, compare fails/overflows, or no reviewable changes are returned.

Reviews store the last `commitSha`, `baseSha`, `findings` and conclusion per MR + policy key. On re-review, old findings are passed by ID; confirmed fixes go to `resolved`, omitted old issues are conservatively kept open.

## Model Interaction and Findings Parsing

- Temporary `models.json` per run is generated from the stored Provider configuration (`baseUrl`, `api`, `apiKey`, selected model metadata).
- Pi runs with `--mode json`; `progress.go` parses `turn_start`, `message_update` (`thinking_delta`, `text_delta`), `tool_execution_start/end`, and `message_end` events. Model errors (`stopReason=error/aborted/length`) are propagated to the task error.
- `parse()` strips Markdown fences, extracts the JSON object if surrounded by text, tolerates missing empty arrays, normalizes IDs (quotes/brackets/#/whitespace), assigns fresh IDs to unknown/duplicate new findings, ignores duplicate resolved IDs, and conservatively retains omitted old findings.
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
- Published GitLab comments use a hidden marker `<!-- pi-agent-cr:<policy> -->` and update the bot's existing summary note in place.
