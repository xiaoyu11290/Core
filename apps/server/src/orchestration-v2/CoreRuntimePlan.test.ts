import { describe, expect, it } from "vite-plus/test";
import type { RuntimeSnapshot, RuntimeStep } from "./CoreRuntimePlan.ts";
import {
  createRuntimePlan,
  dependencyWaves,
  isolatedTaskBrief,
  readyRuntimeTasks,
  runtimeIntegrationReadiness,
  runtimeReviewGateReady,
  timedOutRuntimeTasks,
} from "./CoreRuntimePlan.ts";

const steps = [
  {
    id: "research",
    title: "Research",
    goal: "collect evidence",
    deliverable: "evidence",
    acceptance: "sources recorded",
    dependsOn: [],
    model: null,
    review: false,
  },
  {
    id: "implement",
    title: "Implement",
    goal: "apply the fix",
    deliverable: "patch",
    acceptance: "focused test passes",
    dependsOn: ["research"],
    model: null,
    review: true,
  },
] as unknown as readonly RuntimeStep[];

describe("CoreRuntimePlan", () => {
  it("builds dependency waves and a bounded shared brief", () => {
    expect(dependencyWaves(steps)).toEqual([["research"], ["implement"]]);
    const plan = createRuntimePlan({ request: "ship the fix", steps, maxParallel: 2 });
    expect(plan.sharedBrief).toContain("执行者只完成分配的任务");
    expect(plan.reviewerGate).toBe(true);
  });

  it("only releases tasks whose dependencies and retry window are ready", () => {
    const plan = createRuntimePlan({ request: "ship the fix", steps, maxParallel: 2 });
    const snapshot: RuntimeSnapshot = {
      status: "running",
      totalCostUnits: 0,
      tasks: [
        {
          id: "research",
          status: "completed",
          attempts: 1,
          startedAt: 0,
          finishedAt: 10,
          retryAfter: null,
          costUnits: 1,
          result: "done",
          error: null,
        },
        {
          id: "implement",
          status: "pending",
          attempts: 0,
          startedAt: null,
          finishedAt: null,
          retryAfter: 50,
          costUnits: 0,
          result: null,
          error: null,
        },
      ],
    };
    expect(readyRuntimeTasks(plan, steps, snapshot, 49)).toEqual([]);
    expect(readyRuntimeTasks(plan, steps, snapshot, 50)).toEqual(["implement"]);
    expect(
      readyRuntimeTasks(
        plan,
        steps,
        { ...snapshot, tasks: snapshot.tasks.map((task) => ({ ...task, attempts: 2 })) },
        50,
      ),
    ).toEqual([]);
  });

  it("rejects unsafe runtime budgets and retry parameters", () => {
    for (const field of [
      { timeoutMs: 0 },
      { timeoutMs: Number.NaN },
      { maxAttempts: 0 },
      { maxAttempts: 4 },
      { retryBackoffMs: -1 },
      { maxCostUnits: -1 },
      { maxCostUnits: Number.POSITIVE_INFINITY },
    ]) {
      expect(() =>
        createRuntimePlan({ request: "ship the fix", steps, maxParallel: 2, ...field }),
      ).toThrow();
    }
  });

  it("isolates upstream context and identifies timed-out work", () => {
    const plan = createRuntimePlan({
      request: "ship the fix",
      steps,
      maxParallel: 2,
      timeoutMs: 100,
    });
    const running: RuntimeSnapshot = {
      status: "running",
      totalCostUnits: 0,
      tasks: [
        {
          id: "research",
          status: "running",
          attempts: 1,
          startedAt: 0,
          finishedAt: null,
          retryAfter: null,
          costUnits: 0,
          result: null,
          error: null,
        },
      ],
    };
    expect(timedOutRuntimeTasks(plan, running, 100)).toEqual(["research"]);
    expect(
      isolatedTaskBrief(plan, steps[1]!, steps, new Map([["research", "evidence"]])),
    ).toContain("前置任务回报");
  });

  it("requires a frozen route before releasing work and reports integration gates", () => {
    expect(() =>
      createRuntimePlan({
        request: "ship the fix",
        steps,
        maxParallel: 2,
        route: { contractFrozen: false, role: "implementation" },
      }),
    ).toThrow("Contract Freeze");
    const plan = createRuntimePlan({
      request: "ship the fix",
      steps,
      maxParallel: 2,
      route: {
        contractVersion: 2,
        contractFrozen: true,
        integrationReadiness: { status: "pending", required: true },
        reviewGate: { status: "pending", required: true },
        proposalApproval: { status: "pending", required: true },
        responsibility: { scope: ["implementation"] },
        worktreePolicy: "isolated",
        worktreeReason: "conflicting_code_changes",
      },
    });
    expect(
      readyRuntimeTasks(plan, steps, { status: "running", totalCostUnits: 0, tasks: [] }, 0),
    ).toEqual([]);
    expect(
      runtimeReviewGateReady(plan, steps, {
        status: "running",
        totalCostUnits: 0,
        tasks: [
          {
            id: "research",
            status: "completed",
            attempts: 1,
            startedAt: 0,
            finishedAt: 1,
            retryAfter: null,
            costUnits: 0,
            result: "ok",
            error: null,
          },
          {
            id: "implement",
            status: "pending",
            attempts: 0,
            startedAt: null,
            finishedAt: null,
            retryAfter: null,
            costUnits: 0,
            result: null,
            error: null,
          },
        ],
      }),
    ).toBe(false);
    expect(
      runtimeIntegrationReadiness(plan, steps, {
        status: "running",
        totalCostUnits: 0,
        tasks: [],
      }),
    ).toMatchObject({ status: "blocked", required: true });
    expect(isolatedTaskBrief(plan, steps[1]!, steps, new Map())).toContain("责任范围");
  });
});
