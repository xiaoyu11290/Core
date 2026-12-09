import { describe, expect, it, vi } from "vite-plus/test";
import { retainLocalSendFiles } from "./saveUnconfirmedAttachments";

describe("attempt-local attachment recovery", () => {
  it("retains only available bytes; each user action saves just the chosen original", async () => {
    const screenshot = new File(["one"], "shot.png", { type: "image/png" });
    const text = new File(["two"], "notes.txt");
    const other = new File(["other"], "shot.png");
    const currentDraft = { prompt: "keep", files: [other] };
    const retained = retainLocalSendFiles([{ file: null }, { file: screenshot }, { file: text }]);
    const save = vi.fn<(file: File) => void>();
    expect(retained.entries.map((entry) => entry.name)).toEqual(["shot.png", "notes.txt"]);
    expect(save).not.toHaveBeenCalled();
    expect(retained.save(1, save)).toBe(true);
    expect(save).toHaveBeenCalledExactlyOnceWith(text);
    expect(await save.mock.calls[0]?.[0].text()).toBe("two");
    expect(currentDraft).toEqual({ prompt: "keep", files: [other] });
    retained.release();
    expect(retained.save(0, save)).toBe(false);
    expect(retained.save(1, save)).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("never invents recovery for unavailable bytes", () => {
    const retained = retainLocalSendFiles([{ file: null }]);
    expect(retained.entries).toEqual([]);
    expect(
      retained.save(0, () => {
        throw Error("unreachable");
      }),
    ).toBe(false);
  });
});
