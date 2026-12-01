import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Project actions open model notes scoped to that project",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("Research");
    await t3.open();
    await screen.getByRole("button", /^(Project actions|项目操作)$/).tap();
    await screen.getByRole("menuitem", /^(Model notes|模型备注)$/).tap();
    const project = screen.getByRole("button", "Research", { exact: true });
    await expect(project).toHaveAttribute("aria-pressed", "true");
    await app.screenshot("project-notes");
    await screen.getByRole("button", /^(Shared notes|通用备注)$/).tap();
    await expect(project).toHaveAttribute("aria-pressed", "false");
    await project.tap();
    await expect(project).toHaveAttribute("aria-pressed", "true");
  },
);
