import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "An approved replay workflow yields three attributable records and an editable report",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("Field study");
    await t3.open();
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const page = (name: string) => screen.getByRole("link", name, { exact: true });
    await expect(screen.getByRole("heading", /Field study-Core/)).toBeVisible();
    await button("Work center").tap();
    await page("Workflows").tap();
    await screen
      .getByRole("textbox", "Task", { exact: true })
      .fill("Summarize the example, only use the replay.");
    for (const step of ["方法复原", "实验证据核查", "阅读笔记"]) {
      await screen
        .getByRole("combobox", "Model " + step, { exact: true })
        .selectOption({ value: '["devReplay","multi-turn"]' });
    }
    await button("Preview run").tap();
    await expect(
      screen
        .getByRole("dialog")
        .getByText(/Replay \(dev\)/)
        .first(),
    ).toBeVisible();
    await button("Start workflow").tap();
    await expect(button("Open chat").first()).toBeVisible();
    await app.screenshot("workflow-running");
    await expect(button("Approve")).toBeVisible();
    await screen.getByRole("textbox", "Feedback").fill("Matches all three checks.");
    await button("Approve").tap();
    await expect(screen.getByText("3 / 3 completed")).toBeVisible();
    await app.screenshot("workflow-approved");
    await page("Models").tap();
    await expect(button("Adopted").first()).toBeVisible();
    await expect(screen.getByText("Accepted 1", { exact: true })).toBeVisible();
    await button("Adopted").first().tap();
    await screen.getByRole("textbox", "Feedback").first().fill("Matches the reference table.");
    await button("Confirm adoption").tap();
    await expect(screen.getByText("Matches the reference table.")).toBeVisible();
    await app.screenshot("model-outcome");
    await button("Clear feedback").first().tap();
    await expect(screen.getByText("Matches the reference table.")).toBeHidden();
  },
);
