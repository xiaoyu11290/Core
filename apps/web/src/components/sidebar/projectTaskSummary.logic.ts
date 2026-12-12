import {
  coreTaskKeyFromCard,
  isOrchestrationV2WorkActive,
  type CoreTaskActivity,
  type EnvironmentId,
  type CoreFileReview,
} from "@t3tools/contracts";

type Members = CoreTaskActivity["members"];
type Usage = NonNullable<CoreTaskActivity["usage"]>;

export function taskSummary(members: Members, environmentId: EnvironmentId) {
  const stages = new Map<string, Members[number]>();
  for (const member of members) {
    const owner = member.threadId ?? member.id;
    const key = JSON.stringify([
      member.environmentId ?? environmentId,
      owner,
      member.stageTitle ?? "",
    ]);
    const previous = stages.get(key);
    if (
      previous?.activeRunId &&
      isOrchestrationV2WorkActive(previous.status) &&
      !member.activeRunId
    )
      continue;
    stages.set(key, member);
  }
  const latest = Array.from(stages.values());
  const done = latest.filter((m) => m.status === "completed");
  const unfinished = latest.filter((m) => m.status !== "completed");
  const running = unfinished.filter((m) => m.status === "running" && !m.waitingFor);
  const waiting = unfinished.filter((m) => m.status === "waiting" || m.waitingFor);
  const ends = running.flatMap((m) => {
    if (!m.startedAt || !m.estimate || m.estimate.sampleCount < 3) return [];
    const start = Date.parse(m.startedAt);
    return Number.isFinite(start) ? [start + m.estimate.medianDurationMs] : [];
  });
  return {
    latest,
    done,
    unfinished,
    running,
    waiting,
    eta: ends.length > 0 && ends.length === unfinished.length ? Math.max(...ends) : null,
  };
}

export function taskUsage(rows: Usage) {
  const sum = (shared: boolean) => {
    let total: number | null = null;
    for (const row of rows) {
      if (row.shared !== shared || (row.inputTokens === null && row.outputTokens === null))
        continue;
      total = (total ?? 0) + (row.inputTokens ?? 0) + (row.outputTokens ?? 0);
    }
    return total;
  };
  return {
    total: sum(false),
    shared: sum(true),
    incomplete: rows.reduce((n, r) => n + r.incomplete, 0),
  };
}

export function taskRecoveryDraft(
  activity: Pick<CoreTaskActivity, "taskId" | "title" | "number">,
  summary: ReturnType<typeof taskSummary>,
  changes: CoreFileReview["changes"],
  zh: boolean,
  reviewOnly = false,
) {
  const key = coreTaskKeyFromCard(activity.taskId);
  const name = JSON.stringify(activity.title.slice(0, 160));
  const ref = [
    activity.number !== null ? `#${activity.number}` : "",
    name,
    key ? `(projectTaskThreadId=${JSON.stringify(key)})` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const labels = (rows: Members) =>
    [...new Set(rows.map((m) => (m.stageTitle || m.threadTitle || m.title).trim()).filter(Boolean))]
      .slice(0, 8)
      .map((label) => JSON.stringify(label.slice(0, 120)))
      .join(zh ? "、" : ", ");
  const finished = labels(summary.done);
  const remaining = labels(summary.unfinished.filter((m) => m.threadId));
  const unavailable = labels(summary.unfinished.filter((m) => !m.threadId));
  const files = changes
    .slice(0, 8)
    .map((change) => JSON.stringify(change.path.slice(0, 240)))
    .join(zh ? "、" : ", ");
  return [
    zh ? `请继续任务 ${ref}。` : `Continue task ${ref}.`,
    !reviewOnly &&
      finished &&
      (zh
        ? `已返回结果的分工有 ${finished}，请先核对已有成果，避免重复执行。`
        : `Check the existing results from ${finished} before repeating any work.`),
    !reviewOnly &&
      remaining &&
      (zh
        ? `请让原负责人从 ${remaining} 的上次中断处继续。`
        : `Have the original owners resume ${remaining} from the interruption.`),
    !reviewOnly &&
      unavailable &&
      (zh
        ? `${unavailable} 的原对话不可用，请先核对现有结果和剩余范围再安排。`
        : `Check existing results and remaining work before reassigning ${unavailable}. Its chat is unavailable.`),
    files &&
      (zh
        ? `请复验当前版本，重点检查 ${files} 及受影响的关联成果。缺失的文件请先说明原因。`
        : `Recheck the current versions, especially ${files} and affected outputs. Identify any missing files.`),
    reviewOnly
      ? zh
        ? "按原验收条件处理，列出核验依据和仍需返工之处。"
        : "Apply the original criteria and report evidence and outstanding corrections."
      : zh
        ? "保留原任务范围和权限，完成后核对验收条件并回复主对话。"
        : "Keep the original scope and permissions, check acceptance criteria and reply in the main chat.",
  ]
    .filter(Boolean)
    .join("\n");
}
