import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { runPromise, test, WEB } from "./t3.ts";

test(
  "Versions protect unsaved changes, trace dependent work and preserve a named snapshot",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const root = await t3.project("Atlas", {
      "report.md": "Spring report\n[Chart](plot.json)\nJanuary\n",
      "plot.json": '{"data":"results.csv"}',
      "results.csv": "month,total\n1,47\n",
    });
    const replace = (name: string, text: string) =>
      runPromise(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.writeFileString(root + "/" + name, text);
        }),
      );
    const read = (name: string) =>
      runPromise(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          return yield* fs.readFileString(root + "/" + name);
        }),
      );
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const page = (name: string) => screen.getByRole("link", name, { exact: true });
    await t3.open();
    await expect(screen.getByRole("heading", /Atlas-Core/)).toBeVisible();
    await button("Work center").tap();
    await page("Versions").tap();
    await expect(screen.getByRole("heading", "File versions")).toBeVisible();
    await browser.locator("main input[list]").first().fill("report.md");
    await screen.getByRole("textbox", "Reason").fill("First draft");
    await button("Save current version").tap();
    await expect(button("Continue from copy")).toBeVisible();
    await expect(screen.getByText(/first two versions are identical/i)).toBeVisible();
    await replace("report.md", "Edited title\n[Chart](plot.json)\nFebruary\n");
    await button("Refresh").tap();
    await expect(screen.getByText("2 text changes")).toBeVisible();
    await screen.getByRole("checkbox").first().tap();
    await app.screenshot("select-one-change");
    await button("Apply 1 edit").tap();
    await button("Confirm changes").tap();
    await expect(screen.getByText(/Compare versions · v3/)).toBeVisible();
    expect(await read("report.md")).toBe("Spring report\n[Chart](plot.json)\nFebruary\n");
    await app.screenshot("backup-and-merged-version");
    await page("Impact").tap();
    await button("Set baseline").tap();
    await button("Confirm baseline").tap();
    await expect(screen.getByText("Compared to · Available file versions")).toBeHidden();
    await replace("results.csv", "month,total\n1,83\n");
    await button("Refresh").tap();
    await expect(screen.getByText("2 to check", { exact: true })).toBeVisible();
    await expect(screen.getByText(/Indirect · Reference/)).toBeVisible();
    await app.screenshot("transitive-impact");
    await button("Record review").first().tap();
    await screen.getByRole("textbox", "Evidence").fill("Recomputed and checked 83");
    await button("Save review").tap();
    await expect(screen.getByText("1 to check", { exact: true })).toBeVisible();
    await page("Time machine").tap();
    await button("New snapshot").tap();
    await screen.getByRole("textbox", "Snapshot name").fill("Before handoff");
    await button("Save snapshot").tap();
    await expect(button("Continue in a copy")).toBeVisible();
    await app.screenshot("historical-snapshot");
    await button("Continue in a copy").tap();
    await button("Create copy").tap();
    await expect(button("Open copy")).toBeVisible();
    expect(await read("report.md")).toBe("Spring report\n[Chart](plot.json)\nFebruary\n");
  },
);
