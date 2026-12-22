import {
  isTaskReceipt,
  projectReceiptSummary,
  projectDeliveryDetails,
} from "@t3tools/shared/coreTaskText";
import { reviewFilePaths } from "./CoreReviewFiles.ts";
import {
  isIndependentProjectTaskId,
  type OrchestrationV2Subagent,
  type ProjectCoordinator,
} from "@t3tools/contracts";
import {
  isDirectProjectDiscussion,
  projectReportId,
  reportRevision,
} from "@t3tools/shared/coreProjectMemory";

function shortExcerpt(value: string, max: number): string {
  if (Buffer.byteLength(value, "utf8") <= max) return value;
  const gap = " … ";
  const half = Math.floor((max - Buffer.byteLength(gap)) / 2);
  let left = 0,
    right = value.length,
    bytes = 0;
  for (const char of value) {
    const n = Buffer.byteLength(char);
    if (bytes + n > half) break;
    bytes += n;
    left += char.length;
  }
  bytes = 0;
  while (right > left) {
    const low = value.charCodeAt(right - 1);
    const pair =
      low >= 0xdc00 &&
      low <= 0xdfff &&
      right >= 2 &&
      value.charCodeAt(right - 2) >= 0xd800 &&
      value.charCodeAt(right - 2) <= 0xdbff;
    const pos = right - (pair ? 2 : 1);
    const n = Buffer.byteLength(value.slice(pos, right));
    if (bytes + n > half) break;
    bytes += n;
    right = pos;
  }
  return value.slice(0, left) + gap + value.slice(right);
}

export function waitForProjectSiblings(
  ids: readonly string[],
  assignments: readonly OrchestrationV2Subagent[],
) {
  const group = new Set(ids);
  const results = assignments.filter((task) => group.has(task.id));
  const card = results[0]?.projectTaskThreadId;
  if (!card || !isIndependentProjectTaskId(card) || results.length !== group.size) return false;
  if (
    results.some(
      (task) =>
        task.projectTaskThreadId !== card ||
        task.status !== "completed" ||
        !task.result?.trim() ||
        isTaskReceipt(task.result) ||
        /^Child task (?:ended with status|completed without)/iu.test(task.result) ||
        task.createdBy !== "agent" ||
        task.childConversation ||
        task.origin !== "app_owned",
    )
  )
    return false;
  return assignments.some(
    (task) =>
      task.projectTaskThreadId === card &&
      task.runId === results[0]?.runId &&
      task.origin === "app_owned" &&
      task.createdBy === "agent" &&
      task.completionWake === "always" &&
      !task.childConversation &&
      task.status === "running" &&
      (!task.completionDelivery || task.completionDelivery.state === "pending"),
  );
}

const DELEGATED_RESULT_INLINE_BYTES = 16_000;

export function delegatedCompletionWakeDetail(
  taskIds: ReadonlyArray<string>,
  tasks: ReadonlyArray<OrchestrationV2Subagent>,
  project: ProjectCoordinator | undefined,
): string {
  let remainingBytes = DELEGATED_RESULT_INLINE_BYTES;
  const receipts = taskIds
    .map((taskId, index) => {
      const task = tasks.find((candidate) => candidate.id === taskId);
      const contact = task?.childConversation
        ? ` [user participation in child: ${task.childConversation}]`
        : "";
      const compact = !!project && task?.status === "completed" && isDirectProjectDiscussion(task);
      const discussion =
        project && task && isDirectProjectDiscussion(task)
          ? ` [direct discussion; projectTaskThreadId=${task.projectTaskThreadId}; stageAssignmentId=${task.followupToAssignmentId ?? task.quote?.delegatedTaskId}; stageTitle=${JSON.stringify(compact && task.stageTitle ? shortExcerpt(task.stageTitle, 100) : (task.stageTitle ?? null))}; user message=${JSON.stringify(compact ? shortExcerpt(task.prompt, 240) : task.prompt.slice(0, 500))}]`
          : "";
      const worker =
        task?.childThreadId || task?.remoteChild ? `[执行](#core-worker-${index + 1})` : "本次执行";
      const card = task?.projectTaskThreadId ? `[记录](#core-task-${index + 1})` : undefined;
      const guidance =
        !compact && project && task?.origin === "app_owned"
          ? ` [本次分工 ${JSON.stringify(shortExcerpt(task.projectTaskTitle || task.stageTitle || "", 160))}${task.projectTaskThreadId ? " projectTaskThreadId=" + task.projectTaskThreadId : ""} ${worker} ${card ?? ""}]` +
            (task.status === "completed" && task.result?.trim()
              ? ""
              : " 请核实并据实说明，勿静默。" + projectReceiptSummary(task, worker, card, true))
          : "";
      const label = `Delegated task ${taskId}${task?.title == null ? "" : ` (${compact ? shortExcerpt(task.title, 120) : task.title})`}${task === undefined ? " reached a terminal state" : ` [${task.status}]`}${contact}${discussion}${guidance}`;
      if (compact && task) {
        const pointer = `task_status(taskId=${taskId})`;
        const result = shortExcerpt(task.result ?? "", 600);
        const detail = `${label} sourceThreadId=${task.childThreadId}; child discussion excerpt (not a new assignment). Full detail before decisions: ${pointer}.\n${result}`;
        if (Buffer.byteLength(detail) > remainingBytes)
          return `Direct discussion ${taskId}; projectTaskThreadId=${task.projectTaskThreadId}; stageAssignmentId=${task.followupToAssignmentId ?? task.quote?.delegatedTaskId}; ${pointer}.`;
        remainingBytes -= Buffer.byteLength(detail);
        return detail;
      }
      if (task?.result != null) {
        const source =
          project &&
          !discussion &&
          task.origin === "app_owned" &&
          task.status === "completed" &&
          task.result.trim()
            ? task.childThreadId
            : null;
        let header = label;
        const entryId = projectReportId(taskId);
        const showPage =
          source && /\.html?\b|\bhtml_render\b|网页/iu.test(task.result)
            ? ` To show this assignment's published page, call html_render(${JSON.stringify({ taskId: entryId })}).`
            : "";
        // File-backed reports must be fetched again for the live file revision.
        const files = source && reviewFilePaths(task.result).length > 0;
        if (
          Buffer.byteLength(task.result) <=
          (files ? Math.min(1200, remainingBytes) : remainingBytes)
        ) {
          if (source) {
            const revision = reportRevision({ id: entryId, source, text: task.result });
            header += ` sourceThreadId=${source} entryId=${entryId}`;
            if (files) {
              header += ". Read t3_project_memory for the current file revision before review";
            } else {
              header += ` revision=${revision}`;
              const review = project?.reportReviews?.[entryId];
              if (review?.revision === revision) header += ` [${review.outcome}: ${review.note}]`;
            }
          }
          const detail = `${header}:\n${task.result}${showPage}`;
          const bytes = Buffer.byteLength(detail);
          if (bytes <= remainingBytes) {
            remainingBytes -= bytes;
            return detail;
          }
        }
        if (source) {
          const excerpt = files ? task.result : projectDeliveryDetails(task.result);
          const preview =
            remainingBytes >= 256 ? shortExcerpt(excerpt, Math.min(1200, remainingBytes)) : "";
          remainingBytes -= Buffer.byteLength(preview);
          return `${label} sourceThreadId=${source}. Read t3_project_memory with entryId=${entryId} for the report and revision.${showPage}${preview ? "\n交付摘录（验收前须读完整回报）\n" + preview : ""}`;
        }
      }
      return `${label}. Use task_status with taskId ${taskId} to read the result.`;
    })
    .join("\n\n");
  return receipts;
}
