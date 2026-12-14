import { EnvironmentId, NodeId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { taskBodyText, taskNodeTitle } from "@t3tools/shared/coreTaskText";
import { expect, it } from "vite-plus/test";
import { dispatchSummary, projectBriefItems, publicDispatchCopy } from "./coreProjectTimeline";

it("summarizes dispatch goals without exposing templates or losing distinct follow-ups", () => {
  expect(publicDispatchCopy("派单说明：请 [[gemini-4-hydrogen]] 调研矩阵论。")).toEqual({
    before: "请 ",
    after: " 调研矩阵论。",
  });
  expect(
    dispatchSummary(
      "派单说明：请 [[gemini-4-hydrogen]] 调研**矩阵论**课程考试范围。\n保留全部细节",
      "执行者",
    ),
  ).toBe("调研矩阵论课程考试范围。");
  expect(
    dispatchSummary(
      "由 调研前沿思路 直接把你提出的两套方案落成代码并跑完实测：**方案 A** 与 __方案 C__。用户已批准直接全部执行，无需再询问确认。",
      "调研前沿思路",
    ),
  ).toBe("两套方案落成代码并跑完实测：方案 A 与 方案 C。");
  expect(
    dispatchSummary(
      "请 [[any-agent]] 核对 `矩阵` 与 [报告](https://example.com)。请务必逐项确认。",
      "通用线程",
    ),
  ).toBe("核对 矩阵 与 报告。");
  expect(dispatchSummary("继续收尾方案 A，".repeat(30), "通用线程").length).toBeLessThanOrEqual(56);
  expect(dispatchSummary("修复楼宇。", "西电校园")).toBe("修复楼宇。");
  expect(dispatchSummary("复核移动端。", "西电校园")).toBe("复核移动端。");
  expect(dispatchSummary("由 [[model-v2]] 核对 API 路径。", "通用线程")).toBe("核对 API 路径。");
  expect(
    dispatchSummary("Dispatch: Ask [[reviewer]] to compare to baseline.", "Thread review"),
  ).toBe("compare to baseline.");
  expect(dispatchSummary("实现".repeat(50), "修复楼宇遮挡", true)).toBe("修复楼宇遮挡");
});

it("keeps the point of a decision and hides markup, link destinations and clipped paths", () => {
  expect(
    taskNodeTitle(
      "**主对话决策**\n**今天提交。** [赛程原文](/Users/example/files/2026/notes.md)",
      "主对话决策",
    ),
  ).toBe("今天提交。");
  expect(
    taskNodeTitle(
      "主对话决策：**核查[官方更新](https://example.org/updates/(v2))的截止日期。**",
      "",
    ),
  ).toBe("核查官方更新的截止日期。");
  expect(
    taskBodyText(
      "记录在 [复核文档](/Users/me/Notes/This path has spaces/file.md) 和 [赛程原文](https://example.org/a",
    ),
  ).toBe("记录在 复核文档 和 赛程原文");
  expect(taskBodyText("完整版本见 /Users/me/papers/project/summary.md。")).toBe(
    "完整版本见 summary.md。",
  );
  expect(
    taskBodyText(
      "[Assistant quote](t3-citation://v1/a/b/c?text=quote&start=0&end=5&prefix=&suffix=&comment=Please+check+this)",
    ),
  ).toBe("Please check this");
  expect(
    taskNodeTitle(
      "Act as a reviewer.\nTask: **Check the [schedule](https://example.org/)**. Then verify links.",
      "worker",
    ),
  ).toBe("Check the schedule.");
});

it("suppresses quietChildReceipt bubbles for direct child discussions and user comments", () => {
  const envId = EnvironmentId.make("env-1");
  const runId = RunId.make("run-1");
  const subagentId = NodeId.make("sub-1");
  const childThreadId = ThreadId.make("child-1");
  const rows = [
    {
      item: {
        id: TurnItemId.make("item-sub"),
        type: "subagent" as const,
        runId,
        subagentId,
        origin: "app_owned" as const,
        status: "completed" as const,
        childConversation: "direct" as const,
        childThreadId,
        driver: "gemini" as const,
        providerInstanceId: "gemini-1" as never,
        prompt: "",
        result: "Worker reply",
        title: "NRAD 论文协作",
        createdAt: null,
        updatedAt: null,
      },
    },
    {
      item: {
        id: TurnItemId.make("item-notif"),
        type: "notification" as const,
        runId,
        outcome: "completed" as const,
        source: { kind: "delegated_task" as const, taskIds: [subagentId], childThreadId },
        createdAt: null,
        updatedAt: null,
      },
    },
    {
      item: {
        id: TurnItemId.make("item-reply"),
        type: "assistant_message" as const,
        runId,
        text: quietChildReceipt,
        streaming: false,
        phase: "final_answer" as const,
        createdAt: null,
        updatedAt: null,
      },
    },
  ] as unknown as Parameters<typeof projectBriefItems>[0];

  const visible = projectBriefItems(rows, null, envId, "zh-CN");
  expect(visible.some((row) => row.item.type === "assistant_message")).toBe(false);
  const direct = projectBriefItems(rows, null, envId, "zh-CN", undefined, new Set([subagentId]));
  expect(direct.some((row) => row.item.type === "subagent")).toBe(false);
  expect(visible.some((row) => row.item.type === "subagent")).toBe(true);

  const local = { environmentId: envId, threadId: childThreadId };
  const remote = { environmentId: EnvironmentId.make("other"), threadId: childThreadId };
  const report = {
    source: { kind: "delegated_task" as const, taskIds: [subagentId], childThreadId },
    targets: [
      { ref: local, title: "Review" },
      { ref: remote, title: "Remote" },
    ],
  };
  const untitled = rows.map(({ item }) => ({
    item:
      item.type === "subagent"
        ? { ...item, title: null }
        : item.type === "assistant_message"
          ? { ...item, text: "Summary" }
          : item,
  }));
  const reply = projectBriefItems(untitled, null, envId, "en", new Map([[runId, report]])).at(
    -1,
  )?.item;
  expect(reply?.type).toBe("assistant_message");
  if (reply?.type === "assistant_message") {
    expect(reply.text.match(/Review/g)).toHaveLength(1);
    expect(reply.text.match(/Remote/g)).toHaveLength(1);
  }
});
