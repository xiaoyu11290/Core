import type { Element, ElementContent, Root, Text } from "hast";
import { hastPlainTextDeep, plainHastText } from "./markdownHast.logic";

const leadIn =
  /^(?:((?:核心|关键|主要)?结论|(?:核心|关键)?要点|重点|(?:主要|关键)发现|小结|总结|摘要|已完成|(?:主要|关键|验收|验证)?结果|summary|conclusions?|key findings?|(?:key )?takeaways?|results?|bottom line|tl;?dr)|(待你确认|待确认|待验收|阻塞项|需要决定|pending decision|awaiting review|blockers?|下一步|后续步骤|建议|注意事项|注意|风险|next steps?|recommendations?|notes?|caution|risks?))[ \t]*[:：]/iu;
const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const metric = String.raw`[+−-]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?|\.\d+)(?:e[+-]?\d+)?\s*(?:[%％]|pp)?`;
const metricCell = new RegExp(`^${metric}(?:\\s*[/／±]\\s*${metric})?$`, "iu");
const missingMetric = /^(?:[-–—]+|n\/?a)?$/iu;

function text(value: string): Text {
  return { type: "text", value };
}

function span(properties: Element["properties"], children: ElementContent[]): Element {
  return { type: "element", tagName: "span", properties, children };
}

function markLeadIn(line: ElementContent[]): "takeaway" | "detail" | undefined {
  const first = line[0];
  if (!first) return;
  if (first.type === "text") {
    const match = leadIn.exec(first.value);
    if (!match) return;
    const label = span({ dataReplyLabel: "" }, [text(match[0])]);
    const rest = first.value.slice(match[0].length);
    line.splice(0, 1, label, ...(rest ? [text(rest)] : []));
    return match[1] ? "takeaway" : "detail";
  }
  if (first.type !== "element" || first.tagName !== "strong") return;
  const label = plainHastText(first);
  if (!label) return;
  const next = line[1];
  const punctuation = next?.type === "text" ? /^[ \t]*[:：]/u.exec(next.value)?.[0] : "";
  const match = leadIn.exec(label + (punctuation ?? ""));
  if (!match || match[0].length < label.trimEnd().length) return;
  first.properties.dataReplyLabel = "";
  return match[1] ? "takeaway" : "detail";
}

function markSections(paragraph: Element): boolean {
  if (
    !paragraph.children.some((node) =>
      node.type === "text"
        ? /[:：]/u.test(node.value)
        : node.type === "element" && node.tagName === "strong",
    )
  )
    return false;
  const lines: ElementContent[][] = [];
  let line: ElementContent[] = [];
  const endLine = () => {
    lines.push(line);
    line = [];
  };
  for (const child of paragraph.children) {
    if (child.type === "text" && child.value.includes("\n")) {
      for (const part of child.value.split(/(?<=\n)/u)) {
        if (part) line.push(text(part));
        if (part.endsWith("\n")) endLine();
      }
    } else {
      line.push(child);
      if (child.type === "element" && child.tagName === "br") endLine();
    }
  }
  lines.push(line);
  const children: ElementContent[] = [];
  let section: Element | undefined;
  for (const nodes of lines) {
    const kind = markLeadIn(nodes);
    if (kind) {
      section = span({ dataReplySection: kind }, []);
      children.push(section);
    }
    const target = section?.children ?? children;
    for (const node of nodes) target.push(node);
  }
  if (!section) return false;
  paragraph.children = children;
  return true;
}

