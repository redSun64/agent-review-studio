# Contributing

欢迎提交 Issue 和 Pull Request。

## 开发流程

1. Fork 仓库并创建分支。
2. 安装依赖：
   ```bash
   npm install -g @earendil-works/pi-coding-agent@1.10.0
   npm ci
   npm run build
   ```
3. 修改后至少运行：
   ```bash
   go test ./...
   npm run typecheck
   npm run build
   ```
4. 如果修改了界面或交互，请同时运行集成测试：
   ```bash
   npm test
   # 可选：UI_CHECK=1 npm test
   ```

## 约定

- 后端使用 Go 1.25.3+，前端使用 React + Vite + Tailwind CSS + shadcn/ui。
- 不要提交 `.env`、`data/` 下的个人配置、`pi-config/` 中的密钥或构建产物。
- 新增配置项请同步更新 README 和 `.env.example`。
- 提交说明尽量清晰描述改动目的与影响范围。

## License

提交贡献即表示同意以 [Apache License 2.0](LICENSE) 授权。
