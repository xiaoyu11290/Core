import { describe, expect, it } from "vite-plus/test";
import { fileWorkspaceWidth, fileWorkspaceVisibility } from "./fileWorkspaceLayout";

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
      const result = fileWorkspaceVisibility(width, child, "auto");
      expect([result.main, result.discussion, result.file]).toEqual(visibility);
    },
  );
  it.each(["discussion", "discussion-file", "main-discussion"] as const)(
    "restores the main-owned layout when the discussion disappears from %s",
    (focus) => {
      expect(fileWorkspaceVisibility("split", false, focus)).toEqual({
        main: true,
        discussion: false,
        file: true,
      });
    },
  );
  it.each(["compact", "split", "wide"] as const)("can restore any open surface at %s", (width) => {
    expect(fileWorkspaceVisibility(width, true, "main")).toEqual({
      main: true,
      discussion: false,
      file: false,
    });
    expect(fileWorkspaceVisibility(width, true, "discussion")).toEqual({
      main: false,
      discussion: true,
      file: false,
    });
    expect(fileWorkspaceVisibility(width, true, "file")).toEqual({
      main: false,
      discussion: false,
      file: true,
    });
  });
});
