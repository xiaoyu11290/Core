import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "An interrupted chat can stream a follow-up and finish in the same thread",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("demo", { "src/math.ts": "export const sum = 1 + 1;\n" });
    await t3.open();

    const composer = screen.getByRole("textbox");
    const stop = screen.getByRole("button", "Stop generation");
    await composer.fill("Read the whole project");
    await composer.press("Enter");
    await expect(stop).toBeVisible();
    await stop.tap();
    await expect(stop).toBeHidden();
    await expect(screen.getByText("Run interrupted", { exact: false }).first()).toBeVisible();
    await app.screenshot("interrupted");

    await composer.fill("Give me a short tour");
    await composer.press("Enter");
    await expect(stop).toBeVisible();
    await app.screenshot("streaming");

    await expect(screen.getByText("This turn is a replay.", { exact: false })).toBeVisible();
    await expect(stop).toBeHidden();
    await expect(screen.getByText("Give me a short tour").first()).toBeVisible();
    await expect(screen.getByText("Thread completed")).toBeHidden();
    await expect(screen.getByText("Read the whole project").first()).toBeVisible();
    await app.screenshot("finished");
  },
);
