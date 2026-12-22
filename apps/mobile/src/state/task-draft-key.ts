const TASK_DRAFT_MARKER = "~core-task~";

export function taskDraftKey(threadKey: string, taskId?: string): string {
  return taskId ? threadKey + TASK_DRAFT_MARKER + encodeURIComponent(taskId) : threadKey;
}

export function isTaskDraftForThread(threadKey: string, key: string): boolean {
  return key.startsWith(threadKey + TASK_DRAFT_MARKER);
}
