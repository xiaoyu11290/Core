export async function downloadThreadLog(transcript: File) {
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  archive.file(transcript.name, await transcript.arrayBuffer());
  const url = URL.createObjectURL(
    await archive.generateAsync({ type: "blob", compression: "DEFLATE" }),
  );
  const link = document.createElement("a");
  link.download = transcript.name.replace(/\.jsonl$/, ".zip");
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