function spaceLongProse(paragraph: Element) {
  const section = paragraph.properties.dataReplySection;
  const label = section ? paragraph.children[0] : undefined;
  const only = paragraph.children[label ? 1 : 0];
  if (paragraph.children.length !== (label ? 2 : 1) || only?.type !== "text") {
    if (section === "takeaway") {
      const plain = hastPlainTextDeep(paragraph);
      if (plain.length >= (cjk.test(plain) ? 76 : 210))
        paragraph.properties.dataReplySection = "detail";
    }
    return;
  }
  const value = only.value;
  if (!/[。！？.!?؟।][\s\S]*\S/u.test(value)) return;
  const compact = cjk.test(value);
  const groupLength = compact ? 76 : 210;
  const openingMin = compact ? 10 : 28;
  if (section !== "takeaway" && value.length < (label ? groupLength : openingMin)) return;
  const children: ElementContent[] = label ? [label] : [];
  let start = 0;
  let groupStart = 0;
  let firstBoundary = true;
  for (const { index } of sentences.segment(value)) {
    if (!index) continue;
    if (firstBoundary) {
      firstBoundary = false;
      const opening = value.slice(0, index);
      const length = opening.trim().length;
      if (section === "takeaway" && label) {
        paragraph.properties.dataReplySection = "detail";
        if (length <= groupLength) {
          children[0] = span({ dataReplySection: "takeaway" }, [label, text(opening)]);
          start = groupStart = index;
        }
      } else if (!label && length >= openingMin && length <= (compact ? 46 : 115)) {
        children.push(span({ dataReplyOpening: "" }, [text(opening)]));
        start = index;
      }
    }
    if (index - groupStart < groupLength) continue;
    if (index > start) children.push(text(value.slice(start, index)));
    // Empty inline markup adds a visual pause without changing search, citations or Markdown copy.
    children.push(span({ dataReplyBreak: "", ariaHidden: "true" }, []));
    groupStart = start = index;
  }
  if (children.length) paragraph.children = [...children, text(value.slice(start))];
}

function isBoldHeading(paragraph: Element) {
  const [bold, ...rest] = paragraph.children.filter(
    (child) => child.type !== "text" || child.value.trim() !== "",
  );
  if (rest.length || bold?.type !== "element" || bold.tagName !== "strong") return false;
  const label = hastPlainTextDeep(bold).trim();
  return label.length > 0 && label.length <= 100 && !/[。.!！]$/u.test(label);
}

function markNumericColumns(table: Element) {
  const elements = (parent: Element) => parent.children.filter((child) => child.type === "element");
  const [head, ...bodies] = elements(table).filter(
    ({ tagName }) => tagName === "thead" || tagName === "tbody",
  );
  if (head?.tagName !== "thead") return;
  const headers = elements(head);
  if (headers.length !== 1) return;
  const columns = elements(headers[0]!);
  const rows = bodies.flatMap((body) => elements(body).map(elements));
  if (
    rows.some((row) => row.length !== columns.length) ||
    [columns, ...rows].some((row) =>
      row.some(({ properties }) => properties.colSpan || properties.rowSpan),
    )
  )
    return;
  for (const [index, heading] of columns.entries()) {
    const column = [heading, ...rows.map((row) => row[index]!)];
    if (column.some(({ properties }) => properties.align)) continue;
    const values = column.slice(1).map((cell) => hastPlainTextDeep(cell).trim());
    const metrics = values.filter((value) => !missingMetric.test(value));
    if (metrics.length && metrics.every((value) => metricCell.test(value))) {
      for (const cell of column) cell.properties.dataReplyMetric = "";
    }
  }
}

export function rehypeAssistantReading() {
  return (tree: Root) => {
    for (const block of tree.children) {
      if (block.type !== "element") continue;
      if (block.tagName === "table") markNumericColumns(block);
      if (block.tagName !== "p") continue;
      if (isBoldHeading(block)) {
        block.properties.dataReplyHeading = "";
        continue;
      }
      if (markSections(block)) {
        for (const child of block.children) {
          if (child.type === "element" && child.properties.dataReplySection) spaceLongProse(child);
        }
      } else {
        if (block.children.some((child) => child.type === "text" && /\p{L}/u.test(child.value))) {
          const prose = hastPlainTextDeep(block).trim();
          const compact = cjk.test(prose);
          if (prose.length >= (compact ? 10 : 24) && prose.length <= (compact ? 80 : 180)) {
            block.properties.dataReplyIntro = "";
          }
        }
        spaceLongProse(block);
      }
    }
  };
}
