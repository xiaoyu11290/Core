import {
  EnvironmentId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { taskSummary, taskUsage, taskRecoveryDraft } from "./projectTaskSummary.logic";
const local = EnvironmentId.make("local");
const first = {
  id: NodeId.make("writer"),
  title: "Original",
  stageTitle: "Copy",
  detail: "Private notes",
  model: "writer",
  driver: ProviderDriverKind.make("codex"),
  instanceId: ProviderInstanceId.make("codex"),
  threadId: ThreadId.make("worker"),
  environmentId: null,
  status: "failed" as const,
  startedAt: "2026-09-01T01:00:00Z",
  estimate: { sampleCount: 4, medianDurationMs: 60000 },
};
it("keeps separate stages and active parallel branches, with no ETA while one awaits input", () => {
  const retry = { ...first, id: NodeId.make("retry"), status: "completed" as const };
  const preview = {
    ...first,
    id: NodeId.make("preview"),
    stageTitle: "Preview",
    status: "running" as const,
    afterTaskId: retry.id,
  };
  const build = {
    ...preview,
    id: NodeId.make("build"),
    threadId: ThreadId.make("build"),
    stageTitle: "Build",
    startedAt: "2026-09-01T01:02:00Z",
  };
  const current = taskSummary([first, retry, preview, build], local);
  expect(current.done).toEqual([retry]);
  expect(current.unfinished).toEqual([preview, build]);
  expect(current.running).toHaveLength(2);
  expect(current.eta).toBe(Date.parse("2026-09-01T01:03:00Z"));
  expect(taskSummary([preview, { ...build, waitingFor: "answer" }], local).eta).toBeNull();
  expect(
    taskSummary([preview, { ...build, estimate: { sampleCount: 1, medianDurationMs: 100 } }], local)
      .eta,
  ).toBeNull();
  const draft = taskRecoveryDraft(
    { taskId: "task:report", title: "Release", number: 3 },
    current,
    [],
    true,
  );
  expect(draft).toContain("Preview");
  expect(draft).toContain("projectTaskThreadId");
  expect(draft).not.toContain("Private notes");
});
it("does not charge shared, unknown or cached counters to the card", () => {
  const row = {
    role: "worker" as const,
    memberId: first.id,
    model: first.model,
    shared: false,
    inputTokens: 10,
    outputTokens: 2,
    incomplete: 0,
    turns: 1,
  };
  const other = { ...row, inputTokens: null, outputTokens: null, incomplete: 1 };
  expect(taskUsage([row, { ...row, shared: true, inputTokens: 1000 }, other])).toMatchObject({
    total: 12,
    shared: 1002,
    incomplete: 1,
  });
  expect(taskUsage([other]).total).toBeNull();
  expect(taskUsage([{ ...row, inputTokens: 0, outputTokens: 0 }]).total).toBe(0);
});
