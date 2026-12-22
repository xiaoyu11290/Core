import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { isDirectProjectDiscussion } from "@t3tools/shared/coreProjectMemory";
import { stripDispatchRole } from "@t3tools/shared/coreTaskText";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { projectReply } from "./projectReply";
import { coreTaskCardId, MessageId } from "@t3tools/contracts";
import type {
  CoreTimelineMode,
  UserInputAttachmentAnswerPayload,
  EnvironmentId,
  NodeId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
  RunId,
  ScopedThreadRef,
  TurnItemId,
} from "@t3tools/contracts";
import { formatThreadLink, replaceThreadLinks, threadLinkRefs } from "@t3tools/shared/threadLinks";
import {
  htmlRenderFromToolItem,
  mcpAppFromToolItem,
  sentMessageFromToolItem,
} from "@t3tools/shared/toolOutput";
import { createContext } from "react";
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

export type CardBoundary = Pick<
  NonNullable<OrchestrationV2Run["projectDispatch"]>,
  "previousTitle" | "title" | "reuseReason"
> & {
  historyMode: "fresh" | "continued" | "unknown";
};
export const WorkerCardBoundaries = createContext<ReadonlyMap<MessageId, CardBoundary>>(new Map());

export function workerCardBoundaries(
  runs: readonly OrchestrationV2Run[] | undefined,
  assignments: readonly OrchestrationV2Subagent[] | undefined,
  history?: OrchestrationV2ThreadProjection["historyCardRuns"],
) {
  const boundaries = new Map<MessageId, CardBoundary>();
  if (!runs?.length && !history?.length) return boundaries;
  const titles = new Map<string, string>();
  const keys = new Map<NodeId, string>();
  for (const task of assignments ?? []) {
    if (task.childThreadId !== runs?.[0]?.threadId) continue;
    const key = task.projectTaskThreadId ?? task.childThreadId;
    if (!key) continue;
    keys.set(task.id, key);
    if (task.projectTaskTitle) titles.set(key, task.projectTaskTitle);
    else if (task.title && key === task.childThreadId) titles.set(key, task.title);
  }
  const live = new Set(runs?.map((run) => run.id));
  const archived = history?.filter((run) => {
    if (run.title) titles.set(run.projectTaskThreadId, run.title);
    return !live.has(run.id);
  });
  const ordered = archived?.length
    ? [...archived, ...(runs ?? [])].sort((a, b) => a.ordinal - b.ordinal)
    : (runs ?? []);
  let previous: string | undefined;
  for (const run of ordered) {
    if (
      "status" in run &&
      (run.status === "queued" ||
        run.status === "rolled_back" ||
        (run.status === "cancelled" && !run.startedAt))
    )
      continue;
    const key =
      run.projectTaskThreadId ??
      ("delegatedTaskId" in run && run.delegatedTaskId && keys.get(run.delegatedTaskId));
    if (!key) continue;
    const dispatch = "projectDispatch" in run ? run.projectDispatch : undefined;
    if (dispatch?.title) titles.set(key, dispatch.title);
    const from = dispatch ? dispatch.previousTaskId : previous;
    if (from && key !== from && run.userMessageId)
      boundaries.set(run.userMessageId, {
        previousTitle: dispatch?.previousTitle ?? titles.get(from),
        title: dispatch?.title ?? titles.get(key),
        reuseReason: dispatch?.reuseReason,
        historyMode: dispatch?.historyMode ?? "unknown",
      });
    previous = key;
  }
  return boundaries;
}

export const CoreProjectTimeline = createContext<CoreTimelineMode | null>(null);
type Item = OrchestrationV2ProjectedTurnItem["item"];
type Task = Extract<Item, { type: "subagent" }>;
export const ProjectWorkerTargets = createContext<ReadonlyMap<string, Task>>(new Map());

type ReportSource = Extract<
  Extract<Item, { type: "notification" }>["source"],
  { kind: "delegated_task" }
