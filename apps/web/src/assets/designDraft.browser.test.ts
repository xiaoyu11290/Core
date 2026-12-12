import { expect, it } from "vite-plus/test";
import { mark, emptyBoard } from "../components/chat/designBoard";
import { openDesignDraft, forgetDesignDrafts } from "./designDraft";

it("keeps the five recent editable boards isolated and rejects stale writes from another window", async () => {
  const board = { ...emptyBoard, items: [mark("pin", { x: 50, y: 90 }, { x: 0, y: 0 }, "#fff")] };
  const base = board.items[0]!.id;
  const open = (i: number) => openDesignDraft(base + i + ":thread");
  try {
    for (let i = 0; i < 6; i++) {
      using doc = await open(i);
      expect(doc.initial).toBeUndefined();
      await doc.save(board);
    }
    using oldest = await open(0);
    using first = await open(1);
    using other = await open(1);
    expect(oldest.initial).toBeUndefined();
    expect(first.initial).toEqual(board);
    await first.save(emptyBoard);
    await expect(other.save(board)).rejects.toThrow();
    using cleared = await open(1);
    expect(cleared.initial).toBeUndefined();
    await forgetDesignDrafts({ environmentId: base + 2 });
    using removed = await open(2);
    using kept = await open(3);
    expect(removed.initial).toBeUndefined();
    expect(kept.initial).toEqual(board);
    await forgetDesignDrafts({ threadKey: base + "3:thread" });
    using deleted = await open(3);
    expect(deleted.initial).toBeUndefined();
  } finally {
    for (let i = 0; i < 6; i++) await forgetDesignDrafts({ environmentId: base + i });
  }
});
