// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { OFFICE_EDIT_MAX_BYTES } from "@t3tools/contracts";
import { SaxesParser } from "saxes";
import * as Yauzl from "yauzl";

const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
const reject = (): never => {
  throw new Error("Unsupported Office text edit.");
};
const hash = (bytes: Buffer) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

/** Require equal XML structure: only existing text nodes and their whitespace-preservation flag may change. */
function structure(bytes: Buffer, namespace: string) {
  const digest = NodeCrypto.createHash("sha256");
  const parser = new SaxesParser({ xmlns: true });
  const stack: boolean[] = [];
  let count = 0;
  const append = (value: unknown) => digest.update(JSON.stringify(value) + "\n");
  parser.on("doctype", reject);
  parser.on("opentag", (tag) => {
    if (++count > 400_000 || stack.length > 128 || stack.at(-1)) reject();
    const text = tag.uri === namespace && tag.local === "t";
    stack.push(text);
    const attrs = Object.values(tag.attributes).filter(
      (a) => !(text && a.name === "xml:space" && a.value === "preserve"),
    );
    append(["open", tag.name, attrs.map((a) => [a.name, a.value])]);
  });
  parser.on("closetag", (tag) => {
    stack.pop();
    append(["close", tag.name]);
  });
  parser.on("text", (value) => {
    if (!stack.at(-1)) append(["text", value]);
  });
  parser.on("comment", (value) => append(["comment", value]));
  parser.on("cdata", (value) => append(["cdata", value]));
  parser.on("processinginstruction", (value) => append(["pi", value]));
  parser.write(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).close();
  return digest.digest("hex");
}

async function members(bytes: Buffer, editable: RegExp) {
  const zip = await new Promise<Yauzl.ZipFile>((resolve, rejectOpen) =>
    Yauzl.fromBuffer(
      bytes,
      { lazyEntries: true, strictFileNames: true, validateEntrySizes: true },
      (err, result) => (err ? rejectOpen(err) : resolve(result)),
    ),
  );
  const result = new Map<string, { digest: string; bytes?: Buffer }>();
  let expanded = 0;
  try {
    if (zip.entryCount > 2048 || zip.entryCount < 3) reject();
    await new Promise<void>((resolve, rejectEntry) => {
      zip.once("error", rejectEntry);
      zip.once("end", resolve);
      zip.on("entry", (entry: Yauzl.Entry) => {
        void (async () => {
          const n = entry.fileName;
          if (
            result.has(n) ||
            n.length > 1024 ||
            /(?:^|\/)vbaProject\.bin$|^_xmlsignatures\//i.test(n) ||
            entry.generalPurposeBitFlag & 1
          )
            reject();
          expanded += entry.uncompressedSize;
          if (expanded > 50 * 1024 * 1024 || entry.uncompressedSize > 16 * 1024 * 1024) reject();
          const s = await new Promise<import("node:stream").Readable>((res, rej) =>
            zip.openReadStream(entry, (e, v) => (e ? rej(e) : res(v))),
          );
          const h = NodeCrypto.createHash("sha256");
          const parts: Buffer[] = [];
          let l = 0;
          for await (const data of s) {
            const buf = Buffer.from(data);
            l += buf.length;
            if (l > entry.uncompressedSize) reject();
            h.update(buf);
            if (editable.test(n)) parts.push(buf);
          }
          if (l !== entry.uncompressedSize) reject();
          result.set(n, {
            digest: h.digest("hex"),
            ...(editable.test(n) ? { bytes: Buffer.concat(parts) } : {}),
          });
          zip.readEntry();
        })().catch(rejectEntry);
      });
      zip.readEntry();
    });
    return result;
  } finally {
    zip.close();
  }
}

export async function officeReferenceText(bytes: Buffer) {
  const parts = await members(
    bytes,
    /^(?:word\/document\.xml|ppt\/slides\/slide\d+\.xml|.*\.rels)$/u,
  );
  let text = "";
  for (const [name, value] of parts) {
    if (!value.bytes || text.length >= 512_000) continue;
    const parser = new SaxesParser({ xmlns: true });
    parser.on("doctype", reject);
    let include = false;
    parser.on("opentag", (tag) => {
      include = (tag.uri === word || tag.uri === drawing) && tag.local === "t";
      if (
        name.endsWith(".rels") &&
        tag.local === "Relationship" &&
        tag.attributes.TargetMode?.value === "External"
      ) {
        const target = tag.attributes.Target?.value;
        if (target && text.length < 512_000) text += "\n" + JSON.stringify(target) + "\n";
      }
    });
    parser.on("text", (value) => {
      if (include && text.length < 512_000) text += value;
    });
    parser.on("closetag", (tag) => {
      include = false;
      if (tag.local === "p" && text.length < 512_000) text += "\n";
    });
    parser.write(new TextDecoder("utf-8", { fatal: true }).decode(value.bytes)).close();
  }
  return text.slice(0, 512_000);
}

