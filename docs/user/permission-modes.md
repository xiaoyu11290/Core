# Permission modes

In a Core project, open **Project permissions** beside the main chat’s composer. Your choice
is saved immediately and applies to existing and future conversations, including delegated
workers. Other project chats show the inherited mode. If a provider is still running background
work that prevents a mode change, Core keeps the previous project setting and explains how to retry.

A standalone chat has its own permissions. Open **Permissions** in the model picker or press
`mod+shift+a`. A chat on a different mode from your default shows its mode beside the model.

Choose the initial mode in **Settings → Threads → New threads → Permissions**. Projects can
override the environment default. Changing this default applies to future chats. The initial
default is **Full access**.

| Mode                  | Behavior                                                                              |
| --------------------- | ------------------------------------------------------------------------------------- |
| **Supervised**        | Requests approval for commands and file changes.                                      |
| **Auto-accept edits** | Approves file edits automatically; other actions can still require approval.          |
| **Auto**              | Uses the provider's automatic review to approve routine actions and ask about others. |
| **Full access**       | Allows commands and edits without approval prompts.                                   |

An administrator can cap the modes available on a machine with a
[managed policy](./managed-policy.md#permission-modes); modes above the cap show who manages them.

Approve or reject requests in the conversation to let the agent continue. Permission modes do
not prevent the agent from asking questions about the task. Subagent approval requests appear in
the parent conversation with the subagent's name, so you can respond without switching threads.

## Files and Git in a Core project

The project main chat and the workers it assigns use the same checkout. A file saved by one
worker is immediately available to the others. In a Git project they also share the current
branch, staged changes and uncommitted files. Assign different files to parallel workers, or
hand the same file to the next worker after the first reports back. Starting a worker from the
project main chat uses the existing checkout and creates no branch or merge step.

The main chat uses Core’s coordination tools to assign and review work. With Codex, the coordinator
also runs in a read-only filesystem sandbox with network access disabled. Workers execute in
the selected project mode within their provider’s capabilities and administrative limits.
Sending a message between workers keeps their checkout and permissions.

Core records Git checkpoints with a temporary index and hidden refs so that capturing a turn
leaves the current branch and staged changes intact. A checkpoint can include changes from
other workers in that checkout. Use conversation-only rewind for a shared checkout. File
restore requires an isolated worktree.

## Provider differences

Providers enforce permissions differently. Some read-only actions can proceed in **Supervised**.
**Auto** uses automatic review on Codex, Claude, Cursor, Grok, and fx; providers without an equivalent,
including OpenCode and Antigravity, fall back to asking. On Grok, commands its review blocks come
to you for approval. On fx, prompts it still sends also come to you.

Muse Code offers only **Supervised** and **Full access**. A Muse thread already set to another mode
runs in **Supervised**.

T3 Code offers no **Auto-accept edits** or **Full access** for fx. An fx thread already set to either runs in
**Supervised**.

Grok offers no **Auto-accept edits**. A Grok thread already set to it runs in **Supervised**. Grok
file-change approvals offer **Allow all edits this session**. Its command approvals have no
session-wide choice, because Grok would remember that command for the whole project.

ACP Registry agents run their own tools in their own mode; T3 Code answers their approval requests
by the permission mode. See [ACP Registry permissions](./providers-acp.md#permissions-and-terminals).

Claude can still ask in **Full access** when its settings disable bypass permissions or require
approval for an action. Dangerous-removal safety checks in bypass mode reject the command with
the original warning. Claude can use a safe rewrite when the warning supplies one; otherwise it
continues without the removal and tells you what it skipped.
While a Claude approval is pending, type a text reply to decline that request and give feedback
directly to the agent that asked, including a subagent. Other pending requests stay unanswered.

Antigravity can still send native approval requests in **Full access**. It only offers remembered
approvals for actions that support them.

Kiro offers only **Supervised** and **Full access**. In **Supervised** Kiro also asks you to
review a turn's file changes. See [Kiro permissions](./providers-kiro.md#permission-modes).

See the [provider guides](./install.md#providers) for setup and provider-specific limits.
