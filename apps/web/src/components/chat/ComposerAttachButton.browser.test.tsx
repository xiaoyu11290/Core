import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { userEvent, page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { openDesignDraft, forgetDesignDrafts } from "~/assets/designDraft";
import { mark, emptyBoard } from "./designBoard";
import { ComposerAttachButton } from "./ComposerAttachmentStrip";

function setup() {
  const command = vi.fn();
  const model = vi.fn();
  const actions = {
    environmentId: EnvironmentId.make("test-composer"),
    pickItems: vi.fn((pickFiles: () => void) => pickFiles()),
    commands: [{ name: "inspect", description: "Inspect this session" }],
    command,
    model,
    skills: [],
    skill: vi.fn(),
    permissions: null,
    canEnterCommand: true,
    goal: vi.fn(),
    composingGoal: false,
    planning: true,
    executePlan: vi.fn(),
    plan: vi.fn(),
    compact: undefined,
    compactWithExcerpt: false,
    exportLog: undefined,
    feedback: vi.fn(),
    insert: vi.fn(),
  };
  return { actions, command, model };
}

it("opens shared actions and runs the selected agent's command without a Codex plugin picker", async () => {
  const { actions, command, model } = setup();
  await using screen = await render(
    <ComposerAttachButton
      actions={actions}
      focusComposer={() => {}}
      addComposerAttachments={async () => true}
    />,
  );
  await screen.getByRole("button", { name: "Execute the plan" }).click();
  expect(actions.executePlan).toHaveBeenCalledOnce();
  expect(actions.plan).not.toHaveBeenCalled();
  const add = screen.getByRole("button", { name: "Tools and commands" });
  await add.click();
  await expect.element(page.getByRole("menuitem", { name: /^Shared plugins/i })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: /^Plan mode/i })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: /^Goal/i })).toBeVisible();
  await expect
    .element(page.getByRole("menuitem", { name: /Download conversation log/ }))
    .toHaveAttribute("aria-disabled", "true");
  await page.getByRole("menuitem", { name: /inspect.*Inspect this session/ }).click();
  expect(command).toHaveBeenCalledWith("inspect");
  await add.click();
  await page.getByRole("menuitem", { name: /^Model/i }).click();
  expect(model).toHaveBeenCalledOnce();
  const input = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const picked = vi.fn((event: Event) => event.preventDefault());
  input.addEventListener("click", picked, { once: true });
  expect(actions.pickItems).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Attach files" }).click();
  expect(actions.pickItems).toHaveBeenCalledOnce();
  expect(picked).toHaveBeenCalledOnce();
});

it("keeps editable feedback on attachment failure and pairs the numbered notes with the actual canvas", async () => {
  const { actions } = setup();
  const attached: File[] = [];
  await using screen = await render(
    <ComposerAttachButton
      actions={actions}
      focusComposer={() => {}}
      addComposerAttachments={async (files) => {
        attached.push(...Array.from(files));
        return attached.length > 1;
      }}
    />,
  );
  await screen.getByRole("button", { name: "Tools and commands" }).click();
  await page.getByRole("menuitem", { name: "Design canvas" }).click();
  const board = page.getByLabelText("Artboard");
  await expect.element(board).toBeVisible();
  const source = document.createElement("canvas");
  source.width = 840;
  source.height = 540;
  const ctx = source.getContext("2d")!;
  ctx.fillStyle = "rgb(12, 86, 195)";
  ctx.fillRect(0, 0, 840, 540);
  const imageFile = await new Promise<File>((resolve) =>
    source.toBlob((blob) => resolve(new File([blob!], "cover.png", { type: "image/png" }))),
  );
  await userEvent.upload(
    document.querySelector<HTMLInputElement>("[data-design-tools] input")!,
    imageFile,
  );
  await expect.element(page.getByRole("combobox", { name: "Format" })).toHaveValue("840x540");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.element(page.getByRole("combobox", { name: "Format" })).toHaveValue("1440x900");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await board.click();
  await page.getByRole("textbox", { name: "Comment 1" }).fill("Keep the mark centered");
  let exported: Promise<string> | undefined;
  using _save = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    if (this.download === "Design.svg")
      exported = fetch(this.href).then((response) => response.text());
  });
  await page.getByRole("button", { name: "Export design" }).click();
  await page.getByRole("menuitem", { name: /SVG/ }).click();
  await vi.waitFor(() => expect(exported).toBeDefined());
  const sourceText = await exported!;
  const svg = new DOMParser().parseFromString(sourceText, "image/svg+xml");
  expect(svg.documentElement.getAttribute("width")).toBe("840");
  expect(svg.querySelector("image")?.getAttribute("href")).toMatch(/^data:image\//);
  expect(svg.querySelector("text")?.textContent).toBe("1");
  expect(svg.querySelector("[data-editor-only], [data-layer], [data-size], script")).toBeNull();
  expect(sourceText).not.toContain("Keep the mark centered");
  expect(attached).toEqual([]);
  const add = page.getByRole("button", { name: "Add to draft" });
  await add.click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(actions.insert).not.toHaveBeenCalled();
  await add.click();
  await vi.waitFor(() => expect(actions.insert).toHaveBeenCalledOnce());
  expect(actions.insert).toHaveBeenCalledWith(
    expect.stringMatching(/#1.*50%.*50%.*Keep the mark centered/),
  );
  const image = await createImageBitmap(attached[1]!);
  expect([image.width, image.height]).toEqual([840, 540]);
  ctx.clearRect(0, 0, 840, 540);
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(50, 50, 1, 1).data;
  expect(pixels[2]!).toBeGreaterThan(165);
  expect(pixels[0]!).toBeLessThan(45);
  image.close();
});

