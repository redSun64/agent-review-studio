# Pi Review Studio 架构与接口规范

## 1. 设计目标
- **极简高速**：Webhook 收到事件秒回 `202 Accepted`；上下文（Diff / Issue / Spec / 仓内规范）通过 GitLab REST API v4 确定性并行拉取（0 Token）；核心审查由两个并发隔离的 `pi --no-session --no-tools --thinking off -p` 进程单次完成，常规耗时 10–25 秒。
- **Matt Pocock 双轴隔离**：
  - **Spec Axis**：只判断 Missing requirements / Incorrect behavior / Scope creep，必须引用 Spec 原文与代码行号，<= 400 字，末尾给出 `Worst Issue`。
  - **Standards Axis**：仓内规范优先，叠加 Martin Fowler 12 类可开关 Code Smell（标为“疑似 `<Smell>`”并附改法），跳过 Linter 已检查项，<= 400 字，末尾给出 `Worst Issue`。
- **单容器一体化**：Node 22 零第三方 npm 依赖，单端口同时承载 GitLab Webhook 与 Studio 可视化管理控制台。

## 2. 目录与持久化文件
| 路径 | 职责 |
| :--- | :--- |
| `server.mjs` | Webhook 接收、GitLab 上下文采集、双轴 `pi -p` 并发调度、Studio REST API、静态前端托管 |
| `public/index.html` | Studio 可视化管理控制台（审查历史抽屉、模型路由与 `models.json` 编辑、Skills 与 12 Smells 配置、GitLab 接入） |
| `data/config.json` | 持久化运行配置（GitLab 凭证、模型路由、忽略规则、超时、最大 Diff 字符数） |
| `data/skills.json` | 双轴 System Prompt、12 类 Code Smell 开关、自定义扩展 Skills |
| `data/reviews.json` | 最近 200 条审查历史与完整双轴输出 |
| `pi-config/models.json` | 挂载到容器 `/root/.pi/agent/models.json`，配置自定义/内网模型网关 |

## 3. HTTP 路由契约

### 公开 / Webhook 路由
- `GET /health`：健康检查，返回 `200 ok`
- `GET /` / `GET /studio`：返回 Studio Web UI
- `POST /api/v1/gitlab_webhooks`（同时兼容 `/webhook`、`/`）：接收 GitLab `Merge Request Events` 与 `Note Events`（校验 `X-Gitlab-Token`）

### Studio 管理 API（配置 `STUDIO_ADMIN_TOKEN` 后需带 Header `X-Admin-Token`）
- `GET /api/studio/bootstrap`：一次性拉取配置（密钥脱敏）、Skills、`models.json`、审查记录
- `GET /api/studio/reviews`：拉取审查历史列表
- `POST /api/studio/reviews/:id/rerun`：重跑指定 MR 或模拟记录
- `POST /api/studio/simulate`：触发一次不回写 GitLab 的真实 `pi -p` 双轴模拟审查
- `PUT /api/studio/models`：保存 `models.json`（先做 JSON 合法性校验）及双轴模型路由
- `POST /api/studio/models/test`：通过 `pi -p` 实测指定 Provider/Model 连通性与延迟
- `PUT /api/studio/skills`：保存双轴 Prompt、12 类 Code Smell 开关与自定义扩展 Skills
- `POST /api/studio/prompt-preview`：返回当前规则编译后的双轴完整 Prompt
- `PUT /api/studio/gitlab`：保存 GitLab 接入与过滤配置（空值或含 `****` 的掩码不会覆盖已保存密钥）
- `POST /api/studio/gitlab/test`：探测 GitLab 版本与 Bot 账号身份

## 4. 安全与容错细节
- **GitLab 版本兼容**：拉 Diff 优先调用 `/merge_requests/:iid/diffs?per_page=100`，遇到 404（GitLab < 15.7）自动降级到 `/merge_requests/:iid/changes`。
- **防刷屏与防死循环**：所有自动评论带隐藏标记 `<!-- pi-matt-two-axis-review -->`，同一 MR 新推代码时 `PUT` 原地更新；监听评论 `/review` 时自动忽略包含该标记的 Bot 自身评论。
- **防并发重复**：内存级 `inFlight` Map 按 `projectId:mrIid -> commitSha` 去重。
