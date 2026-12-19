import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "The first source folder is immediately clickable after confirming a project path",
  WEB,
  async ({ t3, screen, app, browser }) => {
    await t3.project("Planning");
    await t3.open();
    const title = "Quarterly report 文稿 要求与成果 试验资料";
    await screen.getByRole("button", /^(New project|新建项目|新项目)$/).tap();
    await screen.getByRole("textbox", /^(Project name|项目名称)$/).fill(title);
    await screen.getByRole("button", /^(Create project|创建项目)$/).tap();
    await expect(screen.getByRole("navigation", title)).toBeVisible();
    await screen.getByRole("button", /^(Files|文件)$/, { exact: true }).tap();
    const folder = screen.getByRole("button", "assets", { exact: true });
    await expect(folder).toBeVisible();
    const clickable = await browser.evaluate(() => {
      const row = document.querySelector('button[aria-label="assets"]');
      if (!row) throw new Error("The assets folder was not rendered.");
      const { x, y, width, height } = row.getBoundingClientRect();
      return row.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    await app.screenshot("project-files");
    expect(clickable).toBe(true);
    await folder.tap();
    await expect(screen.getByRole("button", "icon.svg", { exact: true })).toBeVisible();
  },
);
