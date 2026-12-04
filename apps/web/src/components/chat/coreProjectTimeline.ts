import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  CoreTimelineMode,
  EnvironmentId,
  NodeId,
  OrchestrationV2ProjectedTurnItem,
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

export const CoreProjectTimeline = createContext<CoreTimelineMode | null>(null);
type Item = OrchestrationV2ProjectedTurnItem["item"];
type Task = Extract<Item, { type: "subagent" }>;
export const ProjectWorkerTargets = createContext<ReadonlyMap<string, Task>>(new Map());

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
        ["completed", "failed", "cancelled"].includes(wake.notification.outcome)
      )
    )
      continue;
    if (run.status !== "queued") return { runId: run.id, queued: false };
    queued ??= { runId: run.id, queued: true };
  }
  return queued;
}

export function workerTarget(
  task: Task,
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

export function publicDispatchCopy(prompt: string) {
  const first =
    prompt
      .replace(/^Act as the [^\n]+ sub-agent for this task\.\r?\n\r?\n/u, "")
      .split(/\r?\n/u, 1)[0] ?? "";
  const sentence = /^(?:派单说明[：:]|Dispatch:)\s*(.{1,240})$/u.exec(first)?.[1];
  if (sentence) {
    const [before, after, extra] = sentence.split(/\[\[[^\]\n]+\]\]/u);
    if (after !== undefined && extra === undefined) return { before: before ?? "", after };
  }
  const goal = /^(?:本次任务[：:]|Task:)\s*(.{1,200})$/u.exec(first)?.[1]?.trim();
  return goal ? { before: goal + " ", after: "" } : null;
}

