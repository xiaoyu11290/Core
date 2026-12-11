import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Sending a new thread's first message leaves the sidebar where it was",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo");
    for (let index = 1; index <= 12; index += 1) {
      await t3.thread({ project, title: `Earlier work ${index}`, messages: ["first"] });
    }
    // Keep enough rows below the fold to detect a scroll jump.
    await browser.setViewport({ width: 1280, height: 520 });
    await t3.open();
    await expect(screen.getByRole("button", /^Earlier work 12,/)).toBeVisible();
    const sidebarScrollTop = () =>
      browser.evaluate(() => {
        const viewport = document
          .querySelector("[data-sidebar-row]")
          ?.closest("[data-slot=scroll-area-viewport]");
        if (!viewport || viewport.scrollHeight <= viewport.clientHeight) {
          throw new Error("The sidebar must overflow for this check.");
        }
        return viewport.scrollTop;
      });
    expect(await sidebarScrollTop()).toBe(0);

    await screen.getByRole("button", "New thread in demo").tap();
    await screen.getByRole("textbox").fill("Give me a short tour");
    await screen.getByRole("textbox").press("Enter");
    await expect(screen.getByRole("button", "Stop generation")).toBeVisible();
    // A delayed landing request must not send this message to the project's main conversation.
    await expect(
      screen.getByRole("button", "Give me a short tour, Working", { exact: false }),
    ).toBeAttached();
    await expect(browser).not.toHaveURL(/core-main(?:%3A|:)/i);
    await app.screenshot("after-first-send");

    expect(await sidebarScrollTop()).toBe(0);
  },
);
