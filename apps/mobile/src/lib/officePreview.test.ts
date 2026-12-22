import { expect, it, vi } from "vite-plus/test";
import { officeChunks } from "./officePreview";

const mocks = vi.hoisted(() => ({
  size: 6,
  open: vi.fn(),
}));
vi.mock("expo-file-system", () => ({
  File: class {
    size = mocks.size;
    open = mocks.open;
  },
  FileMode: { ReadOnly: "r" },
}));

it("streams partial reads on demand and releases the file on dismissal or a truncated document", async () => {
  const close = vi.fn();
  const readBytes = vi
    .fn()
    .mockResolvedValueOnce(Uint8Array.of(1, 2, 3))
    .mockResolvedValueOnce(new Uint8Array());
  mocks.open.mockReturnValue({ readBytes, close });
  const controller = new AbortController();
  const chunks = officeChunks("file:///slides.pptx", controller.signal);
  expect((await chunks.next()).value).toEqual({ size: 6, base64: "AQID" });
  expect(readBytes).toHaveBeenCalledOnce();
  await expect(chunks.next()).rejects.toThrow();
  expect(close).toHaveBeenCalledOnce();
  readBytes.mockResolvedValueOnce(Uint8Array.of(3, 2, 1));
  const next = officeChunks("file:///slides.pptx", controller.signal);
  await next.next();
  controller.abort();
  expect((await next.next()).done).toBe(true);
  expect(close).toHaveBeenCalledTimes(2);
  expect(readBytes).toHaveBeenCalledTimes(3);
});

it("rejects large files before opening a stream", async () => {
  mocks.open.mockClear();
  mocks.size = 32 * 1024 * 1024 + 1;
  try {
    await expect(
      officeChunks("file:///huge.xlsx", new AbortController().signal).next(),
    ).rejects.toThrow("32 MB");
    expect(mocks.open).not.toHaveBeenCalled();
  } finally {
    mocks.size = 6;
  }
});
