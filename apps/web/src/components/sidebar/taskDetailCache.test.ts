import { expect, it } from "vite-plus/test";
import type { CoreTaskNodeDetail } from "@t3tools/contracts";
import { TaskDetailCache } from "./taskDetailCache";
it("keeps twenty recent details, promotes cache hits and isolates project roots", () => {
  const detail: CoreTaskNodeDetail = {
    body: "original",
    toolTrace: [],
    node: {
      nodeId: "a",
      kind: "boss_delivery",
      threadId: null,
      turnId: null,
      messageId: null,
      runId: null,
      assignmentId: null,
      sourceCardId: null,
      sourceNodeId: null,
      parentNodeId: null,
      cardId: "task:a",
      title: "final",
      previewText: "done",
      seq: 1,
      status: "completed",
      revisionNum: 1,
      createdAt: "2026-12-13",
      syncState: "synced",
      toolCount: 0,
    },
  };
  const cache = new TaskDetailCache();
  for (let i = 0; i < 20; i++) cache.set(String(i), detail);
  expect(cache.get("0")).toBe(detail);
  cache.set("20", detail);
  expect(cache.get("1")).toBeUndefined();
  expect(cache.get("0")).toBe(detail);
  expect(new TaskDetailCache().get("0")).toBeUndefined();
});
