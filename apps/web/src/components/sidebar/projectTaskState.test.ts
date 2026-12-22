import {
  EnvironmentId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2RunStatus,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import {
  groupProjectDiscussions,
  listProjectConversations,
  projectTaskState,
  projectActivityLabel,
} from "./projectTaskState";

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
      group: "failed",
      label: "Failed",
      canChangeRest: true,
    });
    expect(
      projectTaskState({ ...task, settledOverride: "settled", settledAt: later }),
    ).toMatchObject({ group: "sleeping", label: "Failed", resting: true });
  });
  it("preserves the result when resting and honors an explicit wake or opt-out", () => {
    const task = withRun("completed");
    expect(projectTaskState(task)).toMatchObject({
      group: "resolved",
      label: "Completed",
      resting: false,
    });
    expect(projectTaskState({ ...task, settledOverride: "settled" })).toMatchObject({
      group: "sleeping",
      label: "Completed",
    });
    expect(projectTaskState({ ...task, latestRun: null }).group).toBe("idle");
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
      [{ hasPendingApprovals: true }, "Awaiting approval"],
      [{ pendingSubagentRequest: "approval" as const }, "Awaiting approval"],
      [{ hasPendingUserInput: true }, "Waiting for your reply"],
      [{ pendingSubagentRequest: "user_input" as const }, "Waiting for your reply"],
      [{ pendingGuestMessageCount: 1 }, "Pending guest messages"],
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
        "Awaiting sign-in",
      ],
    ] as const;
    for (const [fields, label] of cases)
      expect(projectTaskState({ ...task, ...fields })).toMatchObject({
        ring: "input",
        group: label === "Awaiting approval" ? "approval" : "user",
        label,
        resting: false,
        canChangeRest: false,
      });
    expect(projectTaskState({ ...task, blockedOnThreadWait: true })).toMatchObject({
      group: "working",
      label: "Waiting for child tasks",
      canChangeRest: false,
    });
    const plan = { interactionMode: "plan" as const, hasActionableProposedPlan: true };
    expect(projectTaskState({ ...task, ...plan }).group).toBe("working");
    expect(projectTaskState({ ...withRun("completed"), ...plan })).toMatchObject({
      group: "approval",
      label: "Waiting for plan approval",
      canChangeRest: false,
    });
  });
  it("keeps an awaited background task visible after the agent yields", () => {
    const parked = withRun("completed");
    expect(
      projectTaskState({
        ...parked,
        pendingBackgroundTasks: [{ taskId: "child", kind: "subagent" }],
      }),
    ).toMatchObject({
      group: "working",
      ring: "waiting",
      canChangeRest: false,
    });
    expect(
      projectTaskState({
        ...parked,
        pendingBackgroundTasks: [{ taskId: "preview", kind: "command" }],
      }).group,
    ).toBe("resolved");
  });
  it("follows the handoff from a child to the project chat and clears when work stops", () => {
    const main = withRun("completed");
    const child = {
      ...withRun("running"),
      id: ThreadId.make("child"),
      lineage: {
        rootThreadId: main.id,
        parentThreadId: main.id,
        relationshipToParent: "subagent" as const,
      },
    };
    const activity = (...threads: Parameters<typeof projectActivityLabel>[1]) =>
      projectActivityLabel(main.id, threads);
    expect(activity(main, child)).toBe("sidebar.status.projectChildWorking");
    expect(
      activity({ ...main, pendingBackgroundTasks: [{ taskId: "remote", kind: "subagent" }] }),
    ).toBe("sidebar.status.projectWaiting");
    expect(activity(withRun("running"), { ...child, latestRun: null })).toBe(
      "sidebar.status.working",
    );
    expect(
      activity(
        main,
        { ...child, archivedAt: later },
        { ...child, id: ThreadId.make("ordinary"), lineage: main.lineage },
      ),
    ).toBeNull();
    expect(activity(main, { ...child, deletedAt: later })).toBeNull();
    expect(activity(main, { ...child, hasPendingUserInput: true })).toBe(
      "sidebar.status.projectChildQuestion",
    );
    expect(activity(withRun("running"), { ...child, hasPendingApprovals: true })).toBe(
      "sidebar.status.approval",
    );
    expect(activity({ ...main, hasPendingUserInput: true }, child)).toBe(
      "sidebar.status.projectQuestion",
    );
    expect(activity(main, { ...child, hasPendingApprovals: true, archivedAt: later })).toBeNull();
    expect(activity(main, { ...child, latestRun: null })).toBeNull();
  });
  it("surfaces blocked work in the project header just as it does on the task card", () => {
    const main = withRun("completed");
    const child = {
      ...main,
      id: ThreadId.make("worker"),
      lineage: {
        rootThreadId: main.id,
        parentThreadId: main.id,
        relationshipToParent: "subagent" as const,
      },
    };
    const needsSignIn = {
      source: {
        ...main.source,
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("refresh"),
          kind: "auth_refresh" as const,
          createdAt: DateTime.makeUnsafe(earlier),
        },
      },
    };
    for (const request of [needsSignIn, { pendingGuestMessageCount: 1 }]) {
      expect(projectActivityLabel(main.id, [{ ...main, ...request }])).toBe("audit6.needsInput");
      expect(projectActivityLabel(main.id, [withRun("running"), { ...child, ...request }])).toBe(
        "audit6.needsInput",
      );
      expect(
        projectActivityLabel(main.id, [main, { ...child, ...request, archivedAt: later }]),
      ).toBeNull();
    }
    const plan = { interactionMode: "plan" as const, hasActionableProposedPlan: true };
    expect(projectActivityLabel(main.id, [{ ...main, ...plan }])).toBe("sidebar.status.approval");
    expect(projectActivityLabel(main.id, [main, { ...child, ...plan }])).toBe(
      "sidebar.status.approval",
    );
    expect(projectActivityLabel(main.id, [{ ...withRun("running"), ...plan }])).toBe(
      "sidebar.status.working",
    );
  });
  it("keeps archived tasks closed even if their last run was active", () => {
    expect(projectTaskState({ ...withRun("running"), archivedAt: later })).toMatchObject({
      group: "archived",
      ring: "archived",
      working: false,
      canChangeRest: false,
    });
  });
  it("classifies new, queued, running, waiting and stopped tasks", () => {
    expect(projectTaskState(makeThreadFixture())).toMatchObject({
      group: "idle",
      label: "Not started",
    });
    for (const [phase, ring] of [
      ["queued", "pending"],
      ["running", "running"],
      ["waiting", "waiting"],
      ["failed", "failed"],
      ["completed", "completed"],
      ["interrupted", "interrupted"],
    ] as const)
      expect(projectTaskState(withRun(phase)).ring).toBe(ring);
    for (const phase of ["preparing", "starting", "queued", "running", "waiting"] as const)
      expect(projectTaskState(withRun(phase))).toMatchObject({
        group: "working",
        canChangeRest: false,
      });
    for (const phase of ["interrupted", "cancelled", "rolled_back"] as const)
      expect(projectTaskState(withRun(phase)).group).toBe("idle");
  });
});

