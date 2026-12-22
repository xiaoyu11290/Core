import { enumerateDays } from "@t3tools/shared/usageFormat";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  coreProjectMainThreadId,
  coreTaskKeyFromCard,
  coreTaskRole,
  isProjectTaskBranch,
  isProjectWorker,
  type CoreTaskBoard,
  type CoreTaskIndexEntry,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type ServerConfig,
} from "@t3tools/contracts";

export type ChatActions = {
  openThread: (id: ThreadId, task?: CoreTaskIndexEntry) => void;
  openMain: (task?: CoreTaskIndexEntry) => void;
};

export type CoreProjectRef = { environmentId: EnvironmentId; id: ProjectId };
export type CoreRoot = {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  rootThreadId: ThreadId;
};
export const projectKey = (project: CoreProjectRef) =>
  JSON.stringify([project.environmentId, project.id]);

type DateRange = { sinceDay: string; untilDay: string; timeZone: string };

export function usageSeries(
  summary: DateRange & { projectId?: string | null; attributedProjectsOnly?: boolean },
  range: DateRange,
  projectId: string | undefined,
  daily: readonly { day: string; totalTokens: number }[],
  days: 7 | 30,
) {
  if (
    summary.projectId !== projectId ||
    (projectId === undefined && !summary.attributedProjectsOnly) ||
    summary.sinceDay !== range.sinceDay ||
    summary.untilDay !== range.untilDay ||
    summary.timeZone !== range.timeZone
  )
    return null;
  const dates = enumerateDays(range.sinceDay, range.untilDay).slice(-days);
  const first = dates[0];
  if (!first) return null;
  const byDay = new Map(daily.map((d) => [d.day, d.totalTokens]));
  const values = dates.map((date) => byDay.get(date) ?? 0);
  return {
    first,
    dates,
    values,
    total: values.reduce((sum, n) => sum + n, 0),
    peak: Math.max(...values),
  };
}

export function conversationRoot(thread: EnvironmentThreadShell, config: ServerConfig | null) {
  const coordinator = config?.settings.projectCoordinators?.[thread.projectId];
  return coordinator?.enabled && !thread.lineage.sideChat && !thread.delegatedFrom
    ? coordinator.rootThreadId
    : undefined;
}

export const coreMainTitle = (name: string, project: string, compact = false) =>
  name && name !== "项目主会话" && name !== project + "-Core"
    ? name
    : compact
      ? project
      : project + "-Core";

export function projectDirectory(
  projects: readonly EnvironmentProject[],
  threads: readonly EnvironmentThreadShell[],
) {
  const activity = new Map<string, string>();
  const attention = new Set<string>();
  for (const shell of threads) {
    if (shell.archivedAt || shell.deletedAt || shell.lineage.sideChat) continue;
    const key = projectKey({ environmentId: shell.environmentId, id: shell.projectId });
    if (needsReply(shell)) attention.add(key);
    if (shell.updatedAt > (activity.get(key) ?? "")) activity.set(key, shell.updatedAt);
  }
  const updated = (p: EnvironmentProject) => activity.get(projectKey(p)) ?? p.updatedAt;
  return projects
    .filter((p) => !p.archivedAt && !p.isScratch)
    .sort(
      (a, b) =>
        Number(!!b.pinnedAt) - Number(!!a.pinnedAt) ||
        Number(attention.has(projectKey(b))) - Number(attention.has(projectKey(a))) ||
        updated(b).localeCompare(updated(a)) ||
        projectKey(a).localeCompare(projectKey(b)),
    );
}

export function projectConversations(
  project: CoreProjectRef,
  threads: readonly EnvironmentThreadShell[],
  boundId: ThreadId | null | undefined,
) {
  const byId = new Map(
    threads
      .filter(
        (t) =>
          t.environmentId === project.environmentId &&
          t.projectId === project.id &&
          !t.archivedAt &&
          !t.deletedAt,
      )
      .map((t) => [t.id, t]),
  );
  const main = byId.get(boundId ?? coreProjectMainThreadId(project.id));
  const rootId = boundId ?? main?.id;
  const workers: EnvironmentThreadShell[] = [];
  const conversations: EnvironmentThreadShell[] = [];
  for (const t of byId.values()) {
    if (t.id === rootId || t.lineage.sideChat || t.delegatedFrom) continue;
    if (
      isProjectWorker(rootId, t) ||
      coreTaskRole(rootId, t) !== undefined ||
      isProjectTaskBranch(
        rootId,
        t.lineage,
        t.lineage.parentThreadId ? byId.get(t.lineage.parentThreadId) : undefined,
      )
    )
      workers.push(t);
    else if (t.lineage.relationshipToParent !== "subagent") conversations.push(t);
  }
  const byActivity = (a: EnvironmentThreadShell, b: EnvironmentThreadShell) =>
    Number(!!b.pinnedAt) - Number(!!a.pinnedAt) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.id.localeCompare(b.id);
  return {
    main,
    rootId,
    byId,
    workers: workers.sort(byActivity),
    conversations: conversations.sort(byActivity),
  };
}

