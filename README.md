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
- **Two review modes** — Quick review (single pass, tools disabled) and Deep review (isolated git worktree with read-only native tools, native Pi skill loading, and automatic module-aware sharding for large diffs).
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
| `MAX_DIFF_CHARS` | `400000` | Override diff collection character ceiling (values <= 35000 are raised to 400000 for sharding) |
| `CR_TOKEN_BUDGET` | unlimited | Per-axis token budget for deep reviews (soft-brake at 85%, positive integer enables) |
| `CR_MAX_TURNS` | `20` | Per-axis/shared maximum tool-loop turns for deep reviews |
| `CR_DEEP_TIMEOUT_MS` | unlimited | Deep review timeout in milliseconds |
| `REVIEW_TIMEOUT_MS` / `CR_JOB_SECONDS` | unlimited | Quick review timeout / whole job timeout |
| `CR_THINKING` | `low` | Thinking level for deep reviews (`off` disables) |
| `CR_QUICK_THINKING` | `off` | Thinking level for quick reviews |
| `CR_MAX_CONCURRENT_JOBS` | `3` | Concurrent MR jobs (same MR is still serialized) |
| `CR_SHARD_MIN_LINES` / `CR_SHARD_MIN_CHARS` | `2000` / `25000` | Thresholds for splitting large deep-review diffs into shards |
| `CR_MAX_SHARDS` / `CR_SHARD_CONCURRENCY` | `4` / `4` | Maximum shards and shard concurrency |
| `CI_REVIEW_TOKEN_<projectId>` | — | Per-project CI trigger token (instance prefix when `instance > 0`) |

Provider credentials, GitLab tokens, project webhook secrets and review state are stored in `data/review.sqlite` and edited from the UI.

## Triggers

- **Webhook**: `POST /webhook?instance=0` with `X-Gitlab-Token`. Only merge-request open / reopen / push / draft-ready events trigger reviews. Comment commands such as `/review` are intentionally ignored.
- **CI**: `POST /api/ci/review?instance=0` with `X-Gitlab-Token: <CI token>`; waits for the job and returns `422` when blocked or incomplete.
- **Manual**: start a review or rerun a merged MR from the Studio project/MR lists.

## Review Modes

- **Quick**: one model turn with the diff, rules and previous findings; only the `submit_review` tool is exposed, with no repository access. Large diffs are also split into up to 4 module-coherent shards.
- **Deep**: maintains a persistent bare Git cache per project and creates an isolated detached worktree for the MR head SHA, exposing native `read`, `grep`, `find`, and `ls` tools through `guard.mjs`. Selected Skill packs are synced into the task directory and loaded natively by Pi. Large diffs are split into up to 4 module-coherent shards and reviewed concurrently, with a no-tools wrap-up pass when turn/token limits are hit. With the built-in Matt Pocock `code-review` pack and a spec source, Standards and Spec axes run in parallel.

Previous findings are passed to the model by ID. Confirmed fixes are marked resolved; unknown or malformed model IDs are normalized instead of failing the whole review.

## License

[Apache License 2.0](LICENSE)
