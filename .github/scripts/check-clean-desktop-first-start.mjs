import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeURL from "node:url";

const { values } = NodeUtil.parseArgs({
  options: {
    executable: { type: "string" },
    platform: { type: "string" },
    "playwright-module": { type: "string" },
    "artifacts-dir": { type: "string" },
    "isolated-mac-profile": { type: "boolean" },
  },
});
NodeAssert.ok(values.executable && values["playwright-module"] && values["artifacts-dir"]);
NodeAssert.ok(["Linux", "Windows", "macOS"].includes(values.platform));
const { _electron } = await import(NodeURL.pathToFileURL(values["playwright-module"]).href);
const artifacts = NodePath.resolve(values["artifacts-dir"]);
NodeFS.mkdirSync(artifacts, { recursive: true });
const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-clean-first-start-"));
const windowsDev = values.platform === "Windows" && process.env.CORE_WINDOWS_DEV === "true";
const localMac = values.platform === "macOS" && values["isolated-mac-profile"] === true;
if (localMac) NodeAssert.notEqual(process.env.GITHUB_ACTIONS, "true");
if (windowsDev) {
  NodeAssert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  NodeAssert.equal(process.env.RUNNER_OS, "Windows");
  NodeFS.mkdirSync(NodePath.join(home, "temp"));
}
const t3Home = NodePath.join(home, windowsDev ? ".core-dev" : "t3");
NodeAssert.ok(!NodeFS.existsSync(t3Home));
const macProfile =
  values.platform === "macOS" && !localMac
    ? NodePath.join(NodeOS.homedir(), "Library", "Application Support", "t3code-v2")
    : null;
if (macProfile) {
  NodeAssert.equal(process.env.GITHUB_ACTIONS, "true");
  NodeAssert.equal(process.env.RUNNER_OS, "macOS");
  NodeAssert.equal(
    NodeFS.lstatSync(macProfile, { throwIfNoEntry: false }),
    undefined,
    "macOS CI runner profile must start empty",
  );
}
const report = {
  schemaVersion: 2,
  executable: NodePath.resolve(values.executable),
  fixtureData: false,
  testHome: home,
  requestedChromiumSandbox: true,
  profileIsolation: macProfile ? "fresh macOS CI runner account" : "unique temporary directory",
  scope:
    "instrumented clean first launch through the installed executable or ordinary AppImage entry; no migration fixture",
  downloadTrustDialogs:
    "Browser-origin security dialogs, Finder approval and Windows SmartScreen are not covered by this CI check.",
};
function backendSignalExits(text) {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .flatMap((line) => {
      const record = JSON.parse(line);
      const annotations = record.annotations;
      if (
        record.level !== "ERROR" ||
        annotations?.component !== "desktop-backend-child" ||
        annotations.phase !== "END"
      )
        return [];
      const match = /^pid=(\d+) killed by (SIG[A-Z0-9]+)$/.exec(annotations.details ?? "");
      return match
        ? [
            {
              pid: Number(match[1]),
              signal: match[2],
              timestamp: record.timestamp,
              runId: annotations.runId,
            },
          ]
        : [];
    });
}
function readBackendSignalExits() {
  const directory = NodePath.join(t3Home, "userdata", "logs");
  // Failure snapshots are lazy; a healthy backend need not create a log file.
  if (!NodeFS.existsSync(directory)) return [];
  return NodeFS.readdirSync(directory)
    .filter((name) => /^server-child\.log(?:\.\d+)?$/.test(name))
    .flatMap((name) =>
      backendSignalExits(NodeFS.readFileSync(NodePath.join(directory, name), "utf8")),
    );
}
const reviewProjects = (page) =>
  page.getByRole("button", { name: /^(Review projects|查看可导入的项目)$/ });
async function waitForWelcome(page) {
  await page
    .getByRole("heading", { name: /^(Connect your local agents|连接本机 Agent)$/ })
    .waitFor({ state: "visible", timeout: 60_000 });
  // An operable local connection exposes the real import action on the first step.
  await reviewProjects(page).waitFor({ state: "visible", timeout: 60_000 });
}
const windowsHistory =
  values.platform === "Windows" && process.env.CORE_TEST_WINDOWS_HISTORY === "1";
