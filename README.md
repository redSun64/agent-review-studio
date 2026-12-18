# pi agent CR

GitLab MR 审查工作台。Go 负责 HTTP、GitLab 对接、SQLite、并发队列、快照和复审。React 前端使用 shadcn/ui 和 Radix。模型执行由 Pi Coding Agent 1.10.0 CLI 承担，readonly.mjs 是深度审查的 Pi 扩展。旧设计稿和 DeepSeek 提示词仅作历史参考。

## Docker 单实例

1. 首次安装从 .env.example 创建 .env，设置随机 STUDIO_ADMIN_TOKEN。保留已有 .env、data 和 pi-config。配置需要的模型密钥，例如 LLM_API_KEY。
2. Linux 预建 data 和 pi-config 目录。容器以 node 用户运行（UID 1000），给该用户 data 读写权限和 pi-config 读取权限。确认 HOST_PORT 不冲突。
3. 运行 docker compose up -d --build。容器内端口 3000，宿主机使用 HOST_PORT。对外访问使用 HTTPS 反向代理。CI 代理超时需覆盖排队和审查时间。
4. GET /health 检查进程，GET /readyz 检查服务接单状态和 SQLite。容器接收 SIGTERM 后停止接单，等待最多 25 秒，再取消未完成的工作。建议保留至少 40 秒终止宽限。
5. SQLite 使用 WAL。仅运行一个副本并挂载持久本地磁盘。任务执行队列在内存中，服务重启会把中断记录标记为失败，按需重新提交。备份请停服后整体备份 data、pi-config 和 .env。配置中可能有敏感值，限制磁盘访问，优先引用环境变量。

## 本地开发

使用 Go 1.25.3+、Node 24 和 npm。在项目根目录执行以下命令。

    npm install -g @earendil-works/pi-coding-agent@1.10.0
    npm ci
    npm run build
    go test ./...
    go run .

本地默认监听 127.0.0.1，PORT 可覆盖。Windows 若无法找到全局 Pi，可用 PI_CLI_JS 指定 dist/bundle/cli.js 的绝对路径。npm test 会编译服务并用隔离目录、模拟 GitLab、模拟模型网关和真实 Pi CLI 做集成测试，使用 18765 端口。额外设置 UI_CHECK=1 并安装匹配的 Chromium 可验证界面。

## 配置顺序

- 超级管理员用 STUDIO_ADMIN_TOKEN 登录。登录会话有效期 7 天，同一浏览器刷新或重新打开无需重复输入。退出会撤销当前会话，修改管理员令牌并重启后所有旧会话失效。首次创建 data/review.sqlite 时导入原 config.json、skills.json 的附加规则、reviews.json、mr-state.json 和 pi-config/models.json，之后以 SQLite 为准。旧双轴路由由新策略替代，已有项目按快速或深度分配默认策略，原 JSON 不改动。
- 模型配置填写 Provider、协议、Base URL、API Key（直接输入，保存在 SQLite 中，编辑时留空保留；修改地址须重新填写）。新增时自动发现模型，已有 Provider 可点击自动发现或刷新，勾选后保存。支持手动补充模型 ID。已有策略引用的 Provider 须先迁移策略才能删除。新增和编辑时可直接测试连接，未选模型时仅获取列表，选中后会调用指定模型并显示耗时。修改环境变量后重启。每次运行仅生成所选 Provider 的临时 Pi 配置。
- Skill 包支持单个 SKILL.md 的 ZIP，上传上限 2 MB，解压后文本上限 1.5 MB。入口及 references 里的 Markdown 和 TXT 用作规则，脚本不执行。使用新版本号导入更新，已有策略保持原版本。预装包来自 https://github.com/mattpocock/skills/tree/61703f8f71d668e40369940cc95e0d758d02e67b/skills/engineering/code-review ，MIT 许可见 builtin/code-review/LICENSE。
- 审查策略选择模式、模型、Skill、是否复核历史问题及 CI 门禁。无模型的新环境需要先添加模型再建策略。首次导入可用模型时生成快速和深度示例策略，默认勾选 code-review。
- 连接 GitLab 实例，直接填写 GitLab Token，保存前可测试连接，留空沿用已存令牌。权限需覆盖仓库、MR、Issue 读取和 Note 写入。设置独立 Webhook 密钥，保存后可测试。按成员仓库批量选择项目，指定默认策略、触发方式和启用状态。项目配置页显示该项目的 Webhook 地址，并可选择为项目设置独立 Secret Token；留空则沿用 GitLab 实例密钥。手动审查可指定其他策略，不改变项目默认值。

