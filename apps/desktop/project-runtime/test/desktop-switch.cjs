// Usage: node desktop-switch.cjs "/Applications/T3 Code (Beta).app"
// Exercise the actual desktop sidebar, native application menu and child view.
const { _electron } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(get) {
  const deadline = Date.now() + 25000;
  do {
    const value = await get();
    if (value) return value;
    await sleep(120);
  } while (Date.now() < deadline);
  throw Error("Timed out waiting for the desktop state");
}
async function run(bundle) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-mode-switch-"));
  let app;
  try {
    const home = path.join(dir, "ordinary"),
      state = path.join(home, "userdata");
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(
      path.join(state, "client-settings.json"),
      JSON.stringify({
        language: "zh",
        onboardingCompletedAt: new Date().toISOString(),
      }),
    );
    const env = { ...process.env, T3CODE_HOME: home };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({
      executablePath: path.join(bundle, "Contents/MacOS/T3 Code (Beta)"),
      args: ["--user-data-dir=" + path.join(dir, "chromium")],
      env,
    });
    const page = await until(() =>
      app
        .context()
        .pages()
        .find((p) => p.url().startsWith("t3code://app")),
    );
    const entry = page.getByRole("button", { name: "项目工作台", exact: true });
    await entry.waitFor();
    const route = page.url();
    await page.evaluate(
      () => (document.body.dataset.integrationCheck = "ordinary"),
    );
    const project = (operation) =>
      app.evaluate(async ({ BrowserWindow }, op) => {
        const w = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().startsWith("t3code://app"),
        );
        const view = w.contentView.children.find((v) =>
          v.webContents?.getURL().includes("/project-mode/live.html"),
        );
        if (!view) return null;
        if (op === "return")
          await view.webContents.executeJavaScript(
            'document.querySelector("[data-op=ordinary]").click()',
          );
        else if (
          !(await view.webContents.executeJavaScript(
            '!!document.querySelector("[data-op=pick]")',
          ))
        )
          return null;
        return { window: w.id, view: view.webContents.id };
      }, operation);
    await entry.click();
    const opened = await until(() => project("read"));
    await project("return");
    await until(async () => !(await project("read")));
    assert.equal(page.url(), route);
    assert.equal(
      await page.evaluate(() => document.body.dataset.integrationCheck),
      "ordinary",
    );
    const menuSwitch = () =>
      app.evaluate(({ Menu }) => {
        const item = Menu.getApplicationMenu()
          .items.flatMap((m) => m.submenu?.items || [])
          .find((i) => i.label === "切换项目工作台");
        item.click();
      });
    await menuSwitch();
    assert.deepEqual(await until(() => project("read")), opened);
    await menuSwitch();
    await until(async () => !(await project("read")));
    assert.equal(page.url(), route);
    console.log(
      "PASS same-window sidebar and menu switching with original chat retained",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (!process.argv[2]) throw Error("Pass the integrated macOS app path");
run(path.resolve(process.argv[2])).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
