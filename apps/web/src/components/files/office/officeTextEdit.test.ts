import { describe, expect, it } from "vite-plus/test";
import JSZip from "jszip";
import { prepareOfficeTextEdit, officeSourceDigest, officeTextUnits } from "./officeTextEdit";
import { proposalPath, proposalPrompt, proposalReplacement } from "./officeProposal";
const w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  p = "http://schemas.openxmlformats.org/presentationml/2006/main",
  a = "http://schemas.openxmlformats.org/drawingml/2006/main",
  r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  pr = "http://schemas.openxmlformats.org/package/2006/relationships";
async function pack(parts: Record<string, string>) {
  const z = new JSZip();
  for (const [name, value] of Object.entries({
    "[Content_Types].xml": "<Types/>",
    "_rels/.rels": "<Relationships/>",
    "media/asset.bin": "unchanged",
    ...parts,
  }))
    z.file(name, value, { createFolders: false });
  return z.generateAsync({ type: "arraybuffer" });
}
const doc = (body: string) =>
  '<w:document xmlns:w="' + w + '"><w:body>' + body + "</w:body></w:document>";
const run = (text: string, style = "") => "<w:r>" + style + "<w:t>" + text + "</w:t></w:r>";
const paper = (body: string) => pack({ "word/document.xml": doc(body) });
describe("Office selection replacement", () => {
  it("revises only exact text across matching styled runs; XML markup, remaining parts and source bytes survive", async () => {
    const style = "<w:rPr><w:b/></w:rPr>",
      body = "<w:p>" + run("First &amp; ", style) + run("last!", style) + "</w:p>";
    const original = await paper(body),
      { bytes, sourceSha256 } = await prepareOfficeTextEdit(
        original,
        { kind: "docx", text: "& last" },
        "X<&>",
      );
    expect(sourceSha256).toBe(officeSourceDigest(original));
    expect((await officeTextUnits(original, "docx")).map((unit) => unit.text)).toEqual([
      "First & last!",
    ]);
    expect((await officeTextUnits(bytes, "docx")).map((unit) => unit.text)).toEqual([
      "First X<&>!",
    ]);
    const z = await JSZip.loadAsync(bytes);
    expect(await z.file("word/document.xml")!.async("string")).toBe(
      doc(body.replace("First &amp; ", "First X&lt;&amp;&gt;").replace("last!", "!")),
    );
    expect(await z.file("media/asset.bin")!.async("string")).toBe("unchanged");
    expect(await (await JSZip.loadAsync(original)).file("word/document.xml")!.async("string")).toBe(
      doc(body),
    );
  });
  it("rejects ambiguous, mixed style, complex or missing selections instead of modifying a best guess", async () => {
    for (const [body, text] of [
      ["<w:p>" + run("one one") + "</w:p>", "one"],
      ["<w:p>" + run("one") + run("two", "<w:rPr><w:b/></w:rPr>") + "</w:p>", "onetwo"],
      ["<w:p><w:hyperlink>" + run("one") + "</w:hyperlink></w:p>", "one"],
      ["<w:p>" + run("one") + "</w:p>", "absent"],
    ]) {
      await expect(
        prepareOfficeTextEdit(await paper(body!), { kind: "docx", text: text! }, "new"),
      ).rejects.toThrow(/selection/);
    }
  });
  it("preserves leading/trailing whitespace", async () => {
    const { bytes } = await prepareOfficeTextEdit(
      await paper("<w:p>" + run("old") + "</w:p>"),
      { kind: "docx", text: "old" },
      " new ",
    );
    expect(
      await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string"),
    ).toContain('<w:t xml:space="preserve"> new </w:t>');
  });
  it("uses slide relationship order and shape identity, never a guessed page number", async () => {
    const shape = (id: string) =>
      '<p:sp><p:nvSpPr><p:cNvPr id="' +
      id +
      '"/></p:nvSpPr><p:txBody><a:p><a:r><a:t>Title</a:t></a:r></a:p></p:txBody></p:sp>';
    const slide =
      '<p:sld xmlns:p="' + p + '" xmlns:a="' + a + '">' + shape("7") + shape("9") + "</p:sld>";
    const original = await pack({
      "ppt/presentation.xml":
        '<p:presentation xmlns:p="' +
        p +
        '" xmlns:r="' +
        r +
        '"><p:sldIdLst><p:sldId r:id="second"/></p:sldIdLst></p:presentation>',
      "ppt/_rels/presentation.xml.rels":
        '<Relationships xmlns="' +
        pr +
        '"><Relationship Id="second" Type="' +
        r +
        '/slide" Target="slides/slide2.xml"/></Relationships>',
      "ppt/slides/slide1.xml": slide,
      "ppt/slides/slide2.xml": slide,
    });
    const tgt = { kind: "pptx" as const, slideIndex: 0, text: "Title" };
    await expect(prepareOfficeTextEdit(original, tgt, "Changed")).rejects.toThrow(/selection/);
    const { bytes } = await prepareOfficeTextEdit(original, { ...tgt, shapeId: "9" }, "Changed");
    const z = await JSZip.loadAsync(bytes);
    const units = await officeTextUnits(bytes, "pptx");
    expect(units.map((u) => u.text)).toEqual(["Title\nChanged"]);
    expect(units[0]?.blocks[1]?.target).toMatchObject({
      slideIndex: 0,
      shapeId: "9",
      text: "Changed",
    });
    expect(await z.file("ppt/slides/slide1.xml")!.async("string")).toBe(slide);
    expect(await z.file("ppt/slides/slide2.xml")!.async("string")).toBe(
      slide.replace(shape("9"), shape("9").replace("Title", "Changed")),
    );
  });
  it("accepts only this request and revision; proposal content cannot choose a target path", () => {
    const offer = {
      requestId: "01234567-89ab-4cde-b123-456789abcdef",
      sourceSha256: "c".repeat(64),
    };
    const prompt = proposalPrompt(
      offer,
      "slides/roadmap.pptx",
      "thread-1",
      { kind: "pptx", slideIndex: 1, shapeId: "5", text: "Uplift" },
      "translate",
    );
    expect(prompt).toContain(proposalPath(offer));
    expect(prompt).toContain("thread-1");
    expect(proposalReplacement(offer, JSON.stringify({ ...offer, replacement: "增长" }))).toBe(
      "增长",
    );
    for (const other of [
      { requestId: "other" },
      { sourceSha256: "stale" },
      { file: "some/other.docx" },
      { replacement: 123 },
    ]) {
      expect(() =>
        proposalReplacement(offer, JSON.stringify({ ...offer, replacement: "x", ...other })),
      ).toThrow();
    }
  });
});
