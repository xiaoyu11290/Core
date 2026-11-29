# Core

Core 是一款在 Mac 和 Windows 上组织 AI 编程项目的桌面应用。每个项目可用主对话协调任务，让多个本机 Agent 在子对话中并行处理，并在项目内查看进度和交付文件。

Apple Silicon Mac 请下载 [Core 0.3.3 安装包](https://github.com/xiaoyu11290/Core/releases/download/v0.3.3/Core-0.3.3-arm64.dmg)。Windows x64 请下载 [Core 0.3.2 安装包](https://github.com/xiaoyu11290/Core/releases/download/v0.3.2/Core-0.3.2-x64.exe)，安装时可自选目录。首次启动选择「一键完成初始化」，即可识别本机 Agent、查看可读取的账号额度，并把已确认项目的历史会话导入为子对话。支持 Codex、Claude Code、Pi、DeepSeek Harness、Antigravity（Gemini 模型）、CodeBuddy Code 和 WorkBuddy 的本地记录。未归属项目的会话会跳过。也可以选择「自定义初始化」选择项目、设置主对话默认模型及填写模型备注。

安装 [小米 MiMo Code](https://github.com/XiaomiMiMo/MiMo-Code) 后，运行 `mimo auth login` 登录小米账号，再在「设置 → 提供方 → 添加」中选择 MiMo Code。Core 会通过 ACP 读取该环境可用的模型。Windows 使用原生 x64 安装包。

在「设置 → 项目协作」可以编辑主对话输入框上方的快捷按钮，或为单个项目覆盖默认配置。按钮先将文字加入草稿。在「子模型建议与备注」可以按模型设置派单时参考的思考强度，支持通用和项目专用两种范围。点击侧栏项目名进入主对话，点击项目图标展开普通聊天。「新聊天」会直接打开输入框，发送前可在输入框上方切换项目或选择「无项目」。独立聊天位于侧栏底部，行末的「…」可归档或删除聊天。主对话负责协调和验收，任务执行和对交付物的讲解可以在右侧讨论串继续。

Core 关闭产品遥测和中继追踪。模型服务、远程连接和自行配置的诊断接收端仍按各自设置工作。[数据与隐私](docs/user/telemetry.md)

## 本地开发

项目使用 Node.js 26.13.1、pnpm 12.14.0 和 Vite+。安装依赖后运行桌面开发入口。

```sh
pnpm install --frozen-lockfile
pnpm dev:desktop
```

## 来源与许可

Core 基于 [T3 Code](https://github.com/pingdotgg/t3code) 和 [T3 Code 简体中文社区版](https://github.com/ZhiweiXiao98/t3code)。[MIT 许可及上游版权声明](LICENSE)。
