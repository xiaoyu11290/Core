const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("projectWorkbench", {
  onVisibilityChange: (listener) => {
    ipcRenderer.on("t3:project-visible", (_event, value) =>
      listener(value === true),
    );
  },
  run: (name, data = {}) => ipcRenderer.invoke("project-workbench", name, data),
});
