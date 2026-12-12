import { CORE_VERSION_PAGE_BYTES, type CoreVersionsView } from "@t3tools/contracts";
import {
  officeSourceDigest,
  officeTextUnits,
  type OfficeTextUnit,
} from "../files/office/officeTextEdit";

export type VersionSource = { label: string; path: string; hash: string; versionId?: string };
type Chunk = Extract<CoreVersionsView, { kind: "read" }>;
export interface Preview {
  source: VersionSource;
  data: ArrayBuffer;
  kind: "pptx" | "docx" | "xlsx" | "html" | "text" | "image" | "binary";
  text?: string;
  units?: OfficeTextUnit[];
}
const previewLimit = 16 * 1024 * 1024;
export function splitLines(source: string) {
  return source.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/gu) ?? [];
}
export async function loadPreview(
  source: VersionSource,
  read: (offset: number) => Promise<Chunk>,
  signal: AbortSignal,
): Promise<Preview> {
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  for (let offset = 0; ;) {
    signal.throwIfAborted();
    const chunk = await read(offset);
    signal.throwIfAborted();
    if (chunk.size > previewLimit) throw new Error("large");
    bytes ??= new Uint8Array(chunk.size);
    if (
      source.hash !== chunk.hash ||
      chunk.offset !== offset ||
      chunk.size !== bytes.byteLength ||
      chunk.path !== source.path ||
      chunk.contentBase64.length > 4 * Math.ceil(CORE_VERSION_PAGE_BYTES / 3)
    )
      throw new Error("stale");
    const decoded = atob(chunk.contentBase64);
    if (decoded.length !== Math.min(CORE_VERSION_PAGE_BYTES, chunk.size - offset))
      throw new Error("stale");
    for (let i = 0; i < decoded.length; i++) bytes[offset + i] = decoded.charCodeAt(i);
    offset += decoded.length;
    if (offset === chunk.size && chunk.nextOffset === null) break;
    if (chunk.nextOffset !== offset || !decoded.length) throw new Error("stale");
  }
  const data = bytes.buffer;
  if (officeSourceDigest(data) !== source.hash) throw new Error("stale");
  const value = { source, data };
  const suffix = source.path.toLowerCase().split(".").pop();
  if (suffix === "pptx" || suffix === "docx") {
    try {
      return { ...value, kind: suffix, units: await officeTextUnits(data, suffix) };
    } catch {
      return { ...value, kind: suffix };
    }
  }
  if (suffix === "xlsx") return { ...value, kind: suffix };
  if (suffix && ["png", "gif", "jpg", "jpeg", "webp", "bmp", "avif"].includes(suffix))
    return { ...value, kind: "image" };
  if (!bytes.includes(0) && bytes.length <= 2 * 1024 * 1024) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { ...value, kind: suffix === "html" || suffix === "htm" ? "html" : "text", text };
    } catch {
      return { ...value, kind: "binary" };
    }
  }
  return { ...value, kind: "binary" };
}

export type ChangeGroup = {
  oldStart: number;
  oldEnd: number;
  currentStart: number;
  currentEnd: number;
};
export function lineChanges(old: readonly string[], current: readonly string[]): ChangeGroup[] {
  let first = 0,
    lastA = old.length,
    lastB = current.length;
  while (first < lastA && first < lastB && old[first] === current[first]) first++;
  while (lastA > first && lastB > first && old[lastA - 1] === current[lastB - 1]) {
    lastA--;
    lastB--;
  }
  if (first === lastA && first === lastB) return [];
  const height = lastA - first,
    width = lastB - first;
  // A whole changed middle stays reversible even when a character-by-character diff is too costly.
  if (!height || !width || height * width > 1200000)
    return [{ oldStart: first, oldEnd: lastA, currentStart: first, currentEnd: lastB }];
  const stride = width + 1;
  const lengths = new Uint32Array((height + 1) * stride);
  for (let i = height - 1; i >= 0; i--) {
    for (let j = width - 1; j >= 0; j--) {
      const p = i * stride + j;
      lengths[p] =
        old[first + i] === current[first + j]
          ? lengths[p + stride + 1]! + 1
          : Math.max(lengths[p + 1]!, lengths[p + stride]!);
    }
  }
  const pieces: ChangeGroup[] = [];
  let i = 0,
    j = 0;
  while (i < height || j < width) {
    if (i < height && j < width && old[first + i] === current[first + j]) {
      i++;
      j++;
      continue;
    }
    const a = i,
      b = j;
    while (i < height || j < width) {
      if (i < height && j < width && old[first + i] === current[first + j]) break;
      if (
        i === height ||
        (j < width && lengths[i * stride + j + 1]! > lengths[(i + 1) * stride + j]!)
      )
        j++;
      else i++;
    }
    pieces.push({
      oldStart: first + a,
      oldEnd: first + i,
      currentStart: first + b,
      currentEnd: first + j,
    });
  }
  return pieces;
}

export function adoptLines(
  old: readonly string[],
  current: readonly string[],
  groups: readonly ChangeGroup[],
  selection: ReadonlySet<number>,
) {
  let cursor = 0;
  const result: string[] = [];
  for (const [index, group] of groups.entries()) {
    if (!selection.has(index)) continue;
    result.push(
      current.slice(cursor, group.currentStart).join(""),
      old.slice(group.oldStart, group.oldEnd).join(""),
    );
    cursor = group.currentEnd;
  }
  result.push(current.slice(cursor).join(""));
  return result.join("");
}
