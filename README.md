<div align="center">
  <img src="src/pi.svg" width="96" height="96" alt="AgentReview Studio logo" />
  <h1>AgentReview Studio</h1>
  <p><strong>Out-of-the-box, self-hosted GitLab AI code review studio.</strong><br />
  Built on the Pi Coding Agent harness with configurable review Skills, live agent trace, and one maintained MR comment.</p>

  <p>
    <a href="https://github.com/earendil-works/pi"><img alt="Powered by Pi Coding Agent" src="https://img.shields.io/badge/agent-Pi%20Coding%20Agent-18181b?style=flat-square"></a>
    <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square"></a>
    <img alt="Go 1.25+" src="https://img.shields.io/badge/Go-1.25%2B-00ADD8?style=flat-square&logo=go&logoColor=white">
    <img alt="React 19 + TypeScript" src="https://img.shields.io/badge/React%2019-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
    <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-single%20service-059669?style=flat-square">
  </p>

  <p>
    <a href="README.zh-CN.md">简体中文</a> · <strong>English</strong>
  </p>
</div>

![AgentReview Studio dashboard](docs/screenshots/dashboard.png)

## Why AgentReview Studio

AgentReview Studio is a self-hosted GitLab merge-request review studio built directly on the **Pi Coding Agent harness**. Rather than wrapping a single hard-coded prompt, it runs every review as a real agent session: read-only repository exploration, native tool calling, versioned Skills, optional subagents, structured output validation, and live JSON event streaming — all wrapped in a practical team workflow.

What makes it different:

- **Agent harness architecture, not a prompt wrapper.** The review engine is the Pi Coding Agent runtime: a real tool-calling loop, native Skill loading, a read-only guard extension, subagent delegation, turn/token budgets, wrap-up fallback, and streamed events that drive the UI.
- **Review methodology is configurable.** What gets reviewed, what gets ignored, and how strict the review is all live in Skill packages, selected per strategy. Teams can import their own Skills or combine multiple packs instead of being locked into one fixed rubric.
- **Curated built-in Skills as a head start.** The project ships with accumulated review Skills — such as `AgentReview · Spec & Risk`, which focuses on specification alignment and runtime/performance/blast-radius/security risks — so it is useful immediately, while remaining fully customizable.
- **Out of the box and self-hosted.** One Go service serves the built React UI and REST/SSE API and stores everything in a single SQLite file. No Redis, no external queue, no separate frontend server; just a model provider and a GitLab token.

## Highlights

