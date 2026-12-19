<p align="center"><img src="assets/core/icon.svg" width="64" height="64" alt=""></p>
<h1 align="center">Core</h1>

**The main chat is your project manager. Each coding agent takes the part of the job it does best.**

Built on T3 Code, Core draws on the Super-Agent architecture to coordinate a team of coding agents. Give the main chat a goal and tell it which models you trust for which jobs. It delegates the work and brings their reports back to you. You can review the project there or open any assignment to talk directly to its owner.

> [!IMPORTANT]
> **Core is currently in beta.** If a step feels awkward or you have an idea for making Core better, we’d love to hear it. Thanks for trying an early build and for your patience while we work out the rough edges. [Report a bug](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [Share an idea](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

**Core 4.0** · [Download for Apple Silicon Mac](https://github.com/xiaoyu11290/Core/releases/download/v4.0.0/Core-4.0.0-arm64.dmg) · [Download for Windows x64](https://github.com/xiaoyu11290/Core/releases/download/v4.0.0/Core-4.0.0-x64.exe) · [Changelog](CHANGELOG.md) · [简体中文](README.zh-CN.md)

Open **Work center** to review tasks, approvals, and deliveries across projects. Follow a task from the original request through each delivery and request changes to a specific version. For a comic-inspired look, choose **Sakuga** in **Settings → Appearance** and apply it to the full interface or just the controls.

**Windows x64 users are welcome to test Core.** Feedback on installation, Agent connections, and project import is especially helpful.

![A dark Core project chat splits a type foundry website into a specimen page and a mobile review. The open agent conversation shows work on the live type tester.](assets/core/project-workspace.png)

_Counterform website example. Codex builds the type specimen and Claude Code checks the type tester and mobile navigation._

## Why use Core for a team of agents?

- **Combine model strengths on one task.** For a website, let the model you trust with typography build the page and a second model check keyboard navigation and phone layouts. You set the preferences that guide those assignments.
- **Give feedback where it belongs.** Change a project requirement in the main chat, or open the assignee’s conversation for a specific fix. The assignee’s report comes back to the main chat for review.
- **Keep track of what still needs work.** Project memory links reports, files, and review decisions to their source conversations. Reopen the relevant conversation to finish an outstanding item.

## How the agents work together

Give the main chat a goal. It creates a card for each deliverable, assigns independent work to agents and reviews their reports. Open an assignee’s chat to revise the same file. Older projects still show their managers and workers.

Assignments submitted together share a confirmation. Expand a title to check its brief. Change any model, then choose **Start all** before the timer ends. If it expires, the original suggestions run. **Cancel all** cancels only that pending group. The model picker summarizes up to 300 recent completed or failed assignments in the project. Completion and review are counted separately.

Open a project task to see dependencies, progress and usage by role. Shared turns are listed separately. Missing counters can leave the visible total below actual usage. After an interruption, check delivered work and edit the continuation draft before sending.

## Follow work across projects

Open **Work center** in the sidebar to handle outstanding questions and reviews in **Inbox**. Use **Models** to compare completed, reviewed and adopted results for the selected project. [Work center guide](docs/user/project-settings.md#work-center)

## What goes into project memory?

Project memory keeps decisions you’ve confirmed, completed task reports, and the review attached to each report version. If you come back to the snow globe a week later, you can search for the snowfall task, see which file the worker reported, check what passed review, and reopen the original conversation.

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

1. Open the [latest Core release](https://github.com/xiaoyu11290/Core/releases/latest). Under **Assets**, download `-arm64.dmg` for Apple Silicon Mac or `-x64.exe` for Windows x64.
2. On Mac, open the DMG and drag **Core** into **Applications**. On Windows, run the EXE installer. Before opening Core, install and sign in to at least one supported coding agent, such as Codex or Claude Code.
3. Choose **Review projects** to select the local projects and conversations to import. Choose **Models and notes** to add your preferences first. You can manage connections later in **Settings → Agent connections**.
4. Open your project folder and select its name in the sidebar to enter the main chat. Give it a task with a clear acceptance check, for example “Build a type tester. Update the preview as I type and keep the navigation usable at 375 px.”

### Updating Core

Core 4.0 checks a download mirror that syncs every 30 minutes. On Windows, download and install updates in the app. On Mac, choose **Download Mac installer** and open the DMG to install the update. If the mirror is offline or still syncing, download the [latest release on GitHub](https://github.com/xiaoyu11290/Core/releases/latest).

## Beta and feedback

We’re developing Core together with Astra. If you hit a bug, include your Core version, Windows or macOS version, and the steps that led to it. Ideas and workflow feedback are welcome too. [Report a bug](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [Suggest an improvement](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

Core builds on the open-source T3 Code project and its Simplified Chinese community edition. [T3 Code](https://github.com/pingdotgg/t3code) · [Community edition](https://github.com/ZhiweiXiao98/t3code)

[MIT license](LICENSE) · [Privacy](docs/user/telemetry.md) · [Security reporting](.github/SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Project showcase · A 3D Christmas snow globe

Both runs started with the same Chinese request to build a 3D Christmas snow globe in HTML. In Core, the main chat assigned the scene, lighting, and snow physics to one agent. A second agent built the page controls and music box.

![The original request and the two assignments in Core’s main chat.](assets/core/snow-globe-dispatch.webp)

| Core · two agents                                                                                                                                                       | Codex · one agent                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Night-blue globe with a decorated tree, a lit cabin, and controls for snow, lights, and music.](assets/core/snow-globe-core.webp)](assets/core/snow-globe-core.webp) | [![Green Christmas page with a red cabin inside the globe and controls to shake it or reset the view.](assets/core/snow-globe-solo.webp)](assets/core/snow-globe-solo.webp) |

Both screenshots show the finished pages at 1280 × 800. Select either image to see it at full size.
