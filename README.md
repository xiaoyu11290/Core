<p align="center"><img src="assets/core/icon.svg" width="64" height="64" alt=""></p>
<h1 align="center">Core</h1>

**Give several AI agents one project. Let them work in parallel, hand off a draft, or check each other’s work.**

Tell the main chat what you want to achieve. Core uses your model notes to suggest who should do each task, then brings the results back for review. You can change the assignments before work starts or follow up with the agent responsible for a particular file.

**Core 0.4.3** · [Download for Apple Silicon Mac](https://github.com/xiaoyu11290/Core/releases/download/v0.4.3/Core-0.4.3-arm64.dmg) · [Download Android 1.3.1 (ARM64)](https://github.com/xiaoyu11290/Core/releases/download/v0.4.3/Core-1.3.1-arm64-v8a.apk) · [Changelog](CHANGELOG.md) · [简体中文](README.zh-CN.md)

> **Core is in beta.** We’d love feedback on installation, agent connections, and project imports. [Report a bug](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [Share an idea](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

Windows users can continue using [0.4.2 for x64](https://github.com/xiaoyu11290/Core/releases/download/v0.4.2/Core-0.4.2-x64.exe). If you have **4.0.0**, download the installer for your platform and install it over the existing app.

[![Watch three AI agents work together in a 60-second Core 4.0 demo](docs/media/core-4/cover-v4-h.webp)](https://34.96.185.80/?cc=en#watch)

**[▶ Watch the 60-second demo with English subtitles](https://34.96.185.80/?cc=en#watch)** · [Landscape MP4](https://github.com/xiaoyu11290/Core/releases/download/v4.0.0/Core-4.0.0-multi-ai-60s.mp4) · [Portrait MP4](https://github.com/xiaoyu11290/Core/releases/download/v4.0.0/Core-4.0.0-multi-ai-60s-vertical.mp4) · [English SRT](https://github.com/xiaoyu11290/Core/releases/download/v4.0.0/Core-4.0.0-multi-ai-en.srt) · [Website](https://34.96.185.80/)

## Three ways to work with multiple agents

| [00:06 · Launch a site](https://34.96.185.80/?cc=en#watch-6)                                                                                                    | [00:21 · Review a report](https://34.96.185.80/?cc=en#watch-21)                                                                                                             | [00:39 · Revise a slide](https://34.96.185.80/?cc=en#watch-39)                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![The main chat alongside the product landing page](docs/media/core-4/launch-v4.webp)](docs/media/core-4/launch-v4.webp)                                       | [![The review and two weeks of conversion data](docs/media/core-4/report-v4.webp)](docs/media/core-4/report-v4.webp)                                                        | [![A table and its replacement chart side by side](docs/media/core-4/slides-v4.webp)](docs/media/core-4/slides-v4.webp)                                                                 |
| **Work in parallel.** Claude writes copy, Gemini designs the hero image, and Codex builds the page. Choose **Start all** and follow all three on one task card. | **Check a handoff.** One model runs the numbers, another drafts the report, and a third checks the source. A move from 20% to 25% is an increase of five percentage points. | **Request a focused change.** Open the chart agent’s conversation from the timeline, ask it to turn the table on slide three into a bar chart, then compare both versions side by side. |

[00:53 · Work center](https://34.96.185.80/?cc=en#watch-53) brings reviews and outstanding tasks from all three projects together. The demo uses sample projects, simulated data, and a synthesized Mandarin voice. Choose your own models for each project.

Choose **Sakuga** in **Settings → Appearance** for a comic-inspired look across the workspace or just the controls.

## How the agents work together

Give the main chat a goal. It creates a card for each deliverable, assigns independent work to agents and reviews their reports. Open an assignee’s chat to revise the same file. Older projects still show their managers and workers.

Assignments submitted together share a confirmation. Expand a title to check its brief. Change any model, then choose **Start all** before the timer ends. If it expires, the original suggestions run. **Cancel all** cancels only that pending group. The model picker summarizes up to 300 recent completed or failed assignments in the project. Completion and review are counted separately.

Open a project task to see dependencies, progress and usage by role. Shared turns are listed separately. Missing counters can leave the visible total below actual usage. After an interruption, check delivered work and edit the continuation draft before sending.

## Follow work across projects

Open **Work center** in the sidebar to handle outstanding questions and reviews in **Inbox**. Use **Models** to compare completed, reviewed and adopted results for the selected project. [Work center guide](docs/user/project-settings.md#work-center)

## What goes into project memory?

Project memory keeps decisions you’ve confirmed, completed task reports, and the review attached to each report version. To revisit the launch site a week later, search for the reservation form to find the file, see what passed review, and reopen the original conversation.

**How much reaches the model?** On a normal project turn, Core can add up to six matching memory index entries. These carry a title, status, and file references. Workers’ automatic matches cover project decisions and their own reports. An agent can search the wider project memory and read a specific entry in chunks of up to 3,200 characters. This keeps the automatic memory brief small as the project grows. The conversation itself, tool output, and any details the agent reads still use context, so long tasks can still reach the model’s limit.

## Working with your models

> [!IMPORTANT]
> **Before your first assignment, add a note to each model you use regularly.** The main chat prioritizes your notes when choosing an agent. Who builds the interface and who tests it can make a real difference to what you get back.
>
> For example, give your preferred design model the note “Build page layouts, typography, and motion.” For a model you trust with testing, try “Check mobile layouts and keyboard navigation. Include steps to reproduce any issues.”

On first launch, choose **Models and notes**. Use **My note** to describe the work you prefer for each model. Notes start blank. Project notes take priority over shared notes.

<p align="center"><img src="assets/core/model-notes-en.png" width="520" alt="Core’s Models setup page with a note assigning keyboard navigation and mobile layout checks to Claude Sonnet 4.6."></p>

You can edit these notes later in **Settings → Available models** or name a model directly in a particular request.

Keep preferences you use everywhere as defaults. Override them for an individual project when needed. You can also set a preferred reasoning effort for a model.

## Download and get started

1. Download the installer at the top of this page. Choose `-arm64.dmg` for Apple Silicon Mac or `-x64.exe` for Windows x64. For Android, see the [mobile pairing guide](apps/mobile/README.md).
2. On Mac, open the DMG and drag **Core** into **Applications**. On Windows, run the EXE installer. Before opening Core, install and sign in to at least one supported coding agent, such as Codex or Claude Code.
3. Choose **Review projects** to select the local projects and conversations to import. Choose **Models and notes** to add your preferences first. You can manage connections later in **Settings → Agent connections**.
4. Open your project folder and select its name in the sidebar to enter the main chat. Give it a task with a clear acceptance check, for example “Build a product reservation page and check that the form works on a 375 px wide screen.”

### Updating Core

Stable desktop builds check the update manifests for your platform on the mirror and GitHub. Core prefers the mirror when the installers match. If the latest release skips your platform, Core looks for the most recent stable release with an installer for it. On Windows, download and install updates in the app. On Mac, choose **Download Mac installer** and open the DMG to install the update. If the mirror is offline or still syncing, download the [GitHub releases](https://github.com/xiaoyu11290/Core/releases).

## Beta and feedback

We’re developing Core together with Astra. If you hit a bug, include your Core version, Windows or macOS version, and the steps that led to it. Ideas and workflow feedback are welcome too. [Report a bug](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [Suggest an improvement](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

Core builds on the open-source T3 Code project and its Simplified Chinese community edition. [T3 Code](https://github.com/pingdotgg/t3code) · [Community edition](https://github.com/ZhiweiXiao98/t3code)

[MIT license](LICENSE) · [Privacy](docs/user/telemetry.md) · [Security reporting](.github/SECURITY.md) · [Contributing](CONTRIBUTING.md)
