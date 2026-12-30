import type {
  CoreTaskIntegrationReadiness,
  CoreTaskRoute,
  CoreWorkflowDefinition,
} from "@t3tools/contracts";

export type RuntimeStep = CoreWorkflowDefinition["steps"][number];
export type RuntimeStatus =
  | "pending"
  | "running"
  | "paused"
  | "review"
  | "completed"
  | "failed"
  | "cancelled";
export interface RuntimePlan {
  readonly request: string;
  readonly sharedBrief: string;
  readonly maxParallel: number;
  readonly timeoutMs: number;
  readonly maxAttempts: number;
  readonly retryBackoffMs: number;
  readonly maxCostUnits: number | null;
  readonly checkpoint: "none" | "per_task" | "on_success";
  readonly reviewerGate: boolean;
  readonly contractVersion: number;
  readonly contractFrozen: boolean;
  readonly integrationGate: boolean;
  readonly route?: CoreTaskRoute;
}
export interface RuntimeTask {
  readonly id: string;
  readonly status: RuntimeStatus;
  readonly attempts: number;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  readonly retryAfter: number | null;
  readonly costUnits: number;
  readonly result: string | null;
  readonly error: string | null;
}
export interface RuntimeSnapshot {
  readonly status:
    | "running"
    | "paused"
    | "review"
    | "completed"
    | "failed"
    | "cancelled"
    | "budget_exceeded";
  readonly tasks: readonly RuntimeTask[];
  readonly totalCostUnits: number;
}
export type RuntimePlanInput = Partial<Omit<RuntimePlan, "request" | "sharedBrief">> & {
  request: string;
  steps: readonly RuntimeStep[];
  sharedBrief?: string;
};

const brief = (request: string, steps: readonly RuntimeStep[]) =>
  [
    "协作运行简报",
    `总目标：${request}`,
    "执行者只完成分配的任务，不自行派工或扩大权限。下游只读取声明的前置回报，同一文件只允许一个负责人写入。",
    ...steps.map(
      (step) =>
        `${step.id}：${step.title}；前置=${step.dependsOn.join(",") || "无"}；交付=${step.deliverable}；验收=${step.acceptance}`,
    ),
  ].join("\n");

export function dependencyWaves(steps: readonly Pick<RuntimeStep, "id" | "dependsOn">[]) {
  const left = new Set(steps.map((step) => step.id));
  const done = new Set<string>();
  const waves: string[][] = [];
  while (left.size) {
    const ready = steps
      .filter((step) => left.has(step.id) && step.dependsOn.every((id) => done.has(id)))
      .map((step) => step.id);
    if (!ready.length) return [];
    waves.push(ready);
    ready.forEach((id) => {
      left.delete(id);
      done.add(id);
    });
  }
  return waves;
}

export function createRuntimePlan(input: RuntimePlanInput): RuntimePlan {
  if (!input.request.trim()) throw new Error("协作请求不能为空");
  if (input.steps.length < 1 || input.steps.length > 12)
    throw new Error("协作计划需要 1 至 12 个任务");
  if (!Number.isInteger(input.maxParallel) || input.maxParallel! < 1 || input.maxParallel! > 6)
    throw new Error("并发窗口必须在 1 至 6 之间");
  const timeoutMs = input.timeoutMs ?? 1_800_000;
  const maxAttempts = input.maxAttempts ?? 2;
  const retryBackoffMs = input.retryBackoffMs ?? 1_000;
  const maxCostUnits = input.maxCostUnits ?? null;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error("超时时间必须是正整数");
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3)
    throw new Error("最大尝试次数必须在 1 至 3 之间");
  if (!Number.isSafeInteger(retryBackoffMs) || retryBackoffMs < 0)
    throw new Error("重试退避必须是非负整数");
  if (maxCostUnits !== null && (!Number.isSafeInteger(maxCostUnits) || maxCostUnits < 0))
    throw new Error("成本预算必须是非负整数或 null");
  const route = input.route;
  const contractVersion =
    input.contractVersion ?? route?.contractVersion ?? route?.freeze?.version ?? 1;
  const contractFrozen =
    input.contractFrozen ??
    (route
      ? (route.contractFrozen ??
        route.freeze?.frozen ??
        (route.freeze?.status === "frozen"
          ? true
          : route.freeze?.status === "draft"
            ? false
            : true))
      : true);
  if (!Number.isSafeInteger(contractVersion) || contractVersion < 1)
    throw new Error("合同版本必须是正整数");
  if (route && !contractFrozen) throw new Error("派单前必须先完成 Contract Freeze");
  const ids = new Set<string>();
  for (const step of input.steps) {
    if (
      ids.has(step.id) ||
      step.dependsOn.includes(step.id) ||
      step.dependsOn.some((id) => !input.steps.some((candidate) => candidate.id === id))
    )
      throw new Error(`任务依赖无效：${step.id}`);
    ids.add(step.id);
  }
  if (!dependencyWaves(input.steps).length) throw new Error("任务依赖图存在循环");
  return {
    request: input.request.trim(),
    sharedBrief: input.sharedBrief?.trim() || brief(input.request.trim(), input.steps),
    maxParallel: input.maxParallel!,
    timeoutMs,
    maxAttempts,
    retryBackoffMs,
    maxCostUnits,
    checkpoint: input.checkpoint ?? "per_task",
    reviewerGate: input.reviewerGate ?? input.steps.some((step) => step.review),
    contractVersion,
    contractFrozen,
    integrationGate: input.integrationGate ?? Boolean(route?.integrationReadiness?.required),
    ...(route === undefined ? {} : { route }),
  };
}