- **Built on the Pi Coding Agent harness.** Every review is a real Pi Coding Agent session with a multi-turn tool loop, native Skill loading (`--skill`), read-only tools and read-only Git inspection, optional read-only subagents, budget enforcement, and JSON event streaming.
- **Configurable, Skill-based review.** Review criteria are versioned Skill packages (`SKILL.md` + references) selected per strategy. Import your own ZIP Skills, combine several packs, or switch focus per team — style rules, requirement checks, architecture guidelines, or runtime risk are all up to your Skill configuration. Built-in curated Skills give you a strong default.
- **Out-of-the-box setup.** Built-in Skill packs auto-upgrade on startup, the UI covers Provider setup, model discovery, connection tests, GitLab hosts, projects, strategies, and MR review management, and SQLite keeps deployment to a single service.
- **Review memory that compounds.** Capture false-positive exceptions (`suppress`) and architecture rules (`arch_rule`) manually in Studio or directly from GitLab MR comments with `/ignore <finding_id> <reason>` and `/remember [path_pattern] <rule>`. Memories are scoped globally or per project, matched to changed files by path globs, injected into review prompts, tracked by hit count, and exportable as an `AGENTS.md` fragment for local coding agents. MR-comment memories enter a pending review queue by default, with optional GitLab Maintainer/Owner or username-whitelist auto-approval.
- **Red-zone guardrails for sensitive changes.** Optionally enable per-project red-zone path globs (payments, auth, migrations, dependency manifests, CI) and deleted-test-assertion detection; hits are highlighted in the prompt and comment, raise the human-intervention tier, and can automatically escalate the review to a stronger policy.
- **Architecture map & human-intervention grading.** Every review can include a short `arch_summary` and a deterministic 3-tier human-intervention badge (`🔴 建议人工把关` / `🟡 建议抽检` / `🟢 常规放行`) with an explicit reason line; the single MR summary comment grows an `架构与变更地图` section.
- **Token & cost visibility.** Pi usage events are accumulated per review into token totals and estimated USD cost (using optional per-provider input/output prices); both appear in the dashboard and review detail drawer.
- **Live, transparent agent trace.** Watch model thinking, tool calls, tool results, subagent work, and streamed Markdown in real time over SSE; minimise, expand, reconnect, or stop a review at any time.
- **GitLab-native and low-noise.** Webhook, CI, and manual triggers; project-level webhook secrets; **one summary comment per MR updated in place** via a hidden marker; open/merged MR list with one-click review or rerun.
- **Issue lifecycle & incremental re-review.** Previous findings are carried forward by stable ID; follow-up reviews confirm fixes as resolved and keep unresolved or unverified issues open. New pushes re-review only the incremental diff, with automatic fallback to a full diff when history or baselines are unusable.
- **Read-only agent workspace.** Each review runs against an isolated git worktree with a read-only tool boundary enforced by `guard.mjs` (`read`, `grep`, `find`, `ls`, plus read-only `git_diff` / `git_log` / `git_show`, and optional read-only subagents). No shell, no writes. Results are submitted through a schema-validated `submit_review` tool (Tool-as-Output), with a graceful no-tools wrap-up pass if a turn or token budget is hit.
- **Large diffs handled without blowing context.** A churn-sorted changed-file manifest is injected first; the agent pulls diffs and historical versions on demand. If git is unavailable, the service falls back to an archive snapshot or plain diff mode.
- **Bring any model.** OpenAI Completions, OpenAI Responses, and Anthropic Messages protocols; model discovery and connection testing in the UI; multiple providers and models per strategy.
- **Built for real usage.** Concurrent MR pool (default 3 distinct MRs; same MR serialized), duplicate-task reuse, CI gates (`report only` / `block P0` / `block P0 & P1`), responsive UI for 2K/4K displays, Chinese and English documentation.

## Screenshots

| Merge requests | Review detail |
| --- | --- |
| ![Merge requests](docs/screenshots/merge-requests.png) | ![Review detail](docs/screenshots/review-detail.png) |

<p align="center">
  <img src="docs/screenshots/policy-editor.png" alt="Strategy & Skill configuration" width="78%" />
</p>

## How it works

```mermaid
flowchart LR
  GL[GitLab Webhook / CI / MR list] --> API[Go HTTP service]
  UI[AgentReview Studio UI] --> API
  API --> Q[Queue + per-MR lock]
  Q --> PI[Pi Coding Agent subprocess]
  PI --> G[guard.mjs read-only boundary]
  G --> WT[Isolated git worktree / archive]
  PI --> SSE[SSE live progress]
  API --> DB[(SQLite)]
  API --> NOTE[Single maintained MR comment]
```

1. **Trigger** — a GitLab Webhook event, CI request, or manual action queues a review; duplicate work for the same MR + commit + policy is reused, and older running jobs for that MR are superseded on new pushes.
2. **Context** — the service collects the diff, changed-file manifest, MR description, linked issues, repo standards/spec documents, and previous findings (for incremental re-reviews).
3. **Review** — the Pi Coding Agent runs as a subprocess with the selected model, strategy, and Skill packs, inspecting the isolated read-only workspace.
4. **Publish** — findings are validated and stored in SQLite; streaming updates go to the Studio progress viewer, and a single summary note is created or updated in place on the MR.

## Get started

### Docker Compose (recommended)

Requirements: Docker 24+, Docker Compose v2.

