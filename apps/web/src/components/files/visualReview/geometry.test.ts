import { expect, it } from "vite-plus/test";
import {
  matchShape,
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
