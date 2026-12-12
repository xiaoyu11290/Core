import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test("Core keeps a custom model note when setup is reopened", WEB, async ({ t3, app, screen }) => {
  await t3.open("/welcome");
  await screen.getByRole("button", "Models and notes", { exact: true }).tap();
  await expect(screen.getByRole("heading", "Choose models and add notes")).toBeVisible();
  const note = screen.getByRole("textbox", "My note");
  await expect(note).toHaveValue("");
  await note.fill("Review form validation");
  await screen.getByRole("button", "Review projects").tap();
  await expect(screen.getByRole("heading", "Import existing projects")).toBeVisible();
  await screen.getByRole("button", "Open Core", { exact: true }).tap();
  await expect(screen.getByRole("navigation", "Threads")).toBeVisible();
  await app.open("/welcome");
  await screen.getByRole("button", "Models and notes", { exact: true }).tap();
  await expect(note).toHaveValue("Review form validation");
  await app.screenshot("restored-model-note");
});
