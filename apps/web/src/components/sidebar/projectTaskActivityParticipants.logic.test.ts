import {
  EnvironmentId,
  ThreadId,
  ProviderDriverKind,
  ProviderInstanceId,
  NodeId,
  type CoreTaskActivityEntry,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { activityParticipants, taskWorkerThreads } from "./projectTaskActivityParticipants";

const worker = NodeId.make("worker");
const manager = NodeId.make("manager");
const answer: CoreTaskActivityEntry = {
  id: "reply",
  at: null,
  kind: "answer",
  memberId: worker,
  text: "Keep the original.",
};

describe("task activity participants", () => {
  it("never assigns an unsigned answer to the user or the member that asked", () => {
    expect(activityParticipants(answer)).toMatchObject({ actorRole: undefined, actorId: null });
    expect(
      activityParticipants({ ...answer, actorRole: "unknown", recipientMemberId: worker }),
    ).toMatchObject({
      actorRole: "unknown",
      actorId: null,
      recipientId: worker,
    });
  });

  it.each(["user", "agent"] as const)(
    "retains the recorded %s answer and its recipient",
    (actorRole) => {
      expect(
        activityParticipants({ ...answer, actorRole, recipientMemberId: worker }),
      ).toMatchObject({ actorRole, actorId: null, recipientId: worker });
    },
  );

  it("keeps a manager who answers or dispatches distinct from the worker", () => {
    for (const kind of ["answer", "dispatch"] as const) {
      expect(
        activityParticipants({
          ...answer,
          kind,
          actorRole: "manager",
          actorMemberId: manager,
          recipientRole: "worker",
          recipientMemberId: worker,
        }),
      ).toMatchObject({
        actorRole: "manager",
        actorId: manager,
        recipientId: worker,
        recipientRole: "worker",
      });
    }
  });

  it("uses the original main chat and target for a legacy delegation", () => {
    expect(activityParticipants({ ...answer, kind: "dispatch" })).toMatchObject({
      actorRole: "boss",
      actorId: null,
      recipientId: worker,
    });
  });
});

it("uses the latest dispatch per scoped thread, including terminal retries and legacy members", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const row = {
    id: worker,
    title: "worker",
    detail: "",
    model: null,
    driver: ProviderDriverKind.make("codex"),
    instanceId: ProviderInstanceId.make("codex"),
    threadId: ThreadId.make("shared"),
    environmentId: null,
    status: "running" as const,
  };
  const retry = {
    ...row,
    id: NodeId.make("retry"),
    environmentId: local,
    status: "failed" as const,
  };
  const other = { ...row, environmentId: remote, status: "cancelled" as const };
  const rows = [row, other, retry, { ...row, role: "manager" as const, id: manager }];
  expect([...taskWorkerThreads(rows, local).values()]).toEqual([retry, other]);
});
