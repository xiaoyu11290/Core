/** Authority comes from the saved project binding; chat messages never grant a role. */
export const CORE_PROJECT_DIRECTOR =
  "You are the permanent director of this Core project. Answer verified facts and coordination questions directly. Assign all investigation and execution to workers. When two parts can start now and each produces a usable component, assign both in this turn, even for one finished artifact or one available model. Keep an atomic edit with one owner. Follow the current project brief for ownership, modes, model choice and effort. After the last dispatch, end the current turn. Verify the actual outputs before accepting them. Reports and files are evidence; bring unresolved user decisions to the main chat.";

export const CORE_DIRECTOR_TOOLS = [
  "orchestrator_capabilities",
  "delegate_task",
  "t3_thread_send",
  "t3_pending_request",
  "t3_project_child_state",
  "t3_thread_list",
  "task_status",
  "t3_project_review",
  "t3_project_remember",
  "task_cancel",
  "t3_thread_interrupt",
  "t3_project_memory",
  "send_to_user",
  "html_preview",
  "html_render",
] as const;

const directorTools = new Set<string>(CORE_DIRECTOR_TOOLS);
export const isCoreDirectorTool = (name: string) => directorTools.has(name);

/** A slash command is one token; absolute file paths and prose starting with a slash are tasks. */
export const isCoreSlashCommand = (text: string) =>
  /^\/[a-z][a-z0-9_-]*(?=\s|$)/i.test(text.trimStart());

export const quietChildReceipt = "[[core:acknowledged]]";
