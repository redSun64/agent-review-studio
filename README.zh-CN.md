<div align="center">
  <img src="src/pi.svg" width="96" height="96" alt="AgentReview Studio logo" />
  <h1>AgentReview Studio</h1>
  <p><strong>开箱即用的自托管 GitLab AI 代码审查 Studio。</strong><br />
  基于 Pi Coding Agent Harness 架构，支持可配置的审查 Skill、实时 Agent 轨迹，只维护一条 MR 汇总评论。</p>

  <p>
    <a href="https://github.com/earendil-works/pi"><img alt="Powered by Pi Coding Agent" src="https://img.shields.io/badge/agent-Pi%20Coding%20Agent-18181b?style=flat-square"></a>
    <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square"></a>
    <img alt="Go 1.25+" src="https://img.shields.io/badge/Go-1.25%2B-00ADD8?style=flat-square&logo=go&logoColor=white">
    <img alt="React 19 + TypeScript" src="https://img.shields.io/badge/React%2019-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
    <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-single%20service-059669?style=flat-square">
  </p>

  <p>
    <strong>简体中文</strong> · <a href="README.md">English</a>
  </p>
</div>

![AgentReview Studio 首页](docs/screenshots/dashboard.png)

## 为什么选择 AgentReview Studio

AgentReview Studio 是构建在 **Pi Coding Agent Harness** 之上的自托管 GitLab MR 审查工作台。它不是把一套固定提示词包成网页，而是把每次审查都作为一次真实的 Agent 会话运行：只读仓库探索、原生工具调用、版本化 Skill、可选子代理、结构化输出校验和 JSON 事件实时流式输出，外面再套上完整的团队协作流程。

它的几个关键差异：

- **基于 Agent Harness 架构，而不是提示词外壳。** 审查引擎就是 Pi Coding Agent 运行时：真实的多轮工具调用循环、原生 Skill 加载、只读 Guard 扩展、子代理委派、轮次/Token 预算、兜底收尾，以及驱动界面的流式事件。
- **审查方法可配置。** 审什么、忽略什么、严格程度如何，全部由 Skill 包定义，并可按策略自由选择。团队可以导入自己的 Skill 或组合多个 Skill 包，而不是被锁死在一套固定标准里。
- **内置精选 Skill，开箱即用。** 项目自带沉淀下来的审查 Skill，例如 `AgentReview · Spec & Risk`（聚焦需求一致性与运行风险、性能、影响面、安全），装好就能用，同时随时可以替换成你自己的审查方法。
- **开箱即用、自托管。** 一个 Go 服务同时提供构建好的 React 界面与 REST/SSE API，所有状态存在单个 SQLite 文件里；不需要 Redis、外部队列或独立前端服务，只需要模型 Provider 和 GitLab Token。

## 核心特点