>;
export type ProjectReportTarget = {
  ref: ScopedThreadRef;
  assignment?: { id: ScopedThreadRef["threadId"]; title: string } | undefined;
  title?: string | undefined;
  status?: OrchestrationV2Subagent["status"] | undefined;
  driver?: OrchestrationV2Subagent["driver"] | undefined;
  providerInstanceId?: OrchestrationV2Subagent["providerInstanceId"] | undefined;
  model?: string | undefined;
};
export const ProjectReportTargets = createContext<ReadonlyMap<string, ProjectReportTarget> | null>(
  null,
);
export type ProjectReportTask = { id: string; title: string };
type ProjectReport = {
  source: ReportSource;
  targets: ProjectReportTarget[];
  taskCards?: ProjectReportTask[];
  userCommentOnly?: boolean;
  evidence?: ReadonlyArray<OrchestrationV2Subagent | undefined>;
  pending?: boolean;
  question?: boolean;
  stageOnly?: boolean;
};
type ProjectTaskHistory = {
  reported?: ReadonlySet<NodeId>;
  answers?: ReadonlyMap<string, UserInputAttachmentAnswerPayload>;
  reports: ReadonlyMap<RunId, ProjectReport>;
  assignments: ReadonlyMap<NodeId, { taskId: string; title: string; continuing: boolean }>;
};
export const emptyProjectTaskHistory: ProjectTaskHistory = {
  reports: new Map(),
  assignments: new Map(),
};
export const ProjectTaskHistoryContext = createContext(emptyProjectTaskHistory);

// A later continuation of the same card must not turn a past final reply into a stage update.
function dispatchGroup(task: OrchestrationV2Subagent) {
  return JSON.stringify([task.runId, task.projectTaskThreadId]);
}

export function indexProjectAssignments(
  subagents: OrchestrationV2ThreadProjection["subagents"] | undefined,
) {
  const agents = new Map(subagents?.map((agent) => [agent.id, agent]));
  const discussions = new Set<NodeId>();
  const cohortEnd = new Map<string, number>();
  const firstAssignments = new Map<string, { at: number; runId: RunId | null }>();
  for (const agent of agents.values()) {
    if (agent.origin === "app_owned" && isDirectProjectDiscussion(agent)) {
      discussions.add(agent.id);
      continue;
    }
    if (agent.origin !== "app_owned" || !agent.projectTaskThreadId) continue;
    const key = dispatchGroup(agent);
    const end =
      agent.completedAt?.epochMilliseconds ??
      (["completed", "interrupted", "cancelled", "failed"].includes(agent.status) ? 0 : Infinity);
    cohortEnd.set(key, Math.max(cohortEnd.get(key) ?? 0, end));
    if (!agent.startedAt) continue;
    const first = firstAssignments.get(agent.projectTaskThreadId);
    if (!first || agent.startedAt.epochMilliseconds < first.at)
      firstAssignments.set(agent.projectTaskThreadId, {
        at: agent.startedAt.epochMilliseconds,
        runId: agent.runId,
      });
  }
  const assignments = new Map<NodeId, { taskId: string; title: string; continuing: boolean }>();
  for (const agent of agents.values()) {
    if (
      agent.origin !== "app_owned" ||
      discussions.has(agent.id) ||
      !agent.projectTaskThreadId ||
      !agent.projectTaskTitle
    )
      continue;
    const first = firstAssignments.get(agent.projectTaskThreadId);
    assignments.set(agent.id, {
      taskId: agent.projectTaskThreadId,
      title: agent.projectTaskTitle,
      continuing:
        !!first &&
        first.runId !== agent.runId &&
        (agent.startedAt === null || first.at < agent.startedAt.epochMilliseconds),
    });
  }
  return { agents, assignments, discussions, cohortEnd };
}