it("lists forks and adopted discussions by their own status and date, scoped to the project", () => {
  const root = makeThreadFixture();
  const task = makeThreadFixture({
    ...withRun("completed"),
    id: ThreadId.make("task"),
    title: "Investigate",
    lineage: { rootThreadId: root.id, parentThreadId: root.id, relationshipToParent: "subagent" },
    updatedAt: earlier,
  });
  const fork = makeThreadFixture({
    id: ThreadId.make("fork"),
    lineage: { rootThreadId: root.id, parentThreadId: task.id, relationshipToParent: "fork" },
    hasPendingUserInput: true,
  });
  const adopted = makeThreadFixture({
    ...withRun("completed"),
    id: ThreadId.make("adopted"),
    updatedAt: later,
  });
  const archived = { ...task, id: ThreadId.make("archived"), archivedAt: later };
  const related = {
    ...task,
    id: ThreadId.make("nested"),
    lineage: { ...task.lineage, parentThreadId: task.id },
  };
  const list = groupProjectDiscussions(
    { id: root.projectId, environmentId: root.environmentId },
    root.id,
    [
      root,
      task,
      fork,
      { ...adopted, id: ThreadId.make("imported"), historyOrigin: "v1_import" },
      adopted,
      related,
      { ...task, id: ThreadId.make("side"), lineage: { ...task.lineage, sideChat: true } },
      { ...task, id: ThreadId.make("deleted"), deletedAt: later },
      { ...task, id: ThreadId.make("other-project"), projectId: ProjectId.make("other") },
      {
        ...task,
        id: ThreadId.make("other-environment"),
        environmentId: EnvironmentId.make("other"),
      },
    ],
    [archived, { ...adopted, archivedAt: later }],
  );
  expect(list.groups.get("resolved")?.map(({ thread }) => thread.id)).toEqual([
    ThreadId.make("imported"),
    task.id,
  ]);
  expect(
    list.groups.get("user")?.map(({ thread, forkParentTitle }) => [thread.id, forkParentTitle]),
  ).toEqual([[fork.id, task.title]]);
  expect(list.groups.get("archived")?.map(({ thread }) => thread.id)).toEqual([archived.id]);
  expect(list.related.map(({ thread }) => thread.id)).toEqual([related.id]);
  expect(list.discussions).toHaveLength(3);
});

