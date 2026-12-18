# Pi Review Studio

Self-hosted GitLab merge-request review workbench powered by [Pi Coding Agent](https://github.com/earendil-works/pi).

Pi Review Studio receives GitLab merge-request events, runs AI code reviews, follows up previously reported issues across new commits, streams the agent's thinking and tool activity live, and publishes a single maintained summary comment on each MR.

<p>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square"></a>
  <a href="https://github.com/earendil-works/pi"><img alt="Powered by Pi Coding Agent" src="https://img.shields.io/badge/agent-Pi%20Coding%20Agent-18181b?style=flat-square"></a>
  <a href="README.zh-CN.md">简体中文</a>
</p>

## Features

- **GitLab-native workflow** — Webhook and CI triggers, project-level webhook secret, idempotent in-place MR comments, MR list with open/merged tabs.
- **Unified Agent Engine with Quick & Deep profiles** — Both modes run on the same bare Git cache, isolated worktree, native read-only tools, native Skill loading, and Manifest-First large-diff mode; Quick accelerates via single-axis (`standards`), zero extra commits/issues API calls, `thinking=off`, and `6` max turns.
- **Issue lifecycle tracking** — carries previous findings forward by ID, confirms fixes through follow-up reviews, and reports `未发现问题` / `N 项待处理` / `问题已收敛` / `复核不完整，待确认`.
- **Incremental re-review** — on a new push to the same MR and policy, compares the previously reviewed SHA with the new SHA and reviews only the incremental diff, falling back to a full diff when history is missing, partial, or the target base changed.
- **Read-only agent boundary** — deep reviews check out an isolated git worktree and expose only native `read`, `grep`, `find`, and `ls` tools through `guard.mjs`; no shell or write tools. Review results are submitted via a validated `submit_review` tool (Tool-as-Output) instead of parsing assistant prose.
- **Live progress viewer** — streams model thinking, assistant output, tool calls and tool results; Markdown output is rendered with [Streamdown](https://github.com/vercel/streamdown). Supports minimising, expanding, and stopping a task.
- **Management dashboard** — review volume, discovered/open/resolved issues, severity distribution, high-risk findings, project ranking, and recently merged MRs.
- **SQLite persistence** — single-file storage for configuration, tasks, follow-up state and admin sessions.
- **Task control** — concurrent MR pool (default 3 distinct MRs, same MR serialized), duplicate-task reuse, and a Stop button for running or queued jobs.

## Architecture

```text
GitLab Webhook / CI / Studio UI
              │
              ▼
   Go HTTP server + FIFO queue
   ├─ GitLab REST client (MR, diffs, compare, archive, notes)
   ├─ Prompt / Skill injection
   ├─ Pi CLI JSON event collector ──► SSE progress viewer
   ├─ Structured findings parser & comment publisher
   └─ SQLite (config, tasks, review state, sessions)
              │
              ▼
    Pi Coding Agent CLI (subprocess)
    ├─ Quick: single pass, no tools
    └─ Deep: guard.mjs + git worktree (read / grep / find / ls)
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the detailed design.

## Quick Start (Docker)

Prerequisites: Docker 24+, Docker Compose v2.

```bash
cp .env.example .env
# Edit .env:
#   STUDIO_ADMIN_TOKEN=<random strong token>
#   LLM_API_KEY=<key if your configured provider references it>
docker compose up -d --build
```

Open `http://127.0.0.1:3099` and log in with `STUDIO_ADMIN_TOKEN`.

First-time setup in the UI:

1. Add a model Provider and select available models.
2. Create a review strategy (Quick or Deep, provider/model, Skill packages).
3. Connect a GitLab instance (URL + personal access token).
4. Add projects, choose strategy and trigger mode.
5. Copy the **project webhook URL and Secret Token** from the project configuration, then add them in the GitLab project under **Settings → Webhooks** with **Merge request events** enabled.
6. Optionally configure CI triggers using [gitlab-ci.example.yml](gitlab-ci.example.yml).

Runtime data lives in `data/` and `pi-config/`, both mounted as volumes.

## Local Development

Prerequisites: Go 1.25.3+, Node.js 24, npm.

```bash
npm install -g @earendil-works/pi-coding-agent@1.10.0
npm ci
npm run build
go test ./...
go run .
```

The server listens on `127.0.0.1` by default; set `PORT` to override. On Windows, if the global `pi` command is unavailable, set `PI_CLI_JS` to the absolute path of Pi's `dist/bundle/cli.js`.

`npm test` builds the server and runs the integration test suite with an isolated directory, mock GitLab, mock model gateway, and the real Pi CLI on port `18765`. Set `UI_CHECK=1` (with a compatible Chromium available) to also verify the UI.

## Environment Variables

Only a small set of runtime variables is needed:

| Variable | Purpose |
| --- | --- |
| `HOST_PORT` | Host port mapped by Docker Compose (default `3099`) |
| `PORT` | Container/local server port (default `3000`, Compose maps to `3000`) |
| `STUDIO_ADMIN_TOKEN` | Required super-admin login token |
| `LLM_API_KEY` | Referenced by a provider's `env` field when configured that way |

Optional limits and tuning (unset/`0` means unlimited by default, to let long reviews finish):

| Variable | Default | Purpose |
| --- | --- | --- |
| `MAX_DIFF_CHARS` | unlimited | Optional hard total-character cap during diff collection (`0` = unlimited) |
| `CR_TOKEN_BUDGET` | unlimited | Per-axis token budget for deep reviews (soft-brake at 85%, positive integer enables) |
| `CR_MAX_TURNS` | `20` | Per-axis/shared maximum tool-loop turns for deep reviews |
| `CR_DEEP_TIMEOUT_MS` | unlimited | Deep review timeout in milliseconds |
| `REVIEW_TIMEOUT_MS` / `CR_JOB_SECONDS` | unlimited | Quick review timeout / whole job timeout |
| `CR_THINKING` | `low` | Thinking level for deep reviews (`off` disables) |
| `CR_QUICK_THINKING` | `off` | Thinking level for quick reviews |
| `CR_MAX_CONCURRENT_JOBS` | `3` | Concurrent MR jobs (same MR is still serialized) |
| `CR_INLINE_DIFF_CHARS` | `25000` | Deep-review inline diff threshold; larger diffs switch to Manifest-First (`.pi-review-diff/*.patch`) |
| `CI_REVIEW_TOKEN_<projectId>` | — | Per-project CI trigger token (instance prefix when `instance > 0`) |

Provider credentials, GitLab tokens, project webhook secrets and review state are stored in `data/review.sqlite` and edited from the UI.

## Triggers

- **Webhook**: `POST /webhook?instance=0` with `X-Gitlab-Token`. Only merge-request open / reopen / push / draft-ready events trigger reviews. Comment commands such as `/review` are intentionally ignored.
- **CI**: `POST /api/ci/review?instance=0` with `X-Gitlab-Token: <CI token>`; waits for the job and returns `422` when blocked or incomplete.
- **Manual**: start a review or rerun a merged MR from the Studio project/MR lists.

## Review Modes

- **Quick**: fast Agent profile sharing the isolated worktree, native read-only tools, native Skills, and Manifest-First large-diff mode; skips extra `/commits` and `/issues` API calls, runs single-axis (`standards`), and defaults to `thinking=off` and `CR_QUICK_MAX_TURNS=6`.
- **Deep**: maintains a persistent bare Git cache per project and creates an isolated detached worktree for the MR head SHA, exposing native `read`, `grep`, `find`, and `ls` tools through `guard.mjs`. Selected Skill packs are synced into the task directory and loaded natively by Pi. Large diffs switch to Manifest-First (`.pi-review-diff/*.patch` read on demand), with a no-tools wrap-up pass when turn/token limits are hit. With the built-in Matt Pocock `code-review` pack and a spec source, Standards and Spec axes run in parallel.

Previous findings are passed to the model by ID. Confirmed fixes are marked resolved; unknown or malformed model IDs are normalized instead of failing the whole review.

## License

[Apache License 2.0](LICENSE)
