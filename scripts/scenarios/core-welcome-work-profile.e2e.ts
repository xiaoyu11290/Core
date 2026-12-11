import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test("The work profile survives opening setup again", WEB, async ({ t3, app, screen }) => {
  await t3.open("/welcome");
  const profile = screen.getByRole("combobox", "Type of work");
  await expect(profile).toHaveValue("general");
  await profile.selectOption({ value: "research" });
  await screen.getByRole("button", "Models and notes", { exact: true }).tap();
  await expect(screen.getByRole("heading", "Choose models and add notes")).toBeVisible();
  await screen.getByRole("button", "Review projects").tap();
  await expect(screen.getByRole("heading", "Import existing projects")).toBeVisible();
  await screen.getByRole("button", "Open Core", { exact: true }).tap();
  await expect(screen.getByRole("navigation", "Threads")).toBeVisible();
  await app.open("/welcome");
  await expect(profile).toHaveValue("research");
  await app.screenshot("restored-work-profile");
  await profile.selectOption({ value: "general" });
  await screen.getByRole("button", "Models and notes", { exact: true }).tap();
  await expect(screen.getByRole("heading", "Choose models and add notes")).toBeVisible();
  await screen.getByRole("button", "Review projects").tap();
  await expect(screen.getByRole("heading", "Import existing projects")).toBeVisible();
});
