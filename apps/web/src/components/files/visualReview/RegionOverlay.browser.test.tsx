import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { act, render } from "../../../../test/render";
import { randomUUID } from "~/lib/utils";
import { useComposerDraftStore } from "~/composerDraftStore";
import { AttachmentFilePreview } from "../AttachmentFilePreview";
import { VisualReviewProvider } from "./VisualReviewProvider";
import "~/index.css";

it("annotates a rendered image, sends its bounded crop to the owning draft and restores only the same revision", async () => {
  const target = {
    environmentId: EnvironmentId.make("review-test"),
    threadId: ThreadId.make(randomUUID()),
  };
  const canvas = document.createElement("canvas");
  canvas.width = 200;
  canvas.height = 160;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "red";
  g.fillRect(0, 0, 200, 160);
  const file = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  const ui = (revision: string) => (
    <div style={{ width: 480, height: 360, display: "flex" }}>
      <VisualReviewProvider
        source={{ kind: "image", path: "design.png", revision }}
        scopeKey="project"
        target={target}
      >
        <AttachmentFilePreview
          name="design.png"
          mimeType="image/png"
          sizeBytes={file.size}
          file={file}
        />
      </VisualReviewProvider>
    </div>
  );
  await using screen = await render(ui("a"));
  await screen.getByRole("button", { name: "Annotate", exact: true }).click();
  const surface = screen.getByRole("button", { name: /Drag to select/ });
  await surface.click({ position: { x: 70, y: 60 } });
  await page.getByRole("button", { name: "Ask a question" }).click();
  await page
    .getByRole("textbox", { name: "Annotation text" })
    .fill("Is this red the approved color?");
  await page.getByRole("button", { name: "Add to chat" }).click();
  await vi.waitFor(() => {
    const draft = useComposerDraftStore.getState().getComposerDraft(target)!;
    expect(draft.reviewComments.at(-1)?.diff).toContain("design.png");
    expect(draft.reviewComments.at(-1)?.diff).toContain("do not change the file");
    expect(draft.images.at(-1)?.file.size).toBeGreaterThan(0);
  });
  await screen.getByRole("button", { name: "Annotate", exact: true }).click();
  let finish!: BlobCallback;
  using _hold = vi
    .spyOn(HTMLCanvasElement.prototype, "toBlob")
    .mockImplementationOnce((callback) => {
      finish = callback;
    });
  await surface.click({ position: { x: 135, y: 90 } });
  await page
    .getByRole("textbox", { name: "Annotation text" })
    .fill("Do not add this after I leave");
  await page.getByRole("button", { name: "Add to chat" }).click();
  await screen.rerender(ui("b"));
  await act(async () => finish(null));
  expect(useComposerDraftStore.getState().getComposerDraft(target)?.reviewComments).toHaveLength(1);
  await expect
    .element(screen.getByRole("button", { name: /Open annotation:/ }))
    .not.toBeInTheDocument();
  await screen.rerender(ui("a"));
  await expect
    .element(screen.getByRole("button", { name: /Open annotation: Is this red/ }))
    .toBeInTheDocument();
  const draft = useComposerDraftStore.getState().getComposerDraft(target)!;
  const bmp = await createImageBitmap(draft.images.at(-1)!.file);
  try {
    expect(bmp.width).toBeLessThan(200);
    expect(bmp.height).toBeLessThan(160);
  } finally {
    bmp.close();
  }
  await screen.getByRole("button", { name: /Open annotation: Is this red/ }).click();
  await page.getByRole("button", { name: "Remove mark" }).click();
  const remaining = useComposerDraftStore.getState().getComposerDraft(target);
  expect(remaining?.reviewComments ?? []).toHaveLength(0);
  expect(remaining?.images ?? []).toHaveLength(0);
});

