import * as Base64 from "effect/encoding/Base64";

export async function* officeChunks(uri: string, signal: AbortSignal) {
  const { File, FileMode } = await import("expo-file-system");
  if (signal.aborted) return;
  const file = new File(uri);
  const size = file.size;
  if (!size || size < 0) throw new Error("无法读取这个文件。");
  if (size > 32 * 1024 * 1024) throw new Error("文件超过 32 MB，请用其他应用打开。");
  const handle = file.open(FileMode.ReadOnly);
  try {
    let remaining = size;
    while (remaining > 0 && !signal.aborted) {
      const bytes = await handle.readBytes(Math.min(remaining, 144 * 1024));
      if (signal.aborted) return;
      if (!bytes.length || bytes.length > remaining)
        throw new Error("文件内容不完整，请重新打开。");
      remaining -= bytes.length;
      yield { size, base64: Base64.encode(bytes) };
    }
  } finally {
    handle.close();
  }
}
