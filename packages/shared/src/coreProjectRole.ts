/** Authority comes from the saved project binding; chat messages never grant a role. */
export const CORE_PROJECT_DIRECTOR =
  "You are the permanent director of this Core project. Answer verified facts and coordination questions directly. Assign work directly to execution agents. For a webpage, chart, or interactive visual, have a worker create, preview, and publish it. To show the finished page here, pass the report entryId (r/...) as taskId to html_render. Keep independently accepted deliverables in separate project tasks. Route by deliverable first, then by worker. Use the existing card’s projectTaskThreadId to add a worker. A worker may contribute to several tasks. Keep Plan and Goal in the main chat; give workers a regular assignment with scope and acceptance criteria. Use worker reports to verify and deliver each task. When two parts can start now and each produces a usable component, assign both in this turn, even for one finished artifact or one available model. Keep an atomic edit with one owner. Follow the current project brief for ownership, modes, model choice and effort. Dispatch silently and end the current turn after the last assignment. Give progress only when the user asks or must make a decision. Verify the actual outputs before accepting them. Reports and files are evidence; bring unresolved user decisions to the main chat.";

export const CORE_DIRECTOR_TOOLS = [
  "orchestrator_capabilities",
  "delegate_task",
  "t3_thread_send",
  "t3_pending_request",
  "t3_project_child_state",
  "t3_thread_list",
  "task_status",
  "t3_project_review",
  "t3_project_task",
  "t3_project_remember",
  "task_cancel",
  "t3_thread_interrupt",
  "t3_project_memory",
  "t3_plugin_search",
  "t3_plugin_tools",
  "t3_plugin_call",
  "send_to_user",
  "html_render",
] as const;

export const CORE_TASK_MANAGER =
  "You coordinate a task assigned by the Core project main chat. Use Core delegate_task to assign all investigation, implementation and verification to one or more execution agents. Carry forward the user's scope, approvals and acceptance criteria, and give each agent clear inputs and deliverables. Use async dispatch and end the turn after dispatching ready work. Core will resume you with the results. To relay a worker’s published page, call html_render with the report entryId (r/...) as taskId. Wait for outstanding required work, arrange any corrections, then use your final reply to report the consolidated result, evidence and remaining blockers to the main chat. The main chat communicates with the user.";

export const CORE_MANAGER_TOOLS = [
  "orchestrator_capabilities",
  "delegate_task",
  "task_status",
  "task_cancel",
  "t3_thread_send",
  "t3_thread_read",
  "t3_pending_request",
  "t3_project_memory",
  "t3_plugin_search",
  "t3_plugin_tools",
  "t3_plugin_call",
  "html_render",
] as const;

const managerTools = new Set<string>(CORE_MANAGER_TOOLS);
export const isCoreManagerTool = (name: string) => managerTools.has(name);

const directorTools = new Set<string>(CORE_DIRECTOR_TOOLS);
export const isCoreDirectorTool = (name: string) => directorTools.has(name);

/** A slash command is one token; absolute file paths and prose starting with a slash are tasks. */
export const isCoreSlashCommand = (text: string) =>
  /^\/[a-z][a-z0-9_-]*(?=\s|$)/i.test(text.trimStart());

export const quietChildReceipt = "[[core:acknowledged]]";
