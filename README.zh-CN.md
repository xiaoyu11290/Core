<p align="center"><img src="assets/core/icon.svg" width="64" height="64" alt=""></p>
<h1 align="center">Core</h1>

**主对话担任项目经理，让不同 AI 各自负责擅长的部分，共同完成同一项任务。**

Core 基于 T3 Code 开发，借鉴 Super-Agent 架构来协调多个编程 Agent。你只需说明项目目标，主对话会拆解任务，参考你的模型备注分配工作，再汇总各方回报。你可以在这里验收整体成果，也可以点开某项任务，直接找负责它的 Agent 讨论细节。

[下载 Apple Silicon Mac 版](https://github.com/xiaoyu11290/Core/releases/latest) · [English](README.md)

![深色 Core 主对话将字体工作室网站分为样张页面和移动端检查两项任务，右侧的 Agent 正在实现字体试用器。](assets/core/project-workspace.png)

_Counterform 字体工作室网站示例。Codex 搭建字体样张页，Claude Code 检查字体试用器和手机端导航。_

## 用 Core 协作的三个好处

- **同一项任务可以用上不同模型的长处。** 做一个网站时，可以让擅长排版的模型搭建页面，让你更信任的测试模型检查键盘导航和手机布局。模型如何搭配，由你的偏好决定。
- **项目需求和实现细节都有明确的沟通对象。** 整体需求有变，在主对话里说。某个交互需要调整，就打开负责它的子对话。负责人完成后，回报会汇总到主对话，方便你统一验收。
- **能追溯每项工作的进展。** 项目记忆把任务回报、相关文件和验收结论关联到来源对话。遇到待修改项，可以直接回到原对话继续。

## 按自己的习惯配置模型

首次启动时选择「自定义初始化」，在「模型」这一步选中要备注的模型，把希望它负责的工作写进「我的备注」。

<p align="center"><img src="assets/core/model-notes-zh-CN.png" width="520" alt="Core 的模型配置页面，在「我的备注」中为 Claude Sonnet 4.6 填写键盘导航和手机端布局检查。"></p>

之后也可以打开**设置 → 项目协作**，给常用模型各写一句备注。例如，给你喜欢用来做界面的模型写「负责页面布局和字体排版」，给另一个模型写「检查键盘导航和手机布局」。主对话分配任务时会参考这些备注，你也可以在需求里直接点名。

常用偏好可以设为默认值，个别项目可以单独调整。你也可以为模型设置建议思考强度。

## 下载和开始使用

1. 在 Apple Silicon Mac 上打开[最新发行版](https://github.com/xiaoyu11290/Core/releases/latest)，从 **Assets** 下载以 `-arm64.dmg` 结尾的文件。
2. 打开 DMG，将 **Core** 拖入「应用程序」后启动。请先在本机安装并登录至少一个支持的编程 Agent，例如 Codex 或 Claude Code。
3. 选择「查看可导入的项目」，确认要导入的项目和会话。如果想先填写模型备注，选择「自定义初始化」。之后也可以到「设置 → Agent 接入」管理连接。
4. 打开项目文件夹，点击侧栏项目名进入主对话，写下任务和验收条件，例如「做一个字体试用器，输入文字时实时更新预览，并确认页面宽度为 375 px 时导航仍然可用」。

## 测试版与反馈

Core 由我们与 Astra 一起开发，目前处于测试阶段。遇到问题时，请附上 Core 版本、macOS 版本和复现步骤。也欢迎告诉我们哪些协作环节还可以改进。[报告问题](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [提出建议](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

感谢开源项目 T3 Code 及其简体中文社区版，Core 在这两个项目的基础上开发。[T3 Code](https://github.com/pingdotgg/t3code) · [简体中文社区版](https://github.com/ZhiweiXiao98/t3code)

[MIT 许可](LICENSE) · [数据与隐私](docs/user/telemetry.md) · [安全问题反馈](.github/SECURITY.md) · [参与贡献](CONTRIBUTING.md)

## 项目展示 · 3D 圣诞水晶球

两次制作的需求相同，都是「请你做一个html网页的3d圣诞水晶球」。在 Core 里，主对话把三维场景、灯光和雪花物理交给一个 Agent，另一个 Agent 负责页面控件和八音盒音效。

![Core 主对话里的原始需求，以及两个 Agent 各自负责的工作。](assets/core/snow-globe-dispatch.webp)

| Core · 两个 Agent 协作                                                                                                                      | Codex · 单个 Agent                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| [![深蓝夜景中的圣诞树和亮灯木屋，底部可以调整雪量、切换灯光和八音盒。](assets/core/snow-globe-core.webp)](assets/core/snow-globe-core.webp) | [![深绿色页面中的水晶球与红色小屋，左侧可以摇晃水晶球或重置视角。](assets/core/snow-globe-solo.webp)](assets/core/snow-globe-solo.webp) |

两张图均为成品网页在 1280 × 800 窗口下的截图，点击可查看大图。
