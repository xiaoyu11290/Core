import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Design work stays editable on reopen and gets attached with the matching comment",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const project = await t3.project("Studio");
    const thread = await t3.thread({ project, title: "Cover design", messages: ["first"] });
    await t3.open(thread);
    const open = async () => {
      await screen.getByRole("button", "Tools and commands").tap();
      await screen.getByRole("menuitem", "Design canvas").tap();
      await expect(screen.getByRole("img", "Artboard")).toBeVisible();
    };
    await open();
    const drag = async (tool: string, from: number[], to: number[]) => {
      await screen.getByRole("button", tool, { exact: true }).tap();
      const { x, y, w, h } = await browser.evaluate(() => {
        const r = document.querySelector("[data-design-viewport] svg")!.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      await browser.mouse.move(x + w * from[0]!, y + h * from[1]!);
      await browser.mouse.down();
      await browser.mouse.move(x + w * to[0]!, y + h * to[1]!);
      await browser.mouse.up();
    };
    await drag("Rectangle", [0.13, 0.2], [0.81, 0.76]);
    await drag("Text", [0.25, 0.35], [0.25, 0.35]);
    await screen.getByRole("textbox", "Label text").fill("Station · 01");
    await drag("Draw", [0.22, 0.52], [0.38, 0.55]);
    await expect(browser.locator("[data-layer] polyline").first()).toBeVisible();
    const drawnWidth = () =>
      browser.evaluate(() => {
        const board = document.querySelector("[data-design-viewport] svg")!.getBoundingClientRect();
        const path = document.querySelector("[data-layer] polyline")!.getBoundingClientRect();
        return path.width / board.width;
      });
    const width = await drawnWidth();
    await screen.getByRole("combobox", "Format").selectOption({ value: "390x844" });
    await app.screenshot("phone");
    expect(Math.abs((await drawnWidth()) - width)).toBeLessThan(0.002);
    await screen.getByRole("button", "Undo", { exact: true }).tap();
    await drag("Arrow", [0.32, 0.65], [0.56, 0.5]);
    await drag("Comment", [0.68, 0.45], [0.68, 0.45]);
    await screen.getByRole("textbox", "Comment 1").fill("Move the artwork a little to the left");
    await screen.getByRole("button", "Layer 1 · Rectangle").tap();
    await screen.getByRole("button", "Fill shape").tap();
    await screen.getByRole("button", "#222633", { exact: true }).tap();
    await screen.getByRole("button", "Layer 2 · Text").tap();
    await screen.getByRole("combobox", "Font size").selectOption({ value: "80" });
    await screen.getByRole("button", "Bold", { exact: true }).tap();
    await screen.getByRole("button", "#f49a14", { exact: true }).tap();
    await screen.getByRole("textbox", "Label text").fill("Station · 01\nSound & Light");
    await app.screenshot("edit");
    await screen.getByRole("button", "Zoom to selection").tap();
    const fit = screen.getByRole("button", "Fit to view");
    await expect(fit).not.toContainText("100%");
    const centerError = await browser.evaluate(() => {
      const area = document.querySelector("[data-design-viewport]")!.getBoundingClientRect();
      const box = document
        .querySelector("[data-editor-only][data-layer] rect")!
        .getBoundingClientRect();
      return Math.hypot(
        box.x + box.width / 2 - area.x - area.width / 2,
        box.y + box.height / 2 - area.y - area.height / 2,
      );
    });
    expect(centerError).toBeLessThan(3);
    await app.screenshot("selection");
    const grip = () =>
      browser.evaluate(() => {
        const rect = document
          .querySelector("[data-design-viewport] [data-size]")!
          .getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
    const start = await grip();
    await browser.mouse.move(start.x, start.y);
    await browser.mouse.down();
    await browser.mouse.move(start.x - 40, start.y);
    await browser.mouse.up();
    expect(Math.abs((await grip()).x - (start.x - 40))).toBeLessThan(3);
    await screen.getByRole("button", "Undo", { exact: true }).tap();
    await browser.keyboard.press("Shift+1");
    await expect(fit).toContainText("100%");
    await screen.getByRole("button", "Close", { exact: true }).last().tap();
    await expect(screen.getByRole("img", "Artboard")).toBeHidden();
    const route = await browser.evaluate(() => location.pathname);
    await app.open(route);
    await open();
    await expect(
      screen.getByText("Move the artwork a little to the left", { exact: true }),
    ).toBeVisible();
    await screen.getByRole("button", "Layer 2 · Text").tap();
    await expect(screen.getByRole("textbox", "Label text")).toHaveValue(
      "Station · 01\nSound & Light",
    );
    const lines = await browser.evaluate(() =>
      Array.from(
        document.querySelectorAll("[data-layer] tspan"),
        (el) => el.getBoundingClientRect().top,
      ),
    );
    expect(lines.length).toBe(2);
    expect(lines[1]!).toBeGreaterThan(lines[0]!);
    await screen.getByRole("button", "1 Move the artwork a little to the left").tap();
    await screen
      .getByRole("textbox", "Comment 1")
      .fill("Move the artwork a little to the left. Keep the title.");
    await screen.getByRole("button", "Close", { exact: true }).last().tap();
    await expect(screen.getByRole("img", "Artboard")).toBeHidden();
    await app.open(route);
    await open();
    await expect(
      screen.getByText("Move the artwork a little to the left. Keep the title.", { exact: true }),
    ).toBeVisible();
    await app.screenshot("restored");
    await screen.getByRole("button", "Add to draft").tap();
    await expect(screen.getByRole("img", "Artboard")).toBeHidden();
    await expect(screen.getByRole("textbox").first()).toContainText(
      "Move the artwork a little to the left",
    );
    await app.screenshot("draft");
  },
);
