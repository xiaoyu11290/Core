const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  WebContentsView,
  shell,
} = require("electron");
const path = require("node:path"),
  fs = require("node:fs");
const { GPT } = require("./models.cjs");
const { ProjectStore } = require("./store.cjs"),
  { T3 } = require("./t3.cjs"),
  { Controller } = require("./controller.cjs");
// The desktop owns the process, application menu, primary window and ordinary chat.
let host,
  view,
  visible = false,
  fileReady,
  backend,
  nativeWindow,
  ready,
  store,
  controller;
function layout() {
  if (!host || host.isDestroyed() || !view || !visible) return;
  const { width, height } = host.getContentBounds();
  view.setBounds({ x: 0, y: 0, width, height });
}
function ordinary() {
  if (!view || !visible) return;
  visible = false;
  host.contentView.removeChildView(view);
  view.webContents.send("t3:project-visible", false);
  host.webContents.focus();
}
async function show() {
  if (!host || host.isDestroyed()) return;
  if (!view) {
    view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: "persist:t3-project-workbench",
      },
    });
    view.setBackgroundColor("#faf9f6");
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", (event) => event.preventDefault());
    fileReady = view.webContents.loadFile(
      path.join(app.getAppPath(), "apps/web/public/project-mode/live.html"),
    );
  }
  if (!visible) host.contentView.addChildView(view);
  visible = true;
  layout();
  try {
    await fileReady;
    if (visible && view) {
      view.webContents.send("t3:project-visible", true);
      view.webContents.focus();
    }
  } catch (e) {
    if (view) {
      ordinary();
      view.webContents.close();
      view = null;
      fileReady = null;
    }
    throw e;
  }
}
function toggle() {
  if (visible) ordinary();
  else
    void show().catch((error) =>
      dialog.showErrorBox("无法打开项目工作台", error.message),
    );
}
async function native(route = "/") {
  const r = JSON.parse(
    fs.readFileSync(
      path.join(backend.home, "userdata/server-runtime.json"),
      "utf8",
    ),
  );
  const origin = new URL(r.origin);
  if (origin.hostname !== "127.0.0.1" && origin.hostname !== "localhost")
    throw Error("只支持本机服务");
  if (nativeWindow && !nativeWindow.isDestroyed()) {
    if (route !== "/") await nativeWindow.loadURL(new URL(route, origin).href);
    nativeWindow.show();
    nativeWindow.focus();
    return;
  }
  const link = JSON.parse(
    await backend.cli([
      "auth",
      "pairing",
      "create",
      "--json",
      "--base-dir",
      backend.home,
      "--base-url",
      origin.origin,
      "--ttl",
      "2m",
      "--scope",
      "orchestration:read",
      "--scope",
      "orchestration:operate",
      "--scope",
      "filesystem:read",
      "--scope",
      "providers:manage",
      "--scope",
      "settings:write",
    ]),
  );
  const url = new URL("/pair", origin);
  url.hash = new URLSearchParams({ token: link.credential }).toString();
  if (!link.credential) throw Error("T3 未返回配对码");
  nativeWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    title: "T3 · 项目执行环境",
    parent: host,
    webPreferences: {
      preload: path.join(__dirname, "native-preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      partition: "persist:project-t3-ui",
    },
  });
  nativeWindow.webContents.on("will-navigate", (e, dest) => {
    if (new URL(dest).origin !== origin.origin) e.preventDefault();
  });
  nativeWindow.webContents.setWindowOpenHandler(({ url }) => {
    const dest = new URL(url);
    if (
      dest.origin === "https://accounts.google.com" &&
      dest.pathname.startsWith("/o/oauth2/")
    )
      void shell.openExternal(dest.href);
    return { action: "deny" };
  });
  if (route !== "/") {
    const wc = nativeWindow.webContents;
    const afterPair = (_event, address) => {
      const dest = new URL(address);
      if (dest.origin === origin.origin && dest.pathname !== "/pair") {
        wc.removeListener("did-navigate-in-page", afterPair);
        wc.removeListener("did-navigate", afterPair);
        setImmediate(() => {
          if (!wc.isDestroyed()) wc.loadURL(new URL(route, origin).href);
        });
      }
    };
    wc.on("did-navigate-in-page", afterPair);
    wc.on("did-navigate", afterPair);
  }
  await nativeWindow.loadURL(url.href);
}
function connect() {
  if (!backend) {
    // Reuse the existing project database and provider profiles without copying credentials.
    const override = process.env.T3CODE_HOME?.trim();
    const dir =
      override &&
      path.resolve(override) !== path.join(require("node:os").homedir(), ".t3")
        ? path.join(path.resolve(override), "project-workbench")
        : path.join(
            path.dirname(app.getPath("userData")),
            "T3 Project Workbench",
          );
    store = new ProjectStore(dir);
    backend = new T3({
      executable: process.execPath,
      archive: app.getAppPath(),
      home: path.join(dir, "t3"),
      storeFile: store.file,
    });
    controller = new Controller(store, backend);
  }
  return (ready ??= backend.start().catch((e) => {
    ready = null;
    throw e;
  }));
}
ipcMain.handle("t3:open-project-workbench", (event) => {
  if (
    !host ||
    event.sender !== host.webContents ||
    event.senderFrame !== host.webContents.mainFrame ||
    new URL(event.senderFrame.url).host !== "app" ||
    !["t3code:", "t3code-dev:"].includes(
      new URL(event.senderFrame.url).protocol,
    )
  )
    throw Error("无效窗口");
  return show();
});
ipcMain.handle("project-workbench", async (event, op, data) => {
  if (
    !view ||
    event.sender !== view.webContents ||
    event.senderFrame !== view.webContents.mainFrame
  )
    throw Error("无效窗口");
  if (op === "ordinary") return ordinary();
  await connect();
  if (op === "openFile") {
    const full = controller.file(data.pid, data.relative);
    shell.showItemInFolder(full);
    return;
  }
  if (op === "providers") return native("/settings/providers");
  if (op === "usage") return native("/usage");
  if (op === "native") {
    if (!data.pid) return native();
    const p = store.get(data.pid),
      thread = data.thread || p.root;
    await controller.owned(p.id, thread);
    const env = fs
      .readFileSync(path.join(backend.home, "userdata/environment-id"), "utf8")
      .trim();
    return native(
      "/" + encodeURIComponent(env) + "/" + encodeURIComponent(thread),
    );
  }
  if (op === "status") return controller.summary();
  if (op === "pick" || op === "addFile") {
    const result = await dialog.showOpenDialog(host, {
      properties: [op === "pick" ? "openDirectory" : "openFile"],
      ...(data.pid ? { defaultPath: store.get(data.pid).folder } : {}),
    });
    if (result.canceled) return null;
    const selected = fs.realpathSync(result.filePaths[0]);
    if (op === "addFile")
      return controller.serial(() => controller.addFile(data.pid, selected));
    return controller.serial(async () => {
      const row =
        (await backend.projects()).find((x) => x.workspaceRoot === selected) ||
        (await backend.add(selected));
      const selection =
        !store.data.projects[row.id] && data.engine === "gemini"
          ? await backend.geminiModel()
          : GPT;
      return controller.enable(row, selection);
    });
  }
  return controller.serial(async () => {
    const p = store.get(data.pid),
      pid = p.id;
    switch (op) {
      case "select":
        store.edit((d) => {
          d.active = pid;
        });
        return controller.summary();
      case "snapshot":
        return controller.snapshot(pid, data.thread);
      case "send":
        return controller.send(pid, data.thread || p.root, data.text);
      case "rules":
        return controller.saveRules(pid, data.rules, data.memory);
      case "routing": {
        if (!["same", "mixed"].includes(data.value))
          throw Error("无效的任务选模方式");
        const gemini =
          data.value === "mixed" ? await backend.geminiModel() : null;
        if (gemini) await backend.requireModel(GPT.model, GPT.instanceId);
        store.change(pid, (x) => {
          x.workerMode = data.value;
          x.geminiSelection = gemini;
        });
        return;
      }
      case "pause":
        return controller.pause(pid);
      case "resume":
        store.change(pid, (x) => {
          x.paused = false;
          x.quotaHold = false;
        });
        return;
      case "permit":
        return controller.permit(pid);
      case "policy":
        if (!["auto", "suggest"].includes(data.value))
          throw Error("无效派单设置");
        store.change(pid, (x) => {
          x.policy = data.value;
          x.dispatchPermit = false;
          x.permitKey = null;
        });
        return;
      case "retryMessage":
        return controller.retry(pid, data.key);
      case "accept":
        return controller.accept(pid, data.thread, data.run, data.revision);
      case "stop":
        return controller.stop(pid, data.thread);
      case "pending":
        return controller.pending(pid, data.thread);
      case "answer":
        return controller.answer(
          pid,
          data.thread,
          data.requestId,
          data.answers,
        );
      default:
        throw Error("未知操作");
    }
  });
});
function attach(window) {
  host = window;
  window.on("resize", layout);
  window.on("enter-full-screen", layout);
  window.on("leave-full-screen", layout);
  window.once("closed", () => {
    if (host !== window) return;
    visible = false;
    host = null;
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
    view = null;
    fileReady = null;
    if (nativeWindow && !nativeWindow.isDestroyed()) nativeWindow.close();
  });
}
app.on("before-quit", () => backend?.close());
module.exports = { attach, toggle };
