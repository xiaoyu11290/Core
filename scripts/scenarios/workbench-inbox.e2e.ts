import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "The work center keeps inbox and model profiles accessible, including after an old bookmark",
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
    for (const name of ["Versions", "Impact", "Exchange", "Workflows", "Time machine"]) {
      await expect(page(name)).toBeHidden();
    }
    await page("Models").tap();
    await expect(screen.getByRole("heading", "Model profiles")).toBeVisible();
    await expect(screen.getByText("Not enough evidence to suggest a model")).toBeVisible();
    await app.screenshot("honest-empty-profiles");
    await app.open("/workbench?section=history");
    await expect(screen.getByText("Review graph sources", { exact: true }).first()).toBeVisible();
  },
);