- **基于 Pi Coding Agent Harness。** 每次审查都是真实的 Pi Coding Agent 会话：多轮工具调用循环、原生 `--skill` 加载、只读工具与只读 Git 检查、可选只读子代理、预算约束以及 JSON 事件流。
- **可配置的 Skill 化审查。** 审查标准以版本化 Skill 包（`SKILL.md` + 参考资料）的形式按策略选择；可以导入自己的 ZIP Skill、组合多个 Skill 包，按团队需要切换审查重点 —— 规范检查、需求核对、架构约束或运行风险都由 Skill 配置决定，内置精选 Skill 提供开箱即用的默认组合。
- **开箱即用。** 内置 Skill 包启动时自动升级，界面覆盖 Provider 配置、模型发现、连接测试、GitLab 实例、项目、策略和 MR 审查管理，配合 SQLite 把部署收敛到单个服务。
- **可沉淀的审查记忆。** 在 Studio 手动录入，或在 GitLab MR 评论中直接使用 `/ignore <finding_id> <原因>`（误报例外）和 `/remember [路径 Glob] <规则>`（架构红线）沉淀团队约定；支持全局/项目作用域、路径 Glob 匹配、审查时自动注入、命中统计，以及一键导出为 `AGENTS.md` 片段供本地 Coding Agent 遵循。MR 评论收录默认进入待审核队列，也可按 GitLab Maintainer/Owner 或用户名白名单直通生效。
- **高敏项目红区守护。** 项目级可选开启红区路径 Glob（资金、鉴权、迁移、依赖清单、CI 等）与测试断言删减检测；命中后在 Prompt 与评论中重点提醒、抬升人工介入等级，并可按配置自动升级到更高阶审查策略。
- **架构地图与人工介入分级。** 审查可附带约 2–4 条 `arch_summary` 架构变更摘要，并由确定性引擎给出三档人工介入建议（`🔴 建议人工把关` / `🟡 建议抽检` / `🟢 常规放行`）及判定依据；单条 MR 汇总评论新增「架构与变更地图」区块。
- **Token 与成本可观测。** 自动累加 Pi 用量事件中的输入/输出/缓存 Token 与总 Token，并结合可选的 Provider 输入/输出单价估算单次成本；数据展示在首页指标卡和审查详情中。
- **看得见的审查过程。** 通过 SSE 实时流式展示模型思考、工具调用参数与结果、只读子代理结论和 Markdown 正文，支持收起、放大、断线重连和随时停止。
- **GitLab 原生、低噪音。** 支持 Webhook / CI / 手动触发、项目级 Webhook Secret；**同一个 MR 只维护一条原地更新的汇总评论**（隐藏 marker 定位）；提供未合并 / 已合并 MR 列表，可一键审查或重跑。
- **问题生命周期与增量复审。** 历史问题按稳定 ID 继承，新提交只审增量 Diff，确认修复的标记为解决，仍在或证据不足的继续保留。无历史、基线变化等情况自动回退全量审查。
- **只读 Agent 工作区。** 每次审查都在隔离的 Git worktree 中运行，`guard.mjs` 限定只读工具边界（`read` / `grep` / `find` / `ls`，以及只读的 `git_diff` / `git_log` / `git_show` 和可选只读子代理），不提供 Shell 与写入能力。结果通过带 Schema 校验的 `submit_review` 工具提交（Tool-as-Output）；触达轮次/预算时自动进行无工具兜底收尾。
- **大 Diff 不撑爆上下文。** 先注入按改动量排序的变更文件清单，Agent 再按需读取补丁与历史版本；Git 不可用时自动回退归档快照或纯 Diff 模式。
- **灵活接入模型。** 支持 OpenAI Completions、OpenAI Responses、Anthropic Messages 协议；界面内自动发现模型并测试连接；可为不同策略选择不同 Provider 与模型。
- **为真实使用而做。** 并发 MR 池（默认 3 个不同 MR，同一 MR 串行）、重复任务复用、CI 门禁（仅报告 / 阻断 P0 / 阻断 P0 和 P1）、2K/4K 响应式界面，以及中英文文档。

## 界面截图

| 合并请求 | 审查详情 |
| --- | --- |
| ![合并请求](docs/screenshots/merge-requests.png) | ![审查详情](docs/screenshots/review-detail.png) |

<p align="center">
  <img src="docs/screenshots/policy-editor.png" alt="策略与 Skill 配置" width="78%" />
</p>

## 工作流程

```mermaid
flowchart LR
  GL[GitLab Webhook / CI / MR 列表] --> API[Go HTTP 服务]
  UI[AgentReview Studio 界面] --> API
  API --> Q[队列 + 单 MR 互斥锁]
  Q --> PI[Pi Coding Agent 子进程]
  PI --> G[guard.mjs 只读边界]
  G --> WT[隔离 Git worktree / 归档快照]
  PI --> SSE[SSE 实时进度]
  API --> DB[(SQLite)]
  API --> NOTE[单条原地更新的 MR 评论]
```

1. **触发** —— GitLab Webhook、CI 请求或手动操作将任务入队；同一 MR + 提交 + 策略的重复任务直接复用，新推送会取消同一 MR 的旧任务。
2. **收集上下文** —— 收集 Diff、变更文件清单、MR 描述、关联 Issue、仓库规范与需求文档，以及增量复审所需的历史问题。
3. **执行审查** —— Pi Coding Agent 以子进程方式运行，加载所选模型、策略与 Skill 包，在只读隔离工作区中按需探索。
4. **发布结果** —— findings 经校验后写入 SQLite；进度实时推送到 Studio 进度窗，同时创建或原地更新 MR 上的汇总评论。

## 快速开始

### Docker Compose（推荐）

前置条件：Docker 24+、Docker Compose v2。

