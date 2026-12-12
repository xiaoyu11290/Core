import { describe, expect, it } from "vite-plus/test";
import { NodeId, ThreadId, type OrchestrationV2Subagent } from "@t3tools/contracts";
import { delegatedCompletionWakeDetail } from "./delegatedCompletionWakeDetail.ts";
import { projectReportId } from "@t3tools/shared/coreProjectMemory";

const task = {
  id: NodeId.make("reply-1"),
  threadId: ThreadId.make("main"),
  childThreadId: ThreadId.make("worker"),
  projectTaskThreadId: ThreadId.make("card"),
  followupToAssignmentId: NodeId.make("assignment"),
  origin: "app_owned",
  createdBy: "user",
  stageTitle: "核对印刷稿",
  prompt: "请保留局部细节：" + "🧑🏽‍🔬中文".repeat(80) + "只改第三列。",
  result: "已修订第三列。" + "这里是完整核对过程。".repeat(130) + "尚待确认图例。",
  status: "completed",
  title: "更正账本",
} as OrchestrationV2Subagent;
const project = { enabled: true, rootThreadId: task.threadId };
describe("parent completion wake", () => {
  it("bounds successful direct discussion but preserves the exact child task pointer, action, and trailing decision", () => {
    const result = delegatedCompletionWakeDetail([task.id], [task], project);
    for (const x of [
      "card",
      "assignment",
      "worker",
      "task_status(taskId=reply-1)",
      "已修订第三列",
      "尚待确认图例",
      "只改第三列",
    ])
      expect(result).toContain(x);
    expect(Buffer.byteLength(result)).toBeLessThan(1400);
    expect(result).not.toContain("�");
    expect(result).not.toContain(task.result);
    expect(result).not.toContain(task.prompt);
    expect(task.result).toContain("这里是完整核对过程。".repeat(130));
  });
  it("does not shorten substantive delegated deliveries, errors or standalone non-project results", () => {
    const plain = { ...task, createdBy: "agent" as const, followupToAssignmentId: undefined };
    const regular = delegatedCompletionWakeDetail([task.id], [plain], project);
    expect(regular).toContain(task.result);
    expect(regular).toContain("revision=");
    const page = { ...plain, result: "已发布到任务对话的 snow-globe.html" };
    expect(delegatedCompletionWakeDetail([page.id], [page], project)).toContain(
      `html_render(${JSON.stringify({ taskId: projectReportId(page.id) })})`,
    );
    expect(regular).not.toContain("html_render(");
    const file = { ...plain, result: "已完成 [演示文稿](deck.pptx)" };
    const receipt = delegatedCompletionWakeDetail([task.id], [file], project);
    expect(receipt).toContain(file.result);
    expect(receipt).toContain("t3_project_memory");
    expect(receipt).not.toContain("revision=");
    expect(
      delegatedCompletionWakeDetail([task.id], [{ ...task, status: "failed" }], project),
    ).toContain(task.result);
    expect(delegatedCompletionWakeDetail([task.id], [task], undefined)).toContain(task.result);
  });
});
