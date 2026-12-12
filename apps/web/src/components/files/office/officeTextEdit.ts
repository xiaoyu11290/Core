import { OFFICE_EDIT_MAX_BYTES } from "@t3tools/contracts";
import { boundedZip } from "@t3tools/client-runtime/zip/bounded-zip";
import { sha256 } from "@noble/hashes/sha2";
import JSZip from "jszip";
import { SaxesParser, type SaxesTagNS } from "saxes";

export type OfficeTextTarget =
  | {
      readonly kind: "pptx";
      readonly slideIndex: number;
      readonly shapeId?: string;
      readonly text: string;
    }
  | { readonly kind: "docx"; readonly text: string };

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const OR = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PR = "http://schemas.openxmlformats.org/package/2006/relationships";
const unsupported = (): never => {
  throw new Error(
    "This selection is not a uniquely editable text range. Select a shorter passage with one text style.",
  );
};
export function officeSourceDigest(bytes: ArrayBuffer): string {
  return Array.from(sha256(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}
export function officeBytesBase64(bytes: ArrayBuffer): string {
  const data = new Uint8Array(bytes);
  const chunks: string[] = [];
  for (let i = 0; i < data.length; i += 8192)
    chunks.push(String.fromCharCode(...data.subarray(i, i + 8192)));
  return btoa(chunks.join(""));
}
function parser() {
  const p = new SaxesParser({ xmlns: true });
  p.on("doctype", unsupported);
  return p;
}
type Part = { readonly bytes: Uint8Array<ArrayBuffer> };
function xmlPart(parts: Map<string, Part>, name: string) {
  const part = parts.get(name);
  if (!part) throw new Error("Missing Office document part.");
  const xml = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(part.bytes);
  const encoding = /^\uFEFF?<\?xml\s[^?]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(xml)?.[1];
  if (encoding && !/^utf-?8$/i.test(encoding)) unsupported();
  return xml;
}
/** Presentation order comes from presentation.xml, not slideN filenames. */
function slideParts(parts: Map<string, Part>) {
  const order: string[] = [];
  const ids = parser();
  const stack: SaxesTagNS[] = [];
  ids.on("opentag", (tag) => {
    if (tag.uri === P && tag.local === "sldId" && stack.at(-1)?.local === "sldIdLst") {
      const id = Object.values(tag.attributes).find((a) => a.uri === OR && a.local === "id")?.value;
      if (!id) unsupported();
      else order.push(id);
    }
    stack.push(tag);
  });
  ids.on("closetag", () => {
    stack.pop();
  });
  ids.write(xmlPart(parts, "ppt/presentation.xml")).close();
  const names = new Map<string, string>();
  const wanted = new Set(order);
  const rels = parser();
  rels.on("opentag", (tag) => {
    const a = tag.attributes;
    if (tag.uri !== PR || tag.local !== "Relationship" || !a.Id || !wanted.has(a.Id.value)) return;
    if (names.has(a.Id.value)) unsupported();
    if (a.TargetMode?.value === "External" || a.Type?.value !== OR + "/slide") unsupported();
    const value = a.Target?.value ?? "";
    if (!/^(?:\/ppt\/|(?:\.\/)?)(?:slides\/[^/\\?#%]+\.xml)$/.test(value) || value.includes(".."))
      unsupported();
    names.set(
      a.Id.value,
      value.startsWith("/") ? value.slice(1) : "ppt/" + value.replace(/^\.\//, ""),
    );
  });
  rels.write(xmlPart(parts, "ppt/_rels/presentation.xml.rels")).close();
  if (
    !order.length ||
    order.length > 2048 ||
    wanted.size !== order.length ||
    new Set(names.values()).size !== order.length
  )
    unsupported();
  return order.map((id) => names.get(id) ?? unsupported());
}

function slidePart(parts: Map<string, Part>, index: number) {
  if (!Number.isInteger(index)) return unsupported();
  return slideParts(parts)[index] ?? unsupported();
}

export interface OfficeTextUnit {
  readonly text: string;
  readonly blocks: readonly {
    readonly id: string;
    readonly text: string;
    readonly target: OfficeTextTarget | null;
  }[];
  readonly signature: string;
}
export async function officeTextUnits(
  bytes: ArrayBuffer,
  kind: "pptx" | "docx",
): Promise<OfficeTextUnit[]> {
  const parts = await boundedZip(bytes, 48 * 1024 * 1024);
  if (!parts.has("[Content_Types].xml") || !parts.has("_rels/.rels")) return unsupported();
  const editable =
    bytes.byteLength <= OFFICE_EDIT_MAX_BYTES &&
    ![...parts.keys()].some((name) => /^_xmlsignatures\/|(?:^|\/)vbaProject\.bin$/i.test(name));
  const read = (name: string, slideIndex: number) =>
    paragraphs(xmlPart(parts, name), kind).map((p, index) => {
      const text = p.pieces.map((piece) => piece.value).join("");
      const target: OfficeTextTarget | null =
        !editable ||
        p.blocked ||
        !text ||
        p.pieces.some((piece) => piece.run.style !== p.pieces[0]?.run.style)
          ? null
          : kind === "pptx"
            ? p.shape
              ? { kind, slideIndex, shapeId: p.shape.id, text }
              : null
            : { kind, text };
      return { id: name + "#" + index, text, target };
    });
  if (kind === "docx")
    return read("word/document.xml", 0)
      .filter((block) => block.text)
      .map((block) => ({ text: block.text, signature: block.text, blocks: [block] }));
  return slideParts(parts).map((name, index) => {
    const blocks = read(name, index);
    const text = blocks.map((block) => block.text).join("\n");
    const signature = Array.from(sha256(parts.get(name)!.bytes)).join(".");
    return { text, blocks, signature };
  });
}
type Run = { style: string };
type Piece = {
  value: string;
  start: number;
  end: number;
  open: number;
  space: string | undefined;
  run: Run;
};
type Paragraph = { pieces: Piece[]; blocked: boolean; shape?: { id: string } };
function paragraphs(xml: string, kind: OfficeTextTarget["kind"]) {
  const ns = kind === "docx" ? W : A;
  const p = parser();
  const stack: SaxesTagNS[] = [];
  const out: Paragraph[] = [];
  const shapes: { id: string }[] = [];
  let para: Paragraph | undefined,
    run: Run | undefined,
    part: Piece | undefined,
    propStart = -1;
  let cnt = 0;
  p.on("opentag", (tag) => {
    if (++cnt > 400000 || stack.length > 128) unsupported();
    const parent = stack.at(-1);
    stack.push(tag);
    if (tag.uri === P && tag.local === "sp") shapes.push({ id: "" });
    const shape = shapes.at(-1);
    if (shape && tag.uri === P && tag.local === "cNvPr" && parent?.local === "nvSpPr")
      shape.id = tag.attributes.id?.value ?? "";
    if (tag.uri === ns && tag.local === "p") {
      if (para) unsupported();
      para = { pieces: [], blocked: false, ...(shape ? { shape } : {}) };
      out.push(para);
      run = undefined;
      if (
        kind === "docx" &&
        stack.some(
          (e) =>
            e.uri === W &&
            ["del", "ins", "moveFrom", "moveTo", "txbxContent", "sdt", "fldSimple"].includes(
              e.local,
            ),
        )
      )
        para.blocked = true;
    } else if (para) {
      if (tag.uri === ns && tag.local === "r") {
        if (!parent || parent.uri !== ns || parent.local !== "p") para.blocked = true;
        run = { style: "" };
      } else if (run && tag.uri === ns && tag.local === "rPr" && parent?.local === "r") {
        propStart = xml.lastIndexOf("<", p.position - 1);
      } else if (
        run &&
        tag.uri === ns &&
        tag.local === "t" &&
        parent?.local === "r" &&
        !tag.isSelfClosing
      ) {
        part = {
          value: "",
          start: p.position,
          end: p.position,
          open: xml.lastIndexOf("<", p.position - 1),
          space: tag.attributes["xml:space"]?.value,
          run,
        };
        para.pieces.push(part);
      } else if (parent?.uri === ns && parent.local === "r" && tag.local !== "t") {
        para.blocked = true;
      } else if (
        tag.uri === ns &&
        [
          "fld",
          "br",
          "tab",
          "drawing",
          "fldChar",
          "instrText",
          "ins",
          "del",
          "hyperlink",
          "sdt",
          "softHyphen",
          "sym",
          "hlinkClick",
          "hlinkMouseOver",
        ].includes(tag.local)
      ) {
        para.blocked = true;
      }
    }
  });
  p.on("text", (v) => {
    if (part) part.value += v;
  });
  p.on("cdata", () => {
    if (para) para.blocked = true;
  });
  p.on("comment", () => {
    if (part && para) para.blocked = true;
  });
  p.on("closetag", (tag) => {
    if (tag.uri === ns && tag.local === "t" && part) {
      part.end = xml.lastIndexOf("</", p.position - 1);
      part = undefined;
    }
    if (tag.uri === ns && tag.local === "rPr" && run && propStart >= 0) {
      run.style = xml.slice(propStart, p.position);
      propStart = -1;
    }
    if (tag.uri === ns && tag.local === "r") run = undefined;
    if (tag.uri === ns && tag.local === "p") para = undefined;
    if (tag.uri === P && tag.local === "sp") shapes.pop();
    stack.pop();
  });
  p.write(xml).close();
  return out;
}
function escape(s: string) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
function editXml(xml: string, target: OfficeTextTarget, replacement: string) {
  const found: { p: Paragraph; offset: number }[] = [];
  for (const p of paragraphs(xml, target.kind)) {
    if (
      target.kind === "pptx" &&
      (!p.shape || (target.shapeId !== undefined && target.shapeId !== p.shape.id))
    )
      continue;
    const value = p.pieces.map((s) => s.value).join("");
    for (
      let offset = value.indexOf(target.text);
      offset >= 0;
      offset = value.indexOf(target.text, offset + 1)
    ) {
      found.push({ p, offset });
      if (found.length > 1) unsupported();
    }
  }
  const only = found[0];
  if (!only || only.p.blocked) return unsupported();
  const left = only.offset,
    right = left + target.text.length;
  let offset = 0,
    style: string | undefined;
  const edits: { start: number; end: number; text: string }[] = [];
  for (const piece of only.p.pieces) {
    const start = offset;
    offset += piece.value.length;
    if (offset <= left || start >= right || !piece.value.length) continue;
    if (style !== undefined && style !== piece.run.style) unsupported();
    style = piece.run.style;
    const newText =
      piece.value.slice(0, Math.max(0, left - start)) +
      (start <= left ? replacement : "") +
      piece.value.slice(Math.max(0, right - start));
    edits.push({ start: piece.start, end: piece.end, text: escape(newText) });
    if (newText && /^\s|\s$/u.test(newText) && piece.space !== "preserve") {
      // All other XML is kept byte-for-byte. Absent xml:space means the new whitespace may be discarded.
      if (piece.space !== undefined) unsupported();
      edits.push({ start: piece.start - 1, end: piece.start - 1, text: ' xml:space="preserve"' });
    }
  }
  if (!edits.length) unsupported();
  let changed = xml;
  for (const e of edits.sort((a, b) => b.start - a.start))
    changed = changed.slice(0, e.start) + e.text + changed.slice(e.end);
  return changed;
}

export async function prepareOfficeTextEdit(
  bytes: ArrayBuffer,
  target: OfficeTextTarget,
  replacement: string,
) {
  if (bytes.byteLength > OFFICE_EDIT_MAX_BYTES)
    throw new Error("Office editing is limited to files under 5 MiB.");
  if (
    !target.text ||
    target.text.length > 16000 ||
    replacement.length > 16000 ||
    target.text === replacement ||
    /[\u0000-\u001F\uFFFE\uFFFF]/u.test(target.text + replacement) ||
    /[\uD800-\uDFFF]/u.test(replacement)
  )
    unsupported();
  const parts = await boundedZip(bytes, 16 * 1024 * 1024);
  if (
    !parts.has("[Content_Types].xml") ||
    !parts.has("_rels/.rels") ||
    [...parts.keys()].some((name) => /^_xmlsignatures\/|(?:^|\/)vbaProject\.bin$/i.test(name))
  )
    unsupported();
  // Only plain body text is editable in Word. If matching auxiliary text also exists, the
  // visible selection could be a header/footer/endnote instead; require an unambiguous source.
  if (target.kind === "docx") {
    for (const key of parts.keys()) {
      if (!/^word\/(?:header[^/]*|footer[^/]*|footnotes|endnotes)\.xml$/.test(key)) continue;
      if (
        paragraphs(xmlPart(parts, key), "docx").some((p) =>
          p.pieces
            .map((t) => t.value)
            .join("")
            .includes(target.text),
        )
      )
        unsupported();
    }
  }
  const part = target.kind === "docx" ? "word/document.xml" : slidePart(parts, target.slideIndex);
  const source = xmlPart(parts, part),
    revised = editXml(source, target, replacement);
  const zip = await JSZip.loadAsync(bytes);
  zip.file(part, revised, { createFolders: false, date: zip.file(part)!.date });
  const output = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
  if (output.byteLength > OFFICE_EDIT_MAX_BYTES) throw new Error("Edited document exceeds 5 MiB.");
  return { bytes: output, sourceSha256: officeSourceDigest(bytes) };
}
