import { expect, it } from "vite-plus/test";
import type { CoreTaskTimelineNode as Node } from "@t3tools/contracts";
import { causalSections } from "./causalSections";

function row(kind: Node["kind"], id: string, previewText: string, data: Partial<Node> = {}): Node {
  return {
    kind,
    nodeId: id,
    previewText,
    title: previewText,
    seq: 1,
    revisionNum: 1,
    cardId: "card",
    createdAt: "2026-12-15",
    threadId: "worker",
    runId: null,
    assignmentId: null,
    sourceNodeId: null,
    sourceCardId: null,
    parentNodeId: null,
    messageId: null,
    turnId: null,
    status: "completed",
    syncState: "synced",
    toolCount: 0,
    ...data,
  };
}

it("keeps separate rounds in a reused chat and attaches late results to their own dispatch", () => {
  const nodes = [
    row("user_request", "request", "核对速度"),
    row("dispatch", "a", "[[worker]] 复测延迟", { assignmentId: "a", runId: "one" }),
    row("dispatch", "b", "核对表格", { assignmentId: "b", runId: "two", status: "running" }),
    row("child_interim", "progress", "读入 20 行", { runId: "two" }),
    row("child_delivery", "report", "已完成。\n**结果**：P95 降至 42 ms。", { assignmentId: "a" }),
    row("child_interim", "copy", "已完成。\n结果：P95 降至 42 ms。", { runId: "one" }),
    row("dispatch", "c", "写报告", { parentNodeId: "report", threadId: "other" }),
  ];
  const sections = causalSections(nodes, false);
  expect(sections.map((s) => s.node.nodeId)).toEqual(["request", "a", "b", "c"]);
  expect(sections[1]).toMatchObject({
    progress: [],
    summary: "P95 降至 42 ms。",
    summaryKind: "result",
    parent: "request",
  });
  expect(sections[2]).toMatchObject({ summary: "读入 20 行", reuse: "a" });
  expect(sections[3]?.parent).toBe("a");
  expect(causalSections(nodes, true).map((s) => s.node.nodeId)).toEqual(["request", "a"]);
});

it("prefers unresolved questions to chatter, and meaningful progress to an empty receipt", () => {
  const dispatch = row("dispatch", "d", "Measure samples");
  const progress = row("child_interim", "p", "Saved [metrics.csv](/tmp/metrics.csv).", {
    parentNodeId: "d",
  });
  const question = row("question_gate", "q", "Use the new cutoff?", {
    parentNodeId: "d",
    status: "waiting",
  });
  const receipt = row("child_delivery", "r", "全部已完成。", { parentNodeId: "d" });
  const chatter = row("child_interim", "c", "Done!", { parentNodeId: "d" });
  expect(causalSections([dispatch, question, progress, chatter], false)[0]).toMatchObject({
    summary: "Use the new cutoff?",
    summaryKind: "question",
  });
  expect(causalSections([dispatch, progress, chatter, receipt], false)[0]?.summary).toBe(
    "Saved metrics.csv.",
  );
  const blocked = row("child_delivery", "failure", "已检查 220 行。因额度不足中断。", {
    parentNodeId: "d",
    status: "interrupted",
  });
  expect(causalSections([dispatch, progress, blocked], false)[0]?.summary).toBe("因额度不足中断。");
});

it("keeps discussion replies under their comment and preserves a detached historical delivery", () => {
  const nodes = [
    row("dispatch", "d", "Review", { assignmentId: "a" }),
    row("child_followup_comment", "comment", "Include samples", {
      assignmentId: "b",
      parentNodeId: "d",
    }),
    row("child_interim", "response", "Added 15 samples", { assignmentId: "b" }),
    row("child_delivery", "early", "Generated report.md", { assignmentId: "earlier" }),
  ];
  const sections = causalSections(nodes, false);
  expect(sections.map((s) => s.node.nodeId)).toEqual(["d", "comment", "early"]);
  expect(sections[1]).toMatchObject({ branch: false, summary: "Added 15 samples", parent: "d" });
  expect(sections[2]?.summary).toContain("report.md");
  expect(causalSections(nodes, true).map((s) => s.node.nodeId)).toEqual(["comment", "early"]);
});

it("places late comments directly under the triggering branch, even after parallel dispatches", () => {
  const nodes = [
    row("dispatch", "a", "First", { assignmentId: "a" }),
    row("dispatch", "b", "Second", { assignmentId: "b", threadId: "other" }),
    row("child_delivery", "a1", "Ready", { assignmentId: "a" }),
    row("child_followup_comment", "late", "Check again", { parentNodeId: "a1" }),
    row("child_followup_comment", "later", "Send the rows", { parentNodeId: "a1" }),
  ];
  expect(causalSections(nodes, false).map((s) => s.node.nodeId)).toEqual([
    "a",
    "late",
    "later",
    "b",
  ]);
});
