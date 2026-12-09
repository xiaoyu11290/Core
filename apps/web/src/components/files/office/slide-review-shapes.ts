import type { DeckSnapshot } from "@betteroffice/pptx";
import { validBounds, type SlideReviewShape } from "../visualReview/geometry";

/** Retain only bounded, unambiguous, page-local OOXML objects, never a flattened group's private coordinates. */
export function reviewShapes(
  slide: DeckSnapshot["slides"][number],
  width: number,
  height: number,
): SlideReviewShape[] {
  if (width <= 0 || height <= 0 || slide.shapes.length > 96) return [];
  const out: SlideReviewShape[] = [];
  let remaining = 12_000;
  for (const shape of slide.shapes) {
    if (shape.hidden) continue;
    const g = shape.inherited ?? shape;
    // Complex transformations can overlap other objects. Fall back to region review for the page.
    if (shape.children.length || g.rotationDeg || g.flipH || g.flipV) return [];
    const bounds = {
      x: g.x / width,
      y: g.y / height,
      width: g.width / width,
      height: g.height / height,
    };
    if (!validBounds(bounds)) return [];
    const paragraphs = shape.textStories.flatMap((s) => s.paragraphs);
    // An editable quote must be a complete, exact single source paragraph.
    const value =
      paragraphs.length === 1 ? paragraphs[0]?.runs.map((r) => r.text).join("") : undefined;
    const text =
      value && value.length <= Math.min(1800, remaining) && shape.sourceId > 0 ? value : undefined;
    if (text) remaining -= text.length;
    out.push({
      id: String(shape.sourceId),
      name: shape.name.slice(0, 120) || shape.kind,
      bounds,
      ...(text ? { text } : {}),
    });
  }
  return out;
}