/** Not a generic byte-write API: require an existing Office package whose only change is
 * text inside one supported part. Compare actual expanded contents, not trusted ZIP headers. */
export async function validateOfficeTextPackage(before: Buffer, after: Buffer, name: string) {
  const ppt = /\.pptx$/i.test(name);
  if (
    (!ppt && !/\.docx$/i.test(name)) ||
    [before, after].some(
      (b) => b.length < 22 || b.length > OFFICE_EDIT_MAX_BYTES || b.readUInt32LE(0) !== 0x04034b50,
    )
  )
    reject();
  const editable = ppt ? /^ppt\/slides\/[^/]+\.xml$/ : /^word\/document\.xml$/;
  const a = await members(before, editable),
    b = await members(after, editable);
  for (const required of [
    "[Content_Types].xml",
    "_rels/.rels",
    ppt ? "ppt/presentation.xml" : "word/document.xml",
  ])
    if (!a.has(required)) reject();
  if (a.size !== b.size) reject();
  let changed = 0;
  for (const [key, old] of a) {
    const next = b.get(key);
    if (!next) throw new Error("Office package parts changed.");
    if (old.digest === next.digest) continue;
    if (
      !old.bytes ||
      !next.bytes ||
      ++changed > 1 ||
      structure(old.bytes, ppt ? drawing : word) !== structure(next.bytes, ppt ? drawing : word)
    )
      reject();
  }
  if (changed !== 1) reject();
}

export async function replaceOfficeTextPackage(
  file: string,
  b64: string,
  expected: string,
): Promise<"changed" | "external-path" | null> {
  if (b64.length > 4 * Math.ceil(OFFICE_EDIT_MAX_BYTES / 3) || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64))
    reject();
  const next = Buffer.from(b64, "base64");
  if (next.toString("base64") !== b64 || next.length > OFFICE_EDIT_MAX_BYTES) reject();
  const dir = NodePath.dirname(file);
  if ((await NodeFSP.realpath(dir)) !== dir) return "external-path";
  const initial = await NodeFSP.lstat(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!initial) return "changed";
  if (!initial.isFile() || initial.nlink !== 1) return "external-path";
  if (initial.size > OFFICE_EDIT_MAX_BYTES) return "changed";
  const handle = await NodeFSP.open(
    file,
    NodeFS.constants.O_RDONLY |
      (NodeFS.constants.O_NOFOLLOW ?? 0) |
      (NodeFS.constants.O_NONBLOCK ?? 0),
  );
  try {
    const actual = await handle.stat();
    if (
      !actual.isFile() ||
      actual.nlink !== 1 ||
      actual.dev !== initial.dev ||
      actual.ino !== initial.ino ||
      actual.size > OFFICE_EDIT_MAX_BYTES
    )
      return "changed";
    const buf = Buffer.alloc(actual.size + 1);
    let offset = 0;
    while (offset < buf.length) {
      const read = await handle.read(buf, offset, buf.length - offset, offset);
      if (!read.bytesRead) break;
      offset += read.bytesRead;
    }
    const bytes = buf.subarray(0, offset);
    if (offset !== actual.size || hash(bytes) !== expected) return "changed";
    await validateOfficeTextPackage(bytes, next, file);
    const stage = await NodeFSP.mkdtemp(NodePath.join(dir, ".core-office-"));
    try {
      const staged = NodePath.join(stage, "next");
      await NodeFSP.writeFile(staged, next, { flag: "wx", mode: actual.mode });
      await NodeFSP.chmod(staged, actual.mode);
      // Hash again after ZIP validation/staging and verify that the named file is still this inode.
      let reread = 0;
      while (reread < buf.length) {
        const r = await handle.read(buf, reread, buf.length - reread, reread);
        if (!r.bytesRead) break;
        reread += r.bytesRead;
      }
      const now = await NodeFSP.lstat(file).catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return null;
        throw e;
      });
      if (
        reread !== actual.size ||
        hash(buf.subarray(0, reread)) !== expected ||
        !now ||
        !now.isFile() ||
        now.nlink !== 1 ||
        now.dev !== actual.dev ||
        now.ino !== actual.ino ||
        now.mtimeMs !== actual.mtimeMs ||
        now.ctimeMs !== actual.ctimeMs ||
        (await NodeFSP.realpath(dir)) !== dir
      )
        return "changed";
      await NodeFSP.rename(staged, file);
      return null;
    } finally {
      await NodeFSP.rm(stage, { recursive: true, force: true });
    }
  } finally {
    await handle.close();
  }
}