export function directoryConversations(
  threads: readonly EnvironmentThreadShell[],
  binding: (environment: EnvironmentId, project: ProjectId) => ThreadId | undefined,
) {
  const groups = new Map<string, EnvironmentThreadShell[]>();
  for (const t of threads) {
    const key = projectKey({ environmentId: t.environmentId, id: t.projectId });
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  const allowed = new Set<EnvironmentThreadShell>();
  for (const group of groups.values()) {
    const { environmentId, projectId } = group[0]!;
    const { main, conversations } = projectConversations(
      { environmentId, id: projectId },
      group,
      binding(environmentId, projectId),
    );
    if (main) allowed.add(main);
    for (const t of conversations) allowed.add(t);
  }
  return threads.filter((t) => allowed.has(t));
}

export function landingConversation(
  chats: ReturnType<typeof projectConversations>,
  lastId?: string,
) {
  const last = lastId ? chats.conversations.find((t) => t.id === lastId) : undefined;
  return last?.id ?? chats.rootId ?? chats.conversations[0]?.id;
}

export function shouldSwitchConversationPage(
  destination: "chat" | "list",
  x: number,
  y: number,
  velocityX: number,
) {
  const sign = destination === "list" ? 1 : -1;
  const distance = x * sign;
  const speed = velocityX * sign;
  return (
    distance > Math.abs(y) * 1.6 &&
    speed > -300 &&
    (distance >= 72 || (distance >= 36 && speed >= 560))
  );
}

export function needsReply(t: EnvironmentThreadShell) {
  return t.hasPendingApprovals || t.hasPendingUserInput || !!t.pendingSubagentRequest;
}

export function taskClosed(task: Pick<CoreTaskIndexEntry, "status">) {
  return task.status === "completed" || task.status === "closed";
}

export function taskConversationLink(root: CoreRoot, task: CoreTaskIndexEntry, threadId: ThreadId) {
  if (threadId !== root.rootThreadId && !task.members?.some((m) => m.threadId === threadId))
    return undefined;
  return {
    environmentId: root.environmentId,
    projectId: root.projectId,
    rootThreadId: root.rootThreadId,
    threadId,
    cardId: task.cardId,
    closed: taskClosed(task),
    title: task.title,
    number: task.number,
    taskKey: taskClosed(task)
      ? undefined
      : (task.projectTaskThreadId ?? coreTaskKeyFromCard(task.cardId)),
  };
}
export type TaskConversationLink = NonNullable<ReturnType<typeof taskConversationLink>>;

export function taskForConversation(
  link: TaskConversationLink | undefined,
  thread: EnvironmentThreadShell | null,
  root: ThreadId | undefined,
) {
  return link &&
    thread &&
    link.environmentId === thread.environmentId &&
    link.projectId === thread.projectId &&
    link.threadId === thread.id &&
    link.rootThreadId === root
    ? link
    : undefined;
}

export function matchingTasks(tasks: readonly CoreTaskIndexEntry[], query: string) {
  const search = query.trim().toLowerCase();
  if (!search) return tasks;
  if (/^#\d+$/.test(search)) return tasks.filter((t) => t.number === Number(search.slice(1)));
  return tasks.filter((t) =>
    [
      t.title,
      "#" + t.number,
      t.summary,
      t.latestPreview ?? "",
      ...(t.members ?? []).map((m) => m.title),
    ].some((label) => label.toLowerCase().includes(search)),
  );
}

export function panelTask(board: CoreTaskBoard | null, cardId: string | undefined) {
  if (!cardId) return undefined;
  return board?.selectedCard?.cardId === cardId
    ? board.selectedCard
    : taskRows(board).find((task) => task.cardId === cardId);
}
export function currentTaskLink(
  link: TaskConversationLink | undefined,
  board: CoreTaskBoard | null,
) {
  if (!link || !board) return link;
  const task = panelTask(board, link.cardId);
  return task && taskConversationLink(link, task, link.threadId);
}

export function taskGroup(task: Pick<CoreTaskIndexEntry, "status" | "pendingCount">) {
  if (taskClosed(task)) return "done";
  if (task.status === "waiting_user" || task.pendingCount) return "attention";
  if (task.status === "snoozed" || task.status === "stopped") return "later";
  return "live";
}

export function taskState(task: Pick<CoreTaskIndexEntry, "status" | "pendingCount">) {
  if (task.status === "closed") return "已关闭";
  if (task.status === "completed") return "已完成";
  if (taskGroup(task) === "attention") return "等你处理";
  if (task.status === "snoozed") return "稍后";
  if (task.status === "in_progress") return "执行中";
  if (task.status === "stopped") return "已停止";
  return "待跟进";
}

export function taskRows(board: CoreTaskBoard | null): readonly CoreTaskIndexEntry[] {
  if (!board) return [];
  if (board.tasks) return board.tasks;
  return [...board.open, ...board.closed].map((task) => ({
    cardId: task.id,
    title: task.title,
    number: task.number ?? 0,
    revisionNum: 0,
    updatedAt: task.updatedAt,
    summary: task.latestDelivery?.text ?? task.reply?.text ?? "",
    status:
      task.state === "active"
        ? "in_progress"
        : task.state === "attention"
          ? "waiting_user"
          : task.state,
  }));
}

export const taskNodeLabels = {
  user_request: "我的需求",
  boss_decision: "主对话决策",
  dispatch: "派单",
  child_interim: "执行进展",
  question_gate: "需要答复",
  child_followup_comment: "追问与补充",
  child_delivery: "执行者交付",
  boss_delivery: "主对话答复",
  task_lifecycle: "任务变更",
} as const;

export function displayDate(value: string | number) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  const now = new Date();
  const pad = (v: number) => String(v).padStart(2, "0");
  const time = pad(d.getHours()) + ":" + pad(d.getMinutes());
  if (now.toDateString() === d.toDateString()) return time;
  return (
    (now.getFullYear() !== d.getFullYear() ? d.getFullYear() + "/" : "") +
    (d.getMonth() + 1) +
    "/" +
    d.getDate() +
    " " +
    time
  );
}
