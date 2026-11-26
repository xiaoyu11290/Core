import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isAdoptedProjectConversation,
  isProjectTaskBranch,
  type ThreadId,
} from "@t3tools/contracts";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";

export const projectTaskGroups = {
  approval: "等待确认",
  user: "等待用户",
  failed: "失败",
  working: "进行中",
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
export type TaskFilter = TaskGroup | "all";
export const taskPageSize = 12;

export function projectTaskState(thread: EnvironmentThreadShell) {
  const run = thread.latestRun;
  const phase =
    thread.runtime?.status === "idle" ? run?.status : (thread.runtime?.status ?? run?.status);
  const working =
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
    (working && thread.blockedOnThreadWait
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
          : thread.blockedOnThreadWait && working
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
  rootId: ThreadId,
  threads: ReadonlyArray<EnvironmentThreadShell>,
) {
  return threads
    .filter(
      (thread) =>
        thread.environmentId === project.environmentId &&
        thread.projectId === project.id &&
        !thread.deletedAt &&
        !thread.archivedAt,
    )
    .sort(
      (a, b) =>
        Number(b.id === rootId) - Number(a.id === rootId) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.id.localeCompare(b.id),
    );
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
      (relationshipToParent === "subagent" && parentThreadId === rootId) ||
      isProjectTaskBranch(rootId, thread.lineage, parent) ||
      isAdoptedProjectConversation(
        rootId,
        thread.archivedAt ? { ...thread, archivedAt: null } : thread,
      );
    if (!belongs) {
      if (!thread.archivedAt) related.push(entry);
      continue;
    }
    if (!thread.archivedAt) discussions.push(thread);
    const group = groups.get(entry.state.group);
    if (group) group.push(entry);
    else groups.set(entry.state.group, [entry]);
  }
  return { available, groups, discussions, related };
}
