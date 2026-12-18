# Security Policy

如果发现安全问题，请不要在公开 Issue 中直接披露敏感细节；请通过仓库维护者提供的私下渠道联系。

使用和部署时请注意：

- 不要提交 `.env`、GitLab Token、模型 API Key、Webhook Secret 或 `data/review.sqlite`。
- 建议为 `STUDIO_ADMIN_TOKEN` 使用高熵随机值，并通过 HTTPS 反向代理暴露 Studio。
- 深度审查只暴露只读快照工具，不执行仓库脚本；不要把不可信 MR 流水线的 CI Token 暴露给外部贡献者，此类场景优先使用 Webhook。
- 定期检查 GitLab Token 权限，只授予读取仓库/MR/Issue 与写入 Note 所需的最小权限。
