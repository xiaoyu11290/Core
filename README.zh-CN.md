# Core

Core 是基于 T3 Code 开发的桌面工作台，主打多个编程 Agent 在同一项目里的协作。每个项目都有一个主对话，你可以在这里给不同模型分工，查看它们交付的文件和检查结果。

[下载 Apple Silicon Mac 版](https://github.com/xiaoyu11290/Core/releases/latest) · [English](README.md)

![深色 Core 主对话将字体工作室网站分为样张页面和移动端检查两项任务，右侧的 Agent 正在实现字体试用器。](assets/core/project-workspace.png)

_Counterform 字体工作室网站示例。Codex 搭建字体样张页，Claude Code 检查字体试用器和手机端导航。_

## 项目协作能做什么

- **在主对话里分工。** 给出需求后，主对话可以拆分任务、指定负责人并收集回报。你可以看到每项工作由谁负责、哪些结果还需要验收。
- **直接和负责人讨论细节。** 点击主对话里的负责人即可打开子对话，补充要求或讨论实现。回到主对话就能查看整个项目的进展。
- **接着上次的结果做。** 项目记忆保留任务回报、相关文件和验收结论。某项工作需要修改时，可以从回报回到原对话继续。

## 按自己的习惯配置模型

打开**设置 → 项目协作**，给常用模型各写一句备注。例如，给你喜欢用来做界面的模型写「负责页面布局和字体排版」，给另一个模型写「检查键盘导航和手机布局」。主对话分配任务时会参考这些备注，你也可以在需求里直接点名。

常用偏好可以设为默认值，个别项目可以单独调整。你也可以为模型设置建议思考强度。

## 下载和开始使用

1. 在 Apple Silicon Mac 上打开[最新发行版](https://github.com/xiaoyu11290/Core/releases/latest)，从 **Assets** 下载以 `-arm64.dmg` 结尾的文件。
2. 打开 DMG，将 **Core** 拖入「应用程序」后启动。请先在本机安装并登录至少一个支持的编程 Agent，例如 Codex 或 Claude Code。
3. 选择「一键完成初始化」识别本机工具，或通过「自定义初始化」选择项目、填写模型备注。之后也可以到「设置 → Agent 接入」管理连接。
4. 打开项目文件夹，点击侧栏项目名进入主对话，写下任务和验收条件，例如「做一个字体试用器，输入文字时实时更新预览，并确认页面宽度为 375 px 时导航仍然可用」。

## 测试版与反馈

Core 由我们与 Astra 一起开发，目前处于测试阶段。遇到问题时，请附上 Core 版本、macOS 版本和复现步骤。也欢迎告诉我们哪些协作环节还可以改进。[报告问题](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [提出建议](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

感谢开源项目 T3 Code 及其简体中文社区版，Core 在这两个项目的基础上开发。[T3 Code](https://github.com/pingdotgg/t3code) · [简体中文社区版](https://github.com/ZhiweiXiao98/t3code)

[MIT 许可](LICENSE) · [数据与隐私](docs/user/telemetry.md) · [安全问题反馈](.github/SECURITY.md) · [参与贡献](CONTRIBUTING.md)
