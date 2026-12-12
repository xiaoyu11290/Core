import { expect, it } from "vite-plus/test";
import { fitBoard, mark, moveLayer, resizeLayer, boardFeedback, type Board } from "./designBoard";

it("keeps marks aligned with the reference across aspect changes and clips motion to the page", () => {
  const a = { x: 0, y: 0 },
    b = { x: 1600, y: 900 };
  const image = { ...mark("image", a, b, "#fff"), image: "data:image/png;base64,AA" };
  const pin = mark("pin", { x: 800, y: 450 }, b, "#f00");
  const board: Board = {
    width: 1600,
    height: 900,
    items: [image, { ...pin, text: "reduce contrast" }],
  };
  const mobile = fitBoard(board, 390, 844);
  expect(mobile.items[0]?.w).toBe(390);
  expect(mobile.items[0]?.h).toBeCloseTo(219.375);
  expect(boardFeedback(mobile, false)).toMatch(/#1.*50%.*50%.*reduce contrast/);
  expect(moveLayer(image, { x: -1000, y: 500 }, board)).toMatchObject({ x: 0, y: 0 });
  const thumb = resizeLayer(image, { x: 320, y: 500 }, board);
  expect(thumb).toMatchObject({ w: 320, h: 180 });
  expect(moveLayer(thumb, b, board)).toMatchObject({ x: 1280, y: 720 });
  expect(moveLayer(thumb, { x: 643, y: 357 }, board, 5)).toMatchObject({ x: 640, y: 360 });
  expect(moveLayer(thumb, { x: 643, y: 357 }, board)).toMatchObject({ x: 643, y: 357 });
});
