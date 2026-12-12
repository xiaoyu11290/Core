import { it, expect } from "vite-plus/test";
import { adoptLines, lineChanges, loadPreview, splitLines } from "./versionCompare.logic";
import { officeSourceDigest } from "../files/office/officeTextEdit";

it("isolates insertions and removals without dropping the final newline or neighboring edits", () => {
  const old = splitLines("a\r\nfirst\r\nb\r\nlast\r\n");
  const live = splitLines("a\r\nb\r\nnew\r\n");
  const edits = lineChanges(old, live);
  expect(adoptLines(old, live, edits, new Set([0]))).toBe("a\r\nfirst\r\nb\r\nnew\r\n");
  for (const a of ["", "a\nb\n", "a\na\nb\n", "a", "one\r\ntwo", "x\n".repeat(1500)]) {
    for (const b of ["a", "b\n", "a\nz\na", "", "z\n".repeat(1450)]) {
      const left = splitLines(a),
        right = splitLines(b),
        changes = lineChanges(left, right);
      expect(adoptLines(left, right, changes, new Set())).toBe(b);
      expect(adoptLines(left, right, changes, new Set(changes.keys()))).toBe(a);
    }
  }
});
it("refuses mismatched chunks, even when the length and declared digest match", async () => {
  const hash = officeSourceDigest(new TextEncoder().encode("abc").buffer);
  const source = { label: "v1", path: "a.md", hash };
  const page = {
    ...source,
    kind: "read" as const,
    offset: 0,
    size: 3,
    nextOffset: null,
    contentBase64: btoa("abc"),
  };
  const signal = new AbortController().signal;
  expect((await loadPreview(source, async () => page, signal)).text).toBe("abc");
  for (const change of [
    { contentBase64: btoa("abd") },
    { offset: 3 },
    { path: "else.md" },
    { hash: "foreign" },
    { nextOffset: 0 },
  ]) {
    await expect(loadPreview(source, async () => ({ ...page, ...change }), signal)).rejects.toThrow(
      "stale",
    );
  }
});
