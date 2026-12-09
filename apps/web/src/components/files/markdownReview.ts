import { buildFileReviewComment, type ReviewCommentContext } from "~/reviewCommentContext";

export interface MarkdownSelection {
  readonly quote: string;
  readonly start: number | null;
  readonly end: number | null;
}

/** DOM text can differ from Markdown source. Never guess a location for a duplicate match. */
export function markdownSelection(
  source: string,
  quote: string,
  offset?: number,
): MarkdownSelection | null {
  if (!quote.trim() || quote.length > 16_000) return null;
  const first = source.indexOf(quote);
  const start =
    offset !== undefined && source.slice(offset, offset + quote.length) === quote
      ? offset
      : first >= 0 && source.indexOf(quote, first + 1) === -1
        ? first
        : null;
  return { quote, start, end: start === null ? null : start + quote.length };
}

export function markdownSelectionComment(input: {
  id: string;
  path: string;
  contents: string;
  selection: MarkdownSelection;
  intent: "ask" | "revise";
  note: string;
}): ReviewCommentContext {
  const { selection, contents } = input;
  const lineAt = (n: number) => contents.slice(0, n).split(/\r\n|\n|\r/).length;
  const start = selection.start === null ? 1 : lineAt(selection.start);
  const end =
    selection.end === null ? start : lineAt(Math.max(selection.start ?? 0, selection.end - 1));
  const base = buildFileReviewComment({
    id: input.id,
    filePath: input.path,
    contents,
    startLine: start,
    endLine: end,
    text: input.note,
  });
  return {
    ...base,
    sectionTitle: input.intent === "ask" ? "Markdown question" : "Markdown revision",
    rangeLabel:
      selection.start === null
        ? "Selected passage (rendered text)"
        : `${base.rangeLabel} · chars ${selection.start + 1}–${selection.end}`,
    diff: selection.quote,
    text:
      (input.intent === "ask"
        ? "Question (do not modify the file): "
        : "Revise only this passage; verify the quote against the current file, and ask before editing if it moved or is ambiguous. Preserve other content: ") +
      input.note.trim(),
  };
}

export function safeMarkdownCopyPath(value: string): string | null {
  const path = value.trim();
  return /\.(md|mdx|markdown|mdown|mkd)$/iu.test(path) &&
    !/[\\:\u0000-\u001f]/u.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== "..")
    ? path
    : null;
}

/** The editor indexes its text with LF offsets even when the file has CRLF. */
function rawMarkdownOffset(source: string, normalizedOffset: number): number {
  if (!source.includes("\r")) return normalizedOffset;
  let offset = 0;
  for (let i = 0; i < normalizedOffset && offset < source.length; i++) {
    if (source[offset] === "\r" && source[offset + 1] === "\n") offset++;
    offset++;
  }
  return offset;
}

export function markdownEditorSelection(source: string, start: number, end: number) {
  const from = rawMarkdownOffset(source, start);
  const to = rawMarkdownOffset(source, end);
  return markdownSelection(source, source.slice(from, to), from);
}

/** Preserve untouched (including mixed) line endings when the editor normalizes its model. */
export function replaceMarkdownText(before: string, value: string): string {
  if (!before.includes("\r")) return value;
  const normalized = before.replace(/\r\n|\r/g, "\n");
  if (normalized === value) return before;
  let left = 0;
  while (left < normalized.length && left < value.length && normalized[left] === value[left])
    left++;
  let suffix = 0;
  while (
    suffix < normalized.length - left &&
    suffix < value.length - left &&
    normalized[normalized.length - 1 - suffix] === value[value.length - 1 - suffix]
  )
    suffix++;
  const ending = before.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  return (
    before.slice(0, rawMarkdownOffset(before, left)) +
    value.slice(left, value.length - suffix).replaceAll("\n", ending) +
    before.slice(rawMarkdownOffset(before, normalized.length - suffix))
  );
}
