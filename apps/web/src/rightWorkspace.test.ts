import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, expect, it } from "vite-plus/test";
import { useRightPanelStore, migratePersistedRightPanelState } from "./rightPanelStore";
import { validateWorkspaceSplit } from "./rightWorkspace";
const a = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("a"));
const b = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("b"));
const s = useRightPanelStore.getState;
const panel = (ref = a) => s().byThreadKey[scopedThreadKey(ref)]!;
beforeEach(() =>
  useRightPanelStore.setState({
    byThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  }),
);
it("places actual views into independent panes, reorients without replacing and closes only a pane", () => {
  s().openFile(a, "one.md");
  s().splitWorkspace(a, "columns");
  expect(panel().workspaceSplit).toEqual({
    axis: "columns",
    first: "file:one.md",
    second: null,
    focused: "second",
  });
  s().openBrowser(a, "fixture");
  expect(panel().workspaceSplit).toEqual({
    axis: "columns",
    first: "file:one.md",
    second: "browser:fixture",
    focused: "second",
  });
  s().splitWorkspace(a, "rows");
  s().focusWorkspacePane(a, "first");
  s().openFile(a, "two.md");
  expect(panel().workspaceSplit).toEqual({
    axis: "rows",
    first: "file:two.md",
    second: "browser:fixture",
    focused: "first",
  });
  s().placeWorkspaceSurface(a, "first", "browser:fixture");
  expect(panel().workspaceSplit?.focused).toBe("second");
  expect(panel().workspaceSplit?.first).toBe("file:two.md");
  s().closeWorkspacePane(a, "first");
  expect(panel().workspaceSplit).toBeUndefined();
  expect(panel().activeSurfaceId).toBe("browser:fixture");
  expect(panel().surfaces.map((x) => x.id)).toEqual([
    "file:one.md",
    "browser:fixture",
    "file:two.md",
  ]);
  s().splitWorkspace(a, "rows");
  expect(panel().workspaceSplit?.second).toBe("browser:fixture");
});
it("retains only valid local tab ids across reload and actual tab closes", () => {
  s().openFile(a, "one.md");
  s().splitWorkspace(a, "rows");
  s().openFile(a, "two.md");
  s().openFile(b, "private.md");
  expect(panel(b).workspaceSplit).toBeUndefined();
  s().placeWorkspaceSurface(a, "first", "file:private.md");
  expect(panel().activeSurfaceId).toBe("file:two.md");
  const raw = { byThreadKey: s().byThreadKey };
  const restored = migratePersistedRightPanelState(raw);
  expect(restored.byThreadKey[scopedThreadKey(a)]?.workspaceSplit).toEqual(panel().workspaceSplit);
  s().closeSurface(a, "file:two.md");
  expect(panel().workspaceSplit?.second).toBeNull();
  expect(panel().activeSurfaceId).toBe("file:one.md");
  expect(
    validateWorkspaceSplit(
      { axis: "rows", first: "bogus", second: "bogus", focused: "first" },
      panel().surfaces,
    ),
  ).toBeUndefined();
});
