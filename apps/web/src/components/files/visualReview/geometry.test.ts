import { expect, it } from "vite-plus/test";
import {
  matchShape,
  completeSelection,
  normalizedRect,
  pointAt,
  regionForPoint,
  reviewStoreKey,
  validBounds,
} from "./geometry";
it("anchors points to displayed content, not viewport, DPR or drag direction", () => {
  const a = { left: 80, top: 40, width: 200, height: 100 } as DOMRect,
    b = { left: 0, top: 70, width: 100, height: 50 } as DOMRect;
  expect(normalizedRect(pointAt(a, 180, 115), pointAt(a, 130, 65))).toEqual(
    normalizedRect(pointAt(b, 25, 82.5), pointAt(b, 50, 107.5)),
  );
  expect(validBounds(regionForPoint(pointAt(a, 999, -100)))).toBe(true);
});
it("does not claim a semantic object for an ambiguous region", () => {
  const shape = { id: "1", name: "Title", bounds: { x: 0.1, y: 0.1, width: 0.5, height: 0.2 } };
  const area = { x: 0.2, y: 0.2, width: 0.1, height: 0.02 };
  expect(matchShape(area, [shape])).toBe(shape);
  expect(matchShape({ x: 0, y: 0, width: 1, height: 1 }, [shape])).toBeUndefined();
  expect(matchShape(area, [shape, { ...shape, id: "2" }])).toBeUndefined();
  expect(matchShape({ x: 0.8, y: 0.8, width: 0.1, height: 0.1 }, [shape])).toBeUndefined();
});
it("only restores marks on the same source revision, thread and workspace", () => {
  const s = { path: "slides.pptx", kind: "pptx" as const, revision: "rev1" };
  const k = reviewStoreKey("workspace", "one", s);
  expect(k).not.toBe(reviewStoreKey("workspace", "one", { ...s, revision: "rev2" }));
  expect(k).not.toBe(reviewStoreKey("workspace2", "one", s));
  expect(k).not.toBe(reviewStoreKey("workspace", "two", s));
  expect(reviewStoreKey("workspace", "one", { ...s, revision: null })).toBeNull();
  expect(
    reviewStoreKey("workspace", "one", { ...s, revision: null, attachmentId: "immutable" }),
  ).not.toBeNull();
});

it("keeps a closed pen stroke as an area, even when the pointer ends where it started", () => {
  const path = Array.from({ length: 1200 }, (_, i) => ({
    x: 0.5 + 0.25 * Math.cos((Math.PI * i) / 600),
    y: 0.5 + 0.125 * Math.sin((Math.PI * i) / 600),
  }));
  const gesture = completeSelection([...path, path[0]!], 800, 400, []);
  expect(gesture?.bounds).toEqual({ x: 0.25, y: 0.375, width: 0.5, height: 0.25 });
  expect(gesture?.outline?.length).toBeGreaterThan(6);
  expect(gesture?.outline?.length).toBeLessThanOrEqual(96);
  expect(
    completeSelection(
      [
        { x: 0.75, y: 0.5 },
        { x: 0.25, y: 0.125 },
      ],
      800,
      400,
      [],
    ),
  ).toEqual({
    bounds: { x: 0.25, y: 0.125, width: 0.5, height: 0.375 },
  });
  expect(completeSelection([path[0]!, path[600]!, path[0]!], 800, 400, [])).toBeUndefined();
});
it("clicks a small object without including a neighboring object in the pick radius", () => {
  const left = { id: "1", name: "A", bounds: { x: 0.1, y: 0.1, width: 0.025, height: 0.03 } };
  const right = { ...left, id: "2", bounds: { ...left.bounds, x: 0.13 } };
  const start = { x: 0.12, y: 0.12 };
  expect(completeSelection([start, start], 800, 400, [left, right])?.shape).toBe(left);
  expect(
    completeSelection([start, start], 800, 400, [left, { ...left, id: "3" }])?.shape,
  ).toBeUndefined();
});