```bash
cp .env.example .env
# 编辑 .env：
#   STUDIO_ADMIN_TOKEN=<随机强口令>
#   LLM_API_KEY=<可选：仅当 Provider 通过 env 引用该环境变量时填写>
docker compose up -d --build
```

打开 <http://127.0.0.1:3099>，使用 `STUDIO_ADMIN_TOKEN` 登录。

### 从源码运行

前置条件：Go 1.25.3+、Node.js 22+（推荐 Node 24）、npm，以及 Pi CLI（`@earendil-works/pi-coding-agent@1.10.0`）。

```bash
npm install -g @earendil-works/pi-coding-agent@1.10.0
npm ci
npm run typecheck
npm run build
go build .
# 在 .env 中设置 STUDIO_ADMIN_TOKEN=<口令> 后运行：
./pi-agent-cr        # Windows: .\pi-agent-cr.exe
```

服务默认监听 `127.0.0.1:3000`。Windows 下如果找不到全局 `pi` 命令，可用 `PI_CLI_JS` 指向 Pi 的 `dist/bundle/cli.js` 绝对路径。

### 首次审查五步完成

1. **模型配置** —— 添加 Provider（Base URL、协议、API Key），自动发现模型并测试连接后保存。
2. **审查策略** —— 选择 Provider / 模型、Skill 包、最大探索轮数、思考深度和 CI 门禁。
3. **GitLab 实例** —— 填写 GitLab 地址与个人访问令牌。
4. **接入项目** —— 选择仓库、绑定策略与触发方式；复制项目的 **Webhook 地址和 Secret Token**，到 GitLab 项目 **Settings → Webhooks** 添加并勾选 **Merge request events**（或参考 [gitlab-ci.example.yml](gitlab-ci.example.yml) 配置 CI）。
5. **合并请求** —— 手动发起审查或重跑已合并 MR，实时查看进度与结果。

运行数据保存在 `data/`（`review.sqlite`）；Provider 密钥、GitLab Token 与 Webhook Secret 都在界面维护并存储在此。

## 内置精选 Skill 与可配置审查

审查方法本身就是数据，而不是写死在代码里的逻辑。Skill 是存储在 SQLite 中的版本化包（`SKILL.md` 加参考资料），按策略启用，并由 Pi Coding Agent 会话原生加载。你可以保留多个 Skill 包、导入自己的 ZIP Skill，并针对不同策略自由切换，无需改动服务本身。

内置的 `AgentReview · Spec & Risk` 是随项目沉淀下来的精选 Skill 之一，装好即用并在启动时自动升级。它的审查重点：

| 审查维度 | 具体关注点 |
| --- | --- |
| **架构设计与 AI 编码反模式** | 重复造轮子（先在 `pkg/`、`internal/`、`utils/` 检索现有实现）、跨层/边界越界、护栏退化（删减测试断言、跳过校验、吞错）、需求范围蔓延 |
| **需求一致性** | 需求遗漏或半实现、与 MR 描述 / 关联 Issue / `docs` 与 `specs` 文档的逻辑偏差、需求之外的意外改动 |
| **性能与资源** | 循环内 N+1 查询或 RPC、无界查询 / 缺分页 / 全表扫描 / 热路径缺索引、阻塞 I/O、内存或锁竞争、缺超时/context/取消、资源泄漏 |
| **正确性与并发** | 竞态、共享可变状态未同步、非幂等重试、事务边界错误、吞错、nil / 空值 / 溢出 / 时区 / 编码边界缺陷 |
| **影响面** | 被改函数、API、Schema、配置项的调用方与消费方；静默行为破坏与不兼容变更 |
| **安全** | 鉴权/越权绕过、SQL/命令/路径遍历注入、不安全反序列化、敏感数据或密钥泄漏 |

对这套精选 Skill 来说，格式缩进、import 顺序、注释风格、主观命名/重构偏好，以及编译器、类型检查器或 Linter 已能发现的问题被明确排除在外。这些边界属于这个 Skill 自身 —— 自定义 Skill 完全可以按你团队关心的内容来审。

每个问题必须给出 `file:line`、具体触发条件与影响、可执行的修复建议。该 Skill 使用的分类为 `架构设计` / `需求一致性` / `性能风险` / `逻辑缺陷` / `影响面风险` / `安全`；优先级 `P0` 灾难或数据丢失、`P1` 严重 bug/事故/安全问题、`P2` 一般缺陷或边界问题、`P3` 轻微真实风险。模型还可返回 `arch_summary` 用于评论中的架构地图。小改动直接由主上下文审查；较大改动最多派发两个并行只读子代理。

