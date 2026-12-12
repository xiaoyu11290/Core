import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Project actions open model notes scoped to that project",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("Planning");
    await t3.project("Research");
    await t3.open();
    const research = screen.getByRole("navigation", "Research");
    await research.getByRole("button", "Research", { exact: true }).tap();
    await expect(screen.getByRole("heading", /Research-Core/)).toBeVisible();
    await research.getByRole("button", "Project actions").tap();
    await screen.getByRole("button", "Edit project", { exact: true }).tap();
    const instructions = screen.getByRole("textbox", "Project instructions");
    await instructions.fill("Include a source for each claim");
    await screen.getByRole("button", "Save instructions").tap();
    await expect(screen.getByRole("button", "Save instructions")).toBeDisabled();
    await app.screenshot("project-settings");
    const models = screen.getByRole("button", "Available models", { exact: true });
    await models.tap();
    const projectNotes = screen.getByText("Agents and models for Research", { exact: true });
    await expect(projectNotes).toBeVisible();
    await expect(screen.getByRole("textbox", "Find models or routing notes")).toBeVisible();
    await app.screenshot("project-notes");
    await screen.getByRole("button", "Main chat & tasks", { exact: true }).tap();
    await expect(screen.getByRole("radio", "Normal", { exact: true })).toBeVisible();
    await expect(projectNotes).toBeHidden();
    await app.screenshot("project-rules");
    await models.tap();
    await expect(projectNotes).toBeVisible();
    await screen.getByText("Projects", { exact: true }).tap();
    await expect(instructions).toHaveValue("Include a source for each claim");
  },
);
