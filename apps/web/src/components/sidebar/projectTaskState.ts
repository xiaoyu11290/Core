import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { isProjectWorker, isProjectTaskBranch, type ThreadId } from "@t3tools/contracts";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";

export const projectTaskGroups = {
  working: "进行中",
  approval: "等待确认",
  user: "等待用户",
  failed: "失败",
  idle: "空闲",
  resolved: "已解决",
  sleeping: "休眠中",
  archived: "已归档",
} as const;

export type TaskGroup = keyof typeof projectTaskGroups;
export const projectTaskGroupOrder = Object.keys(projectTaskGroups) as TaskGroup[];
export const englishProjectTaskGroups: Record<TaskGroup, string> = {
  approval: "Awaiting approval",
  user: "Needs your input",
  failed: "Failed",
  working: "In progress",
  idle: "Idle",
  resolved: "Resolved",
  sleeping: "Resting",
  archived: "Archived",
};

export const projectTaskTones: Record<TaskGroup, { dot: string; text: string }> = {
  failed: { dot: "bg-destructive", text: "text-destructive" },
  working: {
    dot: "bg-info",
    text: "text-info-foreground",
  },
  user: {
    dot: "bg-warning",
    text: "text-warning-foreground",
  },
  approval: {
    dot: "bg-approval",
    text: "text-approval-foreground",
  },
  idle: {
    dot: "bg-muted-foreground/60",
    text: "text-muted-foreground",
  },
  resolved: {
    dot: "bg-success",
    text: "text-success-foreground",
  },
  sleeping: {
    dot: "bg-muted-foreground/40",
    text: "text-muted-foreground",
  },
  archived: {
    dot: "bg-muted-foreground/25",
    text: "text-muted-foreground",
  },
};
export const taskPageSize = 12;

export function projectTaskState(thread: EnvironmentThreadShell) {
  const run = thread.latestRun;
  const phase =
    thread.runtime?.status === "idle" ? run?.status : (thread.runtime?.status ?? run?.status);
  const awaitingBackground =
    (phase === undefined || phase === "completed" || phase === "waiting" || phase === "running") &&
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks);
  const working =
    awaitingBackground ||
    phase === "preparing" ||
    phase === "starting" ||
    phase === "queued" ||
    phase === "running" ||
    phase === "waiting";
  let request: { group: "approval" | "user"; label: string } | undefined;
  if (thread.source.pendingRuntimeRequest?.kind === "auth_refresh")
    request = { group: "user", label: "Awaiting sign-in" };
  else if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval")
    request = { group: "approval", label: "Awaiting approval" };
  else if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input")
    request = { group: "user", label: "Waiting for your reply" };
  else if (thread.pendingGuestMessageCount)
    request = { group: "user", label: "Pending guest messages" };
  else if (thread.interactionMode === "plan" && thread.hasActionableProposedPlan && !working)
    request = { group: "approval", label: "Waiting for plan approval" };

  const canChangeRest = !working && !request;
  const resting = canChangeRest && thread.settledOverride === "settled";
  let group: TaskGroup = "idle";
  if (thread.archivedAt) group = "archived";
  else if (request) group = request.group;
  else if (phase === "failed" && !resting) group = "failed";
  else if (working) group = "working";
  else if (resting) group = "sleeping";
  else if (phase === "completed" && run?.status === "completed") group = "resolved";
  const label =
    request?.label ??
    (awaitingBackground
      ? "Waiting for background work"
      : working && thread.blockedOnThreadWait
        ? "Waiting for child tasks"
        : phase
          ? taskPhaseLabels[phase]
          : "Not started");
  const ring = thread.archivedAt
    ? "archived"
    : request
      ? "input"
      : resting
        ? "sleeping"
        : phase === "preparing" || phase === "starting" || phase === "queued"
          ? "pending"
          : awaitingBackground || (thread.blockedOnThreadWait && working)
            ? "waiting"
            : phase === "rolled_back"
              ? "cancelled"
              : (phase ?? "idle");
  return {
    ring,
    group,
    label,
    working: !thread.archivedAt && working,
    resting,
    canChangeRest: !thread.archivedAt && canChangeRest,
  } as const;
}

