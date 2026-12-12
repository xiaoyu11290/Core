import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Moving projects and conversations respects the title drop position and survives reopening",
  WEB,
  async ({ t3, app, browser, screen }) => {
    for (const name of ["Research", "Presentation"]) {
      const project = await t3.project(name);
      await t3.thread({ project, title: name + " notes", messages: ["first"] });
      if (name === "Research")
        await t3.thread({ project, title: "Literature", messages: ["second"] });
    }
    await t3.open();
    await expect(screen.getByRole("textbox").first()).toBeVisible();
    for (const name of ["Research", "Presentation"]) {
      await expect(screen.getByRole("button", new RegExp("^" + name + " notes,"))).toBeVisible();
    }
    const projects = browser.locator("[data-reorder-project]");
    const dragSecond = async (after: boolean, thread = false) => {
      const [target, source] = await browser.evaluate(
        (isThread) =>
          [
            ...document.querySelectorAll(
              isThread
                ? '[data-reorder-project][aria-label="Research"] [data-thread-item] [data-sidebar-row]'
                : "[data-reorder-project] > [data-project-heading]",
            ),
          ].map((node) => {
            const rect = node.getBoundingClientRect();
            const grip = node
              .querySelector('[data-slot="project-monogram"]')
              ?.getBoundingClientRect();
            return {
              x: grip ? grip.left + grip.width / 2 : rect.x + rect.width / 2,
              y: rect.top + rect.height / 2,
              height: rect.height,
              name: (isThread ? node : node.closest("nav")!).getAttribute("aria-label")!,
            };
          }),
        thread,
      );
      if (!source || !target) throw new Error("Both project titles must be visible");
      const y = target.y + ((after ? 1 : -1) * target.height) / 4;
      await browser.mouse.move(source.x, source.y);
      await browser.mouse.down();
      await browser.mouse.move(source.x, source.y - 10);
      await browser.mouse.move(target.x, y);
      await browser.mouse.move(target.x + 1, y);
      await app.screenshot(thread ? "move-thread" : after ? "keep-place" : "move-up");
      await browser.mouse.up();
      return after ? target.name : source.name;
    };
    const first = await dragSecond(true);
    await app.screenshot("after-release");
    await expect(projects.first()).toHaveAttribute("aria-label", first);
    const moved = await dragSecond(false);
    await expect(projects.first()).toHaveAttribute("aria-label", moved);
    await app.screenshot("new-order");
    await app.open("/");
    await expect(projects.first()).toHaveAttribute("aria-label", moved);
    await expect(screen.getByRole("button", /^Literature,/)).toBeVisible();
    await expect(screen.getByRole("textbox").first()).toBeVisible();
    const chat = await dragSecond(false, true);
    const firstChat = browser
      .locator(
        '[data-reorder-project][aria-label="Research"] [data-thread-item] [data-sidebar-row]',
      )
      .first();
    await expect(firstChat).toHaveAttribute("aria-label", chat);
    await app.open("/");
    await expect(screen.getByRole("textbox").first()).toBeVisible();
    await expect(projects.first()).toHaveAttribute("aria-label", moved);
    await expect(firstChat).toHaveAttribute("aria-label", chat);
    await app.screenshot("reopened");

    // Dropping just below the last expanded folder should land at the end of the list.
    const { x, start, end } = await browser.evaluate(() => {
      const folders = document.querySelectorAll("[data-reorder-project]");
      const handle = folders[0]!.querySelector("[data-project-heading]")!.getBoundingClientRect();
      return {
        x: handle.left + handle.width / 2,
        start: handle.top + handle.height / 2,
        end: folders[1]!.getBoundingClientRect().bottom + 5,
      };
    });
    await browser.mouse.move(x, start);
    await browser.mouse.down();
    await browser.mouse.move(x, start + 10);
    await browser.mouse.move(x, end);
    await browser.mouse.move(x + 1, end);
    await app.screenshot("push-to-end");
    await browser.mouse.up();
    await expect(projects.first()).toHaveAttribute("aria-label", first);
    await app.open("/");
    await expect(projects.first()).toHaveAttribute("aria-label", first);
    await app.screenshot("order-after-reload");
  },
);
