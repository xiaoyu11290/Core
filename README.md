# Core

Core 是一款在 Mac 上组织 AI 编程项目的桌面应用。每个项目可用主对话协调任务，让多个本机 Agent 在子对话中并行处理，并在项目内查看进度和交付文件。

当前版本为 **0.1.0-beta.4**，面向 Apple Silicon Mac 的私有测试。首次启动会检测本机 Agent，可导入 Codex、Claude Code 和 Pi 的已有项目及会话，并为常用模型填写全局使用备注。模型调用使用各 Agent 的本机登录和额度。

## 本地开发

项目使用 Node.js 26.13.1、pnpm 12.14.0 和 Vite+。安装依赖后运行桌面开发入口。

```sh
pnpm install --frozen-lockfile
pnpm dev:desktop
```

## 来源与许可

Core 基于 [T3 Code](https://github.com/pingdotgg/t3code) 和 [T3 Code 简体中文社区版](https://github.com/ZhiweiXiao98/t3code)。[MIT 许可及上游版权声明](LICENSE)。
