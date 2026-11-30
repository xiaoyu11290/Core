# 参与 Core

如果 Core 在你的项目里出了问题，请先搜索[已有 Issue](https://github.com/xiaoyu11290/Core/issues)。有人遇到同一问题时，在原帖补充你的版本和复现结果，方便维护者一起排查。

## 反馈问题或建议

- **报告故障。** 在[故障报告](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml)里写明 Core 版本、操作系统，以及依次做了什么、期望看到什么、实际发生了什么。例如，如果子任务完成后主对话仍显示「进行中」，请说明是哪个 Agent、子对话里是否已有回报。
- **提出建议。** 在[功能建议](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)里描述你想完成的事、当前做法，以及最费力的一步。涉及新模型接入或协作方式的改动，可以先在这里和维护者讨论。
- **报告安全问题。** 如果问题可能暴露凭据、对话或项目文件，请按[安全报告指南](.github/SECURITY.md)联系维护者。

<a id="prior-approval"></a>

## 提交修复

小而明确的故障可以直接提交 PR。涉及多个组件的修复，请关联记录问题的 Issue；如果改动会改变现有用法，先与维护者确认预期行为。[本地开发指南](docs/operations/development.md#first-checkout)

<a id="one-problem"></a>

每个 PR 聚焦一个问题。修复可以跨客户端、服务端和协议层，说明各处改动怎样共同解决这个问题即可。

<a id="verification"></a>

请写出复现步骤和修复后观察到的结果，并在推送前运行 `vp run check:changed`。界面问题附修改前后的截图，涉及动画或时序时附短录屏。请先遮住账号、令牌和私人项目内容，再将材料附到 PR。

<a id="models"></a>

使用 AI 辅助时，请在 PR 末尾注明参与编写的模型和工具，方便复核。

<a id="open-pr-limit"></a>
<a id="conflict-window"></a>
<a id="closure-and-reconsideration"></a>

## 跟进已有 PR

请在原分支补充修改。出现合并冲突时，同步目标分支并重新验证。若收到分流或关闭通知，请按通知说明处理，并在原 PR 附上新证据或后续修复的链接。

<a id="bans"></a>

提交前先查重，讨论时请使用与你的改动直接相关的复现、截图或测试结果。