```bash
cp .env.example .env
# Edit .env:
#   STUDIO_ADMIN_TOKEN=<random strong token>
#   LLM_API_KEY=<optional: only if a configured provider references it>
docker compose up -d --build
```

Open <http://127.0.0.1:3099> and sign in with `STUDIO_ADMIN_TOKEN`.

### Run from source

Requirements: Go 1.25.3+, Node.js 22+ (Node 24 recommended), npm, and the Pi CLI (`@earendil-works/pi-coding-agent@1.10.0`).

```bash
npm install -g @earendil-works/pi-coding-agent@1.10.0
npm ci
npm run typecheck
npm run build
go build .
# Create .env with STUDIO_ADMIN_TOKEN=<token>, then:
./pi-agent-cr        # Windows: .\pi-agent-cr.exe
```

The server listens on `127.0.0.1:3000` by default. On Windows, if the global `pi` command is unavailable, set `PI_CLI_JS` to the absolute path of Pi's `dist/bundle/cli.js`.

### First review in five steps

1. **模型配置 (Model providers)** — add a Provider (Base URL, protocol, API key), discover models, test the connection, and save.
2. **审查策略 (Review strategy)** — pick a provider/model, Skill pack, exploration turn limit, thinking level, and CI gate.
3. **GitLab 实例 (GitLab hosts)** — connect a GitLab instance with a personal access token.
4. **接入项目 (Projects)** — select repositories, assign a strategy and trigger mode; copy the project **Webhook URL and Secret Token** into GitLab under **Settings → Webhooks** with **Merge request events** enabled (or use [gitlab-ci.example.yml](gitlab-ci.example.yml)).
5. **合并请求 (Merge requests)** — review or rerun an MR manually and watch the live progress window.

Runtime data is stored in `data/` (`review.sqlite`); provider keys, GitLab tokens, and webhook secrets are managed in the UI and kept there.

## Built-in curated Skills & configurable review

Review methodology is data, not compiled logic. Skills are versioned packages (`SKILL.md` plus reference files) stored in SQLite, enabled per strategy, and loaded into the Pi Coding Agent session. You can keep several packs, import your own ZIP packages, and switch them per strategy without changing the service.

The built-in `AgentReview · Spec & Risk` pack is a curated skill that ships ready to use and auto-upgrades on startup. Its focus:

| Area | What it checks |
| --- | --- |
| **Architecture & AI anti-patterns** | Duplicate wheels (searching existing `pkg/` / `internal/` / `utils/` first), cross-layer or boundary violations, guardrail erosion (weakened tests/assertions, skipped checks, swallowed errors), scope creep |
| **Spec Alignment** | Missing or partial requirements, logic deviations from the MR description / linked issues / `docs` & `specs` documents, unintended scope creep |
| **Performance & Resources** | N+1 queries or RPCs in loops, unbounded queries / missing pagination / full scans / missing index consideration, blocking I/O, memory or lock contention, missing timeouts/context/cancellation, resource leaks |
| **Correctness & Concurrency** | Race conditions, unsynchronized shared state, non-idempotent retries, transaction boundary mistakes, swallowed errors, nil/empty/overflow/timezone/encoding edge cases |
| **Blast Radius** | Callers and consumers of changed functions, APIs, schemas, or config keys; silent behavioral breaks and backward-incompatible changes |
| **Security** | Auth/authz bypasses, SQL/command/path-traversal injection, unsafe deserialization, sensitive data/secret exposure |

For this curated Skill, formatting, import ordering, comment style, subjective naming/refactoring preferences, and issues already enforced by compilers, type-checkers, or linters are deliberately out of scope. These boundaries belong to the Skill — a custom Skill can review whatever your team cares about.

Every finding must cite `file:line`, a concrete trigger condition and impact, and an actionable fix. Categories used by this Skill: `架构设计` / `需求一致性` / `性能风险` / `逻辑缺陷` / `影响面风险` / `安全`. Priorities: `P0` catastrophic/data loss, `P1` serious bug/outage/security issue, `P2` moderate defect/edge case, `P3` minor real risk. The agent may also return `arch_summary` for the MR comment's architecture map. For a small diff the agent reviews directly; for substantial changes it can delegate at most two parallel read-only subagents.

