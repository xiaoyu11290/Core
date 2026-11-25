# Core

Core 是一款在 Mac 上组织 AI 编程项目的桌面应用。每个项目可用主对话协调任务，让多个本机 Agent 在子对话中并行处理，并在项目内查看进度和交付文件。

Core 面向 Apple Silicon Mac 私有测试。首次启动选择「一键完成初始化」，即可识别本机 Agent、查看可读取的账号额度，并把已确认项目的历史会话导入为子对话。支持 Codex、Claude Code、Pi、DeepSeek Harness、Antigravity（Gemini 模型）、CodeBuddy Code 和 WorkBuddy 的本地记录。未归属项目的会话会跳过。也可以选择「自定义初始化」选择项目或填写模型备注。

在「设置 → 项目协作」可以编辑主对话输入框上方的快捷按钮，或为单个项目覆盖默认配置。按钮先将文字加入草稿。主对话默认显示进展简报，点击子任务标题可查看原对话；将「过程与反馈」切换为「详细过程」可查看 Agent 返回的思考摘要和工具记录。

Core 关闭产品遥测和中继追踪。模型服务、远程连接和自行配置的诊断接收端仍按各自设置工作。[数据与隐私](docs/user/telemetry.md)

## 本地开发

项目使用 Node.js 26.13.1、pnpm 12.14.0 和 Vite+。安装依赖后运行桌面开发入口。

```sh
pnpm install --frozen-lockfile
pnpm dev:desktop
```

## 来源与许可

Core 基于 [T3 Code](https://github.com/pingdotgg/t3code) 和 [T3 Code 简体中文社区版](https://github.com/ZhiweiXiao98/t3code)。[MIT 许可及上游版权声明](LICENSE)。
