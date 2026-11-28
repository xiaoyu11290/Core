import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ComposerAttachButton } from "./ComposerAttachmentStrip";

it("opens shared actions and runs the selected agent's command without a Codex plugin picker", async () => {
  const command = vi.fn();
  const model = vi.fn();
  const actions = {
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
  const add = screen.getByRole("button", { name: "Add files or commands" });
  await add.click();
  await expect
    .element(page.getByRole("menuitem", { name: /Download conversation log/ }))
    .toHaveAttribute("aria-disabled", "true");
  await page.getByRole("menuitem", { name: /inspect.*Inspect this session/ }).click();
  expect(command).toHaveBeenCalledWith("inspect");
  await add.click();
  await page.getByRole("menuitem", { name: /^Model/i }).click();
  expect(model).toHaveBeenCalledOnce();
});