it("keeps a conflicting design open for export instead of closing over newer local work", async () => {
  const layer = mark("pin", { x: 200, y: 150 }, { x: 0, y: 0 }, "#4666ef");
  const key = layer.id + ":thread";
  const { actions } = setup();
  try {
    await using screen = await render(
      <ComposerAttachButton
        actions={{ ...actions, canvasKey: key }}
        focusComposer={() => {}}
        addComposerAttachments={async () => true}
      />,
    );
    await screen.getByRole("button", { name: "Tools and commands" }).click();
    await page.getByRole("menuitem", { name: "Design canvas" }).click();
    await expect.element(page.getByLabelText("Artboard")).toBeVisible();
    using newer = await openDesignDraft(key);
    await newer.save({ ...emptyBoard, items: [layer] });
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.getByLabelText("Artboard").click();
    await page.getByRole("textbox", { name: "Comment 1" }).fill("My edit");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Comment 1" })).toHaveValue("My edit");
    await page.getByRole("button", { name: "Close without saving" }).click();
    await expect.element(page.getByLabelText("Artboard")).not.toBeInTheDocument();
    using restored = await openDesignDraft(key);
    expect(restored.initial?.items).toEqual([layer]);
  } finally {
    await forgetDesignDrafts({ threadKey: key });
  }
});

it("keeps the zoom anchor under the pointer and pans without changing the artwork or tool", async () => {
  const { actions } = setup();
  await using screen = await render(
    <ComposerAttachButton
      actions={actions}
      focusComposer={() => {}}
      addComposerAttachments={async () => true}
    />,
  );
  await screen.getByRole("button", { name: "Tools and commands" }).click();
  await page.getByRole("menuitem", { name: "Design canvas" }).click();
  const artboard = page.getByLabelText("Artboard");
  await expect.element(artboard).toBeVisible();
  const svg = document.querySelector<SVGSVGElement>("[data-design-viewport] svg")!;
  const viewport = svg.parentElement!;
  const rect = () => svg.getBoundingClientRect();
  const initial = rect();
  const cursor = {
    clientX: Math.round(initial.x + initial.width * 0.35),
    clientY: Math.round(initial.y + initial.height * 0.68),
  };
  const point = () =>
    new DOMPoint(cursor.clientX, cursor.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  const before = point();
  function wheel(init: WheelEventInit) {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...cursor, ...init });
    svg.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }
  wheel({ ctrlKey: true, deltaY: -50 });
  await vi.waitFor(() => expect(rect().width).toBeGreaterThan(initial.width));
  expect(point().x).toBeCloseTo(before.x, 1);
  expect(point().y).toBeCloseTo(before.y, 1);
  const zoomed = rect();
  wheel({ deltaX: 17, deltaY: -25 });
  await vi.waitFor(() => expect(rect().left).toBeCloseTo(zoomed.left - 17, 1));
  expect(rect().top).toBeCloseTo(zoomed.top + 25, 1);
  await page.getByRole("button", { name: "Fit to view" }).click();
  await vi.waitFor(() => expect(rect().width).toBeCloseTo(initial.width));
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  viewport.focus();
  await userEvent.keyboard("{Space>}");
  await vi.waitFor(() => expect(viewport.dataset.tool).toBe("pan"));
  await userEvent.keyboard("{/Space}");
  await vi.waitFor(() => expect(viewport.dataset.tool).toBe("pen"));
  await expect.element(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});
