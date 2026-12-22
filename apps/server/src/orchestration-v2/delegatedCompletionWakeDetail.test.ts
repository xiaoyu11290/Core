import { describe, expect, it } from "vite-plus/test";
import { NodeId, ThreadId, type OrchestrationV2Subagent } from "@t3tools/contracts";
import {
  delegatedCompletionWakeDetail,
  waitForProjectSiblings,
} from "./delegatedCompletionWakeDetail.ts";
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
    expect(regular).toContain("projectTaskThreadId=card");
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
    const verbose = {
      ...file,
      result: file.result + "\n" + "过程日志。".repeat(450) + "\n还缺题注。",
    };
    const wake = delegatedCompletionWakeDetail([task.id], [verbose], project);
    expect(wake).toContain("还缺题注");
    expect(wake).toContain("deck.pptx");
    expect(wake).toContain("entryId=" + projectReportId(file.id));
    expect(wake).not.toContain("revision=");
    expect(wake).not.toContain(verbose.result);
    expect(
      delegatedCompletionWakeDetail([task.id], [{ ...task, status: "failed" }], project),
    ).toContain(task.result);
    expect(delegatedCompletionWakeDetail([task.id], [task], undefined)).toContain(task.result);
  });
});

it("batches a running follow-up only with its own card and leaves direct discussions alone", () => {
  const completed = {
    ...task,
    createdBy: "agent" as const,
    projectTaskThreadId: ThreadId.make("project-task:v2:check"),
  };
  const running = {
    ...completed,
    status: "running" as const,
    id: NodeId.make("follow-up"),
    completionWake: "always" as const,
    completionDelivery: { state: "pending" as const, observedByRunId: null },
  };
  const ids = [completed.id];
  expect(waitForProjectSiblings(ids, [completed, running])).toBe(true);
  expect(
    waitForProjectSiblings(ids, [
      completed,
      { ...running, projectTaskThreadId: ThreadId.make("project-task:v2:other") },
    ]),
  ).toBe(false);
  expect(waitForProjectSiblings(ids, [completed, { ...running, status: "idle" }])).toBe(false);
  expect(
    waitForProjectSiblings(ids, [{ ...completed, childConversation: "direct" }, running]),
  ).toBe(false);
  expect(
    waitForProjectSiblings(ids, [{ ...completed, result: "[[core:acknowledged]]" }, running]),
  ).toBe(false);
});

it("binds the main response to receipt order, including reused workers and missing results", () => {
  const first = {
    ...task,
    createdBy: "agent" as const,
    followupToAssignmentId: undefined,
    status: "interrupted" as const,
    projectTaskTitle: "核对备份",
    result: "Child task ended with status interrupted.",
    progress: "已核对 45 份文件。",
  };
  const second = {
    ...first,
    id: NodeId.make("other"),
    status: "completed" as const,
    projectTaskThreadId: ThreadId.make("other"),
    projectTaskTitle: "审阅指南",
    result: "已修订附录。",
  };
  const wake = delegatedCompletionWakeDetail([first.id, second.id], [second, first], project);
  expect(wake).toMatch(/核对备份.*#core-worker-1.*#core-task-1.*已中断.*已核对 45 份文件.*确认/u);
  expect(wake).toMatch(/审阅指南.*#core-worker-2.*#core-task-2/u);
  expect(wake).toContain("已修订附录");
  expect(delegatedCompletionWakeDetail([first.id], [first], undefined)).not.toContain("#core-");
});
it.each([
  ["failed", "网络超时", "尚未通过验收"],
  ["cancelled", null, "已取消"],
  ["waiting", "请选择输出格式", "正在等待确认"],
  ["completed", null, "未收到最终结论"],
] as const)("explains %s without claiming acceptance", (status, result, expected) => {
  const delivery = {
    ...task,
    createdBy: "agent" as const,
    followupToAssignmentId: undefined,
    status,
    result,
  };
  const card = ThreadId.make("project-task:v2:check");
  const sibling = {
    ...task,
    projectTaskThreadId: card,
    createdBy: "agent" as const,
    status: "running" as const,
    completionWake: "always" as const,
    id: NodeId.make("running"),
  };
  expect(
    waitForProjectSiblings([task.id], [{ ...delivery, projectTaskThreadId: card }, sibling]),
  ).toBe(false);
  const text = delegatedCompletionWakeDetail([task.id], [delivery], project);
  expect(text).toContain(expected);
  expect(text).not.toContain("执行者已更新任务结果");
  if (result) expect(text).toContain(result);
});

it("keeps verification, paths and limitations when a delivery exceeds the inline budget", () => {
  const delivery = {
    ...task,
    createdBy: "agent" as const,
    followupToAssignmentId: undefined,
    result: [
      "48 份文件已核验。",
      "日常日志".repeat(2000),
      "清单 /tmp/backup/sha256.txt",
      "复验 sha256sum -c sha256.txt",
      "尚未确认源端清理。",
    ].join("\n"),
  };
  const text = delegatedCompletionWakeDetail([delivery.id], [delivery], project);
  expect(text).toContain("t3_project_memory");
  expect(text).toContain("48 份文件");
  expect(text).toContain("/tmp/backup/sha256.txt");
  expect(text).toContain("sha256sum -c");
  expect(text).toContain("尚未确认源端清理");
  expect(text).not.toContain("revision=");
  expect(Buffer.byteLength(text)).toBeLessThan(16000);
});
