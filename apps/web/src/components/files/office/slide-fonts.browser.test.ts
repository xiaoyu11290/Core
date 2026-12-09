import { testDeck as deck } from "./slide-test-fixture";
import { initWasm, openPresentation } from "@betteroffice/pptx";
import { expect, it } from "vite-plus/test";
import { slideFonts } from "./slide-fonts";
import { deckText } from "./slide-text";

it("lays slide text out with heavy stand-ins and script fallbacks, and draws text no bundled face covers whole", async () => {
  await initWasm();
  const bytes = await deck([
    { text: "Plain", family: "Arial" },
    { text: "Heavy", family: "Arial Black" },
    { text: "日本語のテキスト", family: "Times New Roman" },
    { text: "ภาษาไทย", family: "Arial" },
  ]);
  const handle = openPresentation(bytes);
  const fonts = slideFonts(handle, document.fonts);

  await fonts.load(deckText(bytes, handle.snapshot()));

  const frame = await fonts.layout(0);
  const [plain, heavy, japanese, thai] = frame.primitives.flatMap((primitive) =>
    primitive.kind === "textBox" ? primitive.lines.flatMap((line) => line.runs) : [],
  );

  // Arial Black's only stand-in is a bold face, which its regular text draws with rather than Arial's.
  expect(heavy?.fontFamily).not.toBe(plain?.fontFamily);
  expect(plain?.glyphs).toHaveLength(5);
  expect(japanese?.fontFamily).not.toBe(plain?.fontFamily);
  expect(japanese?.glyphs.length).toBeGreaterThan(0);
  expect(japanese?.glyphs.some((glyph) => glyph.glyphId === 0)).toBe(false);
  expect(thai?.text).toBe("ภาษาไทย");
  expect(thai?.glyphs).toEqual([]);
});
