import { describe, expect, it } from "vite-plus/test";
import {
  MessageId,
  RunId,
  TurnItemId,
  NodeId,
  ThreadId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { isQuotedProjectDiscussion, projectMemoryEntries } from "@t3tools/shared/coreProjectMemory";
import * as DateTime from "effect/DateTime";
import { delegatedCompletionWakeDetail } from "./delegatedCompletionWakeDetail.ts";

const task = {
  id: NodeId.make("reply-1"),
  threadId: ThreadId.make("main"),
  childThreadId: ThreadId.make("worker"),
  projectTaskThreadId: ThreadId.make("card"),
  updatedAt: DateTime.makeUnsafe(5),
  quote: {
    messageId: MessageId.make("m"),
    itemId: TurnItemId.make("i"),
    runId: RunId.make("r"),
    delegatedTaskId: NodeId.make("assignment"),
    snippet: "批注",
  },
  origin: "app_owned",
  createdBy: "user",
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
  it("does not hide unquoted deliveries or events on another project, even when the original actor was a user", () => {
    const ordinary = { ...task, id: NodeId.make("ordinary"), quote: undefined };
    expect(isQuotedProjectDiscussion(ordinary, project.rootThreadId)).toBe(false);
    expect(isQuotedProjectDiscussion(task, ThreadId.make("other-project-root"))).toBe(false);
    expect(
      isQuotedProjectDiscussion({ ...task, projectTaskThreadId: undefined }, project.rootThreadId),
    ).toBe(false);
    const entries = projectMemoryEntries(project, [task, ordinary]);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.text).toBe(ordinary.result);
    expect(delegatedCompletionWakeDetail([ordinary.id], [ordinary], project)).toContain(
      ordinary.result,
    );
  });
  it("does not shorten substantive delegated deliveries, errors or standalone non-project results", () => {
    const plain = { ...task, createdBy: "agent" as const, quote: undefined };
    const regular = delegatedCompletionWakeDetail([task.id], [plain], project);
    expect(regular).toContain(task.result);
    expect(regular).toContain("revision=");
    expect(
      delegatedCompletionWakeDetail([task.id], [{ ...task, status: "failed" }], project),
    ).toContain(task.result);
    expect(delegatedCompletionWakeDetail([task.id], [task], undefined)).toContain(task.result);
  });
});
