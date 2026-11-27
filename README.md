# ![Core · 桌面多 Agent 协作框架](assets/core/agent-cover.svg)

Core 让你在一个项目主对话里调度已经接入的编程 Agent。比如让 Codex 写导出器、Claude Code 同时做保存窗口。点开任务可以单独和负责人讨论，回到主对话后一起验收两份改动。

**下载私有测试版**　[macOS · Apple Silicon](https://github.com/xiaoyu11290/Core/releases/download/v0.2.1-beta.3/Core-0.2.1-beta.3-arm64.dmg)　·　[Windows · x64](https://github.com/xiaoyu11290/Core/releases/download/v0.2.1-beta.3/Core-0.2.1-beta.3-x64.exe)　·　[发行说明](https://github.com/xiaoyu11290/Core/releases/tag/v0.2.1-beta.3)

## 看一次派单与返工

```text
给会话加 Markdown 导出。代码块要保留原格式，取消保存时不要留下空文件。
```

![Core 工作流演示：主对话并行派发序列化和保存窗口两项任务，点开子对话检查实现，再从项目记忆查看已验收与待补充的回报。](assets/core/agent-walkthrough.gif)

_演示使用 Core 的实际界面及示例任务数据。_ [查看静态分镜](assets/core/agent-walkthrough.png)

在这个例子里，保存窗口通过了取消写入的检查，导出器却漏掉了代码里嵌套反引号的情况。主对话可以分别记下「已验收」和「待补充」。从回报点「打开来源对话」，就能把失败用例交回写导出器的 Agent，继续用它已有的上下文修复。

## 主对话怎样带队

- **能分别验收的工作，分别派单。** 主对话约定各自的文件、接口和验收条件。两项独立工作可以同时开始。需要联调时，后续任务可以引用前序任务，把已有文件和回报交给集成人。
- **每份任务单独选模型。** 主对话参考项目启用的模型、能力备注及可读取的渠道额度。明确的实现任务优先用模型支持的中档思考强度，机械整理可以用低档。你可以给项目设偏好，也可以在派单倒计时内更换模型。
- **验收跟着回报版本走。** 执行者提交结果、文件位置和未满足的条件。只有本项目的主对话可以登记验收结论。如果负责人已经提交新版，服务端会要求重新读取回报，防止把旧结论记到新成果上。

## 在本机跑出第一单

1. 下载 Core，安装并登录你打算使用的 Agent。首次启动选择「一键完成初始化」，Core 会识别本机已有的工具。当前 **0.2.1-beta.3** 安装包需要 GitHub 仓库访问权限。
2. 打开一个有代码的项目，点击侧栏项目名进入主对话。在「设置 → 提供方」可以补充接入 Codex、Claude Code、DeepSeek Harness、CodeBuddy、MiMo Code 等 Agent。
3. 给主对话一项有明确验收条件的需求。派单后，点击回复里的负责人名称即可打开子对话。最终文件集中在项目的「交付文件」里。

<details>
<summary>导入历史会话、配置派单偏好、接入 MiMo</summary>

- **导入记录。** 初始化可将已确认项目的历史会话导入为子对话，支持 Codex、Claude Code、Pi、DeepSeek Harness、Antigravity、CodeBuddy Code 和 WorkBuddy 的本地记录。未归属项目的会话会跳过。「自定义初始化」可选择项目和主对话默认模型。
- **调整派单。** 在「设置 → 项目协作」编辑快捷按钮、模型备注和建议思考强度，或为单个项目覆盖默认配置。
- **使用 MiMo。** 安装 MiMo Code，运行 `mimo auth login` 登录后在「设置 → 提供方 → 添加」选择 MiMo Code。Core 通过 ACP 读取可用模型。[小米 MiMo Code](https://github.com/XiaomiMiMo/MiMo-Code)

</details>

<details>
<summary>开发者入口 · 分工规则、服务端校验与本地启动</summary>

- 主 Agent 怎样拆任务、交接前序产物、决定思考强度？[协作规则](apps/server/src/orchestration-v2/projectCoordinator.ts)
- 已有负责人时，什么情况会续办或另派？[任务归属与续办](apps/server/src/orchestration-v2/CoreTaskRouting.ts)
- 派单倒计时结束后，服务端怎样校验模型并启动任务？[派单执行](apps/server/src/orchestration-v2/CoreProjects.ts)
- 回报更新后，哪里校验验收版本？[回报版本](packages/shared/src/coreProjectMemory.ts) · [验收处理](apps/server/src/mcp/OrchestratorMcpService.ts)

使用 Node.js 26.13.1 和 pnpm 12.14.0，在仓库根目录运行以下命令启动桌面开发环境。

```sh
pnpm install --frozen-lockfile
pnpm dev:desktop
```

</details>

Core 关闭产品遥测和中继追踪。模型服务、远程连接和自行配置的诊断接收端按各自设置工作。[数据与隐私](docs/user/telemetry.md)

Core 基于 T3 Code 及其简体中文社区版开发，采用 MIT 许可。[T3 Code](https://github.com/pingdotgg/t3code) · [简体中文社区版](https://github.com/ZhiweiXiao98/t3code) · [许可与上游版权声明](LICENSE)