export function projectTaskHistory(
  rows: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
  messages: OrchestrationV2ThreadProjection["messages"] | undefined,
  index: ReturnType<typeof indexProjectAssignments>,
  environmentId: EnvironmentId,
  runs?: OrchestrationV2ThreadProjection["runs"],
) {
  const pending = new Set(runs?.filter((run) => !run.completedAt).map((run) => run.id));
  const questions = new Set<RunId>();
  const wakeTime = new Map<RunId, number>();
  const userRuns = new Set<RunId>();
  const sources = new Map<RunId, ReportSource>();
  const answers = new Map<string, UserInputAttachmentAnswerPayload>();
  for (const message of messages ?? []) {
    if (!message.runId || message.role !== "user") continue;
    if (message.delegatedCompletion) {
      wakeTime.set(message.runId, message.createdAt.epochMilliseconds);
      sources.set(message.runId, {
        kind: "delegated_task",
        taskIds: message.delegatedCompletion.taskIds,
      });
    } else if (
      message.notification?.source.kind === "delegated_task" &&
      message.notification.outcome !== "unknown"
    )
      sources.set(message.runId, message.notification.source);
    else if (message.createdBy === "user") {
      sources.delete(message.runId);
      userRuns.add(message.runId);
    }
  }
  for (const { item } of rows) {
    if (
      item.runId &&
      item.type === "notification" &&
      item.outcome === "updated" &&
      item.source.kind === "delegated_task"
    )
      questions.add(item.runId);
    if (item.type === "user_input_request" && item.questionAnswer) {
      answers.set(`async-answer:${item.requestId}`, item.questionAnswer);
    }
    if (
      item.runId &&
      item.type === "notification" &&
      !sources.has(item.runId) &&
      !userRuns.has(item.runId) &&
      item.outcome !== "unknown" &&
      item.source.kind === "delegated_task"
    )
      sources.set(item.runId, item.source);
  }
  const reported = new Set<NodeId>();
  const reports = new Map<RunId, ProjectReport>();
  for (const [run, source] of sources) {
    if (
      !questions.has(run) ||
      source.taskIds.some((id) => index.agents.get(id)?.status === "waiting")
    )
      for (const id of source.taskIds) reported.add(id);
    const taskCards = new Map<string, ProjectReportTask>();
    const targets = source.taskIds.flatMap((id): ProjectReportTarget[] => {
      const agent = index.agents.get(id);
      if (!agent || agent.origin !== "app_owned") return [];
      if (agent.projectTaskThreadId) {
        const id = coreTaskCardId(agent.projectTaskThreadId);
        const title = agent.projectTaskTitle?.trim() || agent.title?.trim() || "";
        if (!taskCards.has(id) || agent.projectTaskTitle) taskCards.set(id, { id, title });
      }
      const ref = workerTarget(agent, environmentId);
      return ref
        ? [
            {
              ref,
              title: agent.remoteChild?.title || agent.title || undefined,
              status: agent.status,
              assignment:
                agent.projectTaskThreadId && agent.projectTaskTitle
                  ? { id: agent.projectTaskThreadId, title: agent.projectTaskTitle }
                  : undefined,
              driver: agent.driver,
              providerInstanceId: agent.modelSelection?.instanceId ?? agent.providerInstanceId,
              model: agent.executedModel ?? agent.modelSelection?.model ?? agent.model ?? undefined,
            },
          ]
        : [];
    });
    const userCommentOnly =
      source.taskIds.length > 0 &&
      source.taskIds.every((id) => {
        const agent = index.agents.get(id);
        return (
          agent?.status === "completed" &&
          (isDirectProjectDiscussion(agent) ||
            agent.quote !== undefined ||
            agent.childConversation === "direct" ||
            agent.childConversation === "active_exchange")
        );
      });
    const evidence = source.taskIds.map((id) => {
      const agent = index.agents.get(id);
      return agent?.origin === "app_owned" ? agent : undefined;
    });
    const at =
      wakeTime.get(run) ??
      Math.max(0, ...evidence.map((task) => task?.completedAt?.epochMilliseconds ?? 0));
    const stageOnly =
      questions.has(run) ||
      evidence.some((task) => task && (index.cohortEnd.get(dispatchGroup(task)) ?? 0) > at);
    reports.set(run, {
      stageOnly,
      evidence,
      pending: pending.has(run),
      question: questions.has(run),
      source,
      targets,
      taskCards: [...taskCards.values()],
      ...(userCommentOnly ? { userCommentOnly: true } : {}),
    });
  }
  return { reported, reports, assignments: index.assignments, answers };
}

