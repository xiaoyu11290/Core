import { projectReceiptSummary, projectDeliveryDetails } from "@t3tools/shared/coreTaskText";
import { reviewFilePaths } from "./CoreReviewFiles.ts";
import type { OrchestrationV2Subagent, ProjectCoordinator } from "@t3tools/contracts";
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
      // A direct discussion is kept intact on the child/card. A terminal error or
      // an actual delegated delivery keeps the existing full-size evidence path.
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
          ? ` [本次分工 ${JSON.stringify(shortExcerpt(task.projectTaskTitle || task.stageTitle || "", 160))}，句内引用 ${worker} ${card ?? ""}]` +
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
        if (Buffer.byteLength(task.result) <= remainingBytes) {
          if (source) {
            const revision = reportRevision({ id: entryId, source, text: task.result });
            header += ` sourceThreadId=${source} entryId=${entryId}`;
            if (reviewFilePaths(task.result).length) {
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
          const excerpt = projectDeliveryDetails(task.result);
          const preview = excerpt && Buffer.byteLength(excerpt) <= remainingBytes ? excerpt : "";
          remainingBytes -= Buffer.byteLength(preview);
          return `${label}. Read t3_project_memory with entryId=${entryId} for the report and revision.${showPage}${preview ? "\n交付摘录（验收前须读完整回报）\n" + preview : ""}`;
        }
      }
      return `${label}. Use task_status with taskId ${taskId} to read the result.`;
    })
    .join("\n\n");
  const delivery =
    project &&
    tasks.some(
      (task) =>
        taskIds.includes(task.id) &&
        task.origin === "app_owned" &&
        task.status === "completed" &&
        !isDirectProjectDiscussion(task),
    );
  return delivery
    ? receipts +
        "\n\n仍有必要分工未验收时只简报进展。最终交付先给结论，再逐项说明关键数据、文件路径、访问或复验步骤、遗留限制与待确认项。句内引用本次执行和任务，勿只报数量或链接。"
    : receipts;
}
