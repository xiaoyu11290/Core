const { app, BrowserWindow, Menu, session } = require("electron");
const path = require("node:path");

app.setName("T3 项目预览");
app.setPath(
  "userData",
  app.commandLine.getSwitchValue("user-data-dir") ||
    path.join(app.getPath("appData"), "T3 Project Mode Preview"),
);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let window;
  const show = () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      return;
    }
    window = new BrowserWindow({
      title: "T3 项目预览",
      width: 1240,
      height: 820,
      minWidth: 370,
      minHeight: 440,
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 17, y: 18 },
      show: false,
      backgroundColor: "#faf9f6",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.once("ready-to-show", () => window.show());
    window.on("closed", () => {
      window = undefined;
    });
    void window.loadFile(path.join(app.getAppPath(), "apps/web/public/project-mode/index.html"), {
      query: { desktop: "1" },
    });
  };
  app.on("second-instance", () => {
    if (app.isReady()) show();
  });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) =>
      callback(false),
    );
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
      (_details, callback) => callback({ cancel: true }),
    );
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: "T3 项目预览",
          submenu: [
            { role: "about", label: "关于 T3 项目预览" },
            { type: "separator" },
            { role: "hide", label: "隐藏" },
            { role: "quit", label: "退出" },
          ],
        },
        {
          label: "编辑",
          submenu: [
            { role: "undo", label: "撤销" },
            { role: "redo", label: "重做" },
            { type: "separator" },
            { role: "cut", label: "剪切" },
            { role: "copy", label: "复制" },
            { role: "paste", label: "粘贴" },
            { role: "selectAll", label: "全选" },
          ],
        },
        {
          label: "窗口",
          submenu: [
            { role: "minimize", label: "最小化" },
            { role: "togglefullscreen", label: "切换全屏" },
          ],
        },
      ]),
    );
    show();
    app.on("activate", show);
  });
  app.on("window-all-closed", () => app.quit());
}
