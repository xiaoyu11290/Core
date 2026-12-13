import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "A discussion keeps its return control when another pane receives focus",
  WEB,
  async ({ t3, screen, browser, app }) => {
    const project = await t3.project("Review", { "notes.txt": "Draft for review" });
    const thread = await t3.thread({ project, title: "Notes", messages: ["Start"] });
    await t3.open(thread);
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const panel = button("Toggle right panel");
    if ((await panel.getAttribute("aria-pressed")) !== "true") await panel.tap();
    await screen.getByRole("button", /^Files(?: F)?$/).tap();
    const fileRole = (await browser.evaluate(
      () => !!document.querySelector("[data-workspace-view-navigation]"),
    ))
      ? "button"
      : "treeitem";
    await screen.getByRole(fileRole, "notes.txt", { exact: true }).waitFor();
    await button("Split workspace").tap();
    await screen.getByRole("menuitem", "Split side by side").tap();
    await button("Maximize panel").tap();
    await expect(button("Restore panel size")).toBeVisible();
    const pane = browser.locator('[data-right-workspace-pane="second"]');
    await pane.tap();
    await button("Add panel surface").tap();
    await screen.getByRole("menuitem", /^Side chat\b/).tap();
    const editor = pane.getByTestId("composer-editor");
    await expect(editor).toBeVisible();
    await editor.tap();
    await editor.pressSequentially("Check the sources");
    await button("Add discussion tool").tap();
    await screen.getByRole("menuitem", /^Files/).tap();
    await button("Back to discussion").waitFor();
    const first = browser.locator('[data-right-workspace-pane="first"]');
    await first.getByRole(fileRole, "notes.txt", { exact: true }).tap();
    await app.screenshot("file-return");
    const back = pane.getByRole("button", "Back to discussion");
    await expect(back).toBeVisible();
    await expect(
      browser.locator('[data-right-workspace-pane="first"] [data-pane-title] [data-pane-name]'),
    ).toHaveText("notes.txt");
    await expect(button("Restore panel size")).toBeVisible();
    await back.tap();
    await expect(editor).toHaveText("Check the sources");
    await expect(editor).toBeFocused();
    await app.screenshot("draft-restored");
  },
);