完整提示词见 [builtin/code-review/SKILL.md](builtin/code-review/SKILL.md)。

## 复审生命周期与触发方式

- **触发方式** —— Webhook（`POST /webhook?instance=0`，`X-Gitlab-Token`，响应 MR open / reopen / push / 草稿转就绪事件）、CI（`POST /api/ci/review?instance=0`，等待结果，门禁阻断或不完整时返回 `422`）、以及 Studio 内手动触发。如需使用 MR 评论记忆指令，请在 GitLab 项目 Webhook 中额外勾选 **Comments（Note events）**。
- **审查记忆** —— 在「审查记忆」页或 MR 评论中维护：`/ignore <finding_id> <原因>` 记录误报例外，`/remember [路径 Glob] <规则>` 记录架构红线。默认进入待审核队列（或按项目配置对 GitLab Maintainer/Owner、用户名白名单直通生效），仅已生效且匹配本次变更文件的记忆会注入 Prompt，并可导出为 `AGENTS.md` 片段。
- **人工介入分级** —— 由策略中的两个下拉规则确定性计算：`🔴 建议人工把关`（默认 `P0 和 P1`，可选 `仅 P0` / `P0、P1 及安全/架构 P2` / `P0、P1 和全部 P2`）与 `🟡 建议抽检`（默认 `P1/P2、大改动或依赖变更`，可选 `关闭` / `存在未升红 P1/P2` / `P1/P2、多项 P3 或大改动/依赖变更`）；复核不完整或命中红区规则时始终触发 `🔴 建议人工把关`，其余为 `🟢 常规放行`。汇总评论同时输出判定依据。
- **增量复审** —— 新推送会对比上次审查 SHA 与新 SHA，尽量只审新增提交；历史问题沿用原 ID，确认修复的列入已解决，剩余或证据不足的保留为待处理。结论区分「未发现问题」「N 项待处理」「问题已收敛」「复核不完整，待确认」。
- **CI 门禁** —— `仅报告`、`阻断 P0`、`阻断 P0 和 P1`。
- **历史兼容** —— 旧版本创建的汇总评论仍通过隐藏 marker `<!-- pi-agent-cr:<policy> -->` 原地更新，不会重复刷评论。

## 配置

核心环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `STUDIO_ADMIN_TOKEN` | 必填 | 超级管理员登录口令 |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | 服务监听地址与端口 |
| `HOST_PORT` | `3099` | Docker Compose 映射到宿主机的端口 |
| `DATA_DIR` | `data` | SQLite 与运行数据目录 |
| `PI_AGENT_DIR` | `pi-config` | Pi CLI Agent 配置目录 |
| `LLM_API_KEY` | — | Provider 通过 `env` 引用环境变量时使用的可选密钥 |

常用调优变量（预算与超时默认不限制；设为 `0` 等同于不限制）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CR_MAX_CONCURRENT_JOBS` | `1` | 默认并发 MR 任务数（可在页面实时调整，同一 MR 始终串行） |
| `CR_MAX_TURNS` / `CR_QUICK_MAX_TURNS` | `20` / `6` | 策略的最大探索轮数上限 |
| `CR_TOKEN_BUDGET` | 不限制 | 每次审查的 Token 预算（到 85% 软刹车） |
| `REVIEW_TIMEOUT_MS` / `CR_JOB_SECONDS` | 不限制 | 审查超时 / 单任务总超时 |
| `CR_WEBHOOK_DEBOUNCE_SEC` | `5` | 连续 push 的 Webhook 防抖秒数（`0` 关闭） |
| `CI_REVIEW_TOKEN_<projectId>` | — | 项目级 CI 触发令牌（`instance > 0` 时带实例前缀） |

更完整的设计、生命周期与内部模块说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 开发与测试

```bash
npm run typecheck   # TypeScript 严格类型检查
npm run build       # 构建界面到 public/
go vet ./...
go test ./...
npm test            # 集成测试：模拟 GitLab + 模拟模型网关 + 真实 Pi CLI
```

具备可用 Chromium 时，`UI_CHECK=1 npm test` 还会运行 Playwright 界面流程。贡献指南见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[Apache License 2.0](LICENSE)
