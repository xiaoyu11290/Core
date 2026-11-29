import { describe, expect, it } from "vite-plus/test";
import { projectUsageResolver } from "./projectUsage.ts";

describe("project usage ownership", () => {
  it("prefers a unique native binding and keeps conflicting bindings unassigned", () => {
    const session = { driver: "codex", instance: "codex", project: "a", session: "known" };
    const lookup = projectUsageResolver(
      [session, { ...session, session: "shared" }, { ...session, project: "b", session: "shared" }],
      [{ root: "/work/b", project: "b" }],
    );
    const record = {
      provider: "codex" as const,
      sessionId: "known",
      workspaceRoot: "/work/b/nested",
    };
    expect(lookup(record)).toBe("a");
    expect(lookup({ ...record, sessionId: "shared" })).toBe(null);
    expect(lookup({ ...record, provider: "deepseek" })).toBe("b");
  });
  it("uses canonical directory boundaries on either OS and leaves duplicate roots unassigned", () => {
    const lookup = projectUsageResolver(
      [],
      [
        { root: "C:/WORK/A", project: "windows" },
        { root: "/foo", project: "outer" },
        { root: "/foo/nested", project: "inner" },
        { root: "/dup", project: "x" },
        { root: "/dup", project: "y" },
      ],
    );
    const byPath = (workspaceRoot: string) =>
      lookup({ provider: "claude", sessionId: "external", workspaceRoot });
    expect(byPath("c:/Work/a/subfolder")).toBe("windows");
    expect(byPath("/foo/nested/logs")).toBe("inner");
    expect(byPath("/foo/nested/../src")).toBe("outer");
    expect(byPath("/foo/../outside")).toBe(null);
    expect(byPath("/foobar")).toBe(null);
    expect(byPath("/dup/nested")).toBe(null);
  });
});
