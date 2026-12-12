import { expect } from "e2e";
import { test, WEB } from "./t3.ts";
test(
  "Two isolated replay projects exchange only the exact reviewed request and return note",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("Measurements");
    await t3.project("Outline");
    await t3.open();
    for (const name of ["Measurements", "Outline"]) {
      await screen.getByRole("navigation", name).getByRole("button", name, { exact: true }).tap();
      await expect(screen.getByRole("heading", new RegExp(name + "-Core"))).toBeVisible();
    }
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    await button("Work center").tap();
    await screen.getByRole("link", "Exchange", { exact: true }).tap();
    await button("New exchange").tap();
    await screen
      .getByRole("combobox", "Destination project")
      .selectOption({ label: "Measurements" });
    await screen
      .getByRole("textbox", "Request", { exact: true })
      .fill("Please confirm the sample count.");
    await button("Preview message").tap();
    await expect(
      screen.getByRole("dialog").getByText(/Please confirm the sample count/),
    ).toBeVisible();
    await app.screenshot("approved-request");
    await button("Confirm send").tap();
    await expect(button("Prepare response")).toBeEnabled();
    await button("Prepare response").tap();
    await screen.getByRole("textbox", "Response note").fill("No measured result in this example.");
    await button("Preview message").tap();
    const preview = screen.getByRole("dialog");
    await expect(preview.getByText(/No measured result/)).toBeVisible();
    await expect(preview.getByText(/Please confirm the sample count/)).toBeHidden();
    await app.screenshot("approved-response");
    await button("Confirm return").tap();
    await expect(
      screen.getByText("No measured result in this example.", { exact: true }).first(),
    ).toBeVisible();
    await expect(screen.getByText("Response delivered", { exact: true }).first()).toBeVisible();
    await app.screenshot("exchange-delivered");
  },
);
