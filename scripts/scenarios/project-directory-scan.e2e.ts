import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Scanning a directory identifies a readable project before adding it",
  WEB,
  async ({ t3, screen }) => {
    const workspace = await t3.project("Research", { "sample/package.json": "{}" });
    await t3.open("/settings/projects");
    await screen.getByRole("textbox", /^(Directory to scan|扫描目录)$/).fill(workspace);
    await screen.getByRole("button", /^(Scan projects|扫描项目)$/).tap();
    await expect(screen.getByText("sample", { exact: true })).toBeVisible();
    await screen.getByRole("button", /^(Add|添加)$/, { exact: true }).tap();
    await expect(screen.getByRole("button", /^(Add|添加)$/, { exact: true })).toBeHidden();
  },
);