export function projectReportFooter(text: string, environmentId: EnvironmentId) {
  const footer = /(?:^|\n[ \t]*\n)(?:详情见|Details in)\s*[:：]?\s*([^\n]+)\s*$/iu.exec(text);
  if (!footer || !footer[1]) return null;
  const targets: ProjectReportTarget[] = [];
  const remainder = replaceThreadLinks(footer[1], (link, label) => {
    targets.push({
      ref: { environmentId: link.environmentId ?? environmentId, threadId: link.threadId },
      title: label,
    });
    return "";
  });
  return targets.length && /^[\s,，、;；.。]*$/u.test(remainder)
    ? { body: text.slice(0, footer.index).trimEnd(), targets }
    : null;
}

export function projectReportActivity(
  projection: Pick<OrchestrationV2ThreadProjection, "messages" | "runs"> | null,
) {
  if (!projection) return null;
  let queued: { runId: RunId; queued: boolean } | null = null;
  for (const run of projection.runs) {
    if (
      !["queued", "preparing", "starting", "running", "waiting"].includes(run.status) ||
      run.queueHeld
    )
      continue;
    const wake = projection.messages.findLast((message) => message.id === run.userMessageId);
    if (
      !wake?.delegatedCompletion &&
      !(
        wake?.notification?.source.kind === "delegated_task" &&
        ["completed", "failed", "cancelled", "updated"].includes(wake.notification.outcome)
      )
    )
      continue;
    if (run.status !== "queued") return { runId: run.id, queued: false };
    queued ??= { runId: run.id, queued: true };
  }
  return queued;
}

const projectToolLabels: Record<string, readonly [string, string]> = {
  orchestrator_capabilities: ["Checking available agents", "正在查看可用的 Agent"],
  t3_thread_list: ["Finding the right worker", "正在查找负责人"],
  t3_project_memory: ["Reading project context", "正在查看项目记录"],
  delegate_task: ["Assigning work", "正在派单"],
  t3_thread_send: ["Contacting the worker", "正在联系负责人"],
  t3_project_review: ["Reviewing the delivery", "正在核验交付"],
  html_preview: ["Checking the inline report", "正在检查内联报告"],
  html_render: ["Displaying the inline report", "正在展示内联报告"],
};

export function projectRunActivity(
  rows: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
  runId: RunId | null | undefined,
  locale: string,
) {
  if (!runId) return;
  for (let i = rows.length - 1; i >= 0; i--) {
    const item = rows[i]!.item;
    if (item.runId !== runId) continue;
    if (item.type === "reasoning") continue;
    if (item.type === "assistant_message" && item.phase === "commentary" && !item.streaming) {
      const firstLine = item.text.trim().split(/\r?\n/u, 1)[0];
      if (firstLine && !firstLine.startsWith("[[core:")) return firstLine;
    }
    if (item.type === "dynamic_tool" && (item.status === "running" || item.status === "pending")) {
      const name = resolveT3McpToolId(item.toolName);
      if (name) return projectToolLabels[name]?.[locale === "zh-CN" ? 1 : 0];
    }
    return;
  }
}

export function workerTarget(
  task: Pick<Task, "childThreadId" | "remoteChild">,
  environmentId: EnvironmentId,
): ScopedThreadRef | undefined {
  return task.childThreadId ? { environmentId, threadId: task.childThreadId } : task.remoteChild;
}

type ToolItem = Extract<Item, { type: "dynamic_tool" }>;
const visibleToolResults = new WeakMap<ToolItem, boolean>();
function hasVisibleToolResult(item: ToolItem) {
  if (item.status !== "completed" || item.output === undefined) return false;
  const cached = visibleToolResults.get(item);
  if (cached !== undefined) return cached;
  const visible =
    sentMessageFromToolItem(item) !== undefined ||
    htmlRenderFromToolItem(item) !== undefined ||
    mcpAppFromToolItem(item) !== undefined;
  visibleToolResults.set(item, visible);
  return visible;
}

export { dispatchSummary, stripDispatchRole } from "@t3tools/shared/coreTaskText";

