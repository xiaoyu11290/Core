# Welcome page

Core opens the Welcome page on a new installation. Use it to connect an agent and import
projects and conversations from local history. Existing workspaces skip this step.

To see the page again, go to **Settings → About → Welcome page** and select
**Open**. Direct links, such as Settings, open normally before setup is done.

If Core cannot confirm the workspace during startup, it shows
**Still connecting** instead of opening the app. Select **Reload** to try again.

If Core cannot read your saved settings, it shows **Could not read settings**.
Select **Retry** after storage becomes available. Setup does not replace
unreadable settings with defaults.

## Agents

Core lists the agents it found on the computer first, ready ones on top.
**Add more agents** lists every other agent Core supports, A to Z. When no agent
is found, it reads **Set up an agent** and opens by itself:

- **Turn on** enables an agent that is off on this computer, including one only
  some projects use. Core then checks whether it is installed and signed in.
- For Claude Code, **Install** or **Sign in** opens a terminal with the correct
  command ready to run. Install uses the vendor's own installer, which keeps
  **Update now** working in Settings.
- For Codex, **Set up** offers sign-in with your ChatGPT account or your own
  Codex CLI. **Use existing CLI** opens the terminal to install or sign in, and
  **Continue with ChatGPT** stays available until Codex is signed in.
- When Core knows an installed version does not work with it, **Update** opens
  the agent in **Settings → Agent connections**, which shows the version to use and updates it
  when it can.
- Other agents, and agents that could not load, open their page in
  **Settings → Agent connections**.
- **Browse** opens the ACP Registry for more agents.

On the desktop app, when the folder of the `t3` command is not on your `PATH`,
**Add to PATH** adds one line to your shell's startup file.

The setup terminal uses the home directory and environment configured for the
provider instance. Sensitive values remain redacted in Settings and
terminal metadata while the terminal process can use them.

Choose **Next** to open **Models and notes**. Choose the main chat model and its reasoning effort, set worker preferences, or leave the defaults. **Review projects** saves your preferences and opens the import list. Confirm the projects you want, or continue with an empty workspace. Effort choices come from the connected agent. Project-specific effort takes precedence over the shared preference. Automatic favors High when the model supports it, and you can return to this setup from Settings → About.

## Model notes for your work

Choose **Type of work** on the welcome screen or in collaboration settings. Recognized GPT, Claude, Gemini, DeepSeek, HY, GLM, MiMo, Kimi, Grok, Doubao and Qwen Coder models have suggested assignments. Choosing software development, research, or product work adds examples for common models. For example, ask Gemini Neon to polish a draft while preserving its figures and qualifications, or ask DeepSeek Pro to check a metric against a worked example. Add your own note to capture what matters for your team. Project notes take priority over shared notes. The lead can search a large catalog by specialty, including models outside its initial shortlist. You can also request a model by name.

The browser 3D examples draw on the [Arena human-vote analysis](https://arena.ai/blog/introducing-the-arena-3d-leaderboard) and [Design Arena’s 3D comparisons](https://www.designarena.ai/leaderboard/3d-design). For equally suitable workers, the lead favors lower cost and moderate effort. Examples for interface, repository and search work draw on [WebDev Arena](https://arena.ai/leaderboard/code/webdev) for interface preferences, [FrontierCode](https://cognition.com/frontiercode) for repository work and [Search Arena](https://arena.ai/leaderboard/chat/search) for answers produced with search tools. Available tools and prices depend on the provider connection.

## Projects

Core looks for project history from enabled Claude Code, Codex, Pi, Antigravity,
DeepSeek Harness, CodeBuddy and WorkBuddy connections. Git repositories
are listed first, newest activity on top. When the remote is on GitHub, the
group shows the repository as `owner/name`. Clones with the same remote share
one group. Directories that are not git repositories sit under "Other folders".

Core selects verified projects, including previously imported projects with additional history. On the import step, review the project list to choose a subset. Each imported project has a main chat, with its imported conversations under **Discussions**. Conversations without a verified project are skipped.

A large or malformed history can reach the scan limit. Core keeps the
projects it found and warns when projects or conversations may be missing.

Project history includes older conversations. Pi is off by default:
open **Add more agents** and select **Turn on** next to Pi, and the page looks for
its sessions too. Pi sessions
are read from each enabled Pi provider's session directory, which follows
`PI_CODING_AGENT_SESSION_DIR` and `PI_CODING_AGENT_DIR` in its environment. A
Pi conversation imports its active branch, the one Pi reopens.

Conversation import is best effort. Core keeps the first user prompt and the
newest remaining visible user and assistant messages, with 200 messages total.
It omits tool activity and attachments. For Codex, it omits generated setup
context only when a canonical user event and a valid shared turn ID identify the
same user turn. Ambiguous legacy or response-only context stays in the imported
conversation so Core does not remove user text. It reads one conversation at
a time and skips files larger than 4 GiB. It also skips a conversation when the
message text and metadata it keeps need more than 32 MiB of memory. Tool output
does not count toward that limit. It skips a conversation with more than 100,000
records every time, so opening the page again does not import it. It ignores
malformed records and conversations with no messages, such as a session opened
in an editor but never used. It skips unreadable or unparseable conversations.

Each import attempt reads up to 100 conversations and 4 GiB per project.
Conversations with no messages count toward the 4 GiB but not the 100. Setup continues in batches while it can import more conversations. You can reopen the Welcome page to retry a partially imported project. Completed conversations are skipped on retry. You can continue
without the remaining history.

You can start without importing. While an import runs, Core stays on the
Welcome page. If you quit, open the Welcome page again from **Settings → About**; the
projects you started stay checked.
