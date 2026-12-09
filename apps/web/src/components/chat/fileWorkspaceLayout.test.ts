import { describe, expect, it } from "vite-plus/test";
import { fileWorkspaceWidth, visibleWorkspacePanes } from "./fileWorkspaceLayout";

describe("usable file workspace geometry", () => {
  it.each([
    [0, "compact"],
    [839, "compact"],
    [840, "split"],
    [1279, "split"],
    [1280, "wide"],
  ] as const)("uses the available row width %i", (width, bucket) => {
    expect(fileWorkspaceWidth(width)).toBe(bucket);
  });
  it.each([
    ["compact", false, [false, false, true]],
    ["compact", true, [false, false, true]],
    ["split", false, [true, false, true]],
    ["split", true, [false, true, true]],
    ["wide", false, [true, false, true]],
    ["wide", true, [true, true, true]],
  ] as const)(
    "automatically preserves the owner at %s (side thread: %s)",
    (width, child, visibility) => {
      const result = visibleWorkspacePanes(width, child, child ? "discussion" : "main", false);
      expect([result.main, result.discussion, result.file]).toEqual(visibility);
    },
  );
  it("keeps manual folds distinct from panes hidden only by width", () => {
    const folded = { hidden: ["main"], priority: ["discussion"] } as const;
    expect(visibleWorkspacePanes("compact", true, "main", false, folded)).toEqual({
      main: false,
      discussion: true,
      file: false,
    });
    expect(visibleWorkspacePanes("wide", true, "main", false, folded)).toEqual({
      main: false,
      discussion: true,
      file: true,
    });
    expect(
      visibleWorkspacePanes("wide", false, "main", false, {
        hidden: ["file"],
        priority: ["discussion"],
      }),
    ).toEqual({ main: true, discussion: false, file: false });
  });
});
