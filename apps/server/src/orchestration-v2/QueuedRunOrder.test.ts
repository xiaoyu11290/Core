import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { ThreadId } from "@t3tools/contracts";
import { projectDispatchBoundary, queuedRunsInDeliveryOrder } from "./QueuedRunOrder.ts";

const at = (time: string) => DateTime.makeUnsafe(`2026-01-01T${time}Z`);
const delegatedCompletion = {
  generation: 1,
  parentRunId: "run:parent",
  taskIds: ["task:child"],
};

describe("queued run delivery order", () => {
  it("delivers completions and queued messages in request order, keeping manual queue order", () => {
    const projection = {
      messages: [
        { id: "message:old" },
        { id: "message:moved" },
        { id: "message:earlier-completion", delegatedCompletion },
        { id: "message:later-completion", delegatedCompletion },
      ],
      runs: [
        {
          id: "run:old",
          ordinal: 3,
          queuePosition: 2,
          requestedAt: at("10:00:00"),
          status: "queued",
          userMessageId: "message:old",
        },
        {
          id: "run:moved",
          ordinal: 4,
          queuePosition: 1,
          requestedAt: at("10:02:00"),
          status: "queued",
          userMessageId: "message:moved",
        },
        {
          id: "run:earlier-completion",
          ordinal: 2,
          queuePosition: 3,
          requestedAt: at("09:59:00"),
          status: "queued",
          userMessageId: "message:earlier-completion",
        },
        {
          id: "run:later-completion",
          ordinal: 5,
          queuePosition: 4,
          requestedAt: at("10:03:00"),
          status: "queued",
          userMessageId: "message:later-completion",
        },
      ],
    } as never;

    expect(queuedRunsInDeliveryOrder(projection).map((run) => run.id)).toEqual([
      "run:earlier-completion",
      "run:moved",
      "run:old",
      "run:later-completion",
    ]);
  });
});

describe("project context boundaries", () => {
  const a = ThreadId.make("a");
  const b = ThreadId.make("b");
  const queued = (projectTaskThreadId: typeof a, queuePosition: number) => ({
    projectTaskThreadId,
    queuePosition,
    status: "queued",
  });
  const projection = (...runs: unknown[]) =>
    ({
      thread: { id: a, lineage: {}, title: "First card" },
      messages: [],
      runs,
    }) as never;
  it("uses the original child key for legacy lineage and honors explicit retention", () => {
    expect(projectDispatchBoundary(projection(), a, {})).toMatchObject({
      historyMode: "continued",
    });
    expect(
      projectDispatchBoundary(projection(), b, {
        requestedFreshContext: false,
        reuseReason: "Source changes",
      }),
    ).toMatchObject({
      previousTaskId: a,
      previousTitle: "First card",
      historyMode: "continued",
      reuseReason: "Source changes",
    });
  });
  it("uses delivery order, skips held requests and rechecks when a predecessor is cancelled", () => {
    const pending = projectDispatchBoundary(
      projection(queued(b, 2), queued(a, 1), { ...queued(a, 3), queueHeld: true }),
      b,
      { reuseReason: "Carry diagrams" },
    );
    expect(pending.historyMode).toBe("continued");
    const started = projectDispatchBoundary(
      projection({ status: "cancelled", projectTaskThreadId: b, startedAt: null }, queued(b, 2)),
      b,
      pending,
      "start",
    );
    expect(started).toMatchObject({
      previousTaskId: a,
      historyMode: "fresh",
      reuseReason: "Carry diagrams",
    });
    expect(
      projectDispatchBoundary(
        projection(),
        a,
        projectDispatchBoundary(projection(queued(b, 1)), a, {}),
        "start",
      ),
    ).not.toHaveProperty("previousTaskId");
  });
  it("uses actual completion order even when it differs from ordinal order", () => {
    const runs = projection(
      { ordinal: 5, status: "completed", completedAt: at("10:01:00"), projectTaskThreadId: b },
      { ordinal: 8, status: "completed", completedAt: at("10:00:00"), projectTaskThreadId: a },
      { ordinal: 9, status: "rolled_back", projectTaskThreadId: a },
    );
    expect(projectDispatchBoundary(runs, a, {})).toMatchObject({
      historyMode: "fresh",
      previousTaskId: b,
    });
  });
});
