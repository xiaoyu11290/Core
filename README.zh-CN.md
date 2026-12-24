<p align="center"><img src="assets/core/icon.svg" width="64" height="64" alt=""></p>
<h1 align="center">Core</h1>

**在同一个项目里，让多个 AI 分工、接力、互相复核。**

把目标告诉 Core 的主对话。它会参考你给模型写的备注，拆分任务、推荐执行者，再把回报汇总给你。你可以在开工前换模型，也可以直接找负责某个文件的 AI 接着改。

**Core 0.4.3** · [Apple Silicon Mac 下载](https://github.com/xiaoyu11290/Core/releases/download/v0.4.3/Core-0.4.3-arm64.dmg) · [Android 1.3.1 下载（ARM64）](https://github.com/xiaoyu11290/Core/releases/download/v0.4.3/Core-1.3.1-arm64-v8a.apk) · [更新日志](CHANGELOG.md) · [English](README.md)

> **Core 目前是测试版。** 欢迎反馈安装、Agent 接入和项目导入中遇到的问题。[报告问题](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [提出建议](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

Windows 用户请继续使用 [0.4.2 x64 安装包](https://github.com/xiaoyu11290/Core/releases/download/v0.4.2/Core-0.4.2-x64.exe)。从 **4.0.0** 升级时，请按平台手动下载并覆盖安装。

[![三个 AI 怎么一起干活？点击观看 Core 4.0 的 60 秒演示](docs/media/core-4/cover-v4-h.webp)](https://34.96.185.80/#watch)

**[▶ 在线看 60 秒演示](https://34.96.185.80/#watch)** · [横版 MP4](https://github.com/xiaoyu11290/Core/releases/download/v4.0.0/Core-4.0.0-multi-ai-60s.mp4) · [竖版 MP4](https://github.com/xiaoyu11290/Core/releases/download/v4.0.0/Core-4.0.0-multi-ai-60s-vertical.mp4) · [中文字幕](https://github.com/xiaoyu11290/Core/releases/download/v4.0.0/Core-4.0.0-multi-ai-zh.srt) · [官网](https://34.96.185.80/)

## 三个项目，三种协作方式

| [00:06 · 新品官网](https://34.96.185.80/#watch-6)                                                     | [00:21 · 运营周报](https://34.96.185.80/#watch-21)                                                            | [00:39 · 答辩 PPT](https://34.96.185.80/#watch-39)                                                    |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [![主对话旁打开橙浪新品预约页](docs/media/core-4/launch-v4.webp)](docs/media/core-4/launch-v4.webp)   | [![周报与复核结论并排显示](docs/media/core-4/report-v4.webp)](docs/media/core-4/report-v4.webp)               | [![第三页的表格与柱状图版本对照](docs/media/core-4/slides-v4.webp)](docs/media/core-4/slides-v4.webp) |
| **并行分工** · Claude 写文案，Gemini 做主视觉，Codex 写前端。点「全部开始」，在同一张任务卡里看进度。 | **接力复核** · 一个模型算数据，一个写初稿，第三个回查原表。转化率从 20% 升到 25%，应写成「提高 5 个百分点」。 | **定向修改** · 只想改第三页？从任务时间线找到负责图表的子对话，把表格换成柱状图，再把新旧两版并排看。 |

[00:53 · 工作中心](https://34.96.185.80/#watch-53) 汇总各项目的待办和待验收成果。片中使用示例项目、模拟数据和 AI 合成旁白。模型搭配可按项目调整。

在「设置 → 外观」选择 **Sakuga**，可以应用到整个工作区，也可以只改变控件的外观与动效。

## 多个 Agent 怎么协作

你在主对话里给出目标。主对话会按交付物建任务卡，把可以同时做的工作分给不同执行者，再核对各自的回报。修订同一个文件时，可以回到原执行对话继续。旧项目里的任务经理和执行对话仍可打开。

同一张卡上的并行分工可以一次确认。展开标题查看各自的要求，按需更换模型，在倒计时结束前点「全部开始」。超时按原推荐执行。「取消整组」只取消这批待确认的分工。模型旁的记录来自本项目最近 300 次完成或失败的派单。完成表示执行结束，验收和退回分别按对应版本的结论计数。

打开「项目任务」里的任务详情，查看前后依赖、执行进度和各角色用量。多张卡共用的轮次单列。用量缺失时，实际消耗可能高于可见数字。中断后先检查已交付的内容，再用续办草稿明确剩余工作。

## 在工作中心跟进项目

从左侧栏打开 **工作中心**。在 **待办中心** 集中处理各项目的问题和验收，在 **模型档案** 查看模型的交付、验收与采用记录。[查看使用方法](docs/user/core-work-center.md)

## 项目记忆会占多少上下文？

项目记忆保存你确认过的决定、已完成任务的回报，以及针对这一版回报的验收结论。比如下周想调整新品网站的预约表单，在「项目记忆」中搜索“预约”，就能找到当时的文件和验收记录，回到原对话继续改。

**项目越做越大，每轮要读多少？** 在普通项目对话中，Core 每轮自动带入的相关记忆索引最多 6 条，里面有标题、状态和文件线索。子对话自动匹配项目决定和自己负责的回报，需要其他分工的细节时，可以搜索整个项目的记忆，按条目读取，每次最多 3,200 个字符。这样能控制记忆索引占用的篇幅。当前对话的历史、工具输出和主动读入的详情仍会占用上下文，长任务也可能达到模型上限。

## 按自己的习惯配置模型

> [!IMPORTANT]
> **第一次派任务前，请按自己的使用经验，给每个常用模型写一句备注。** 主对话自动分工时会优先参考你的备注。谁来做界面、谁来查问题，会直接影响最后交付的效果。
>
> 比如，给你最信任的设计模型写「做页面布局、字体排版和动效」，给擅长测试的模型写「检查手机布局和键盘导航，给出复现步骤」。

首次启动时选择「模型与备注」。在「我的备注」里写下希望模型承担的工作。备注默认留空，项目备注优先于你填写的通用备注。

<p align="center"><img src="assets/core/model-notes-zh-CN.png" width="520" alt="Core 的模型配置页面，在「我的备注」中为 Claude Sonnet 4.6 填写键盘导航和手机端布局检查。"></p>

之后可在**设置 → 模型与分工**修改备注，也可以在某次需求里直接点名模型。

项目备注优先于通用备注。清空项目备注后，恢复通用备注。模型的推理强度可以单独设置。

## 下载和开始使用

1. 在本页顶部下载对应平台的安装包。Apple Silicon Mac 选 `-arm64.dmg`，Windows x64 选 `-x64.exe`。要用 Android 手机连接电脑，请查看[手机配对指南](apps/mobile/README.md)。
2. 在 Mac 上打开 DMG，把 **Core** 拖入「应用程序」。在 Windows 上运行 EXE 安装包。首次打开 Core 前，请先在本机安装并登录至少一个支持的编程 Agent，例如 Codex 或 Claude Code。
3. 选择「查看可导入的项目」，确认要导入的项目和会话。如果想先填写分工偏好，选择「模型与备注」。之后也可以到「设置 → Agent 接入」管理连接。
4. 打开项目文件夹，点击侧栏项目名进入主对话，写下任务和验收条件，例如「做一个新品预约页，在 375 px 宽的手机上也能填写并提交表单」。

### 更新 Core

Core 桌面稳定版会按平台核对镜像和 GitHub 的更新清单。两边安装包一致时优先使用镜像。如果最新发布没有当前平台的安装包，Core 会查找最近可用的正式版。Windows 可在应用内下载并安装。Mac 用户点击「下载 Mac 安装包」，打开 DMG 后手动安装。如果镜像尚未同步或暂时不可用，可以直接从 [GitHub 发行列表](https://github.com/xiaoyu11290/Core/releases) 下载。

## 测试版与反馈

Core 由我们与 Astra 一起开发。遇到问题时，请附上 Core 版本、Windows 或 macOS 版本和复现步骤。也欢迎告诉我们哪些协作环节还可以改进。[报告问题](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [提出建议](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

感谢开源项目 T3 Code 及其简体中文社区版，Core 在这两个项目的基础上开发。[T3 Code](https://github.com/pingdotgg/t3code) · [简体中文社区版](https://github.com/ZhiweiXiao98/t3code)

[MIT 许可](LICENSE) · [数据与隐私](docs/user/telemetry.md) · [安全问题反馈](.github/SECURITY.md) · [参与贡献](CONTRIBUTING.md)
