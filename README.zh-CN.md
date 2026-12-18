# Pi Review Studio

基于 [Pi Coding Agent](https://github.com/earendil-works/pi) 的自托管 GitLab MR 审查工作台。

接收 GitLab Merge Request 事件，自动执行 AI 代码审查，跨新提交持续跟踪历史问题，实时流式展示 Agent 思考与工具调用过程，并在同一个 MR 评论中原地更新审查总结。

<p>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square"></a>
  <a href="https://github.com/earendil-works/pi"><img alt="Powered by Pi Coding Agent" src="https://img.shields.io/badge/agent-Pi%20Coding%20Agent-18181b?style=flat-square"></a>
  <a href="README.md">English</a>
</p>

## 功能特性

- **GitLab 原生流程**：支持 Webhook / CI / 手动触发，项目级 Webhook Secret Token，同一 MR 原地更新汇总评论，提供未合并 / 已合并 MR 列表。
- **快速 / 深度双模式**：
  - 快速审查：单轮推理，禁用工具，适合日常小改动。
  - 深度审查：基于持久化裸 Git 缓存检出独立 worktree，使用原生只读工具核实调用链；支持 Pi 原生 Skill 加载，大 Diff 自动按模块拆片并发审查。
- **问题生命周期跟踪**：沿用历史问题 ID，复审确认修复后收敛；结论区分「未发现问题」「N 项待处理」「问题已收敛」「复核不完整，待确认」。
- **增量复审**：同一 MR、同一策略的新提交会对比上次已审查 SHA 与新 SHA，仅审查增量 Diff；无历史记录、上次不完整、目标分支基线变化或比较失败时自动回退全量审查。
- **只读 Agent 边界**：深度审查使用独立 git worktree，仅通过 `guard.mjs` 暴露 Pi 原生只读工具 `read` / `grep` / `find` / `ls`，不提供 Shell 或文件写入能力；审查结果通过带严格 Schema 校验的 `submit_review` 工具提交（Tool-as-Output），不再解析模型聊天正文中的 JSON。
- **实时进度预览**：流式展示模型思考、正文、工具调用参数与结果；正文使用 [Vercel Streamdown](https://github.com/vercel/streamdown) 渲染流式 Markdown，支持收起、放大与停止任务。
- **管理仪表盘**：审查趋势、发现问题 / 待处理 / 已解决统计、严重级别分布、高危问题、项目审查排行、最近合并的 MR。
- **SQLite 单文件持久化**：配置、任务、复审基线与管理员会话统一存储在 `data/review.sqlite`。
- **任务控制**：并发 MR 池（默认 3 个不同 MR，同一 MR 串行）、重复任务复用、运行中和排队中的任务均可手动停止。

## 架构

```text
GitLab Webhook / CI / Studio UI
              │
              ▼
   Go HTTP 服务 + FIFO 队列
   ├─ GitLab REST 客户端（MR、Diff、Compare、快照、评论）
   ├─ Prompt / Skill 文本注入
   ├─ Pi CLI JSON 事件采集 ──► SSE 实时进度
   ├─ 结构化 findings 解析与评论发布
   └─ SQLite（配置、任务、复审状态、会话）
              │
              ▼
    Pi Coding Agent CLI（子进程）
    ├─ 快速模式：单轮、无工具
    └─ 深度模式：guard.mjs + git worktree（read / grep / find / ls）
```

更详细的设计见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 快速开始（Docker）

前置条件：Docker 24+、Docker Compose v2。

```bash
cp .env.example .env
# 编辑 .env：
#   STUDIO_ADMIN_TOKEN=<随机强口令>
#   LLM_API_KEY=<如果 Provider 引用该环境变量，则填写对应密钥>
docker compose up -d --build
```

打开 `http://127.0.0.1:3099`，使用 `STUDIO_ADMIN_TOKEN` 登录。

首次在界面中配置：

1. 添加模型 Provider 并勾选可用模型。
2. 新建审查策略（快速或深度、Provider/Model、Skill 包）。
3. 连接 GitLab 实例（URL + 个人访问令牌）。
4. 接入项目，选择策略与触发方式。
5. 在项目配置中复制 **项目 Webhook 地址和 Secret Token**，到 GitLab 项目 **Settings → Webhooks** 添加，并勾选 **Merge request events**。
6. 如需 CI 触发，参考 [gitlab-ci.example.yml](gitlab-ci.example.yml)。

运行数据位于 `data/` 和 `pi-config/`，已通过 Compose 挂载持久化。

## 本地开发

前置条件：Go 1.25.3+、Node.js 24、npm。

```bash
npm install -g @earendil-works/pi-coding-agent@1.10.0
npm ci
npm run build
go test ./...
go run .
```

服务默认监听 `127.0.0.1`，可用 `PORT` 覆盖。Windows 下如果找不到全局 `pi` 命令，可用 `PI_CLI_JS` 指定 Pi 的 `dist/bundle/cli.js` 绝对路径。

`npm test` 会编译服务，并使用隔离目录、模拟 GitLab、模拟模型网关和真实 Pi CLI 在 `18765` 端口运行集成测试。设置 `UI_CHECK=1` 并具备可用 Chromium 时可额外验证界面。

## 环境变量

运行时只需要少量环境变量：

| 变量 | 说明 |
| --- | --- |
| `HOST_PORT` | Docker Compose 映射到宿主机的端口（默认 `3099`） |
| `PORT` | 容器/本地服务端口（默认 `3000`，Compose 内映射到 `3000`） |
| `STUDIO_ADMIN_TOKEN` | 必填，超级管理员登录口令 |
| `LLM_API_KEY` | Provider 通过 `env` 字段引用环境变量时使用 |

可选限制与调优（默认不限制轮次、Token 预算和超时，优先保证长审查跑完；显式设为正整数才启用限制）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `MAX_DIFF_CHARS` | 不限制 | Diff 收集总字符上限（默认 `0` 不截断，避免大 MR 误报复核不完整） |
| `CR_TOKEN_BUDGET` | 不限制 | 深度审查每路 Token 预算（消耗到 85% 软刹车，正整数启用） |
| `CR_MAX_TURNS` / `CR_QUICK_MAX_TURNS` | `20` / `6` | 深度 / 快速审查最大工具探索轮次 |
| `CR_DEEP_TIMEOUT_MS` | 不限制 | 深度审查超时（毫秒） |
| `REVIEW_TIMEOUT_MS` / `CR_JOB_SECONDS` | 不限制 | 快速审查超时 / 单任务总超时 |
| `CR_THINKING` | `low` | 深度审查思考级别（`off` 关闭） |
| `CR_QUICK_THINKING` | `off` | 快速审查思考级别 |
| `CR_MAX_CONCURRENT_JOBS` | `3` | 并发 MR 任务数（同一 MR 仍串行，新提交自动抢占取消旧任务） |
| `CR_WEBHOOK_DEBOUNCE_SEC` | `5` | Webhook 连续 push 防抖秒数（`0` 关闭，CI/手动不防抖） |
| `CR_INLINE_DIFF_CHARS` | `25000` | 深度审查内联 Diff 阈值，超过则自动切换为清单优先模式（补丁写入 `.pi-review-diff/` 按需读取） |
| `CI_REVIEW_TOKEN_<projectId>` | — | CI 触发令牌（`instance > 0` 时带实例前缀） |

Provider 密钥、GitLab Token、项目 Webhook Secret 及审查状态都保存在 `data/review.sqlite` 中，通过界面维护。

## 触发方式

- **Webhook**：`POST /webhook?instance=0`，请求头带 `X-Gitlab-Token`。仅响应合并请求的 open / reopen / push / 草稿转就绪事件；评论里的 `/review` 等手动命令会被忽略。
- **CI**：`POST /api/ci/review?instance=0`，`X-Gitlab-Token` 使用项目 CI Token；等待审查完成，被门禁阻断或不完整时返回 `422`。
- **手动**：在 Studio 的项目 / MR 列表手动发起审查或重跑已合并 MR。

## 审查模式

- **快速模式**：与深度模式共享同一套 Agent 底座（复用本地裸 Git 缓存检出隔离 worktree + 原生只读工具 + 原生 Skill + 大 Diff 清单优先），通过「轻量探索档位」加速：跳过 `/commits` 与 `/issues` 等额外 GitLab API 调用，仅跑单轴 `standards`，默认关闭思考（`CR_QUICK_THINKING=off`）并限制为 `6` 轮探索（`CR_QUICK_MAX_TURNS=6`）。
- **深度模式**：维护项目级裸 Git 缓存，按 MR head SHA 检出独立 detached worktree，通过 `guard.mjs` 暴露原生 `read` / `grep` / `find` / `ls` 只读工具。选中的 Skill 包同步到任务目录并由 Pi 原生加载；大 Diff 自动切换为清单优先模式（逐文件补丁写入 `.pi-review-diff/` 按需 `read`/`grep`），触达轮次/预算时自动进行无工具收尾；基线回退可用归档解压。选择内置 Matt Pocock `code-review` 包且存在需求依据时，并行执行 Standards 与 Spec 两路审查。

历史问题按 ID 传入模型；确认修复的进入「已解决」；模型返回未知或重复 ID 时会规范化处理，不会因为编号问题让整轮审查失败。

## 许可证

[Apache License 2.0](LICENSE)