const fixtureWorkspace = NodePath.join(home, "Windows history project 论文");
const fixtureCodex = NodePath.join(home, ".codex");
if (windowsHistory) {
  NodeFS.mkdirSync(NodePath.join(fixtureWorkspace, ".git"), { recursive: true });
  const sessions = NodePath.join(fixtureCodex, "sessions", "2026", "01", "02");
  NodeFS.mkdirSync(sessions, { recursive: true });
  const id = NodeCrypto.randomUUID();
  NodeFS.writeFileSync(
    NodePath.join(fixtureCodex, ".codex-global-state.json"),
    JSON.stringify({
      "local-projects": {
        "core-acceptance": { name: "Windows history project", rootPaths: [fixtureWorkspace] },
      },
      "thread-project-assignments": {
        [id]: { projectId: "core-acceptance", projectKind: "local" },
      },
    }),
  );
  const timestamp = "2026-01-02T12:00:00.000Z";
  const rows = [
    { type: "session_meta", payload: { id, cwd: NodePath.toNamespacedPath(fixtureWorkspace) } },
    { type: "event_msg", payload: { type: "user_message", message: "Windows history acceptance" } },
    {
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "Imported answer" }],
      },
    },
  ];
  NodeFS.writeFileSync(
    NodePath.join(sessions, `rollout-2026-01-02T12-00-00-${id}.jsonl`),
    rows.map((row) => JSON.stringify({ timestamp, ...row })).join("\n") + "\n",
  );
  report.fixtureData = true;
}
let app;
let page;
try {
  const launchedAt = performance.now();
  const launch = () =>
    _electron.launch({
      executablePath: report.executable,
      chromiumSandbox: true,
      args: [`--user-data-dir=${NodePath.join(home, "electron-profile")}`],
      env: {
        ...process.env,
        CORE_HOME: windowsDev ? undefined : t3Home,
        ...(windowsHistory || localMac
          ? { CODEX_HOME: fixtureCodex, USERPROFILE: home, HOME: home }
          : {}),
        T3CODE_HOME: windowsDev ? undefined : t3Home,
        ...(windowsDev
          ? { TEMP: NodePath.join(home, "temp"), TMP: NodePath.join(home, "temp") }
          : {}),
        XDG_CONFIG_HOME: NodePath.join(home, "config"),
        XDG_DATA_HOME: NodePath.join(home, "data"),
        ...(values.platform === "Windows"
          ? {
              APPDATA: NodePath.join(home, "appdata"),
              LOCALAPPDATA: NodePath.join(home, "localappdata"),
            }
          : {}),
        T3CODE_TELEMETRY_ENABLED: "false",
        T3CODE_DISABLE_AUTO_UPDATE: "true",
      },
      timeout: 60_000,
    });
  app = await launch();
  report.spawnArgs = app.process().spawnargs;
  report.effectiveSandbox = {
    switches: await app.evaluate(({ app }) => ({
      noSandbox: app.commandLine.hasSwitch("no-sandbox"),
      disableSetuidSandbox: app.commandLine.hasSwitch("disable-setuid-sandbox"),
      disableSeccompFilterSandbox: app.commandLine.hasSwitch("disable-seccomp-filter-sandbox"),
      disableGpuSandbox: app.commandLine.hasSwitch("disable-gpu-sandbox"),
    })),
  };
  NodeAssert.deepEqual(report.effectiveSandbox.switches, {
    noSandbox: false,
    disableSetuidSandbox: false,
    disableSeccompFilterSandbox: false,
    disableGpuSandbox: false,
  });
  report.cliSandboxOverride = report.spawnArgs.some((arg) =>
    /--(?:no-sandbox|disable-setuid-sandbox|disable-seccomp-filter-sandbox|disable-gpu-sandbox|appimage-extract)/.test(
      arg,
    ),
  );
  NodeAssert.equal(report.cliSandboxOverride, false);
  report.packaged = await app.evaluate(({ app }) => ({
    isPackaged: app.isPackaged,
    userData: app.getPath("userData"),
  }));
  NodeAssert.ok(report.packaged.isPackaged);
  if (windowsDev) {
    NodeAssert.equal(
      NodePath.relative(NodePath.join(t3Home, "CoreWorkbench"), report.packaged.userData),
      "",
    );
  }
  if (macProfile) {
    NodeAssert.equal(
      NodeFS.realpathSync(report.packaged.userData),
      NodeFS.realpathSync(macProfile),
    );
  } else {
    const relativeProfile = NodePath.relative(
      NodeFS.realpathSync(home),
      NodeFS.realpathSync(report.packaged.userData),
    );
    NodeAssert.ok(
      !relativeProfile.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(relativeProfile),
    );
  }
  page = await app.firstWindow({ timeout: 60_000 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForURL(
    /^(?:coreworkbench:\/\/app\/|https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/)/,
    {
      timeout: 60_000,
    },
  );
  await waitForWelcome(page);
  report.launchToWelcomeMs = Math.round(performance.now() - launchedAt);
  report.firstRender = {
    bodyText: await page.locator("body").innerText(),
    windowUrl: page.url(),
    screenshot: "clean-first-render.png",
  };
  NodeAssert.ok(report.firstRender.bodyText.trim().length > 0);
  NodeAssert.deepEqual(errors, []);
  NodeAssert.ok(
    !/could not start|failed to start the server|无法启动服务器/i.test(report.firstRender.bodyText),
  );
  await page.screenshot({
    path: NodePath.join(artifacts, "clean-first-render.png"),
    animations: "disabled",
  });
  // Observe packaged preferences and existing preload execution without changing either.
  const browserWindow = await app.browserWindow(page);
  try {
    report.effectiveSandbox.preferences = await browserWindow.evaluate((window) => {
      const preferences = window.webContents.getLastWebPreferences();
      return {
        sandbox: preferences.sandbox,
        contextIsolation: preferences.contextIsolation,
        nodeIntegration: preferences.nodeIntegration,
      };
    });
    NodeAssert.deepEqual(report.effectiveSandbox.preferences, {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });
    // Sandboxed preload exposes process lexically, not as a world-999 global.
    // Pause the existing packaged preload at its own process.platform read.
    // This observes the unmodified preload frame; it adds no preload or settings.
    const cdp = await page.context().newCDPSession(page);
    const scripts = [];
    cdp.on("Debugger.scriptParsed", (script) => scripts.push(script));
    let breakpoint;
    let timer;
    try {
      await cdp.send("Debugger.enable");
      const preloads = scripts.filter((script) =>
        /(?:^|[\\/])preload\.(?:js|cjs|mjs)$/.test(script.url),
      );
      report.rendererProbe = {
        method: "CDP existing preload lexical scope",
        reloadSameFreshProfile: true,
        preloadScripts: preloads.map(({ url }) => url),
      };
      NodeAssert.equal(preloads.length, 1, "Expected one actual packaged preload script");
      const preload = preloads[0];
      const { scriptSource } = await cdp.send("Debugger.getScriptSource", {
        scriptId: preload.scriptId,
      });
      const match = /\bprocess\.platform\b/.exec(scriptSource);
      NodeAssert.ok(match, "Packaged preload must contain an existing process.platform read");
      const before = scriptSource.slice(0, match.index);
      const lineNumber = before.split("\n").length - 1;
      const columnNumber = before.length - (before.lastIndexOf("\n") + 1);
      report.rendererProbe.preloadSha256 = NodeCrypto.createHash("sha256")
        .update(scriptSource)
        .digest("hex");
      report.rendererProbe.breakpoint = { lineNumber, columnNumber };
      const installed = await cdp.send("Debugger.setBreakpointByUrl", {
        // Windows paths can contain non-ASCII characters. Bind to the exact shipped script.
        scriptHash: preload.hash,
        lineNumber,
        columnNumber,
      });
      breakpoint = installed.breakpointId;
      report.rendererProbe.otherPauses = [];
      const observed = new Promise((resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Existing preload sandbox observation timed out")),
          30_000,
        );
        const onPause = async (event) => {
          if (!event.hitBreakpoints?.includes(breakpoint)) {
            report.rendererProbe.otherPauses.push(event.reason);
            await cdp.send("Debugger.resume").catch(reject);
            return;
          }
          cdp.off("Debugger.paused", onPause);
          try {
            const frame = event.callFrames[0];
            NodeAssert.ok(frame, "Missing existing preload frame");
            const script = scripts.find((entry) => entry.scriptId === frame.location.scriptId);
            NodeAssert.equal(script?.hash, preload.hash, "Wrong preload script at breakpoint");
            NodeAssert.equal(script.url, preload.url, "Unexpected preload path");
            const result = await cdp.send("Debugger.evaluateOnCallFrame", {
              callFrameId: frame.callFrameId,
              expression: `({
                processType: typeof process === "object" ? process.type : null,
                sandboxed: typeof process === "object" && typeof process.sandboxed === "boolean" ? process.sandboxed : null,
                contextIsolated: typeof process === "object" && typeof process.contextIsolated === "boolean" ? process.contextIsolated : null
              })`,
              returnByValue: true,
              throwOnSideEffect: true,
            });
            NodeAssert.equal(
              result.exceptionDetails,
              undefined,
              "Read-only renderer observation failed",
            );
            resolve(result.result.value);
          } catch (error) {
            reject(error);
          } finally {
            await cdp
              .send("Debugger.removeBreakpoint", { breakpointId: breakpoint })
              .catch(() => {});
            breakpoint = undefined;
            await cdp.send("Debugger.resume").catch(() => {});
          }
        };
        cdp.on("Debugger.paused", onPause);
      });
      const [renderer] = await Promise.all([
        observed,
        page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }),
      ]);
      report.effectiveSandbox.renderer = renderer;
    } finally {
      clearTimeout(timer);
      if (breakpoint)
        await cdp.send("Debugger.removeBreakpoint", { breakpointId: breakpoint }).catch(() => {});
      await cdp.send("Debugger.resume").catch(() => {});
      await cdp.detach();
    }
    NodeAssert.deepEqual(report.effectiveSandbox.renderer, {
      processType: "renderer",
      sandboxed: true,
      contextIsolated: true,
    });
  } finally {
    await browserWindow.dispose();
  }
  await waitForWelcome(page);
  report.bodyText = await page.locator("body").innerText();
  NodeAssert.ok(report.bodyText.trim().length > 0);
  NodeAssert.deepEqual(errors, []);
  NodeAssert.ok(
    !/could not start|failed to start the server|无法启动服务器/i.test(report.bodyText),
  );
  report.windowTitle = await page.title();
  report.windowUrl = page.url();
  await page.screenshot({
    path: NodePath.join(artifacts, "clean-first-start.png"),
    animations: "disabled",
  });
  if (windowsHistory) {
    const browse = page.getByRole("button", { name: /^(Browse|浏览)$/ });
    if (!(await browse.isVisible())) {
      await page
        .getByRole("button", {
          name: /^(Set up an agent|Add more agents|设置 Agent|添加更多 Agent)$/,
        })
        .click();
    }
    await browse.click();
    const wizard = page.getByRole("dialog");
    // Browse starts in the ACP catalog. Built-in providers are folded and none is selected.
    await wizard.getByRole("button", { name: /^(Show more|显示更多)$/ }).click();
    await wizard.getByRole("radio", { name: "Codex", exact: true }).click();
    await wizard.getByRole("button", { name: /^(Configure manually|手动配置)$/ }).click();
    await wizard.locator("#add-provider-label").fill("Windows acceptance Codex");
    await wizard.getByRole("button", { name: /^(Next|下一步)$/ }).click();
    await wizard.getByRole("button", { name: /^(Add instance|添加实例)$/ }).click();
    await wizard.waitFor({ state: "hidden" });
    NodeAssert.ok(
      Object.values(
        JSON.parse(NodeFS.readFileSync(NodePath.join(t3Home, "userdata", "settings.json"), "utf8"))
          .providerInstances,
      ).some(
        (instance) =>
          instance.driver === "codex" &&
          instance.displayName === "Windows acceptance Codex" &&
          instance.config?.setupMode === "existing",
      ),
    );
    // Model selection is optional and only exists when the local provider reports models.
    const models = page.getByRole("button", { name: /^(Models and notes|模型与备注)$/ });
    report.windowsModelOptionsAvailable = await models.isVisible();
    if (report.windowsModelOptionsAvailable) {
      await models.click();
      await page
        .getByRole("heading", { name: /^(Choose models and add notes|选择模型并填写备注)$/ })
        .waitFor();
    }
    report.windowsAgentSetup = "Saved a manual Codex instance using the provider wizard";
    await reviewProjects(page).click({ timeout: 90000 });
    await page
      .getByRole("heading", { name: /^(Import existing projects|导入已有项目)$/ })
      .waitFor();
    await page
      .getByRole("button", {
        name: /^(Import 1 project and its conversations|导入 1 个项目及其会话)$/,
      })
      .click();
    await page
      .getByRole("heading", { name: /^(Import existing projects|导入已有项目)$/ })
      .waitFor({ state: "hidden", timeout: 90000 });
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(NodePath.join(t3Home, "userdata", "statev2.sqlite"), {
      readOnly: true,
    });
    try {
      const rows = db
        .prepare(
          "SELECT thread_id, project_id, title, payload_json FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL",
        )
        .all();
      const child = rows.find((row) => row.title.includes("Windows history acceptance"));
      NodeAssert.ok(
        child,
        "Imported transcript missing from installed Windows app: " + JSON.stringify(rows),
      );
      const roots = rows.filter(
        (row) => row.project_id === child.project_id && row.title === "项目主会话",
      );
      NodeAssert.equal(roots.length, 1, "Expected exactly one project main conversation");
      const lineage = JSON.parse(child.payload_json).lineage;
      NodeAssert.equal(lineage.parentThreadId, roots[0].thread_id);
      NodeAssert.equal(lineage.rootThreadId, roots[0].thread_id);
      NodeAssert.equal(lineage.relationshipToParent, "subagent");
      // Onboarding lands on the imported project's main chat, not an arbitrary active thread.
      const routeParts = (url) => url.hash.slice(1).split(/[?#]/, 1)[0].split("/").slice(1);
      await page.waitForURL((url) => {
        const parts = routeParts(url);
        return parts.length === 2 && decodeURIComponent(parts[1]) === roots[0].thread_id;
      });
      const route = new URL(page.url());
      const [environment] = routeParts(route);
      route.hash = `/${environment}/${encodeURIComponent(child.thread_id)}`;
      await page.goto(route.href);
      const threadKey = `${decodeURIComponent(environment)}:${child.thread_id}`;
      const conversation = page.locator(
        `[data-chat-column-thread-key=${JSON.stringify(threadKey)}]`,
      );
      await conversation
        .getByRole("button", { name: /^(?:Open parent thread(?::|$)|打开父任务：)/ })
        .first()
        .waitFor();
      await conversation.getByText("Windows history acceptance", { exact: true }).waitFor();
      await conversation.getByText("Imported answer", { exact: true }).waitFor();
      report.windowsProjectHistory = {
        verifiedMessages: ["user", "assistant"],
        mainConversations: roots.length,
        importedTitle: child.title,
      };
    } finally {
      db.close();
    }
    await page.screenshot({
      path: NodePath.join(artifacts, "windows-history.png"),
      animations: "disabled",
    });
  }
  if (localMac) {
    await page.getByRole("button", { name: /^(Start with a project|开始使用项目)$/ }).click();
    const form = page.locator("#welcome-project");
    await form.getByRole("textbox", { name: /^(Project name|项目名称)$/ }).fill("Core 测试");
    await page.getByRole("button", { name: /^(Create and open chat|创建并打开主对话)$/ }).click();
    await form.waitFor({ state: "hidden" });
  }
  if (windowsDev || localMac) {
    const documents = windowsDev
      ? await app.evaluate(({ app }) => {
          try {
            return app.getPath("documents");
          } catch {
            return null;
          }
        })
      : null;
    if (windowsDev)
      report.documentsSource = documents ? "Windows Known Folder" : "USERPROFILE/Documents";
    const projects = windowsDev
      ? NodePath.join(documents ?? NodePath.join(home, "Documents"), "Core")
      : NodePath.join(t3Home, "projects");
    const title = "文稿 验收 " + (process.env.GITHUB_RUN_ID ?? "01");
    const expected = NodePath.join(projects, title.replaceAll(" ", "-"));
    NodeAssert.ok(!NodeFS.existsSync(expected));
    await page
      .getByRole("button", { name: /^(New project|新建项目|新项目|创建项目)$/ })
      .first()
      .click();
    const form = page.locator("[data-create-project]");
    await form.getByRole("textbox", { name: /^(Project name|项目名称)$/ }).fill(title);
    await form.getByText(expected, { exact: true }).waitFor();
    await page.screenshot({
      path: NodePath.join(artifacts, "document-location.png"),
      animations: "disabled",
    });
    await form.getByRole("button", { name: /^(Create project|创建项目)$/ }).click();
    await form.waitFor({ state: "hidden" });
    const readme = NodePath.join(expected, "README.md");
    NodeAssert.ok(NodeFS.readFileSync(readme, "utf8").includes(title));
    await page
      .locator('[data-project-heading] button[aria-current="page"]')
      .filter({ hasText: title })
      .waitFor();
    const navigation = page.getByTestId("workspace-navigation");
    const toggle = page.getByRole("button", { name: /^(Toggle right panel|切换右侧面板)/ }).first();
    if (
      !(await navigation.isVisible()) &&
      (await toggle.isVisible()) &&
      (await toggle.getAttribute("aria-pressed")) === "false"
    )
      await toggle.click();
    await navigation.waitFor();
    const fileTab = navigation.getByRole("button", { name: /^(Files|文件)$/ });
    const filesAt = performance.now();
    if (await fileTab.isVisible()) {
      await fileTab.click();
    } else {
      await navigation.locator("[data-workspace-view-switcher]").click();
      await page.getByRole("menuitem", { name: /^(Files|文件)$/ }).click();
    }
    const files = page.getByRole("region", { name: /^(Source files|源文件)$/ });
    await files.getByRole("button", { name: "README.md", exact: true }).waitFor();
    report.filesOpenMs = Math.round(performance.now() - filesAt);
    await files.getByRole("button", { name: "assets", exact: true }).click();
    await files.getByRole("button", { name: "icon.svg", exact: true }).waitFor();
    await page.screenshot({
      path: NodePath.join(artifacts, "document-files.png"),
      animations: "disabled",
    });
    const previewAt = performance.now();
    await files.getByRole("button", { name: "README.md", exact: true }).click();
    await page.getByText("Created in Core.", { exact: true }).first().waitFor();
    report.previewOpenMs = Math.round(performance.now() - previewAt);
    await page.screenshot({
      path: NodePath.join(artifacts, "document-preview.png"),
      animations: "disabled",
    });
    await page
      .getByRole("button", { name: /^Markdown (view|视图)/ })
      .first()
      .click();
    await page.getByRole("menuitemradio", { name: /^(Preview|预览)$/ }).click();
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    await page.screenshot({
      path: NodePath.join(artifacts, "markdown-rendered.png"),
      animations: "disabled",
    });
    const entries = NodeFS.readdirSync(expected).sort();
    NodeAssert.deepEqual(entries, [".git", "README.md", "assets"]);
    NodeAssert.ok(!NodeFS.existsSync(NodePath.join(home, ".core")));
    NodeAssert.deepEqual(errors, []);
    report.devProject = {
      title,
      root: expected,
      entries,
      preview: "README.md",
      child: "assets/icon.svg",
    };
    report.electronProcesses = await app.evaluate(({ app }) =>
      app
        .getAppMetrics()
        .map(({ type, memory }) => ({ type, workingSetKiB: memory.workingSetSize })),
    );
  }
  // Inspect before our own graceful close: a recovered crash is still a failure.
  report.backendSignalExits = readBackendSignalExits();
  NodeAssert.deepEqual(
    report.backendSignalExits,
    [],
    "Unexpected backend signal exit before acceptance completed",
  );
  if (report.devProject) {
    await app.close();
    app = undefined;
    page = undefined;
    const reopenedAt = performance.now();
    app = await launch();
    page = await app.firstWindow({ timeout: 60_000 });
    page.on("pageerror", (error) => errors.push(error.message));
    await page
      .locator("[data-project-heading]")
      .filter({ hasText: report.devProject.title })
      .first()
      .waitFor({ timeout: 60_000 });
    report.relaunchToProjectMs = Math.round(performance.now() - reopenedAt);
    await page
      .locator("[data-project-heading]")
      .filter({ hasText: report.devProject.title })
      .getByRole("button", { name: report.devProject.title, exact: true })
      .click();
    const composer = page.getByRole("textbox", { name: /Message |发送消息/ }).first();
    const back = page.getByRole("button", { name: /^(Back to main chat|返回主对话)$/ }).first();
    // A narrow window can restore the document in place of the chat.
    await composer.or(back).first().waitFor();
    if (await back.isVisible()) {
      await page.getByRole("heading", { name: report.devProject.title, exact: true }).waitFor();
      await page.screenshot({
        path: NodePath.join(artifacts, "restored-document.png"),
        animations: "disabled",
      });
      await back.click();
      report.restoredDocument = true;
    }
    await composer.waitFor();
    report.reopenedChatReadyMs = Math.round(performance.now() - reopenedAt);
    NodeAssert.equal(
      await app.evaluate(({ app }) => app.getPath("userData")),
      report.packaged.userData,
    );
    NodeAssert.deepEqual(
      NodeFS.readdirSync(report.devProject.root).sort(),
      report.devProject.entries,
    );
    NodeAssert.deepEqual(errors, []);
    await page.screenshot({
      path: NodePath.join(artifacts, "reopened.png"),
      animations: "disabled",
    });
  }
  report.result = "passed";
} catch (error) {
  report.result = "failed";
  report.error = String(error);
  console.error(error);
  if (page)
    await page.screenshot({ path: NodePath.join(artifacts, "failure.png") }).catch(() => {});
  process.exitCode = 1;
} finally {
  try {
    const logs = NodePath.join(t3Home, "userdata", "logs");
    if (NodeFS.existsSync(logs))
      NodeFS.cpSync(logs, NodePath.join(artifacts, "logs"), { recursive: true });
    NodeAssert.ok(
      app || !macProfile,
      "Cannot prove macOS process exit without an application handle",
    );
    if (app) {
      const child = app.process();
      const descendants = new Set();
      if (macProfile) {
        const rows = NodeChildProcess.execFileSync("ps", ["-axo", "pid=,ppid="], {
          encoding: "utf8",
        })
          .trim()
          .split("\n")
          .map((row) => row.trim().split(/\s+/).map(Number));
        const parents = new Set([child.pid]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const [pid, ppid] of rows) {
            if (parents.has(ppid) && !parents.has(pid)) {
              parents.add(pid);
              descendants.add(pid);
              changed = true;
            }
          }
        }
      }
      const kill = setTimeout(() => child.kill("SIGKILL"), 10_000);
      kill.unref();
      try {
        await app.close().catch(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        });
        if (macProfile) {
          const deadline = Date.now() + 10_000;
          const alive = (pid) => {
            try {
              process.kill(pid, 0);
              return true;
            } catch (error) {
              if (error.code === "ESRCH") return false;
              throw error;
            }
          };
          while (
            (child.exitCode === null && child.signalCode === null) ||
            [...descendants].some(alive)
          ) {
            NodeAssert.ok(Date.now() < deadline, "macOS application processes did not exit");
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          report.processExited = true;
          report.profileCleanup = "absent";
          if (NodeFS.lstatSync(macProfile, { throwIfNoEntry: false })) {
            NodeAssert.ok(!NodeFS.lstatSync(macProfile).isSymbolicLink());
            NodeFS.renameSync(macProfile, NodePath.join(home, "retired-macos-profile"));
            report.profileCleanup = "isolated";
          }
          NodeAssert.equal(NodeFS.lstatSync(macProfile, { throwIfNoEntry: false }), undefined);
        }
      } finally {
        clearTimeout(kill);
      }
    }
  } catch (error) {
    report.result = "failed";
    report.cleanupError = String(error);
    process.exitCode = 1;
    console.error(error);
  }
  NodeFS.writeFileSync(
    NodePath.join(artifacts, "clean-first-start.json"),
    JSON.stringify(report, null, 2),
  );
  if (localMac && !report.cleanupError) NodeFS.rmSync(home, { recursive: true, force: true });
}
