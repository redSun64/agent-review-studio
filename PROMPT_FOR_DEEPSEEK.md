# 给 DeepSeek 的执行指令：部署 Pi Review Studio 并无缝替换 PR-Agent

请直接基于本目录（`pi-review-studio-kit`）中的完整工程文件，在当前服务器上完成部署、联调，并**无痛替换正在运行的 PR-Agent**。

## 强约束
1. **禁止删除原 PR-Agent 容器与配置文件**：切流时只执行 `docker stop <pr-agent容器>`，保留一键回滚能力。
2. **先用临时端口 `3099` 跑通冒烟测试，再切流接管原端口**。
3. **禁止破坏 Matt 双轴隔离设计**：Spec 轴与 Standards 轴必须保持两个独立并发的 `pi -p` 进程，严禁合并成一个 Prompt 或打综合分。

---

## 执行步骤

### 第一步：探测现有 PR-Agent 配置
检查当前服务器正在运行的 PR-Agent 容器及对应配置目录，提取以下信息：
- 容器名与宿主机映射端口（假设为 `<PR_AGENT_PORT>`）
- `GITLAB_URL`、`GITLAB_TOKEN`、Webhook Secret（`WEBHOOK_SECRET` / `SECRET_TOKEN`）
- 当前使用的模型网关 Base URL、Model 名称与 API Key

### 第二步：落地到 `/opt/pi-review-studio` 并写入配置
1. 将本包复制到 `/opt/pi-review-studio`。
2. 基于 `.env.example` 生成 `.env`，填入第一步提取的 GitLab 与模型凭证，并将 `HOST_PORT` 临时设为 `3099`（避免与正在运行的 PR-Agent 冲突）。
3. 如果使用的是内网 / 第三方 OpenAI 兼容网关（LiteLLM / Ollama / OneAPI 等），基于 `pi-config/models.example.json` 生成 `pi-config/models.json`，并在 `.env` 中配置 `SPEC_PI_PROVIDER`、`SPEC_PI_MODEL`、`STANDARDS_PI_PROVIDER`、`STANDARDS_PI_MODEL`。
4. 若公网或宽泛内网可访问该端口，在 `.env` 中生成一个随机强口令填入 `STUDIO_ADMIN_TOKEN`。

### 第三步：构建并冒烟测试（不中断原 PR-Agent）
1. 在 `/opt/pi-review-studio` 执行：
   ```bash
   docker compose up -d --build
   ```
2. 执行健康检查与 `pi` 模型通道自检：
   ```bash
   curl -fsS http://127.0.0.1:3099/health
   docker exec pi-review-studio sh -c 'pi --no-session --no-extensions --no-skills --no-tools --thinking off ${SPEC_PI_PROVIDER:+--provider "$SPEC_PI_PROVIDER"} ${SPEC_PI_MODEL:+--model "$SPEC_PI_MODEL"} -p "只回复OK"'
   ```
   若这一步报错（常见原因：容器无法访问宿主机网关、API Key 环境变量名不匹配、`models.json` 中 `api` 字段应为 `openai-completions` 或 `openai-responses`），请自动排查并修复至返回 `OK`。
3. 通过 Studio API 验证 GitLab 连通性与模拟审查：
   - 调用 `POST http://127.0.0.1:3099/api/studio/gitlab/test`（如配置了 `STUDIO_ADMIN_TOKEN` 请带 Header `X-Admin-Token`），确认返回 `ok: true` 和 GitLab 版本号。
   - 调用 `POST http://127.0.0.1:3099/api/studio/simulate`，等待 15-30 秒后拉取 `GET /api/studio/reviews` 确认双轴审查状态变为 `completed`。

### 第四步：无缝切流替换 PR-Agent
确认第三步全部通过后执行：
1. `docker stop <原PR-Agent容器名>`
2. 将 `/opt/pi-review-studio/.env` 中的 `HOST_PORT` 改为 `<PR_AGENT_PORT>`
3. 重新启动容器：`docker compose up -d`
4. 验证：`curl -fsS http://127.0.0.1:<PR_AGENT_PORT>/health` 返回 `ok`

### 第五步：输出交付摘要
完成后请简洁输出：
1. Studio 访问地址、Webhook 接管端口、是否启用 `STUDIO_ADMIN_TOKEN`；
2. 最终生效的双轴模型配置与 GitLab 版本探测结果；
3. 部署过程中自动修复的问题；
4. 一键回滚回 PR-Agent 的命令：`cd /opt/pi-review-studio && docker compose down && docker start <原PR-Agent容器名>`。

---

## 可选二次开发任务（如我后续提出再执行）
- 如果我需要升级前端，可将 `public/index.html` 迁移为 React + Vite + shadcn/ui 多阶段构建（保持所有 `/api/studio/*` 契约不变）。
- 如果我需要深度审查模式，可新增 `/deep-review` 评论指令：对 MR 做浅克隆后开放 `--tools read,grep,find,ls` 跑深度跨文件分析。
- 如果我需要群通知，可在 `executeReview` 完成后追加飞书 / 企微 Webhook 卡片推送。
