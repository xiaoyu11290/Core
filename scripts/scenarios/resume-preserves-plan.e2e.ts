import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Resuming an interrupted turn keeps the selected plan mode after reopening",
  WEB,
  async ({ t3, app, screen, browser }) => {
    await t3.project("demo");
    await t3.open();
    const composer = screen.getByRole("textbox");
    const stop = screen.getByRole("button", "Stop generation");
    await composer.fill("Refactor the app");
    await composer.press("Enter");
    await expect(stop).toBeVisible();
    await stop.tap();
    await expect(screen.getByText("Run interrupted", { exact: false }).first()).toBeVisible();

    const route = await browser.evaluate(() => location.pathname);
    // Replay has no native empty resume. Switching models exercises the context handoff.
    await screen.getByRole("button", "Showcase").tap();
    await browser.keyboard.type("Plan and reads");
    await browser.keyboard.press("Enter");
    await expect(screen.getByRole("button", "Plan and reads")).toBeVisible();
    await expect(screen.getByRole("button", "Resume thread")).toBeVisible();
    await screen.getByRole("button", "Tools and commands").tap();
    await screen.getByRole("menuitem", "Plan mode", { exact: false }).tap();
    const exit = screen.getByRole("button", "Exit plan mode");
    await expect(exit).toBeVisible();
    await app.screenshot("plan-selected");

    await composer.press("Enter");
    await expect(stop).toBeVisible();
    await expect(screen.getByText("todo list fixture complete", { exact: false })).toBeVisible();
    await expect(stop).toBeHidden();
    await app.open(route);
    await expect(screen.getByRole("button", "Execute the plan")).toBeVisible();
    await expect(exit).toBeVisible();
    await app.screenshot("plan-restored");
    await exit.tap();
    await expect(exit).toBeHidden();
  },
);
