const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { app, dialog, net } = require("electron");
const run = promisify(execFile);

// Core has focus when the menu opens. Find the first visible, ordinary application window
// beneath it, in the compositor's stacking order. This query never reads window pixels.
const lookup = `
ObjC.import("AppKit");
ObjC.import("CoreGraphics");
function run(argv) {
 const items=$.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements,0);
 $.CFMakeCollectable(items);
 for (let i=0;i<$.CFArrayGetCount(items);i++) {
   const dict=ObjC.castRefToObject($.CFArrayGetValueAtIndex(items,i));
   const w={kCGWindowOwnerPID:dict.objectForKey("kCGWindowOwnerPID").js,kCGWindowLayer:dict.objectForKey("kCGWindowLayer").js,
     kCGWindowAlpha:dict.objectForKey("kCGWindowAlpha").js,kCGWindowBounds:ObjC.deepUnwrap(dict.objectForKey("kCGWindowBounds")),
     kCGWindowNumber:dict.objectForKey("kCGWindowNumber").js,kCGWindowOwnerName:dict.objectForKey("kCGWindowOwnerName").js};
   if (w.kCGWindowOwnerPID === Number(argv[0]) || w.kCGWindowLayer !== 0 || w.kCGWindowAlpha <= 0 ||
       w.kCGWindowBounds.Width < 48 || w.kCGWindowBounds.Height < 48 || (w.kCGWindowBounds.Height < 100 && w.kCGWindowBounds.Width > 8*w.kCGWindowBounds.Height)) continue;
   const owner = $.NSRunningApplication.runningApplicationWithProcessIdentifier(w.kCGWindowOwnerPID);
   if (owner.isNil() || Number(owner.activationPolicy) !== 0) continue;
   const name = ObjC.unwrap(owner.localizedName) || w.kCGWindowOwnerName;
   const bundle = ObjC.unwrap(owner.bundleIdentifier);
   if (!name || bundle === "com.t3tools.t3code") continue;
   let icon = null;
   if (argv[1] === "icon") {
     try {
       const image = owner.icon;
       const thumb = $.NSImage.alloc.initWithSize($.NSMakeSize(48,48));
       thumb.lockFocus;
       try {
         image.drawInRectFromRectOperationFraction($.NSMakeRect(0,0,48,48),$.NSZeroRect,$.NSCompositingOperationSourceOver,1);
       } finally { thumb.unlockFocus; }
       const bitmap = $.NSBitmapImageRep.imageRepWithData(thumb.TIFFRepresentation);
       const png = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG,$.NSDictionary.dictionary);
       icon = "data:image/png;base64," + ObjC.unwrap(png.base64EncodedStringWithOptions(0));
     } catch (_) {}
   }
   return JSON.stringify({id:w.kCGWindowNumber, pid:w.kCGWindowOwnerPID, name:name, path:ObjC.unwrap(owner.bundleURL.path), icon});
 }
 return "";
}`;
async function frontWindow(withIcon = false) {
  const { stdout } = await run(
    "/usr/bin/osascript",
    ["-l", "JavaScript", "-e", lookup, String(process.pid), withIcon ? "icon" : ""],
    { timeout: 5000 },
  );
  return stdout.trim() ? JSON.parse(stdout) : null;
}
const bound = new WeakSet();
function bindCoreAppshot(window, captureMacWindowSnapshot) {
  if (process.platform !== "darwin" || bound.has(window.webContents)) return;
  const ipc = window.webContents.ipc;
  bound.add(window.webContents);
  let target;
  function check(event) {
    if (
      !window.isFocused() ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame
    )
      throw new Error("Window unavailable");
  }
  const pickedFiles = new Map();
  ipc.handle("core:pick-files-and-folders", async (event) => {
    check(event);
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ["openFile", "openDirectory", "multiSelections"],
      buttonLabel: "添加",
      title: "添加文件和文件夹",
    });
    if (canceled) return [];
    pickedFiles.clear();
    const result = [];
    for (const selected of filePaths) {
      const stat = await fs.stat(selected);
      if (stat.isDirectory()) result.push({ kind: "folder", path: selected });
      else if (stat.isFile()) {
        const key = randomUUID();
        pickedFiles.set(key, selected);
        result.push({
          kind: "file",
          key,
          name: path.basename(selected),
          path: selected,
          size: stat.size,
        });
      }
    }
    return result;
  });
  ipc.handle("core:read-picked-file", async (event, key) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
      throw new Error("Window unavailable");
    const selected = pickedFiles.get(key);
    if (!selected) throw new Error("File selection expired");
    pickedFiles.delete(key);
    const limit = 50 * 1024 * 1024;
    const stat = await fs.stat(selected);
    if (!stat.isFile() || stat.size > limit) throw new Error("File exceeds the attachment limit");
    const response = await net.fetch(pathToFileURL(selected).href);
    if (!response.ok || !response.body) throw new Error("Cannot open the selected file");
    const bytes = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw new Error("File exceeds the attachment limit");
        }
        bytes.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return {
      bytes: Buffer.concat(bytes, size),
      mimeType: (response.headers.get("content-type") ?? "").split(";")[0],
    };
  });
  ipc.handle("core:appshot-target", async (event) => {
    check(event);
    const found = await frontWindow(true);
    if (!found) {
      target = null;
      return null;
    }
    target = { ...found, key: randomUUID() };
    const selected = target;
    const icon =
      selected.icon ??
      (await app.getFileIcon(selected.path, { size: "normal" }).catch(() => null))?.toDataURL() ??
      null;
    return { key: selected.key, name: selected.name, icon };
  });
  ipc.handle("core:appshot-capture", async (event, key) => {
    check(event);
    const selected = target;
    if (!selected || key !== selected.key) throw new Error("WINDOW_CHANGED");
    const current = await frontWindow();
    if (!current || current.id !== selected.id || current.pid !== selected.pid)
      throw new Error("WINDOW_CHANGED");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "core-appshot-"));
    try {
      const { png } = await captureMacWindowSnapshot(
        { id: current.id, title: current.name, owner: { name: current.name } },
        path.join(dir, "window.png"),
        { width: 2304, height: 1800 },
      );
      return { name: current.name, png: png.toString("base64") };
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}
module.exports = { bindCoreAppshot };
