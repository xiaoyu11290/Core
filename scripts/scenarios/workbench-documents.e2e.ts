import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import JSZip from "jszip";
import { testDeck } from "../../apps/web/src/components/files/office/slide-test-fixture.ts";
import { runPromise, test, WEB } from "./t3.ts";

function report(text: string) {
  return new JSZip()
    .file(
      "[Content_Types].xml",
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    )
    .file(
      "_rels/.rels",
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    )
    .file(
      "word/document.xml",
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:p><w:r><w:t>Keep this paragraph</w:t></w:r></w:p></w:body></w:document>`,
    )
    .generateAsync({ type: "uint8array" });
}

test(
  "Compare slides, paragraphs and sandboxed pages and adopt only compatible content",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const deck = (text: string) =>
      testDeck([
        { text, family: "Arial" },
        { text: "Unchanged", family: "Arial" },
      ]);
    const root = await t3.project("Editions", {
      "deck.pptx": await deck("Original title"),
      "paper.docx": await report("Original paragraph"),
      "index.html":
        "<style>h1{color:darkblue}</style><h1>Original site</h1><script>document.body.replaceChildren()</script>",
    });
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const save = async (name: string) => {
      await browser.locator("main input[list]").first().fill(name);
      await button("Save current version").tap();
      await expect(screen.getByText(/first two versions are identical/i)).toBeVisible();
    };
    await t3.open();
    await expect(screen.getByRole("heading", /Editions-Core/)).toBeVisible();
    await button("Work center").tap();
    await screen.getByRole("link", "Versions", { exact: true }).tap();
    for (const name of ["deck.pptx", "paper.docx"]) {
      await save(name);
      const slides = name.endsWith("pptx");
      const replacement = slides ? await deck("Edited title") : await report("Corrected paragraph");
      const path = root + "/" + name;
      await runPromise(
        Effect.gen(function* () {
          yield* (yield* FileSystem.FileSystem).writeFile(path, replacement);
        }),
      );
      await button("Refresh").tap();
      await expect(button("Use text 1")).toBeVisible();
      await button("Use text 1").tap();
      await expect(browser.locator("main canvas[width]").first()).toBeVisible();
      await expect(browser.locator("main canvas[width]").nth(1)).toBeVisible();
      await app.screenshot(slides ? "slide-text" : "document-paragraph");
      await button("Apply to working file").tap();
      await expect(screen.getByText(/Compare versions · v3/)).toBeVisible();
      const file = await runPromise(
        Effect.gen(function* () {
          return yield* (yield* FileSystem.FileSystem).readFile(path);
        }),
      );
      const parts = await JSZip.loadAsync(file);
      const xml = await parts
        .file(slides ? "ppt/slides/slide1.xml" : "word/document.xml")!
        .async("string");
      expect(xml).toContain(slides ? "Original title" : "Original paragraph");
      expect(xml).toContain(slides ? "Unchanged" : "Keep this paragraph");
      await button("All files").tap();
      await button("Save version").tap();
    }
    await save("index.html");
    const frame = browser.locator("main iframe").first();
    await expect(frame).toHaveAttribute("sandbox", "");
    const content = await frame.getAttribute("srcdoc");
    expect(content).toContain("Original site");
    expect(content).not.toContain("<script");
    await app.screenshot("page-comparison");
  },
);
