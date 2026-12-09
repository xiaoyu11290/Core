// @effect-diagnostics nodeBuiltinImport:off -- Tests use actual inode/rename behavior and a tiny stored-ZIP fixture.
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vite-plus/test";
import { replaceOfficeTextPackage, validateOfficeTextPackage } from "./officeTextPackage.ts";

function doc(text: string, extra = "image", style = "b") {
  const parts = {
    "[Content_Types].xml": "<Types/>",
    "_rels/.rels": "<Relationships/>",
    "word/media/asset": "asset:" + extra,
    "word/document.xml":
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:' +
      style +
      "/></w:rPr><w:t>" +
      text +
      "</w:t></w:r></w:p></w:body></w:document>",
  };
  const local: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  for (const [name, value] of Object.entries(parts)) {
    const n = Buffer.from(name),
      v = Buffer.from(value),
      size = v.length,
      crc = crc32(v);
    const a = Buffer.alloc(30);
    a.writeUInt32LE(0x04034b50);
    a.writeUInt16LE(20, 4);
    a.writeUInt32LE(crc, 14);
    a.writeUInt32LE(size, 18);
    a.writeUInt32LE(size, 22);
    a.writeUInt16LE(n.length, 26);
    const b = Buffer.alloc(46);
    b.writeUInt32LE(0x02014b50);
    b.writeUInt16LE(20, 4);
    b.writeUInt16LE(20, 6);
    b.writeUInt32LE(crc, 16);
    b.writeUInt32LE(size, 20);
    b.writeUInt32LE(size, 24);
    b.writeUInt16LE(n.length, 28);
    b.writeUInt32LE(offset, 42);
    local.push(a, n, v);
    central.push(b, n);
    offset += a.length + n.length + size;
  }
  const cd = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
describe("guarded source Office package replacement", () => {
  it("allows only a text change in a single known XML part (not media/style/format/identical/invalid archives)", async () => {
    const a = doc("before");
    await expect(validateOfficeTextPackage(a, doc("after"), "test.docx")).resolves.toBeUndefined();
    for (const candidate of [
      doc("after", "changed"),
      doc("after", "image", "i"),
      a,
      Buffer.from("not office"),
    ]) {
      await expect(validateOfficeTextPackage(a, candidate, "test.docx")).rejects.toThrow();
    }
    await expect(validateOfficeTextPackage(a, doc("changed"), "test.pptx")).rejects.toThrow();
  });
  it("applies to an existing regular file, preserves mode, and rejects a second stale write without changing the new bytes", async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "core-office-test-")));
    const file = path.join(root, "draft.docx");
    try {
      const a = doc("before"),
        b = doc("after");
      await fs.writeFile(file, a, { mode: 0o640 });
      expect(await replaceOfficeTextPackage(file, b.toString("base64"), hash(a))).toBe(null);
      expect(await fs.readFile(file)).toEqual(b);
      expect((await fs.stat(file)).mode & 0o777).toBe(0o640);
      expect(await replaceOfficeTextPackage(file, doc("other").toString("base64"), hash(a))).toBe(
        "changed",
      );
      expect(await fs.readFile(file)).toEqual(b);
      expect(await fs.readdir(root)).toEqual(["draft.docx"]);
      await fs.symlink(file, path.join(root, "link.docx"));
      expect(
        await replaceOfficeTextPackage(path.join(root, "link.docx"), a.toString("base64"), hash(b)),
      ).toBe("external-path");
      await fs.link(file, path.join(root, "hard.docx"));
      expect(await replaceOfficeTextPackage(file, a.toString("base64"), hash(b))).toBe(
        "external-path",
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