See [builtin/code-review/SKILL.md](builtin/code-review/SKILL.md) for the full prompt.

## Review lifecycle & triggers

- **Triggers** — Webhook (`POST /webhook?instance=0`, `X-Gitlab-Token`, MR open/reopen/push/draft-ready events), CI (`POST /api/ci/review?instance=0`, waits for the result and returns `422` when blocked or incomplete), and manual runs from the Studio. To use MR comment memory commands, enable **Comments (Note events)** on the GitLab project webhook as well.
- **Review memory** — Manage in the **审查记忆 (Review memory)** page or from MR comments: `/ignore <finding_id> <reason>` records a false-positive exception, `/remember [path_glob] <rule>` records an architecture rule. Entries are pending by default (or auto-approved for GitLab Maintainers/Owners / configured usernames), injected only when active and matching changed files, and can be exported as an `AGENTS.md` fragment.
- **Human-intervention grading** — Deterministic tiers combining finding severity with change risk, with per-strategy configurable thresholds: default `high` when P0 ≥ 1, P1 ≥ 1, security/architecture P2 ≥ 2, partial review, or red-zone hits; default `medium` for remaining security/architecture P2, normal P2 ≥ 3, P3 ≥ 3, >15 changed files, or dependency-manifest changes; `low` otherwise. Thresholds can be tuned or disabled (0) in the policy editor, and the summary comment includes the tier and reason line.
- **Incremental follow-up** — each new push compares the previously reviewed SHA with the new SHA and reviews only the new commits when possible. Known findings keep their IDs; confirmed fixes are listed as resolved; remaining or unverified findings stay open. Conclusions distinguish `未发现问题`, `N 项待处理`, `问题已收敛`, and `复核不完整，待确认`.
- **CI gates** — `仅报告`, `阻断 P0`, or `阻断 P0 和 P1`.
- **Compatibility** — existing summary comments created by earlier releases are still updated in place via the hidden legacy marker `<!-- pi-agent-cr:<policy> -->`.

## Configuration

Core environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `STUDIO_ADMIN_TOKEN` | required | Super-admin login token |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | Server bind address and port |
| `HOST_PORT` | `3099` | Host port published by Docker Compose |
| `DATA_DIR` | `data` | SQLite and runtime data directory |
| `PI_AGENT_DIR` | `pi-config` | Pi CLI agent config directory |
| `LLM_API_KEY` | — | Optional key referenced by a provider when configured via `env` |

Common tuning variables (unset or `0` means unlimited for budgets/timeouts):

| Variable | Default | Purpose |
| --- | --- | --- |
| `CR_MAX_CONCURRENT_JOBS` | `3` | Concurrent MR jobs (same MR is always serialized) |
| `CR_MAX_TURNS` / `CR_QUICK_MAX_TURNS` | `20` / `6` | Max exploration turns for the strategy limits |
| `CR_TOKEN_BUDGET` | unlimited | Per-review token budget with soft brake |
| `REVIEW_TIMEOUT_MS` / `CR_JOB_SECONDS` | unlimited | Review timeout / whole-job timeout |
| `CR_WEBHOOK_DEBOUNCE_SEC` | `5` | Debounce window for rapid push events (`0` disables) |
| `CI_REVIEW_TOKEN_<projectId>` | — | Per-project CI trigger token (prefix with instance index when `instance > 0`) |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design, lifecycle, and internal modules.

## Development & testing

```bash
npm run typecheck   # TypeScript strict check
npm run build       # Build the UI into public/
go vet ./...
go test ./...
npm test            # Integration test: mock GitLab + mock model gateway + real Pi CLI
```

`UI_CHECK=1 npm test` additionally runs the Playwright UI flow when a Chromium browser is available. See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

## License

[Apache License 2.0](LICENSE)
