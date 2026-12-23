import {
  coreTaskCardId,
  type ScopedThreadRef,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import {
  codexFileCitationMarkdown,
  resolveCodexFileCitationLink,
} from "@t3tools/shared/codexFileCitations";
import {
  isTaskReceipt,
  projectReceiptSummary,
  projectResultHighlights,
} from "@t3tools/shared/coreTaskText";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { parseMarkdownFileLink } from "@t3tools/shared/markdownLinks";
import { formatThreadLink, parseThreadLinkHref, threadLinkRefs } from "@t3tools/shared/threadLinks";
import { unified } from "unified";
import remarkParse from "remark-parse";
import type { Nodes } from "mdast";
import { projectTaskHref, readProjectTaskHref } from "./projectTaskHref.ts";

const markdown = unified().use(remarkParse);

type Evidence = Pick<
  OrchestrationV2Subagent,
  | "childThreadId"
  | "remoteChild"
  | "status"
  | "title"
  | "progress"
  | "result"
  | "projectTaskTitle"
  | "projectTaskThreadId"
>;
type LinkSpan = { start: number; end: number; url: string };

const linkCache = new WeakMap<object, { text: string; spans: LinkSpan[] }>();
function links(text: string, source?: object) {
  const spans: LinkSpan[] = [];
  if (!text.includes("](")) return spans;
  const cached = source && linkCache.get(source);
  if (cached?.text === text) return cached.spans;
  const visit = (node: Nodes) => {
    if (
      node.type === "link" &&
      node.position?.start.offset !== undefined &&
      node.position.end.offset !== undefined
    ) {
      spans.push({
        start: node.position.start.offset,
        end: node.position.end.offset,
        url: node.url,
      });
    } else if ("children" in node) node.children.forEach(visit);
  };
  visit(markdown.parse(text));
  if (source) linkCache.set(source, { text, spans });
  return spans;
}

export function linkedTaskIds(text: string, root: ScopedThreadRef) {
  const ids = new Set<string>();
  if (text.includes("?projectTask="))
    for (const { url } of links(text)) {
      const task = readProjectTaskHref(url);
      if (
        task &&
        task.root.environmentId === root.environmentId &&
        task.root.threadId === root.threadId
      )
        ids.add(task.id);
    }
  return ids;
}

export function projectTaskMarkdown(
  root: ScopedThreadRef,
  id: string,
  taskTitle: string | null | undefined,
  zh: boolean,
) {
  const title =
    taskTitle?.replace(/[[\]\\<>\r\n]/gu, " ").trim() || (zh ? "本次任务" : "this task");
  return `[${title}](${projectTaskHref(root, id)})`;
}

function references(task: Evidence, root: ScopedThreadRef, zh: boolean) {
  const ref = task.childThreadId
    ? { environmentId: root.environmentId, threadId: task.childThreadId }
    : task.remoteChild;
  const worker = ref
    ? formatThreadLink(ref, task.title || (zh ? "执行对话" : "Execution chat"))
    : zh
      ? "执行者"
      : "The worker";
  const card = task.projectTaskThreadId
    ? projectTaskMarkdown(root, coreTaskCardId(task.projectTaskThreadId), task.projectTaskTitle, zh)
    : undefined;
  return { worker, card };
}

function receiptFiles(task: Evidence) {
  const result = task.result?.trim();
  if (!result || task.status !== "completed" || task.remoteChild || isTaskReceipt(result))
    return [];
  const files = new Set<string>();
  for (const { url } of links(result.slice(0, 4096), task)) {
    if (readProjectTaskHref(url)) continue;
    const target = parseMarkdownFileLink(url);
    if (!target || /[\r\n]/u.test(target.path)) continue;
    const file = resolveCodexFileCitationLink({ path: target.path });
    if (file) files.add(codexFileCitationMarkdown(file));
    if (files.size === 3) break;
  }
  return [...files];
}

export function projectReply(
  text: string,
  root: ScopedThreadRef,
  evidence: ReadonlyArray<Evidence | undefined>,
  zh: boolean,
  options?: {
    dispatch?: boolean;
    source?: object;
    partial?: boolean;
  },
) {
  let cursor = 0,
    body = "",
    prose = "";
  const refs = evidence.map((task) => task && references(task, root, zh));
  const linkedCards = new Set<string>();
  const allowedCards = new Set(
    evidence.flatMap((task) =>
      task?.projectTaskThreadId ? [coreTaskCardId(task.projectTaskThreadId)] : [],
    ),
  );
  for (const span of links(text, options?.source)) {
    const match = /^#core-(worker|task)-([1-9]\d*)$/u.exec(span.url);
    const ref = match && refs[Number(match[2]) - 1];
    const before = text.slice(cursor, span.start);
    prose += before;
    body += before;
    if (match) {
      const cardId = evidence[Number(match[2]) - 1]?.projectTaskThreadId;
      if (match[1] === "task" && cardId) linkedCards.add(coreTaskCardId(cardId));
      body +=
        (match[1] === "worker" ? ref?.worker : ref?.card) ?? (zh ? "本次分工" : "this assignment");
    } else {
      const card = readProjectTaskHref(span.url);
      if (card) linkedCards.add(card.id);
      if (!card && !parseThreadLinkHref(span.url)) prose += text.slice(span.start, span.end);
      if (
        card &&
        allowedCards.size &&
        (card.root.environmentId !== root.environmentId ||
          card.root.threadId !== root.threadId ||
          !allowedCards.has(card.id))
      ) {
        body += (refs.length === 1 && refs[0]?.card) || (zh ? "本次分工" : "this assignment");
      } else body += text.slice(span.start, span.end);
    }
    cursor = span.end;
  }
  body += text.slice(cursor);
  if (options?.partial) return body;
  prose = (prose + text.slice(cursor)).replaceAll(quietChildReceipt, "").replace(/[\p{P}\s]/gu, "");
  const hollow =
    !prose ||
    /^(?:执行者已更新任务结果|已更新任务结果|已完成|已中断|已取消|失败|已失败|等待确认|详情见?|详见|请查看|结果见|theworkerhasupdateditsresult|detailsin|done|interrupted|cancelled|failed)(?:详情见|详见|detailsin)?$/iu.test(
      prose,
    );
  if (options?.dispatch) {
    if (hollow) return "";
    const linked = threadLinkRefs(body, root.environmentId);
    const extra = new Set<string>();
    const owners = new Set<string>();
    for (const [i, task] of evidence.entries()) {
      const card = refs[i]?.card;
      if (!task || !card || !task.projectTaskThreadId) continue;
      const named = linked.some(
        (ref) =>
          ref.environmentId === (task.remoteChild?.environmentId ?? root.environmentId) &&
          ref.threadId === (task.childThreadId ?? task.remoteChild?.threadId),
      );
      const hasCard = linkedCards.has(coreTaskCardId(task.projectTaskThreadId));
      if (named && !hasCard) extra.add(card);
      if (!named && hasCard && (task.childThreadId || task.remoteChild))
        owners.add(refs[i]!.worker);
    }
    if (owners.size)
      body += zh
        ? " 由 " + [...owners].join("、") + " 负责。"
        : " Assigned to " + [...owners].join(", ") + ".";
    return extra.size
      ? body.trimEnd() +
          (zh ? " 详情见 " : " Details in ") +
          [...extra].join(zh ? "、" : ", ") +
          (zh ? "。" : ".")
      : body;
  }
  const missingState = evidence.some((task) => {
    switch (task?.status) {
      case "interrupted":
      case "cancelled":
        return !/中断|取消|暂停|停止|已停|终止|interrupt|cancel|stop|paus/iu.test(prose);
      case "waiting":
        return !/等待|待确认|需要|wait|pending|need/iu.test(prose);
      case "failed":
        return !/失败|报错|超时|未能|无法|受阻|fail|error|timed?out|blocked/iu.test(prose);
      default:
        return false;
    }
  });
  if (!hollow && !missingState) return body.trim();
  const first = evidence[0];
  const sharedCard = refs[0]?.card;
  if (
    hollow &&
    sharedCard &&
    first &&
    evidence.length > 1 &&
    evidence.every(
      (item) =>
        item?.status === "completed" && item.projectTaskThreadId === first.projectTaskThreadId,
    )
  ) {
    const results = evidence.map((task) => projectResultHighlights(task?.result, zh));
    if (results.every(({ outcome, pending }) => outcome || pending)) {
      const pending = new Set(results.map(({ pending }) => pending).filter(Boolean));
      const lead = zh
        ? `${sharedCard} 的 ${results.length} 项分工已返回。`
        : `${results.length} results are in for ${sharedCard}.`;
      const outcomes = [...new Set(results.map(({ outcome }) => outcome).filter(Boolean))];
      return [lead, ...outcomes.slice(0, 2), ...pending].join(zh ? "" : " ");
    }
  }
  const retained =
    !hollow &&
    (body.includes("\n") || !/^(?:完成|已完成|成功|done|completed|success)/iu.test(prose))
      ? body.trim()
      : "";
  const cards = new Set<string>();
  const workers = new Set<string>();
  const summary = evidence
    .flatMap((task, i) => {
      const ref = refs[i];
      if (!task || !ref) return [];
      const card =
        ref.card && !cards.has(ref.card) && !retained.includes(ref.card) ? ref.card : undefined;
      if (card) cards.add(card);
      const worker =
        workers.has(ref.worker) || retained.includes(ref.worker)
          ? zh
            ? "同一执行者"
            : "The same worker"
          : ref.worker;
      workers.add(ref.worker);
      const summary = projectReceiptSummary(task, worker, card, zh);
      if (!hollow || evidence.length > 1) return [summary];
      return [[summary, ...receiptFiles(task)].join(" ")];
    })
    .join("\n\n");
  return (
    [retained, summary].filter(Boolean).join("\n\n") ||
    (zh
      ? "未收到这次分工的有效回报，请核对执行记录后再继续。"
      : "No usable report was received. Check the execution record before continuing.")
  );
}
