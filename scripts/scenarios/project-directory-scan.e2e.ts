import { expect } from "e2e";
import { T3_HOME } from "../e2e.config.ts";
import { makeState, runPromise, test, WEB } from "./t3.ts";

test(
  "Scanning a directory identifies a readable project before adding it",
  WEB,
  async ({ t3, screen, app, browser }) => {
    const workspace = await t3.project("Research", { "sample/package.json": "{}" });
    await t3.open("/settings/projects");
    await screen.getByRole("textbox", /^(Directory to scan|扫描目录)$/).fill(workspace);
    await screen.getByRole("button", /^(Scan projects|扫描项目)$/).tap();
    await expect(screen.getByText("sample", { exact: true })).toBeVisible();
    await app.screenshot("readable-project");
    await screen.getByRole("button", /^(Add|添加)$/, { exact: true }).tap();
    await expect(screen.getByRole("button", /^(Add|添加)$/, { exact: true })).toBeHidden();
    try {
      await app.open("/settings/workspace-index");
      await expect(browser).toHaveURL(/\/settings\/projects.*#section-workspace-index$/);
      await expect(screen.getByRole("textbox", /^(Directory to scan|扫描目录)$/)).toBeVisible();
      await expect(screen.getByRole("button", /^sample /)).toBeVisible();
    } finally {
      const { cli } = makeState(T3_HOME);
      await runPromise(cli(["project", "remove", workspace + "/sample", "--force"]));
    }
  },
);
