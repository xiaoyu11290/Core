import { COMPOSER_CONTEXT_REVIEW_DIFF_MAX_CHARS } from "@t3tools/contracts";
import { useComposerDraftStore, type ComposerThreadTarget } from "~/composerDraftStore";
import { readComposerImageBytes } from "~/components/chat/composerAttachmentFiles";
import type { ReviewPoint, ReviewRect, VisualFileSource, VisualMark } from "./geometry";

/** An optional bounded crop of the displayed source. It is evidence, not a writable source or target ID. */
export function captureRegion(
  element: HTMLCanvasElement | HTMLImageElement | null,
  bounds: ReviewRect,
  outline?: readonly ReviewPoint[],
): Promise<Blob | null> {
  if (!element) return Promise.resolve(null);
  try {
    const width = element instanceof HTMLImageElement ? element.naturalWidth : element.width;
    const height = element instanceof HTMLImageElement ? element.naturalHeight : element.height;
    if (!width || !height) return Promise.resolve(null);
    const pad = outline
      ? Math.round(0.08 * Math.max(width * bounds.width, height * bounds.height))
      : 0;
    const sx = Math.max(0, Math.floor(bounds.x * width) - pad);
    const sy = Math.max(0, Math.floor(bounds.y * height) - pad);
    const w = Math.min(width, Math.ceil((bounds.x + bounds.width) * width) + pad) - sx;
    const h = Math.min(height, Math.ceil((bounds.y + bounds.height) * height) + pad) - sy;
    if (w <= 0 || h <= 0) return Promise.resolve(null);
    const scale = Math.min(1, 768 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return Promise.resolve(null);
    ctx.drawImage(element, sx, sy, w, h, 0, 0, canvas.width, canvas.height);
    if (outline) {
      ctx.beginPath();
      for (const p of outline)
        ctx.lineTo(
          ((p.x * width - sx) * canvas.width) / w,
          ((p.y * height - sy) * canvas.height) / h,
        );
      ctx.closePath();
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(1, Math.max(canvas.width, canvas.height) / 240);
      ctx.strokeStyle = "#2463eb";
      ctx.stroke();
    }
    return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png")).catch(
      () => null,
    );
  } catch {
    return Promise.resolve(null);
  }
}

export async function attachVisualReview(
  target: ComposerThreadTarget,
  file: VisualFileSource,
  mark: VisualMark,
  crop: Blob | null,
  proposal?: string,
  signal?: AbortSignal,
): Promise<boolean> {
  signal?.throwIfAborted();
  const store = useComposerDraftStore.getState();
  const s = mark.selection,
    page = s.pageIndex + 1;
  const r = s.bounds,
    loc = [r.x, r.y, r.width, r.height].map((n) => Number(n.toFixed(4)));
  const label =
    file.kind === "pptx" ? `Slide ${page}` : file.kind !== "image" ? `Page ${page}` : "Image";
  const snippet = [
    `File: ${file.path}`,
    `${label} · normalized region [x,y,width,height]: [${loc.join(", ")}]`,
    file.attachmentId
      ? `Source attachment: ${file.attachmentId} (immutable; produce a revised copy if requested).`
      : null,
    file.revision ? `Previewed revision: ${file.revision}` : null,
    s.slidePart ? `Slide part: ${s.slidePart}` : null,
    s.shape ? `Slide object: ${s.shape.name} (source object ID: ${s.shape.id}).` : null,
    s.quote ? `Selected text: ${s.quote}` : null,
    mark.intent === "ask"
      ? "Explain this selection; do not change the file."
      : "Propose a focused change to this selection. Do not overwrite the original. Verify the source target; present a proposal or a revised copy for review. If a structured target cannot be identified, do not guess.",
    file.kind === "image" && mark.intent === "modify"
      ? "This is an image, not an editable design layer. Work from the editable source if available, otherwise propose or produce a revised copy."
      : null,
  ]
    .filter(Boolean)
    .join("\n");
  const diff = proposal ?? snippet;
  if (proposal && proposal.length > COMPOSER_CONTEXT_REVIEW_DIFF_MAX_CHARS) {
    throw new Error("Select a shorter passage");
  }
  let attached =
    store.getComposerDraft(target)?.images.some((image) => image.id === mark.id) ?? false;
  if (!attached && crop) {
    try {
      const image = new File([crop], `selection-${mark.id}.png`, { type: "image/png" });
      await readComposerImageBytes(image);
      signal?.throwIfAborted();
      const url = URL.createObjectURL(image);
      attached = store.addImage(target, {
        type: "image",
        id: mark.id,
        name: image.name,
        mimeType: image.type,
        sizeBytes: image.size,
        previewUrl: url,
        file: image,
      });
      if (!attached) URL.revokeObjectURL(url);
    } catch {
      signal?.throwIfAborted();
      /* The semantic reference can still be added without image bytes. */
    }
  }
  store.addReviewComment(target, {
    id: mark.id,
    sectionId: `visual:${file.attachmentId ?? file.path}`.slice(0, 255),
    sectionTitle: mark.intent === "ask" ? "Question about selection" : "Requested change",
    filePath: file.path,
    startIndex: s.pageIndex,
    endIndex: s.pageIndex,
    rangeLabel: `${label} · ${mark.intent === "ask" ? "Ask" : "Revise"}`,
    text: mark.comment,
    diff,
    fenceLanguage: "text",
  });
  if (
    !store
      .getComposerDraft(target)
      ?.reviewComments.some(
        (entry) => entry.id === mark.id && entry.text === mark.comment && entry.diff === diff,
      )
  ) {
    if (attached) store.removeImage(target, mark.id);
    throw new Error("Draft unavailable");
  }
  return attached;
}
