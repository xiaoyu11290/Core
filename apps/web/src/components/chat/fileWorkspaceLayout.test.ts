import { expect, it } from "vite-plus/test";
import { fileWorkspaceWidth, visibleWorkspacePanes } from "./fileWorkspaceLayout";

it.each([
  ["chats", "discussion", [true, true, false]],
  ["main-file", "file", [true, false, true]],
  ["discussion-file", "file", [true, false, true]],
] as const)("keeps main anchored when displaying %s on a wide screen", (pair, active, expected) => {
  for (const px of [840, 1280, 1920]) {
    const panes = visibleWorkspacePanes(fileWorkspaceWidth(px), { pair, active });
    expect([panes.main, panes.discussion, panes.file]).toEqual(expected);
  }
  const compact = visibleWorkspacePanes(fileWorkspaceWidth(839), { pair, active });
  expect(compact[active]).toBe(true);
  expect(Object.values(compact).filter(Boolean)).toHaveLength(1);
});