export function projectActivityLabel(
  rootId: ThreadId | undefined,
  projectThreads: ReadonlyArray<EnvironmentThreadShell>,
) {
  if (!rootId) return null;
  const main = projectThreads.find((thread) => thread.id === rootId);
  if (main?.archivedAt || main?.deletedAt) return null;
  const mainState = main && projectTaskState(main);
  if (mainState?.group === "approval") return "sidebar.status.approval";
  if (main?.hasPendingUserInput) return "sidebar.status.projectQuestion";
  let childQuestion = main?.pendingSubagentRequest === "user_input";
  let needsInput = mainState?.group === "user" && !childQuestion;
  let childWorking = false;
  let parents: Map<ThreadId, EnvironmentThreadShell> | undefined;
  for (const thread of projectThreads) {
    if (thread.deletedAt || thread.archivedAt || thread.lineage.sideChat || thread.id === rootId)
      continue;
    const { group } = projectTaskState(thread);
    if (group !== "approval" && group !== "user" && (group !== "working" || childWorking)) continue;
    const lineage = thread.lineage;
    if (lineage.relationshipToParent === "fork" && lineage.rootThreadId === rootId)
      parents ??= new Map(projectThreads.map((entry) => [entry.id, entry]));
    const belongs =
      isProjectWorker(rootId, thread) ||
      (lineage.rootThreadId === rootId &&
        (lineage.relationshipToParent === "subagent" ||
          (lineage.relationshipToParent === "fork" &&
            isProjectTaskBranch(
              rootId,
              lineage,
              lineage.parentThreadId ? parents?.get(lineage.parentThreadId) : undefined,
            ))));
    if (!belongs) continue;
    if (group === "approval") return "sidebar.status.approval";
    if (group === "user") {
      if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input")
        childQuestion = true;
      else needsInput = true;
    } else childWorking = true;
  }
  if (childQuestion) return "sidebar.status.projectChildQuestion";
  if (needsInput) return "audit6.needsInput";
  if (mainState?.group === "working")
    return mainState.ring === "waiting"
      ? "sidebar.status.projectWaiting"
      : "sidebar.status.working";
  return childWorking ? "sidebar.status.projectChildWorking" : null;
}

const taskPhaseLabels = {
  preparing: "Preparing",
  starting: "Starting",
  queued: "Queued",
  running: "Running",
  waiting: "Waiting",
  completed: "Completed",
  interrupted: "Interrupted",
  failed: "Failed",
  cancelled: "Cancelled",
  rolled_back: "Rolled back",
} as const;

export interface ProjectDiscussion {
  thread: EnvironmentThreadShell;
  state: ReturnType<typeof projectTaskState>;
  forkParentTitle: string | undefined;
}

export function listProjectConversations(
  project: Pick<SidebarProjectGroupMember, "environmentId" | "id">,
  rootId: ThreadId | undefined,
  threads: ReadonlyArray<EnvironmentThreadShell>,
) {
  const byId = new Map(
    threads
      .filter((t) => t.environmentId === project.environmentId && t.projectId === project.id)
      .map((t) => [t.id, t]),
  );
  return [...byId.values()]
    .filter(
      (thread) =>
        thread.id !== rootId &&
        !thread.deletedAt &&
        !thread.archivedAt &&
        !isProjectWorker(rootId, thread) &&
        !thread.lineage.sideChat &&
        !thread.delegatedFrom &&
        thread.lineage.relationshipToParent !== "subagent" &&
        !isProjectTaskBranch(
          rootId,
          thread.lineage,
          thread.lineage.parentThreadId ? byId.get(thread.lineage.parentThreadId) : null,
        ),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

export function groupProjectDiscussions(
  project: Pick<SidebarProjectGroupMember, "environmentId" | "id">,
  rootId: ThreadId,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  archivedThreads: ReadonlyArray<EnvironmentThreadShell>,
) {
  const inProject = (thread: EnvironmentThreadShell) =>
    thread.environmentId === project.environmentId &&
    thread.projectId === project.id &&
    !thread.deletedAt;
  const available = threads.filter((thread) => inProject(thread) && !thread.archivedAt);
  const archived = archivedThreads.filter((thread) => inProject(thread) && thread.archivedAt);
  // A live shell takes precedence if an archived snapshot still includes a restored discussion.
  const byId = new Map([...archived, ...available].map((thread) => [thread.id, thread]));
  const groups = new Map<TaskGroup, ProjectDiscussion[]>();
  const discussions: EnvironmentThreadShell[] = [];
  const related: ProjectDiscussion[] = [];
  const sorted = [...byId.values()].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
  );
  for (const thread of sorted) {
    if (thread.id === rootId || thread.lineage.sideChat) continue;
    const { parentThreadId, relationshipToParent } = thread.lineage;
    const parent = parentThreadId ? byId.get(parentThreadId) : undefined;
    const entry = {
      thread,
      state: projectTaskState(thread),
      forkParentTitle: relationshipToParent === "fork" ? parent?.title : undefined,
    };
    const belongs =
      isProjectWorker(rootId, thread) || isProjectTaskBranch(rootId, thread.lineage, parent);
    if (!belongs) {
      if (!thread.archivedAt && (relationshipToParent === "subagent" || thread.delegatedFrom))
        related.push(entry);
      continue;
    }
    if (!thread.archivedAt) discussions.push(thread);
    const group = groups.get(entry.state.group);
    if (group) group.push(entry);
    else groups.set(entry.state.group, [entry]);
  }
  return { available, groups, discussions, related };
}
