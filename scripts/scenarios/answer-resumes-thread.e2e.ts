import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Answering a pending question resumes the turn and survives reopening",
  WEB,
  async ({ t3, app, screen }) => {
    const project = await t3.project("questions");
    const thread = await t3.thread({
      project,
      title: "Schema preference",
      model: "question",
      messages: ["Choose a schema preference."],
    });
    await t3.open(thread);
    const choice = screen.getByRole("button", "Strict schemas", { exact: false });
    await expect(choice).toBeVisible();
    await app.screenshot("pending-question");
    await choice.tap();
    const reply = screen.getByText("plan questions fixture complete", { exact: true });
    await expect(reply).toBeVisible();
    await t3.open(thread);
    await expect(reply).toBeVisible();
    await expect(screen.getByText("Strict schemas (Recommended)", { exact: true })).toBeVisible();
    await expect(screen.getByTestId("composer-editor")).toBeVisible();
    await app.screenshot("answered-and-reopened");
  },
);
