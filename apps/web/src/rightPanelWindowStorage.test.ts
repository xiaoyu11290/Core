import { describe, expect, it } from "vite-plus/test";
import { migratePersistedRightPanelState, type ThreadRightPanelState } from "./rightPanelStore";
import { createRightPanelWindowStorage } from "./rightPanelWindowStorage";

function storage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

const panel = (file: string): ThreadRightPanelState => ({
  isOpen: true,
  activeSurfaceId: `file:${file}`,
  surfaces: [
    { kind: "file", id: `file:${file}`, relativePath: file, revealLine: null, revealRequestId: 0 },
  ],
});
const version = 16;
const name = "test:right-panel";
const state = (byThreadKey: Record<string, ThreadRightPanelState>) => ({
  version,
  state: { byThreadKey, threadPanelVisibilityByThreadKey: {} },
});
describe("right panel window persistence", () => {
  it("does not let two stale windows overwrite unrelated conversations, and restores their own tabs on reload", async () => {
    const local = storage(),
      first = storage(),
      second = storage();
    const open = (own: ReturnType<typeof storage>) =>
      createRightPanelWindowStorage(local, own, version, migratePersistedRightPanelState);
    const a = open(first),
      b = open(second);
    await a.getItem(name);
    await b.getItem(name);
    a.setItem(name, state({ "local:A": panel("a.md") }));
    b.setItem(name, state({ "remote:A": panel("b.md") }));
    const fresh = async () => (await open(storage()).getItem(name))!.state.byThreadKey;
    expect(await fresh()).toEqual({ "local:A": panel("a.md"), "remote:A": panel("b.md") });
    b.setItem(name, state({ "remote:A": panel("b.md"), "local:A": panel("second-window.md") }));
    expect((await fresh())["local:A"]).toEqual(panel("second-window.md"));
    expect((await open(first).getItem(name))!.state.byThreadKey["local:A"]).toEqual(panel("a.md"));
    expect((await open(second).getItem(name))!.state.byThreadKey["local:A"]).toEqual(
      panel("second-window.md"),
    );
    b.setItem(name, state({ "local:A": panel("second-window.md") }));
    a.setItem(name, state({ "local:A": panel("updated.md") }));
    expect(await fresh()).toEqual({ "local:A": panel("updated.md") });
  });

  it("one unavailable or full cache cannot interrupt panel actions or writes to the other", async () => {
    const blocked = {
      ...storage(),
      get length(): number {
        throw new Error("denied");
      },
      getItem: (): string => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    for (const sharedBlocked of [false, true]) {
      const good = storage(),
        a = sharedBlocked ? blocked : good,
        b = sharedBlocked ? good : blocked;
      const open = () =>
        createRightPanelWindowStorage(a, b, version, migratePersistedRightPanelState);
      const initial = open();
      await initial.getItem(name);
      expect(() =>
        initial.setItem(name, state({ "host:ok": panel("still-open.md") })),
      ).not.toThrow();
      expect((await open().getItem(name))!.state.byThreadKey["host:ok"]).toEqual(
        panel("still-open.md"),
      );
      expect(() => initial.removeItem(name)).not.toThrow();
    }
  });

  it("reads the prior 0.3.9 snapshot without rewriting it and does not resurrect a removed legacy panel", async () => {
    const local = storage(),
      old = JSON.stringify(state({ "host:1": panel("legacy.md") }));
    local.setItem(name, old);
    const open = () =>
      createRightPanelWindowStorage(local, storage(), version, migratePersistedRightPanelState);
    const current = open();
    expect((await current.getItem(name))!.state.byThreadKey["host:1"]).toEqual(panel("legacy.md"));
    current.setItem(name, state({}));
    expect((await open().getItem(name))!.state.byThreadKey).toEqual({});
    expect(local.getItem(name)).toBe(old);
  });
});
