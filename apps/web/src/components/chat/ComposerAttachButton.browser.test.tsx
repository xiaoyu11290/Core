import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { userEvent, page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ComposerAttachButton } from "./ComposerAttachmentStrip";

function setup() {
  const command = vi.fn();
  const model = vi.fn();
  const actions = {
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