## 触发和复审

项目配置中显示 Webhook 地址 /webhook?instance=0，外部域名替换为实际服务地址；Secret Token 默认与实例一致，也可在项目配置中单独覆盖。勾选 Merge request events。支持打开、重开、推送和草稿转就绪，可选 Comments 事件及单独一行 /review。返回 202 后在工作台查看。兼容模式同时接收 CI 和 Webhook。

CI 参考 gitlab-ci.example.yml。配置 PI_REVIEW_URL、PI_REVIEW_INSTANCE 和项目专用 PI_REVIEW_TOKEN。服务端实例 0 的项目 42 使用 CI_REVIEW_TOKEN_42，实例 1 的项目 42 使用 CI_REVIEW_TOKEN_1_42。不要把密钥交给不可信 MR 可修改的流水线，外部贡献场景优先使用 Webhook。CI 等待结果，失败、复核不完整、过期或触发门禁时返回 422。P0 至 P3 默认仅报告。

快速模式仅提供 MR 差异、规则和历史问题，禁用工具。深度模式按源项目提交 SHA 下载一次 GitLab ZIP 快照，限制下载 64 MB、展开 80 MB、单文件 512 KB。排除二进制、链接、常见密钥文件及忽略项。仅暴露 repo_search 和 repo_read，模型无宿主机读写和命令工具。使用 Matt Pocock 包时，深度模式并行核对 Standards 和 Spec，需求参考 MR 描述、关联 Issue 和仓库文档。无依据时跳过 Spec。按 GitLab 流程适配原包的交互步骤和输出格式。默认不限制轮次、Token 预算和超时，优先跑完并产出结果：CR_MAX_TURNS、CR_TOKEN_BUDGET、CR_DEEP_TIMEOUT_MS、CR_JOB_SECONDS、REVIEW_TIMEOUT_MS 默认均不限制，只有显式设置为正整数时才启用对应上限（0 也表示不限制）。CR_THINKING 默认 medium，模型支持思考时启用并实时展示，设为 off 关闭。

所有项目、Webhook、CI 和手动审查共用一条先进先出队列，一次仅执行一个 MR，含运行中最多 100 个任务。单个深度审查内的两路 Pi 仍可并行。CI 等待时间包含排队时间。每次重新读取全量 MR diff，复审基线和机器人汇总评论按实例、项目、MR、策略隔离。开启历史复核时，模型须明确处理旧编号，遗漏或截断不会判为已收敛。旧策略切换后不合并不同策略的结论。审查需将代码发送给已选模型，使用获准的网关。结论需要人工确认。



## MR 列表、实时进度和输出语言

「合并请求」页按 Tab 切换未合并 / 已合并 MR，支持按项目筛选和按标题搜索最近更新的 50 条。每行显示最近一次审查结果，可直接查看详情、发起审查或重跑。已合并 MR 使用合并前源提交，仅保存 Studio 审查记录，不回写评论、不修改复审基线。若 GitLab 已清理源提交，深度模式可能无法取得快照。

运行任务可点「查看进度」，手动提交后自动打开。可收起、放大或关闭，关闭不取消任务。进度使用带超管鉴权的 SSE，反向代理应禁用响应缓冲。实时展示模型思考、正文、阶段、工具调用参数与结果，正文使用 Vercel Streamdown 渲染流式 Markdown（含代码块），按任务在内存中保存最近 512 个事件。最终结果保存在 SQLite 中。模型未输出正文时显示等待状态。

快速和深度模式均要求模型用简体中文描述问题、触发条件、影响、修复建议。代码标识符、文件路径和必要的引文保留原文。模型正文是草稿，最终以结构化校验后的结果为准。

登录页、侧栏和标签页复用 Pi 官网图标 https://pi.dev/logo-auto.svg 。
