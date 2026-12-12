// Chromium can abort concurrent cache writes for the same WASM binary. Only serialize engine startup.
const opening = new Map<string, Promise<void>>();

export async function openOfficeWorker<T>(
  format: "docx" | "pptx" | "xlsx",
  signal: AbortSignal,
  load: () => Promise<T>,
) {
  const preceding = opening.get(format);
  const start = async () => {
    if (preceding) await preceding;
    signal.throwIfAborted();
    return load();
  };
  const result = start();
  const finished = result.then(
    () => undefined,
    () => undefined,
  );
  opening.set(format, finished);
  try {
    return await result;
  } finally {
    if (opening.get(format) === finished) opening.delete(format);
  }
}
