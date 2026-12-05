import { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { managerActivityAuthorRef } from "./managerActivityAuthor";

const managerId = NodeId.make("manager");
const workerId = NodeId.make("worker");
const target = {
  environmentId: EnvironmentId.make("local"),
  threadId: ThreadId.make("manager-thread"),
};
const member = { id: managerId, threadId: target.threadId, environmentId: null, role: "manager" };
const entry = { actorRole: "manager", actorMemberId: managerId, memberId: workerId };

it("uses the manager who sent a dispatch to a different member", () => {
  expect(managerActivityAuthorRef({ entry, member }, target)).toBe(target);
});

it.each(["user", "boss", "worker", "agent", "unknown"])(
  "keeps the original icon for a %s author",
  (actorRole) => {
    expect(
      managerActivityAuthorRef(
        { entry: { ...entry, actorRole, memberId: managerId }, member },
        target,
      ),
    ).toBeNull();
  },
);

it("requires a verified actor and a matching scoped manager thread", () => {
  expect(managerActivityAuthorRef({ entry: { memberId: managerId }, member }, target)).toBeNull();
  expect(
    managerActivityAuthorRef({ entry: { ...entry, actorMemberId: workerId }, member }, target),
  ).toBeNull();
  expect(
    managerActivityAuthorRef({ entry, member: { ...member, role: "worker" } }, target),
  ).toBeNull();
  expect(
    managerActivityAuthorRef({ entry, member }, { ...target, threadId: ThreadId.make("other") }),
  ).toBeNull();
  expect(
    managerActivityAuthorRef(
      { entry, member: { ...member, environmentId: EnvironmentId.make("remote") } },
      target,
    ),
  ).toBeNull();
  expect(managerActivityAuthorRef({ entry, member }, null)).toBeNull();
});
