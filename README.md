<h1><img src="assets/core/icon.svg" width="48" height="48" align="center" alt=""> Core</h1>

**The main chat is your project manager. Each coding agent takes the part of the job it does best.**

Built on T3 Code, Core draws on the Super-Agent architecture to coordinate a team of coding agents. Give the main chat a goal and tell it which models you trust for which jobs. It delegates the work and brings their reports back to you. You can review the project there or open any assignment to talk directly to its owner.

[Download for Apple Silicon Mac](https://github.com/xiaoyu11290/Core/releases/latest) · [简体中文](README.zh-CN.md)

![A dark Core project chat splits a type foundry website into a specimen page and a mobile review. The open agent conversation shows work on the live type tester.](assets/core/project-workspace.png)

_Counterform website example. Codex builds the type specimen and Claude Code checks the type tester and mobile navigation._

## Why use Core for a team of agents?

- **Combine model strengths on one task.** For a website, let the model you trust with typography build the page and a second model check keyboard navigation and phone layouts. You set the preferences that guide those assignments.
- **Give feedback where it belongs.** Change a project requirement in the main chat, or open the assignee’s conversation for a specific fix. The assignee’s report comes back to the main chat for review.
- **Keep track of what still needs work.** Project memory links reports, files, and review decisions to their source conversations. Reopen the relevant conversation to finish an outstanding item.

## Working with your models

Open **Settings → Project coordination** and give each model a short note about the work you like it to do. For example, give your preferred UI model the note “Use for page layouts and typography.” For a second model, try “Use for keyboard navigation and mobile layout checks.” The main chat consults these notes when assigning work. You can also name a model directly in your brief.

Keep preferences you use everywhere as defaults. Override them for an individual project when needed. You can also set a preferred reasoning effort for a model.

## Download and get started

1. On an Apple Silicon Mac, open the [latest Core release](https://github.com/xiaoyu11290/Core/releases/latest). Under **Assets**, download the file ending in `-arm64.dmg`.
2. Open the DMG, drag **Core** into **Applications**, and launch it. Have at least one supported coding agent, such as Codex or Claude Code, installed and signed in on your Mac.
3. Choose **Complete setup** to detect your local tools, or **Customize setup** to choose projects and add model notes. You can manage connections later in **Settings → Agent connections**.
4. Open your project folder and select its name in the sidebar to enter the main chat. Give it a task with a clear acceptance check, for example “Build a type tester. Update the preview as I type and keep the navigation usable at 375 px.”

## Beta and feedback

Core is in beta and is being developed together with Astra. If you hit a bug, include your Core version, macOS version, and the steps that led to it. Ideas and workflow feedback are welcome too. [Report a bug](https://github.com/xiaoyu11290/Core/issues/new?template=bug_report.yml) · [Suggest an improvement](https://github.com/xiaoyu11290/Core/issues/new?template=feature_request.yml)

Core builds on the open-source T3 Code project and its Simplified Chinese community edition. [T3 Code](https://github.com/pingdotgg/t3code) · [Community edition](https://github.com/ZhiweiXiao98/t3code)

[MIT license](LICENSE) · [Privacy](docs/user/telemetry.md) · [Security reporting](.github/SECURITY.md) · [Contributing](CONTRIBUTING.md)
