<p align="center">
  <img src="assets/core/icon.svg" width="64" height="64" alt="">
</p>
<h1 align="center">Core</h1>

![Core 项目界面。主对话把 Markdown 导出分给两个 AI，右侧展开了负责序列化的子对话。](assets/core/project-workspace.png)

_示例项目「会话导出」：Codex 处理 Markdown 和代码块，Claude Code 负责保存窗口和取消逻辑。点击输入框上方的像素伙伴，就能和对应的 AI 继续讨论。_

## 换一个 AI 接手，为什么还要从头讲一遍？

给应用加一个 Markdown 导出，本来是个小需求。聊了几十轮，接口定了，保存窗口也做好了。第二天你想换个 AI 补测试，它问：「取消保存时，应该留下一个空文件吗？」昨天明明讨论过，你还是得翻聊天记录、找出改过的文件，再把结论贴过去。如果两个 AI 同时开工，谁在改哪一块、最后该验收什么，也得由你来记。

Core 把这些协调工作放进一个项目主对话。你说一次需求，主对话就可以把导出格式交给 Codex，把保存窗口交给 Claude Code，分别约定验收条件。想追问代码块怎么处理，点开 Codex 的子对话；想知道整个功能能不能交付，回到主对话看两边的结果。这种分工借鉴了 Super-Agent 架构。

**让你熟悉的模型做它擅长的部分。** 如果你喜欢一个模型做界面、另一个模型写测试，可以在「设置 → 项目协作」给它们写备注、设置建议思考强度。偏好可以通用，也可以只对当前项目生效。主对话派单时会参考这些备注，你也可以直接点名。

**隔天回来，从上次卡住的地方继续。** 项目记忆保留任务回报、相关文件和验收结论。在这个示例里，取消保存的检查已经通过，代码块内嵌反引号的情况还要补测。点开待补项的来源对话，原来负责导出的 AI 就能接着处理。

Core 基于开源的 T3 Code 及其简体中文社区版开发，可在 Mac 和 Windows 上使用。[T3 Code](https://github.com/pingdotgg/t3code) · [简体中文社区版](https://github.com/ZhiweiXiao98/t3code) · [MIT 许可](LICENSE)

<details>
<summary>展开演示：从主对话派单到项目记忆验收</summary>

![派发两个子任务、打开负责人对话并查看验收记录](assets/core/agent-walkthrough.gif)

[查看静态分镜](assets/core/agent-walkthrough.png)

</details>

## 同一项任务，Core 多 AI 协作与单 AI 独立完成

_成果对比图待补充。两张图将并排展示同一需求在两种方式下的最终效果。_

## 在本机跑出第一单

1. 下载 [macOS 安装包（Apple Silicon，0.3.4）](https://github.com/xiaoyu11290/Core/releases/download/v0.3.4/Core-0.3.4-arm64.dmg) 或 [Windows 安装包（x64，0.3.2）](https://github.com/xiaoyu11290/Core/releases/download/v0.3.2/Core-0.3.2-x64.exe)。Windows 安装时可自选目录。登录你要使用的 Agent，首次打开 Core 时选择「一键完成初始化」，即可识别本机工具。
2. 打开一个有代码的项目，点击侧栏项目名进入主对话。在「设置 → 提供方」可以补充接入 Codex、Claude Code、DeepSeek Harness、CodeBuddy、MiMo Code 等 Agent。
3. 给主对话一项有明确验收条件的需求。派单后，点击回复里的负责人名称即可打开子对话。可以在项目的「交付文件」里查看已上报的文件。

<details>
<summary>导入历史会话、配置派单偏好、接入 MiMo</summary>

- **导入记录。** 初始化可将已确认项目的历史会话导入为子对话，支持 Codex、Claude Code、Pi、DeepSeek Harness、Antigravity、CodeBuddy Code 和 WorkBuddy 的本地记录。未归属项目的会话会跳过。「自定义初始化」可选择项目、设置主对话默认模型及填写模型备注。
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