/** A scan-friendly label only; the dispatch event retains the original prompt. */
export function dispatchSummary(prompt: string, assignee: string, distinctTitle = false): string {
  const plain = (text: string) =>
    text
      .replace(/(?:请|让|由)\s*\[\[[^\]\n]+\]\]/gu, " ")
      .replace(/\[\[[^\]\n]+\]\]/gu, " ")
      .replace(/!?\[([^\]]+)\]\([^)]*\)/gu, "$1")
      .replace(/[*_`~#]+/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
  const title = plain(assignee);
  let goal = plain(prompt.replace(/^Act as the [^\n]+ sub-agent for this task\.\s*/u, "")).replace(
    /^(?:派单说明|本次任务|Dispatch|Task)\s*[：:]\s*/iu,
    "",
  );
  const namedExecutor = goal.startsWith(`由 ${title} `) || goal.startsWith(`由${title} `);
  if (namedExecutor) goal = goal.slice(goal.indexOf(title) + title.length).trim();
  goal = goal
    .replace(/^由\s+\S+\s+/u, "")
    .replace(/^(?:(?:请|让|由)\s+|请(?=\S)|(?:Ask|Have)\s+(?:to\s+|.+?\s+to\s+))/iu, "")
    .replace(/^(?:直接把你提出的|请务必|直接|负责)\s*/u, "")
    .replace(/(方案\s*[A-Z])\s*[（(][^）)]*[）)]/gu, "$1")
    .replace(/[（(][^）)]{24,}[）)]/gu, "")
    .split(/(?:用户已批准|无需再询问确认|无需再次确认|请务必)/u, 1)[0]!
    .trim();
  const sentence = goal.match(/^.*?[。！？]|^.*?[.!?](?:\s|$)/u)?.[0]?.trim() ?? goal;
  const conciseTitle =
    distinctTitle &&
    !namedExecutor &&
    title.length <= 56 &&
    !/^(?:任务轮次|执行者|子对话|新对话|worker|thread(?:\s.*)?)$/iu.test(title);
  const result = (conciseTitle && sentence.length > 56 ? title : sentence) || title;
  return result.length > 56 ? result.slice(0, 55).trimEnd() + "…" : result;
}

function normalizedCopy(text: string) {
  return text.toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, "");
}

function legacyReportBody(text: string) {
  // Earlier coordinators pasted their acceptance notes, deliverable inventory and screenshots.
  const paragraphs = text.trim().split(/\n\s*\n/u);
  let hasAppendix = false;
  let deliverable = "";
  let observation = "";
  let visibleChange = "";
  let hasInteraction = false;
  const summary: string[] = [];
  for (const paragraph of paragraphs) {
    const plain = paragraph.replace(/^(?:#{1,6}\s+)?\*{0,2}/u, "");
    const label = plain.split(/[:：*（(\n]/u, 1)[0]!.trim();
    if (/^(?:交付物|主产物|deliverable)$/iu.test(label)) {
      hasAppendix = true;
      const match = /\[([^\]\n]+)\]\([^\n]*?\)\s*[–—-]\s*([^（(，,。\n]+)/u.exec(plain);
      if (match) deliverable = match[2]!.trim();
    } else if (/^(?:内容与交互|实现与交互|交互|interactions?)$/iu.test(label)) {
      hasAppendix = true;
      const actions = plain.split(/\n[-*]\s+/u).slice(1);
      const interaction = actions.find(
        (line) =>
          /^(?:click|drag|press|scroll|tap|switch|you can)\b/iu.test(line) ||
          /^(?:可|支持|点击|拖|按|滑动|滚轮|切换|打开)/u.test(line),
      );
      if (interaction) {
        const actions = interaction.trim().split("；");
        summary.push(
          actions.length > 2 ? actions.slice(0, 2).join("；") + "。" : interaction.trim(),
        );
        hasInteraction = true;
      }
    } else if (/^(?:视觉提升|v\d+\s*的改进)$/iu.test(label)) {
      visibleChange = plain.split(/\n[-*]\s+/u)[1]?.trim() ?? "";
      if (!visibleChange) summary.push(paragraph);
    } else if (/^(?:分工|分工与原因)$/u.test(label)) {
      hasAppendix = true;
    } else if (/^验收[（(]/u.test(plain)) {
      observation = plain.replace(/^验收[（(][^）)]*[）)]\*{0,2}[：:]\s*/u, "");
    } else if (
      /^(?:截图|文件变更|改动文件|实现概要|技术实现|验证日志|screenshots?)$/iu.test(label) ||
      /^(?:implementation and file changes|internal file changes)\b/iu.test(plain)
    ) {
      hasAppendix = true;
    } else if (
      !/^(?:已(?:派\s*[^，。\s]+\s*)?完成[，。\s]*(?:验收通过[。.]?)?|done[.!]?)$/iu.test(
        plain.trim(),
      )
    ) {
      summary.push(paragraph);
    }
  }
  if (!hasAppendix) return null;
  if (observation && !hasInteraction) summary.unshift(observation);
  if (visibleChange && !summary.includes(visibleChange)) summary.unshift(visibleChange);
  return summary.join("\n\n").trim() || deliverable || paragraphs[0];
}

function withoutWorkerPreviews(text: string) {
  if (!text.includes("![")) return text;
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
  return cursor ? pieces.join("") + text.slice(cursor) : text;
}

function completionReply(
  text: string,
  targets: ReadonlyArray<{ ref: ScopedThreadRef; title?: string | undefined }>,
  environmentId: EnvironmentId,
  locale: string,
) {
  if (!targets.length) return text;
  targets = [...new Map(targets.map((target) => [scopedThreadKey(target.ref), target])).values()];
  const linked = new Set(threadLinkRefs(text, environmentId).map(scopedThreadKey));
  let body = text;
  if (
    targets.length === 1 &&
    [...linked].every((key) => key === scopedThreadKey(targets[0]!.ref))
  ) {
    const stripped = replaceThreadLinks(text, () => "")
      .replace(/(?:详情见|Details in)\s*[。.!]?\s*$/iu, "")
      .trim();
    const legacy = legacyReportBody(stripped);
    if (legacy) {
      body = legacy;
      linked.clear();
    }
  }
  const missing = targets.filter(({ ref }) => !linked.has(scopedThreadKey(ref)));
  if (!missing.length) return body;
  const zh = locale === "zh-CN";
  const links = missing.map(({ ref, title }) => formatThreadLink(ref, title));
  return [body.trim(), (zh ? "详情见 " : "Details in ") + links.join(zh ? "、" : ", ")]
    .filter(Boolean)
    .join("\n\n");
}

export function projectBriefItems<T extends Pick<OrchestrationV2ProjectedTurnItem, "item">>(
  rows: ReadonlyArray<T>,
  activeRunId?: RunId | null,
  environmentId?: EnvironmentId,
  locale = "zh-CN",
) {
  const tasks = new Map<NodeId, Task>();
  const dispatches = new Map<string, Task>();
  const superseded = new Set<TurnItemId>();
  let requestId: TurnItemId | undefined;
  const requests = new Map<RunId, string>();
  const echoed = new Set<TurnItemId>();
  const completions = new Map<RunId, Extract<Item, { type: "notification" }>["source"]>();
  const candidates = new Map<RunId | null, TurnItemId>();
  const replies = new Set<TurnItemId>();
  for (const [index, { item }] of rows.entries()) {
    if (item.type === "user_message") {
      if (
        item.runId &&
        item.createdBy === "user" &&
        !item.senderThreadId &&
        !item.linkedSender &&
        !item.idleCompaction
      ) {
        requestId = item.id;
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
      if (item.phase === undefined || item.phase === "final_answer")
        candidates.set(item.runId, item.id);
    } else if (item.type === "subagent" && item.origin === "app_owned") {
      tasks.set(item.subagentId, item);
      const target = environmentId && workerTarget(item, environmentId);
      if (
        target &&
        item.runId &&
        item.status !== "failed" &&
        item.status !== "cancelled" &&
        item.status !== "interrupted"
      ) {
        const key = JSON.stringify([requestId ?? item.runId, scopedThreadKey(target)]);
        const previous = dispatches.get(key);
        if (previous && !publicDispatchCopy(item.prompt)) {
          superseded.add(item.id);
        } else {
          if (previous) superseded.add(previous.id);
          dispatches.set(key, item);
        }
      }
      const request = item.runId && requests.get(item.runId);
      const copy = request && publicDispatchCopy(item.prompt);
      if (request && copy) {
        const publicText = normalizedCopy(copy.before + copy.after);
        if (publicText === request || (request.length >= 6 && publicText.includes(request)))
          echoed.add(item.id);
      }
      candidates.delete(item.runId);
    } else if (item.type === "notification") {
      if (item.runId && item.outcome === "completed" && item.source.kind === "delegated_task")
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

  return rows.flatMap((row): T[] => {
    const { item } = row;
    switch (item.type) {
      case "assistant_message": {
        if (item.streaming || !replies.has(item.id)) return [];
        const receipt = item.runId && completions.get(item.runId);
        if (!environmentId || !receipt || receipt.kind !== "delegated_task") return [row];
        if (
          item.text.trim() === quietChildReceipt &&
          !item.attachments?.length &&
          receipt.taskIds.length &&
          receipt.taskIds.every((id) => {
            const task = tasks.get(id);
            return task?.status === "completed" && task.childConversation === "active_exchange";
          })
        )
          return [];
        const targets = receipt.taskIds.flatMap((id) => {
          const task = tasks.get(id);
          const ref = task && workerTarget(task, environmentId);
          return ref ? [{ ref, title: task?.title ?? undefined }] : [];
        });
        if (!targets.length && receipt.childThreadId)
          targets.push({
            ref: { environmentId, threadId: receipt.childThreadId },
            title: undefined,
          });
        if (!targets.length) return [row];
        const body =
          item.text.trim() === quietChildReceipt
            ? locale === "zh-CN"
              ? "执行者已更新任务结果。"
              : "The worker has updated its result."
            : withoutWorkerPreviews(item.text);
        const attachedPreview = item.attachments?.some((file) => file.type === "image");
        const onlyPreview = !body.trim() && (body !== item.text || attachedPreview);
        const text = completionReply(
          onlyPreview ? (locale === "zh-CN" ? "预览图已生成。" : "The preview is ready.") : body,
          targets,
          environmentId,
          locale,
        );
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
      case "subagent":
        if (item.origin !== "app_owned" || superseded.has(item.id)) return [];
        return echoed.has(item.id) ? [{ ...row, item: { ...item, prompt: "" } }] : [row];
      case "dynamic_tool":
        return hasVisibleToolResult(item) ? [row] : [];
      case "notification":
        if (
          item.source.kind === "delegated_task" &&
          item.outcome === "completed" &&
          item.source.taskIds.length &&
          item.source.taskIds.every((id) => tasks.has(id))
        )
          return [];
        return item.outcome === "failed" || item.source.kind === "delegated_task" ? [row] : [];
      case "user_input_request":
        return [];
      case "approval_request":
        return item.status === "waiting" || item.status === "pending" || item.status === "running"
          ? [row]
          : [];
      case "user_message":
        return item.senderThreadId || item.linkedSender || item.idleCompaction ? [] : [row];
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
