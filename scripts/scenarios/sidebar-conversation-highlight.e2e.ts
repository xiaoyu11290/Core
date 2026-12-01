import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Selecting the project signals its conversation each time",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const workspace = await t3.project("Research");
    await t3.thread({ project: workspace, title: "Review draft", messages: ["first"] });
    await t3.open();
    const project = screen
      .getByRole("navigation", "Research")
      .getByRole("button", "Research", { exact: true });
    await project.tap();
    const border = browser.locator(
      '[data-chat-workspace="main"] > [data-chat-column] > [data-chat-pane-body] > .conversation-highlight',
    );
    await expect(border).toBeVisible();
    await app.screenshot("selected-conversation");
    await expect(border).toBeHidden();
    await project.tap();
    await expect(border).toBeVisible();
    await expect(border).toBeHidden();
    await screen.getByRole("button", /^Review draft,/).tap();
    await expect(border).toBeVisible();
    await app.screenshot("selected-thread");
  },
);
