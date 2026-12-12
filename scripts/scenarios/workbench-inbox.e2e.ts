import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "The work center preserves a cross-project to-do and workflow drafts through navigation",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("Stream");
    await t3.project("Field notes");
    await t3.open();
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const page = (name: string) => screen.getByRole("link", name, { exact: true });
    for (const title of ["Stream", "Field notes"]) {
      await screen.getByRole("navigation", title).getByRole("button", title, { exact: true }).tap();
      await expect(screen.getByRole("heading", new RegExp(title + "-Core"))).toBeVisible();
    }
    await button("Work center").tap();
    await button("New to-do").tap();
    await screen.getByRole("textbox", "To-do", { exact: true }).fill("Review graph sources");
    await button("Save").tap();
    await expect(screen.getByText("Review graph sources", { exact: true }).first()).toBeVisible();
    await app.screenshot("todo-inbox");
    await button("Use as home").tap();
    await app.open("/");
    await expect(screen.getByText("Review graph sources", { exact: true }).first()).toBeVisible();
    await button("Use as home").tap();
    await page("Exchange").tap();
    await expect(button("New exchange")).toBeEnabled();
    await app.screenshot("exchange-start");
    await page("Models").tap();
    await expect(screen.getByRole("heading", "Model profiles")).toBeVisible();
    await expect(screen.getByText("Not enough evidence to suggest a model")).toBeVisible();
    await app.screenshot("honest-empty-profiles");
    await page("Workflows").tap();
    await screen
      .getByRole("textbox", "Task", { exact: true })
      .fill("Check the sources before editing.");
    await expect(button("Preview run")).toBeEnabled();
    await button("Preview run").tap();
    await expect(button("Start workflow")).toBeVisible();
    await app.screenshot("workflow-preview");
    await screen.getByRole("dialog").getByRole("button", "Back", { exact: true }).tap();
    await expect(screen.getByRole("textbox", "Task", { exact: true })).toHaveValue(
      "Check the sources before editing.",
    );
  },
);
