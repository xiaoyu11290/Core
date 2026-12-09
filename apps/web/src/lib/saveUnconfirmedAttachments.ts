// Keep only original local bytes. An uploaded reference is not a local file;
// never fetch it or reuse a preview URL owned by an optimistic message.
export function retainLocalSendFiles(attachments: readonly { readonly file: File | null }[]) {
  const files = new Map<number, File>();
  for (const { file } of attachments) {
    if (file instanceof File) files.set(files.size, file);
  }
  const entries = Array.from(files, ([id, file]) => ({ id, name: file.name }));
  return {
    entries,
    save(id: number, download: (file: File) => void = downloadLocalFile): boolean {
      const file = files.get(id);
      if (!file) return false;
      download(file);
      return true;
    },
    release() {
      files.clear();
    },
  };
}

function downloadLocalFile(file: File): void {
  const url = URL.createObjectURL(file);
  try {
    const anchor = document.createElement("a");
    anchor.download = file.name;
    anchor.href = url;
    anchor.click();
  } finally {
    // A user-initiated browser download consumes its own URL after the click.
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}
