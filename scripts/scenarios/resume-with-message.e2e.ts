import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "An interrupted provider without native resume accepts a new instruction",
  WEB,
  async ({ t3, app, screen }) => {
    const project = await t3.project("demo");
    const thread = await t3.thread({
      project,
      title: "Finish the schema",
      model: "question",
      messages: ["Pick a schema"],
    });
    await t3.open(thread);
    const option = screen.getByRole("button", "Strict schemas", { exact: false });
    await expect(option).toBeVisible();
    await screen.getByRole("button", "Stop generation").tap();
    await expect(screen.getByText("Run interrupted", { exact: false }).first()).toBeVisible();
    await app.screenshot("interrupted");
    const hint = screen.getByText("Send a new message to continue with this model.", {
      exact: false,
    });
    await expect(hint).toBeVisible();
    await expect(screen.getByRole("button", "Resume thread")).toBeHidden();
    const composer = screen.getByRole("textbox");
    await composer.press("Enter");
    await t3.open(thread);
    await expect(hint).toBeVisible();
    await expect(
      screen.getByText("This provider cannot resume without a new message", { exact: false }),
    ).toBeHidden();
    await composer.fill("Use the strict option");
    await composer.press("Enter");
    await expect(option).toBeVisible();
    await option.tap();
    await expect(
      screen.getByText("plan questions fixture complete", { exact: true }),
    ).toBeVisible();
    await app.screenshot("continued");
  },
);
