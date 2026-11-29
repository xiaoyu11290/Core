import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

export const projectTaskGroups = {
  working: "进行中",
  user: "等待用户",
  approval: "等待确认",
  idle: "休息中",
  sleeping: "休眠中",
  archived: "归档",
} as const;

type TaskGroup = keyof typeof projectTaskGroups;

export const projectTaskTones: Record<
  TaskGroup,
  { dot: string; text: string; attention: boolean }
> = {
  working: {
    dot: "bg-info",
    text: "text-info-foreground",
    attention: false,
  },
  user: {
    dot: "bg-warning",
    text: "text-warning-foreground",
    attention: true,
  },
  approval: {
    dot: "bg-approval",
    text: "text-approval-foreground",
    attention: true,
  },
  idle: {
    dot: "bg-success",
    text: "text-success-foreground",
    attention: false,
  },
  sleeping: {
    dot: "bg-muted-foreground/40",
    text: "text-muted-foreground",
    attention: false,
  },
  archived: {
    dot: "bg-muted-foreground/25",
    text: "text-muted-foreground",
    attention: false,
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
  let request: string | undefined;
  if (thread.source.pendingRuntimeRequest?.kind === "auth_refresh") request = "等待重新认证";
  else if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval")
    request = "等待批准";
  else if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input")
    request = "等你答复";
  else if (thread.pendingGuestMessageCount) request = "有待处理的访客消息";
  else if (thread.interactionMode === "plan" && thread.hasActionableProposedPlan && !working)
    request = "等待确认计划";

  const canChangeRest = !working && !request;
  const resting = canChangeRest && thread.settledOverride === "settled";
  const group: TaskGroup = thread.archivedAt
    ? "archived"
    : request === "等待批准" || request === "等待确认计划"
      ? "approval"
      : request || (phase === "failed" && !resting)
        ? "user"
        : working
          ? "working"
          : resting
            ? "sleeping"
            : "idle";
  const label =
    request ??
    (working && thread.blockedOnThreadWait
      ? "等待子任务"
      : phase
        ? taskPhaseLabels[phase]
        : "待开始");
  return {
    group,
    label,
    working: !thread.archivedAt && working,
    resting,
    canChangeRest: !thread.archivedAt && canChangeRest,
  };
}

const taskPhaseLabels = {
  preparing: "准备中",
  starting: "启动中",
  queued: "已排队",
  running: "进行中",
  waiting: "等待中",
  completed: "已完成",
  interrupted: "已中断",
  failed: "失败",
  cancelled: "已取消",
  rolled_back: "已回滚",
} as const;

const priority: Record<TaskGroup, number> = {
  approval: 0,
  user: 1,
  working: 2,
  idle: 3,
  sleeping: 4,
  archived: 5,
};

export function compareProjectTasks(
  left: {
    thread: Pick<EnvironmentThreadShell, "id" | "updatedAt">;
    state: ReturnType<typeof projectTaskState>;
  },
  right: typeof left,
) {
  return (
    priority[left.state.group] - priority[right.state.group] ||
    right.thread.updatedAt.localeCompare(left.thread.updatedAt) ||
    left.thread.id.localeCompare(right.thread.id)
  );
}
