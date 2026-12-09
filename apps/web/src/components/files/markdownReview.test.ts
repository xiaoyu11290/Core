import { describe, expect, it } from "vite-plus/test";
import {
  markdownSelection,
  markdownEditorSelection,
  markdownSelectionComment,
  safeMarkdownCopyPath,
  replaceMarkdownText,
} from "./markdownReview";
import { createMarkdownSaveGuard } from "./markdownSaveGuard";
describe("Markdown review", () => {
  it("maps the editor's LF offsets to the selected occurrence in mixed-EOL source", () => {
    const source = "一\r\n相同\n相同\r尾";
    expect(markdownEditorSelection(source, 5, 9)).toEqual({ quote: "相同\r尾", start: 6, end: 10 });
  });
  it("distinguishes duplicate source phrases using character and line position", () => {
    const source = "标题\r\n相同\r\n相同 + 尾巴";
    const anchor = markdownSelection(source, "相同", source.lastIndexOf("相同"))!;
    const c = markdownSelectionComment({
      id: "a",
      contents: source,
      path: "notes.md",
      selection: anchor,
      intent: "revise",
      note: "改用主动语态",
    });
    expect([c.diff, c.startIndex, c.endIndex]).toEqual(["相同", 2, 2]);
    expect(c.rangeLabel).toContain("L3");
    expect(c.text).toContain("改用主动语态");
    expect(markdownSelection(source, "相同")?.start).toBeNull();
  });
  it("never invents a line for rendered text, refuses empty or unbounded selections", () => {
    const anchor = markdownSelection("**bold** and italic", "bold and italic")!;
    const c = markdownSelectionComment({
      id: "a",
      contents: "**bold** and italic",
      path: "x.md",
      selection: anchor,
      intent: "ask",
      note: "source?",
    });
    expect(c.rangeLabel).toContain("rendered text");
    expect(c.text).toContain("do not modify");
    expect(markdownSelection("", " ")).toBeNull();
    expect(markdownSelection("", "a".repeat(16001))).toBeNull();
  });
  it("limits new documents to ordinary workspace paths; leaves existing names to exclusive creation", () => {
    expect(safeMarkdownCopyPath("  文档/总结.md ")).toBe("文档/总结.md");
    expect(safeMarkdownCopyPath("docs/guide-copy.mdx")).toBe("docs/guide-copy.mdx");
    for (const path of ["/x.md", "../x.md", "a/../../x.md", "a/b.txt", "C:\\x.md", "a//x.md"])
      expect(safeMarkdownCopyPath(path)).toBeNull();
  });
  it("keeps untouched line endings when browser editing normalizes CRLF and mixed text", () => {
    expect(replaceMarkdownText("a\r\nb\n尾\r\n", "a\nb\n尾\n")).toBe("a\r\nb\n尾\r\n");
    expect(replaceMarkdownText("a\r\nb\n尾\r\n", "a\nb彩\n尾\n")).toBe("a\r\nb彩\n尾\r\n");
  });
  it("uses the last confirmed disk text for queued writes and doesn't rebase on conflicting edits", () => {
    const g = createMarkdownSaveGuard();
    g.observeEdit("key", "first");
    g.observeEdit("key", "second");
    expect(g.base("key")).toBe("first");
    g.acknowledged("key", "second", false);
    expect(g.base("key")).toBe("second");
    g.failed("key", true);
    g.observeEdit("key", "other process changed this");
    expect(g.base("key")).toBe("second");
    expect(g.problem("key")).toBe("conflict");
    g.discard("key");
    expect(g.base("key")).toBeUndefined();
    g.observeEdit("key", "disk");
    g.acknowledged("key", "saved", true);
    expect(g.base("key")).toBeUndefined();
  });
});
