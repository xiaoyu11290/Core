import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { selectActiveRightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { resolveThreadOpenRoute } from "./sideChatPane";

const environmentId = EnvironmentId.make("environment:test");
const mainRef = scopeThreadRef(environmentId, ThreadId.make("main"));
const sideChatRef = scopeThreadRef(environmentId, ThreadId.make("side-chat"));

it("routes a side chat to its parent with the side chat tab active", () => {
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  const route = resolveThreadOpenRoute(sideChatRef, {
    lineage: { sideChat: true, parentThreadId: mainRef.threadId } as never,
  });

  expect(route).toEqual(mainRef);
  expect(
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, mainRef)?.id,
  ).toBe("side-chat:side-chat");
  expect(
    resolveThreadOpenRoute(mainRef, {
      lineage: { sideChat: false, parentThreadId: null } as never,
    }),
  ).toBe(mainRef);
});

it("opens a project worker alongside its main even when the family shell omitted it", () => {
  const child = scopeThreadRef(environmentId, ThreadId.make("worker"));
  const thread = {
    lineage: {
      sideChat: false,
      relationshipToParent: "subagent",
      parentThreadId: mainRef.threadId,
    } as never,
  };
  expect(resolveThreadOpenRoute(child, thread, mainRef.threadId)).toEqual(mainRef);
  expect(resolveThreadOpenRoute(child, null, mainRef.threadId, true)).toEqual(mainRef);
  expect(resolveThreadOpenRoute(child, null, mainRef.threadId, false)).toEqual(child);
  expect(resolveThreadOpenRoute(child, thread, ThreadId.make("other"))).toEqual(child);
  expect(
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, mainRef)?.id,
  ).toBe("side-chat:worker");
});

it("opens worker forks, main forks and existing conversations under their project", () => {
  const worker = ThreadId.make("owner");
  const ref = scopeThreadRef(environmentId, ThreadId.make("alternative"));
  const fork = {
    lineage: {
      rootThreadId: mainRef.threadId,
      parentThreadId: worker,
      relationshipToParent: "fork" as const,
    },
  };
  const owner = {
    id: worker,
    lineage: {
      rootThreadId: mainRef.threadId,
      parentThreadId: mainRef.threadId,
      relationshipToParent: "subagent" as const,
    },
  };
  expect(resolveThreadOpenRoute(ref, fork, mainRef.threadId, false, owner)).toEqual(mainRef);
  expect(
    resolveThreadOpenRoute(ref, fork, mainRef.threadId, false, {
      ...owner,
      lineage: { ...owner.lineage, relationshipToParent: "fork" },
    }),
  ).toEqual(mainRef);
  expect(
    resolveThreadOpenRoute(
      ref,
      { ...fork, lineage: { ...fork.lineage, parentThreadId: mainRef.threadId } },
      mainRef.threadId,
      false,
      owner,
    ),
  ).toEqual(mainRef);
  const ordinary = {
    lineage: { rootThreadId: ref.threadId, parentThreadId: null, relationshipToParent: null },
  };
  expect(resolveThreadOpenRoute(ref, ordinary, mainRef.threadId)).toEqual(mainRef);
  expect(resolveThreadOpenRoute(ref, { ...ordinary, archivedAt: "old" }, mainRef.threadId)).toEqual(
    ref,
  );
  expect(
    resolveThreadOpenRoute(
      ref,
      { ...ordinary, delegatedFrom: { threadId: ThreadId.make("remote") } },
      mainRef.threadId,
    ),
  ).toEqual(ref);
  expect(resolveThreadOpenRoute(ref, ordinary)).toEqual(ref);
});