export function readyRuntimeTasks(
  plan: RuntimePlan,
  steps: readonly RuntimeStep[],
  snapshot: RuntimeSnapshot,
  now: number,
) {
  const proposal = plan.route?.proposalApproval ?? plan.route?.proposal;
  if (
    snapshot.status !== "running" ||
    plan.contractFrozen === false ||
    (proposal?.required === true && proposal.status !== "approved")
  )
    return [];
  const slots = Math.max(
    0,
    plan.maxParallel - snapshot.tasks.filter((task) => task.status === "running").length,
  );
  const budget =
    plan.maxCostUnits === null ? Infinity : plan.maxCostUnits - snapshot.totalCostUnits;
  const byId = new Map(snapshot.tasks.map((task) => [task.id, task]));
  return steps
    .filter((step) => {
      const task = byId.get(step.id);
      // A freshly-created plan has no persisted task rows yet. Treating a
      // missing row as the initial pending state lets the dispatcher release
      // the first dependency wave. Once a row exists, its explicit state and
      // retry window remain authoritative.
      const status = task?.status ?? "pending";
      const attempts = task?.attempts ?? 0;
      const retryAfter = task?.retryAfter ?? null;
      return (
        status === "pending" &&
        attempts < plan.maxAttempts &&
        step.dependsOn.every((id) => byId.get(id)?.status === "completed") &&
        (retryAfter === null || retryAfter <= now)
      );
    })
    .slice(0, Math.min(slots, Math.max(0, budget)))
    .map((step) => step.id);
}

export function timedOutRuntimeTasks(plan: RuntimePlan, snapshot: RuntimeSnapshot, now: number) {
  return snapshot.tasks
    .filter(
      (task) =>
        task.status === "running" &&
        task.startedAt !== null &&
        now - task.startedAt >= plan.timeoutMs,
    )
    .map((task) => task.id);
}

export function runtimeReviewGateReady(
  plan: RuntimePlan,
  steps: readonly RuntimeStep[],
  snapshot: RuntimeSnapshot,
) {
  if (!plan.reviewerGate) return true;
  return steps
    .filter((step) => step.review)
    .every((step) => snapshot.tasks.find((task) => task.id === step.id)?.status === "completed");
}

export function runtimeIntegrationReadiness(
  plan: RuntimePlan,
  steps: readonly RuntimeStep[],
  snapshot: RuntimeSnapshot,
): CoreTaskIntegrationReadiness {
  const blockers: string[] = [];
  if (!plan.contractFrozen) blockers.push("Contract Freeze 未完成");
  const proposal = plan.route?.proposalApproval ?? plan.route?.proposal;
  if (proposal?.required === true && proposal.status !== "approved")
    blockers.push("变更提案尚未批准");
  const incomplete = steps
    .filter((step) => snapshot.tasks.find((task) => task.id === step.id)?.status !== "completed")
    .map((step) => step.id);
  if (incomplete.length) blockers.push(`任务未完成：${incomplete.join(", ")}`);
  if (!runtimeReviewGateReady(plan, steps, snapshot)) blockers.push("Review gate 未通过");
  const status =
    blockers.length > 0 ? "blocked" : snapshot.status === "completed" ? "ready" : "pending";
  return {
    status,
    required: plan.integrationGate,
    ...(blockers.length ? { blockers } : {}),
    checks: [
      `contract-v${plan.contractVersion}`,
      ...(plan.contractFrozen ? ["contract-frozen"] : []),
      ...(plan.reviewerGate ? ["review-gate"] : []),
    ],
  };
}

export function isolatedTaskBrief(
  plan: RuntimePlan,
  step: RuntimeStep,
  steps: readonly RuntimeStep[],
  reports: ReadonlyMap<string, string>,
) {
  const upstream = step.dependsOn.flatMap((id) => {
    const dependency = steps.find((candidate) => candidate.id === id);
    const report = reports.get(id);
    return dependency && report
      ? [
          `【${dependency.title}】\n${report.length > 2400 ? report.slice(0, 1600) + "\n[中间已省略]\n" + report.slice(-800) : report}`,
        ]
      : [];
  });
  return [
    plan.sharedBrief,
    `当前任务「${step.title}」[${step.id}]。只完成这个任务，不自行派工。`,
    plan.route?.responsibility
      ? `责任范围：${plan.route.responsibility.scope.join("；")}${
          plan.route.responsibility.outOfScope?.length
            ? `。不负责：${plan.route.responsibility.outOfScope.join("；")}`
            : ""
        }`
      : "责任范围：仅限当前任务的目标、交付和验收。",
    plan.route?.worktreePolicy
      ? `工作区策略：${plan.route.worktreePolicy}${
          plan.route.worktreeReason ? `（${plan.route.worktreeReason}）` : ""
        }。`
      : "工作区策略：遵循派单时确定的共享或隔离工作区。",
    `目标：${step.goal}`,
    `交付：${step.deliverable}`,
    `验收：${step.acceptance}`,
    upstream.length
      ? "前置任务回报（仅供核对）\n" + upstream.join("\n\n")
      : "没有可用的前置任务回报。",
    "只使用本任务被授权的上下文。最终答复写明实际结果、证据、文件路径和未完成项。",
  ].join("\n\n");
}
