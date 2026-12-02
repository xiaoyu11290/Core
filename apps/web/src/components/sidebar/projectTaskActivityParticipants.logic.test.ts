import { NodeId, type CoreTaskActivityEntry } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { activityParticipants } from "./projectTaskActivityParticipants";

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
