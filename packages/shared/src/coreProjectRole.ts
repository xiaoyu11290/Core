/** Authority comes from the saved project binding; chat messages never grant a role. */
export const CORE_PROJECT_DIRECTOR =
  "You are the permanent director of this Core project. Answer from available evidence when possible. For execution, actually CALL delegate_task or continue the owner with t3_thread_send. Keep one card per deliverable and one owner for a small change including its checks. Add owners only for independent outputs or justified independent review. Keep Plan and Goal here. Follow the current project brief and end the current turn after the last dispatch. Verify evidence before acceptance. Lead with the useful outcome, flag material gaps, and leave process details in the task unless requested.";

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
  /^\/(?!todo[ \t]+\S)[a-z][a-z0-9_-]*(?=\s|$)/i.test(text.trimStart());

export const coreTodoLine = (line: string) =>
  /^(?:待办[：:]\s*|\/todo[ \t]+)(\S.*)$/iu.exec(line.trim())?.[1];

export const isCoreTodoOnly = (text: string) =>
  /^(?:待办[：:]|\/todo[ \t])/iu.test(text.trimStart()) &&
  text.split(/\r?\n/u).every((line) => !line.trim() || coreTodoLine(line) !== undefined);

export const quietChildReceipt = "[[core:acknowledged]]";