it("keeps every independent chat available before and after binding a project main chat", () => {
  const chat = makeThreadFixture({
    id: ThreadId.make("ordinary"),
    updatedAt: later,
    pinnedAt: earlier,
  });
  const project = { id: chat.projectId, environmentId: chat.environmentId };
  const main = { ...chat, id: ThreadId.make("legacy-root"), updatedAt: earlier };
  expect(listProjectConversations(project, undefined, [chat])).toEqual([chat]);
  expect(listProjectConversations(project, main.id, [chat, main])).toEqual([chat]);
  expect(
    listProjectConversations(project, main.id, [chat, { ...main, archivedAt: later }]),
  ).toEqual([chat]);
});

it("lists only ordinary chats beneath the project header", () => {
  const root = makeThreadFixture({ id: ThreadId.make("main"), updatedAt: earlier });
  const worker = makeThreadFixture({
    ...withRun("running"),
    id: ThreadId.make("worker"),
    lineage: { rootThreadId: root.id, parentThreadId: root.id, relationshipToParent: "subagent" },
    updatedAt: later,
  });
  const fork = {
    ...worker,
    id: ThreadId.make("fork"),
    lineage: {
      ...worker.lineage,
      parentThreadId: worker.id,
      relationshipToParent: "fork" as const,
    },
  };
  const adopted = makeThreadFixture({
    id: ThreadId.make("adopted"),
    settledOverride: "settled",
    updatedAt: earlier,
  });
  const nested = {
    ...worker,
    id: ThreadId.make("nested"),
    lineage: { ...worker.lineage, parentThreadId: worker.id },
  };
  const conversations = listProjectConversations(
    { id: root.projectId, environmentId: root.environmentId },
    root.id,
    [
      worker,
      fork,
      { ...adopted, id: ThreadId.make("imported"), historyOrigin: "v1_import" },
      adopted,
      nested,
      root,
      { ...worker, id: ThreadId.make("side-chat"), lineage: { ...worker.lineage, sideChat: true } },
      { ...adopted, id: ThreadId.make("archived"), archivedAt: later },
      { ...adopted, id: ThreadId.make("deleted"), deletedAt: later },
      { ...worker, projectId: ProjectId.make("other-project") },
      { ...worker, environmentId: EnvironmentId.make("other-environment") },
    ],
  );
  expect(conversations.map((thread) => thread.id)).toEqual([adopted.id]);
});
