import { initWasm, openPresentation, paintSlide, presentationImageBlob } from "@betteroffice/pptx";
const content = document.querySelector("main");
const controls = document.querySelector("nav");
const [previous, next] = controls.querySelectorAll("button");
const page = controls.querySelector("span");
function applySystemFonts(primitives) {
  for (const item of primitives) {
    if (item.kind === "chart" || item.kind === "table") applySystemFonts(item.primitives);
    if (item.kind !== "textBox") continue;
    for (const line of item.lines) {
      for (const run of line.runs) {
        // A fallback face cannot use the original font's glyph advances for East Asian text.
        if (
          /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/u.test(run.text) ||
          run.glyphs.some((g) => !g.glyphId)
        )
          run.glyphs = [];
      }
    }
  }
}

window.showSlides = async (bytes, fail) => {
  await initWasm();
  const deck = openPresentation(bytes);
  const { slides, widthEmu, heightEmu } = deck.snapshot();
  const w = widthEmu / 9525,
    h = heightEmu / 9525;
  if (!slides.length || !(w > 0 && h > 0)) throw new Error("Missing slides");
  const scale = Math.min(2220 / Math.max(w, h), Math.sqrt(3300000 / (w * h)), 2.5);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  content.className = "deck";
  content.replaceChildren(canvas);
  const ctx = canvas.getContext("2d", { alpha: false });
  let index = 0,
    busy = false;
  async function show(at) {
    if (busy || at < 0 || at >= slides.length) return;
    busy = true;
    previous.disabled = next.disabled = true;
    const images = new Map();
    const resolveImage = async (asset) => {
      if (images.has(asset)) return images.get(asset);
      const blob = presentationImageBlob(deck.mediaBytes(asset));
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        images.set(asset, image);
        return image;
      } catch {
        return null;
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    const frame = deck.layoutSlide(at);
    applySystemFonts(frame.primitives);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await paintSlide(ctx, frame, scale, 1, {
      resolveImage,
      maxShadowPixels: canvas.width * canvas.height * 6,
    });
    index = at;
    page.textContent = at + 1 + " / " + slides.length;
    previous.disabled = at === 0;
    next.disabled = at === slides.length - 1;
    controls.hidden = false;
    busy = false;
  }
  previous.onclick = () => void show(index - 1).catch(fail);
  next.onclick = () => void show(index + 1).catch(fail);
  await show(0);
};