export function publicDispatchCopy(prompt: string) {
  const first = stripDispatchRole(prompt).split(/\r?\n/u, 1)[0] ?? "";
  const sentence = /^(?:派单说明[：:]|Dispatch:)\s*(.{1,240})$/u.exec(first)?.[1];
  if (sentence) {
    const [before, after, extra] = sentence.split(/\[\[[^\]\n]+\]\]/u);
    if (after !== undefined && extra === undefined) return { before: before ?? "", after };
  }
  const goal = /^(?:本次任务[：:]|Task:)\s*(.{1,200})$/u.exec(first)?.[1]?.trim();
  return goal ? { before: goal + " ", after: "" } : null;
}

export function foldedDispatchSummary(prompt: string) {
  const first = stripDispatchRole(prompt).split(/\r?\n/u, 1)[0] ?? "";
  if (!first.includes("[[worker]]") || !/^(?:派单说明[：:]|Dispatch:)/u.test(first)) return;
  const copy = publicDispatchCopy(first);
  if (copy)
    return first.startsWith("派单说明")
      ? copy.before.trimEnd() + "执行者" + copy.after.trimStart()
      : copy.before + "the worker" + copy.after;
  return first.replaceAll("[[worker]]", first.startsWith("派单说明") ? "执行者" : "the worker");
}

function normalizedCopy(text: string) {
  return text.toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, "");
}

type Reply = Extract<Item, { type: "assistant_message" }>;
const previewFreeText = new WeakMap<Reply, string>();

function withoutWorkerPreviews(item: Reply) {
  const { text } = item;
  if (!text.includes("![")) return text;
  const cached = previewFreeText.get(item);
  if (cached !== undefined) return cached;
  const pieces: string[] = [];
  let cursor = 0;
  const visit = (node: Nodes) => {
    const preview =
      node.type === "image" ||
      node.type === "imageReference" ||
      ((node.type === "link" || node.type === "linkReference") &&
        node.children.length === 1 &&
        (node.children[0]?.type === "image" || node.children[0]?.type === "imageReference"));
    if (
      preview &&
      node.position?.start.offset !== undefined &&
      node.position.end.offset !== undefined
    ) {
      pieces.push(text.slice(cursor, node.position.start.offset));
      cursor = node.position.end.offset;
    } else if ("children" in node) {
      node.children.forEach(visit);
    }
  };
  visit(fromMarkdown(text));
  const result = cursor ? pieces.join("") + text.slice(cursor) : text;
  previewFreeText.set(item, result);
  return result;
}

function completionReply(
  text: string,
  targets: ReadonlyMap<string, ProjectReportTarget>,
  environmentId: EnvironmentId,
  locale: string,
) {
  const linked = new Set(threadLinkRefs(text, environmentId).map(scopedThreadKey));
  const links: string[] = [];
  for (const [key, { ref, title }] of targets) {
    if (!linked.has(key)) links.push(formatThreadLink(ref, title));
  }
  if (!links.length) return text;
  const zh = locale === "zh-CN";
  return [text.trim(), (zh ? "详情见 " : "Details in ") + links.join(zh ? "、" : ", ")]
    .filter(Boolean)
    .join("\n\n");
}

