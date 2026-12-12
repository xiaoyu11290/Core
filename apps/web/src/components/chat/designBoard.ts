import { randomUUID } from "~/lib/utils";
export type Point = { x: number; y: number };
type Mark = "box" | "ellipse" | "arrow" | "pen" | "text" | "pin" | "image";
export type Layer = Point & {
  kind: Mark;
  id: string;
  w: number;
  h: number;
  color: string;
  text?: string;
  image?: string;
  path?: string;
  inkWidth?: number;
  inkHeight?: number;
  filled?: boolean;
  bold?: boolean;
  flipX?: boolean;
  flipY?: boolean;
};
export type Board = { width: number; height: number; items: Layer[] };
export const emptyBoard: Board = { width: 1440, height: 900, items: [] };
export const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
export function mark(kind: Mark, a: Point, b: Point, color: string): Layer {
  const id = randomUUID();
  if (kind === "pin") return { kind, id, x: a.x - 18, y: a.y - 18, w: 36, h: 36, color };
  if (kind === "text") return { kind, id, x: a.x, y: a.y - 16, w: 180, h: 32, color };
  return {
    kind,
    id,
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.max(1, Math.abs(a.x - b.x)),
    h: Math.max(1, Math.abs(a.y - b.y)),
    flipX: a.x > b.x,
    flipY: a.y > b.y,
    color,
  };
}

export function stroke(points: Point[], color: string): Layer {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const layer = mark("pen", { x: left, y: top }, { x: right, y: bottom }, color);
  const path = points.map((p) => p.x - left + "," + (p.y - top)).join(" ");
  return {
    ...layer,
    inkWidth: layer.w,
    inkHeight: layer.h,
    path: points.length === 1 ? "0,0 0.1,0.1" : path,
  };
}

export function moveLayer(layer: Layer, delta: Point, board: Board, snap = 0) {
  const position = (value: number, limit: number) => {
    if (snap > 0 && limit > 0) {
      for (const target of [0, limit / 2, limit])
        if (Math.abs(target - value) <= snap) return target;
    }
    return clamp(value, limit);
  };
  return {
    ...layer,
    x: position(layer.x + delta.x, board.width - layer.w),
    y: position(layer.y + delta.y, board.height - layer.h),
  };
}

export function resizeLayer(layer: Layer, p: Point, board: Board) {
  const w = clamp(Math.max(8, p.x - layer.x), board.width - layer.x);
  const h = clamp(Math.max(8, p.y - layer.y), board.height - layer.y);
  if (layer.kind === "image" || layer.kind === "text" || layer.kind === "pen") {
    const scale = Math.min(w / layer.w, h / layer.h);
    return { ...layer, w: layer.w * scale, h: layer.h * scale };
  }
  return { ...layer, w, h };
}

export function fitBoard(board: Board, width: number, height: number): Board {
  const ratio = Math.min(width / board.width, height / board.height);
  const dx = (width - board.width * ratio) / 2,
    dy = (height - board.height * ratio) / 2;
  return {
    width,
    height,
    items: board.items.map((item) => {
      const w = item.kind === "pin" ? item.w : item.w * ratio;
      const h = item.kind === "pin" ? item.h : item.h * ratio;
      return {
        ...item,
        w,
        h,
        x: clamp(dx + (item.x + item.w / 2) * ratio - w / 2, width - w),
        y: clamp(dy + (item.y + item.h / 2) * ratio - h / 2, height - h),
      };
    }),
  };
}

export function boardFeedback(board: Board, zh: boolean) {
  const pins = board.items.filter((i) => i.kind === "pin");
  if (!pins.length) return "";
  const title = zh
    ? "画布批注（从左上角起，横向、纵向百分比）"
    : "Canvas feedback (x, y from top left)";
  return (
    [
      title + " · " + board.width + " × " + board.height,
      ...pins.map((i, n) => {
        const x = Math.round(((i.x + i.w / 2) * 100) / board.width),
          y = Math.round(((i.y + i.h / 2) * 100) / board.height);
        return "#" + (n + 1) + " (" + x + "%, " + y + "%) " + (i.text ?? "").trim();
      }),
    ].join("\n") + "\n"
  );
}