it("opens a real PPTX and stages the OOXML object identity, exact text and image", async () => {
  const { testDeck } = await import("../office/slide-test-fixture");
  const bytes = await testDeck([{ text: "Current title", family: "Arial" }]);
  const mime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  const file = new File([new Uint8Array(bytes)], "pitch.pptx", { type: mime });
  const target = {
    environmentId: EnvironmentId.make("review-test"),
    threadId: ThreadId.make(randomUUID()),
  };
  await using screen = await render(
    <div
      style={{ width: "min(680px, 100%)", height: 500, display: "flex", flexDirection: "column" }}
    >
      <VisualReviewProvider
        source={{ kind: "pptx", path: file.name, revision: "v1" }}
        target={target}
        scopeKey="fixture"
      >
        <AttachmentFilePreview
          name={file.name}
          mimeType={file.type}
          sizeBytes={file.size}
          file={file}
        />
      </VisualReviewProvider>
    </div>,
  );
  const annotate = screen.getByRole("button", { name: "Annotate", exact: true });
  await expect.element(annotate, { timeout: 30000 }).toBeVisible();
  await annotate.click();
  const group = screen.getByRole("group", { name: "Slide 1", exact: true });
  await expect
    .poll(() => group.element().querySelector("canvas")?.width ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0);
  const box = group.element().getBoundingClientRect();
  await group
    .getByRole("button", { name: /Drag to select/ })
    .click({ position: { x: box.width * 0.35, y: box.height * 0.2 } });
  await expect
    .element(page.getByRole("dialog").getByText("Current title", { exact: true }))
    .toBeVisible();
  await page.getByRole("textbox", { name: "Annotation text" }).fill("Shorten this title");
  await page.getByRole("button", { name: "Add another" }).click();
  await expect.element(screen.getByRole("button", { name: "Done" })).toBeVisible();
  await expect.element(screen.getByRole("combobox", { name: "Jump to annotation" })).toBeVisible();
  await vi.waitFor(() => {
    const draft = useComposerDraftStore.getState().getComposerDraft(target)!;
    const note = draft.reviewComments.at(-1)!;
    expect(note.diff).toContain("source object ID: 2");
    expect(note.diff).toContain("Selected text: Current title");
    expect(note.rangeLabel).toBe("Slide 1 · Revise");
    expect(draft.images).toHaveLength(1);
  });
  const draw = group.getByRole("button", { name: /Drag to select/ }).element();
  using _capture = vi.spyOn(draw, "setPointerCapture").mockImplementation(() => {});
  const pen = (type: string, x: number, y: number, pointerId = 1) =>
    act(() => {
      draw.dispatchEvent(
        new PointerEvent(type, {
          clientX: box.left + box.width * x,
          clientY: box.top + box.height * y,
          pointerId,
          pointerType: "pen",
          isPrimary: pointerId === 1,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  await pen("pointerdown", 0.35, 0.7);
  await pen("pointerup", 0.6, 0.8, 2);
  await pen("pointercancel", 0.35, 0.7);
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await pen("pointerdown", 0.35, 0.7);
  for (let i = 1; i < 24; i++) {
    const angle = (i * Math.PI) / 12;
    await pen("pointermove", 0.25 + 0.1 * Math.cos(angle), 0.7 + 0.08 * Math.sin(angle));
  }
  await pen("pointerup", 0.35, 0.7);
  await page.getByRole("textbox", { name: "Annotation text" }).fill("Change the circled area");
  await page.getByRole("button", { name: "Add another" }).click();
  await vi.waitFor(() => {
    const draft = useComposerDraftStore.getState().getComposerDraft(target)!;
    expect(draft.reviewComments.at(-1)?.diff).toContain("0.15, 0.62, 0.2, 0.16");
    expect(draft.images).toHaveLength(2);
  });
  const ink = useComposerDraftStore.getState().getComposerDraft(target)!.images[1]!;
  const bitmap = await createImageBitmap(ink.file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const g = canvas.getContext("2d")!;
    g.drawImage(bitmap, 0, 0);
    const data = g.getImageData(0, 0, bitmap.width, bitmap.height).data;
    expect(data.some((value, i) => i % 4 === 2 && value - data[i - 2]! > 60)).toBe(true);
  } finally {
    bitmap.close();
  }
});

it("preserves exact Word text selection when the document is rendered as paged canvases", async () => {
  const { default: Zip } = await import("jszip");
  const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const bytes = await new Zip()
    .file(
      "[Content_Types].xml",
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    )
    .file(
      "_rels/.rels",
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    )
    .file(
      "word/document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Quarterly revenue increased</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>',
    )
    .generateAsync({ type: "arraybuffer" });
  const target = {
    environmentId: EnvironmentId.make("review-test"),
    threadId: ThreadId.make(randomUUID()),
  };
  const file = new File([bytes], "report.docx", { type: mime });
  await using screen = await render(
    <div style={{ width: 680, height: 520, display: "flex", flexDirection: "column" }}>
      <VisualReviewProvider
        source={{ kind: "docx", path: file.name, revision: "v1" }}
        target={target}
        scopeKey="fixture"
      >
        <AttachmentFilePreview
          name={file.name}
          mimeType={file.type}
          sizeBytes={file.size}
          file={file}
        />
      </VisualReviewProvider>
    </div>,
  );
  const group = screen.getByRole("group", { name: "Page 1", exact: true });
  await expect.element(group, { timeout: 30000 }).toBeVisible();
  const phrase = await vi.waitFor(() => {
    const node = [...group.element().querySelectorAll("[data-review-word]")].find((e) =>
      e.textContent?.includes("Quarterly"),
    );
    expect(node).toBeTruthy();
    return node!;
  });
  const range = document.createRange();
  range.selectNodeContents(phrase);
  const selected = window.getSelection()!;
  selected.removeAllRanges();
  selected.addRange(range);
  const quote = selected.toString().trim();
  expect(quote).toContain("Quarterly");
  phrase.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true }));
  await expect.element(page.getByRole("dialog").getByText(quote, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ask a question" }).click();
  await page.getByRole("textbox", { name: "Annotation text" }).fill("Source?");
  await page.getByRole("button", { name: "Add to chat" }).click();
  await vi.waitFor(() =>
    expect(
      useComposerDraftStore.getState().getComposerDraft(target)?.reviewComments.at(-1)?.diff,
    ).toContain(`Selected text: ${quote}`),
  );
});
