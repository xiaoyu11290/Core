import type { CoreTaskTimelineNode as Node } from "@t3tools/contracts";
import { isTaskReceipt, taskBodyText } from "@t3tools/shared/coreTaskText";

export type CausalSection = {
  node: Node;
  parent: string | null;
  reuse: string | null;
  branch: boolean;
  delivery: Node | undefined;
  progress: Node[];
  summary: string;
  summaryKind: "result" | "progress" | "question";
};

function excerpt(node: Node) {
  if (isTaskReceipt(node.previewText)) return "";
  const sentences = taskBodyText(node.previewText)
    .replace(/^Requested model [^\n]+\n+/iu, "")
    .replace(/Last assistant message before the run failed:/gu, "")
    .split(/\n+|(?<=[。！？])|(?<=[.!?])\s+/u)
    .map((s) =>
      s.replace(/^(?:•\s*|(?:结论|结果|交付|摘要|进展|result|summary)\s*[:：]\s*)/iu, "").trim(),
    )
    .filter(
      (s) =>
        s &&
        !/^(?:(?:本次任务|任务|工作|所有任务)?(?:已|已经|现已)?(?:全部|均|都)?(?:已|顺利|成功)?完成(?:了)?|已更新任务结果|执行者已更新任务结果|done|(?:all (?:tasks )?)?(?:completed|finished)(?: successfully)?|the worker has updated its result)[。！.!]?$/iu.test(
          s,
        ),
    );
  const sentence =
    sentences.find((s) =>
      /失败|中断|超时|未通过|阻塞|不足|无法|原因|failed|blocked|timeout|interrupted/iu.test(s),
    ) ??
    sentences.find((s) =>
      /从.+(?:到|至)|from .+ to |降低|提高|提升|减少|增加|下降|改善/iu.test(s),
    ) ??
    sentences.find((s) =>
      /\d|[.][a-z]{2,6}\b|生成|保存|结论|验证|通过|saved|generated/iu.test(s),
    ) ??
    sentences[0] ??
    "";
  const chars = Array.from(sentence);
  return chars.length > 132 ? chars.slice(0, 131).join("") + "…" : sentence;
}

function isProcess(n: Node) {
  return n.kind === "child_delivery" || n.kind === "child_interim" || n.kind === "question_gate";
}
function runKey(n: Node) {
  return n.threadId && n.runId ? JSON.stringify([n.threadId, n.runId]) : null;
}

export function causalSections(nodes: readonly Node[], focus: boolean): CausalSection[] {
  const owners = new Map<string, Node>();
  const assignments = new Map<string, Node>();
  const runs = new Map<string, Node>();
  const groups = new Map<Node, Node[]>();
  for (const n of nodes) {
    if (isProcess(n)) continue;
    owners.set(n.nodeId, n);
    if (n.kind !== "dispatch" && n.kind !== "child_followup_comment") continue;
    groups.set(n, []);
    if (n.assignmentId) assignments.set(n.assignmentId, n);
    const key = runKey(n);
    if (key) runs.set(key, n);
  }
  for (const n of nodes) {
    if (!isProcess(n)) continue;
    const parent = n.parentNodeId && owners.get(n.parentNodeId);
    const key = runKey(n);
    // A reused thread can have many rounds. Only an assignment, direct parent or exact run joins them.
    const owner =
      (n.assignmentId && assignments.get(n.assignmentId)) ||
      (parent && groups.has(parent) && (!n.assignmentId || !parent.assignmentId) && parent) ||
      (key && (!n.assignmentId || !runs.get(key)?.assignmentId) && runs.get(key)) ||
      n;
    if (owner === n) {
      groups.set(n, []);
      if (n.assignmentId) assignments.set(n.assignmentId, n);
      if (key) runs.set(key, n);
    }
    owners.set(n.nodeId, owner);
    groups.get(owner)!.push(n);
  }

  const sections: CausalSection[] = [];
  const lastThread = new Map<string, string>();
  let trunk: string | null = null;
  for (const node of nodes) {
    if (owners.get(node.nodeId) !== node) continue;
    const entries = groups.get(node) ?? [];
    const branch = node.kind === "dispatch" || isProcess(node);
    const comment = node.kind === "child_followup_comment";
    const delivery = entries.findLast((n) => n.kind === "child_delivery");
    if (focus && branch && !delivery) continue;
    const seen = new Set([taskBodyText(delivery?.previewText ?? "")]);
    const progress = entries.filter((n) => {
      if (n.kind === "child_delivery" || isTaskReceipt(n.previewText)) return false;
      const text = taskBodyText(n.previewText);
      if (seen.has(text)) return false;
      seen.add(text);
      return true;
    });
    const question = progress.findLast(
      (n) => n.kind === "question_gate" && n.status !== "completed" && n.status !== "cancelled",
    );
    const result = delivery && excerpt(delivery);
    const latest = question ?? progress.findLast((n) => excerpt(n));
    const summary = result || (latest && excerpt(latest)) || "";
    const parent = node.parentNodeId
      ? (owners.get(node.parentNodeId)?.nodeId ?? node.parentNodeId)
      : null;
    const previous = node.threadId && lastThread.get(node.threadId);
    const reuse =
      node.sourceNodeId ??
      (node.sourceCardId
        ? "source/" + node.sourceCardId
        : previous || (node.reusedWindow ? "window/" + node.nodeId : null));
    if (branch && node.threadId) lastThread.set(node.threadId, node.nodeId);
    sections.push({
      node,
      branch,
      delivery,
      progress,
      summary,
      summaryKind: result ? "result" : question ? "question" : "progress",
      parent: parent ?? (branch ? trunk : comment ? previous || null : null),
      reuse: branch ? reuse : null,
    });
    if (!branch && !comment && node.kind !== "task_lifecycle") trunk = node.nodeId;
  }
  const comments = new Map<string, CausalSection[]>();
  const branches = new Set(sections.filter((s) => s.branch).map((s) => s.node.nodeId));
  for (const section of sections) {
    if (
      section.node.kind !== "child_followup_comment" ||
      !section.parent ||
      !branches.has(section.parent)
    )
      continue;
    const list = comments.get(section.parent) ?? [];
    list.push(section);
    comments.set(section.parent, list);
  }
  return sections.flatMap((section) =>
    section.node.kind === "child_followup_comment" && section.parent && comments.has(section.parent)
      ? []
      : [section, ...(comments.get(section.node.nodeId) ?? [])],
  );
}
