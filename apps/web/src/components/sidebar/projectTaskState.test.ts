import { RunId, RuntimeRequestId, type OrchestrationV2RunStatus } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import { projectTaskState } from "./projectTaskState";

const later = "2026-01-03T00:00:00.000Z";
const earlier = "2026-01-01T00:00:00.000Z";
function withRun(status: OrchestrationV2RunStatus) {
  return makeThreadFixture({
    latestRun: {
      runId: RunId.make("run-1"),
      status,
      requestedAt: earlier,
      startedAt: earlier,
      completedAt: status === "running" ? null : later,
      assistantMessageId: null,
    },
  });
}
describe("project task status", () => {
  it("keeps an unhandled failure visible until it is put to rest", () => {
    const task = withRun("failed");
    expect(projectTaskState(task)).toMatchObject({
      group: "user",
      label: "失败",
      canChangeRest: true,
    });
    expect(
      projectTaskState({ ...task, settledOverride: "settled", settledAt: later }),
    ).toMatchObject({ group: "sleeping", label: "失败", resting: true });
  });
  it("preserves the result when resting and honors an explicit wake or opt-out", () => {
    const task = withRun("completed");
    expect(projectTaskState(task)).toMatchObject({
      group: "idle",
      label: "已完成",
      resting: false,
    });
    for (const override of [
      { settledOverride: "active" as const },
      { unsettledAt: later },
      { autoSettleDisabledAt: earlier },
    ])
      expect(projectTaskState({ ...task, ...override }).resting).toBe(false);
  });
  it("distinguishes human actions from autonomous work and prevents shelving an open request", () => {
    const task = withRun("running");
    const cases = [
      [{ hasPendingApprovals: true }, "等待批准"],
      [{ pendingSubagentRequest: "approval" as const }, "等待批准"],
      [{ hasPendingUserInput: true }, "等你答复"],
      [{ pendingSubagentRequest: "user_input" as const }, "等你答复"],
      [{ pendingGuestMessageCount: 1 }, "有待处理的访客消息"],
      [
        {
          source: {
            ...task.source,
            pendingRuntimeRequest: {
              id: RuntimeRequestId.make("auth"),
              kind: "auth_refresh" as const,
              createdAt: DateTime.makeUnsafe(earlier),
            },
          },
        },
        "等待重新认证",
      ],
    ] as const;
    for (const [fields, label] of cases)
      expect(projectTaskState({ ...task, ...fields })).toMatchObject({
        group: label === "等待批准" ? "approval" : "user",
        label,
        resting: false,
        canChangeRest: false,
      });
    expect(projectTaskState({ ...task, blockedOnThreadWait: true })).toMatchObject({
      group: "working",
      label: "等待子任务",
      canChangeRest: false,
    });
    const plan = { interactionMode: "plan" as const, hasActionableProposedPlan: true };
    expect(projectTaskState({ ...task, ...plan }).group).toBe("working");
    expect(projectTaskState({ ...withRun("completed"), ...plan })).toMatchObject({
      group: "approval",
      label: "等待确认计划",
      canChangeRest: false,
    });
  });
  it("keeps archived tasks closed even if their last run was active", () => {
    expect(projectTaskState({ ...withRun("running"), archivedAt: later })).toMatchObject({
      group: "archived",
      working: false,
      canChangeRest: false,
    });
  });
  it("classifies new, queued, running, waiting and stopped tasks", () => {
    expect(projectTaskState(makeThreadFixture())).toMatchObject({
      group: "idle",
      label: "待开始",
    });
    for (const phase of ["preparing", "starting", "queued", "running", "waiting"] as const)
      expect(projectTaskState(withRun(phase))).toMatchObject({
        group: "working",
        canChangeRest: false,
      });
    for (const phase of ["interrupted", "cancelled", "rolled_back"] as const)
      expect(projectTaskState(withRun(phase)).group).toBe("idle");
  });
});