export function projectBriefItems<T extends Pick<OrchestrationV2ProjectedTurnItem, "item">>(
  rows: ReadonlyArray<T>,
  activeRunId?: RunId | null,
  environmentId?: EnvironmentId,
  locale = "zh-CN",
  reports?: ReadonlyMap<RunId, ProjectReport>,
  discussions?: ReadonlySet<NodeId>,
  agents?: ReadonlyMap<
    NodeId,
    Pick<OrchestrationV2Subagent, "projectTaskThreadId" | "stageTitle" | "projectTaskTitle">
  >,
) {
  const tasks = new Map<NodeId, Task>();
  type Dispatch = { first: number; latest: Task };
  const dispatches = new Map<NodeId, Dispatch>();
  const byRun = new Map<RunId, Dispatch[]>();
  const lastByWorker = new Map<string, Dispatch>();
  const requests = new Map<RunId, string>();
  const echoed = new Set<TurnItemId>();
  const completions = new Map<RunId, Extract<Item, { type: "notification" }>["source"]>();
  const candidates = new Map<RunId | null, TurnItemId>();
  const replies = new Set<TurnItemId>();
  const finalAnswers = new Map<RunId | null, TurnItemId>();
  const latestReport = new Map<
    string,
    { index: number; id: TurnItemId; tasks: readonly NodeId[] }
  >();
  for (const [index, { item }] of rows.entries()) {
    if (item.type === "user_message") {
      if (
        item.runId &&
        item.createdBy === "user" &&
        !item.senderThreadId &&
        !item.linkedSender &&
        !item.idleCompaction
      ) {
        requests.set(item.runId, normalizedCopy(item.text.slice(0, 500)));
      }
      const prior = candidates.get(item.runId);
      if (prior) replies.add(prior);
      candidates.delete(item.runId);
      if (item.runId) completions.delete(item.runId);
    } else if (item.type === "user_input_request") {
      // A provider may emit the decision rationale as commentary before calling the question tool.
      for (let i = index - 1; i >= 0; i--) {
        const prior = rows[i]!.item;
        if (prior.runId !== item.runId) break;
        if (
          prior.type === "reasoning" ||
          (prior.type === "dynamic_tool" &&
            /(?:t3_pending_request|request_user_input)$/u.test(prior.toolName ?? ""))
        )
          continue;
        if (prior.type === "assistant_message") replies.add(prior.id);
        break;
      }
    } else if (item.type === "assistant_message") {
      if (item.phase === "partial_answer") replies.add(item.id);
      if (item.phase === "final_answer") finalAnswers.set(item.runId, item.id);
      if (item.phase === undefined || item.phase === "final_answer") {
        candidates.set(item.runId, item.id);
        const report = item.runId && reports?.get(item.runId);
        const cards = report?.taskCards;
        if (
          cards &&
          !item.streaming &&
          item.text.trim() &&
          item.text.trim() !== quietChildReceipt
        ) {
          for (const card of cards)
            latestReport.set(card.id, {
              index,
              id: item.id,
              tasks: report.source.taskIds,
            });
        }
      }
    } else if (item.type === "subagent" && item.origin === "app_owned") {
      tasks.set(item.subagentId, item);
      if (discussions?.has(item.subagentId)) continue;
      const source = item.continuationOfSubagentId;
      const prior = source ? dispatches.get(source) : undefined;
      // A retry of a hidden discussion is still a discussion, even after multiple resumes.
      if (source && !prior && (discussions?.has(source) || tasks.has(source))) continue;
      const agent = agents?.get(item.subagentId);
      const worker = item.childThreadId ?? item.remoteChild?.threadId;
      const key =
        worker && item.runId
          ? JSON.stringify([
              item.threadId,
              item.runId,
              item.childThreadId ? environmentId : item.remoteChild?.environmentId,
              worker,
              agent?.projectTaskThreadId,
              agent?.stageTitle,
            ])
          : undefined;
      let dispatch = dispatches.get(item.subagentId) ?? prior;
      // Older manual resumes had an empty prompt. Scheduled retries had a server-issued command ID.
      if (
        !dispatch &&
        !source &&
        key &&
        ((!item.prompt && !item.promptOmitted) ||
          item.id.startsWith("turn-item:delegated-task:limit-resume%3A"))
      )
        dispatch = lastByWorker.get(key);
      if (dispatch) dispatch.latest = item;
      else {
        dispatch = { first: index, latest: item };
        if (item.runId) {
          const group = byRun.get(item.runId);
          if (group) group.push(dispatch);
          else byRun.set(item.runId, [dispatch]);
        }
      }
      dispatches.set(item.subagentId, dispatch);
      if (key) lastByWorker.set(key, dispatch);
      const request = item.runId && requests.get(item.runId);
      const copy = request && publicDispatchCopy(item.prompt);
      if (request && copy) {
        const publicText = normalizedCopy(copy.before + copy.after);
        if (publicText === request || (request.length >= 6 && publicText.includes(request)))
          echoed.add(item.id);
      }
      candidates.delete(item.runId);
      finalAnswers.delete(item.runId);
    } else if (item.type === "notification") {
      if (item.runId && item.outcome !== "unknown" && item.source.kind === "delegated_task")
        completions.set(item.runId, item.source);
    } else if (
      item.type === "dynamic_tool" ||
      item.type === "command_execution" ||
      item.type === "file_search" ||
      item.type === "web_search" ||
      item.type === "file_change"
    ) {
      // Providers without message phases often emit their routing commentary just before a tool.
      candidates.delete(item.runId);
    }
  }
  for (const [runId, id] of candidates) {
    if (runId === null || runId !== activeRunId) replies.add(id);
  }

  for (const id of finalAnswers.values()) replies.add(id);

  const answered = new Set<RunId>();
  const dispatchCopy = new Map<TurnItemId, string>();
  const inlineWorkers = new Map<RunId, Set<string>>();
  for (const { item } of rows) {
    if (
      item.type !== "assistant_message" ||
      !item.runId ||
      !replies.has(item.id) ||
      item.streaming ||
      item.phase === "partial_answer"
    )
      continue;
    answered.add(item.runId);
    const dispatched = byRun.get(item.runId);
    if (
      environmentId &&
      dispatched &&
      !reports?.has(item.runId) &&
      !completions.has(item.runId) &&
      (item.text.includes("#core-") ||
        item.text.includes("?projectTask=") ||
        item.text.includes("t3-thread:") ||
        item.text.includes("/threads/"))
    ) {
      const text = projectReply(
        item.text,
        { environmentId, threadId: item.threadId },
        dispatched.map(({ latest }) => ({ ...latest, ...agents?.get(latest.subagentId) })),
        locale === "zh-CN",
        { dispatch: true, source: item },
      );
      dispatchCopy.set(item.id, text);
      inlineWorkers.set(
        item.runId,
        new Set(threadLinkRefs(text, environmentId).map(scopedThreadKey)),
      );
    }
  }
  return rows.flatMap((row, index): T[] => {
    const { item } = row;
    switch (item.type) {
      case "assistant_message": {
        if (!replies.has(item.id)) return [];
        if (
          item.streaming &&
          (item.runId !== activeRunId ||
            (item.phase !== "final_answer" && item.phase !== "partial_answer") ||
            quietChildReceipt.startsWith(item.text.trim()))
        )
          return [];
        if (item.phase === "partial_answer") {
          const report = item.runId && reports?.get(item.runId);
          if (!report?.evidence || !environmentId || !item.text.includes("#core-")) return [row];
          const text = projectReply(
            item.text,
            { environmentId, threadId: item.threadId },
            report.evidence,
            locale === "zh-CN",
            { source: item, partial: true },
          );
          return [{ ...row, item: { ...item, text } }];
        }
        const copy = dispatchCopy.get(item.id);
        if (copy !== undefined) return copy ? [{ ...row, item: { ...item, text: copy } }] : [];
        const report = item.runId ? reports?.get(item.runId) : undefined;
        const receipt =
          item.runId && (report?.source ?? (!reports ? completions.get(item.runId) : undefined));
        if (!environmentId || !receipt || receipt.kind !== "delegated_task")
          return item.text.trim() === quietChildReceipt ? [] : [row];
        const evidence = receipt.taskIds.map((id, i) => report?.evidence?.[i] ?? tasks.get(id));
        if (
          report?.question &&
          !evidence.some((task) => task?.status === "waiting") &&
          (!item.text.trim() || item.text.trim() === quietChildReceipt)
        )
          return [];
        const abnormal = evidence.some((task) => task && task.status !== "completed");
        if (
          !abnormal &&
          (!item.text.trim() || item.text.trim() === quietChildReceipt) &&
          !item.attachments?.length &&
          receipt.taskIds.length &&
          (report?.userCommentOnly ||
            (report?.taskCards?.length &&
              report.taskCards.every((card) => {
                const last = latestReport.get(card.id);
                return (
                  last &&
                  last.index > index &&
                  replies.has(last.id) &&
                  receipt.taskIds.every((id) => last.tasks.includes(id))
                );
              })) ||
            receipt.taskIds.every((id) => {
              const task = tasks.get(id);
              return (
                task?.status === "completed" &&
                (task.childConversation === "direct" ||
                  task.childConversation === "active_exchange")
              );
            }))
        )
          return [];
        const targets = new Map<string, ProjectReportTarget>();
        for (const id of receipt.taskIds) {
          const task = tasks.get(id);
          const ref = task && workerTarget(task, environmentId);
          if (ref) targets.set(scopedThreadKey(ref), { ref, title: task?.title ?? undefined });
        }
        for (const target of report?.targets ?? []) {
          const key = scopedThreadKey(target.ref);
          if (!targets.get(key)?.title) targets.set(key, target);
        }
        if (!targets.size && receipt.childThreadId) {
          const ref = { environmentId, threadId: receipt.childThreadId };
          targets.set(scopedThreadKey(ref), { ref });
        }
        const body = withoutWorkerPreviews(item).trim() ? item.text : "";
        const attachedPreview = item.attachments?.some((file) => file.type === "image");
        const onlyPreview = !body.trim() && (body !== item.text || attachedPreview);
        const summary =
          onlyPreview && !abnormal && !report?.taskCards?.length
            ? locale === "zh-CN"
              ? "预览图已生成。"
              : "The preview is ready."
            : projectReply(
                body,
                { environmentId, threadId: item.threadId },
                evidence,
                locale === "zh-CN",
                { source: item, stageOnly: report?.stageOnly },
              );
        const text = report?.taskCards?.length
          ? summary
          : completionReply(summary, targets, environmentId, locale);
        return text === item.text && !attachedPreview
          ? [row]
          : [
              {
                ...row,
                item: {
                  ...item,
                  text,
                  ...(attachedPreview
                    ? { attachments: item.attachments?.filter((file) => file.type !== "image") }
                    : {}),
                },
              },
            ];
      }
      case "subagent": {
        const dispatch = dispatches.get(item.subagentId);
        if (dispatch?.first !== index) return [];
        const { latest } = dispatch;
        const ref = environmentId && workerTarget(latest, environmentId);
        if (ref && item.runId && inlineWorkers.get(item.runId)?.has(scopedThreadKey(ref)))
          return [];
        const prompt = echoed.has(item.id) ? "" : item.prompt;
        if (latest === item && prompt === item.prompt) return [row];
        // Keep the first row's position and React key, but subscribe to the latest execution.
        return [
          {
            ...row,
            item: {
              ...latest,
              id: item.id,
              ordinal: item.ordinal,
              runId: item.runId,
              startedAt: item.startedAt,
              prompt,
            },
          },
        ];
      }
      case "dynamic_tool":
        return hasVisibleToolResult(item) ? [row] : [];
      case "notification": {
        const report = item.runId && reports?.get(item.runId);
        if (
          environmentId &&
          item.runId &&
          report &&
          item.source.kind === "delegated_task" &&
          report.evidence?.some(Boolean)
        ) {
          if (
            answered.has(item.runId) ||
            report.userCommentOnly ||
            (report.question && !report.evidence.some((task) => task?.status === "waiting"))
          )
            return [];
          if (item.runId !== activeRunId && !report.pending) {
            answered.add(item.runId);
            const reply: Reply = {
              ...item,
              type: "assistant_message",
              messageId: MessageId.make("receipt:" + item.id),
              streaming: false,
              phase: "final_answer",
              text: projectReply(
                "",
                { environmentId, threadId: item.threadId },
                report.evidence,
                locale === "zh-CN",
                { stageOnly: report.stageOnly },
              ),
            };
            return [{ ...row, item: reply }];
          }
          return [];
        }
        if (
          item.source.kind === "delegated_task" &&
          item.outcome === "completed" &&
          item.source.taskIds.length &&
          item.source.taskIds.every((id) => tasks.has(id))
        )
          return [];
        return item.outcome === "failed" || item.source.kind === "delegated_task" ? [row] : [];
      }
      case "user_input_request":
        return [];
      case "approval_request":
        return item.status === "waiting" || item.status === "pending" || item.status === "running"
          ? [row]
          : [];
      case "user_message":
        return item.senderThreadId || item.linkedSender || item.idleCompaction ? [] : [row];
      case "system_notice":
        return item.level === "info" ? [] : [row];
      case "compaction":
        return item.status === "failed" || item.status === "interrupted" ? [row] : [];
      case "handoff":
      case "run_interrupt_result":
      case "secret_request":
      case "link_request":
      case "proposed_plan":
      case "error":
        return [row];
      default:
        return [];
    }
  });
}
