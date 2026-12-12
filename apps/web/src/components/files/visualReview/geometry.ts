import type { OfficeProposal } from "../office/officeProposal";

/** Normalized page/image coordinates. Never persist viewport pixels or signed asset URLs. */
export interface ReviewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface ReviewPoint {
  x: number;
  y: number;
}
export interface SlideReviewShape {
  id: string;
  name: string;
  bounds: ReviewRect;
  text?: string;
}
export interface VisualFileSource {
  path: string;
  kind: "pptx" | "docx" | "image" | "pdf";
  revision: string | null;
  attachmentId?: string;
}
export interface VisualSelection {
  pageIndex: number;
  bounds: ReviewRect;
  quote?: string;
  shape?: SlideReviewShape;
  slidePart?: string;
  outline?: readonly ReviewPoint[];
}
export type ReviewIntent = "ask" | "modify";
export type VisualMark = {
  id: string;
  selection: VisualSelection;
  comment: string;
  intent: ReviewIntent;
  proposal?: OfficeProposal;
};

const clampUnit = (x: number) => Math.max(0, Math.min(1, x));
export function pointAt(box: DOMRect, x: number, y: number): ReviewPoint {
  return { x: clampUnit((x - box.left) / box.width), y: clampUnit((y - box.top) / box.height) };
}
export function normalizedRect(a: ReviewPoint, b: ReviewPoint): ReviewRect {
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x, b.x) - x, height: Math.max(a.y, b.y) - y };
}
export function regionForPoint(point: ReviewPoint): ReviewRect {
  const x = clampUnit(point.x - 0.035),
    y = clampUnit(point.y - 0.035);
  return { x, y, width: Math.min(1 - x, 0.07), height: Math.min(1 - y, 0.07) };
}
function intersects(a: ReviewRect, b: ReviewRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
/** A selection that touches multiple objects is a region, never a guessed text edit. */
export function matchShape(
  rect: ReviewRect,
  shapes: readonly SlideReviewShape[],
): SlideReviewShape | undefined {
  const hits = shapes.filter((s) => intersects(s.bounds, rect));
  const shape = hits.length === 1 ? hits[0] : undefined;
  if (!shape) return;
  const b = shape.bounds;
  const inside =
    rect.x >= b.x &&
    rect.y >= b.y &&
    rect.x + rect.width <= b.x + b.width &&
    rect.y + rect.height <= b.y + b.height;
  const overlap =
    Math.max(0, Math.min(rect.x + rect.width, b.x + b.width) - Math.max(rect.x, b.x)) *
    Math.max(0, Math.min(rect.y + rect.height, b.y + b.height) - Math.max(rect.y, b.y));
  return inside ||
    (overlap >= 0.55 * rect.width * rect.height && overlap >= 0.65 * b.width * b.height)
    ? shape
    : undefined;
}
export function validBounds(value: unknown): value is ReviewRect {
  if (!value || typeof value !== "object") return false;
  const r = value as ReviewRect;
  return (
    [r.x, r.y, r.width, r.height].every(
      (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1,
    ) &&
    r.width > 0 &&
    r.height > 0 &&
    r.x + r.width <= 1.000001 &&
    r.y + r.height <= 1.000001
  );
}
export function reviewStoreKey(
  scope: string | undefined,
  target: unknown,
  file: VisualFileSource,
): string | null {
  return scope && (file.attachmentId || file.revision)
    ? JSON.stringify([scope, target, file.kind, file.attachmentId ?? file.path, file.revision])
    : null;
}

type SelectionArea = Pick<VisualSelection, "bounds" | "shape" | "outline">;

export function completeSelection(
  path: readonly ReviewPoint[],
  width: number,
  height: number,
  shapes: readonly SlideReviewShape[],
): SelectionArea | undefined {
  const start = path[0],
    end = path.at(-1);
  if (!start || !end || width <= 0 || height <= 0) return;
  let left = start.x,
    top = start.y,
    right = left,
    bottom = top,
    area = 0;
  let previous = end;
  for (const point of path) {
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
    top = Math.min(top, point.y);
    bottom = Math.max(bottom, point.y);
    area += previous.x * point.y - previous.y * point.x;
    previous = point;
  }
  const w = (right - left) * width,
    h = (bottom - top) * height;
  if (Math.max(w, h) < 4) {
    const hits = shapes.filter(
      ({ bounds: b }) =>
        end.x >= b.x && end.x <= b.x + b.width && end.y >= b.y && end.y <= b.y + b.height,
    );
    const shape = hits.length === 1 ? hits[0] : undefined;
    return shape ? { bounds: shape.bounds, shape } : { bounds: regionForPoint(end) };
  }
  const dx = Math.abs(end.x - start.x) * width,
    dy = Math.abs(end.y - start.y) * height;
  const closed =
    path.length >= 5 &&
    Math.min(w, h) >= 6 &&
    Math.hypot(dx, dy) < Math.hypot(w, h) * 0.38 &&
    Math.abs(area) > 0.6 * (right - left) * (bottom - top);
  if (!closed && Math.min(dx, dy) < 1) return;
  const bounds = closed
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : normalizedRect(start, end);
  if (!validBounds(bounds)) return;
  const shape = matchShape(bounds, shapes);
  const result: SelectionArea = { bounds };
  if (shape) result.shape = shape;
  if (closed) {
    const length = Math.min(96, path.length);
    result.outline = Array.from(
      { length },
      (_, i) => path[Math.floor((i * path.length) / length)]!,
    );
  }
  return result;
}

export function validOutline(points: unknown): points is ReviewPoint[] {
  return (
    Array.isArray(points) &&
    points.length >= 4 &&
    points.length <= 96 &&
    points.every(
      (point: ReviewPoint) =>
        point &&
        Number.isFinite(point.x) &&
        point.x >= 0 &&
        point.x <= 1 &&
        Number.isFinite(point.y) &&
        point.y >= 0 &&
        point.y <= 1,
    )
  );
}
