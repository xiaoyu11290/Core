"""Package the compiled native project mode into the pinned Chinese macOS desktop application."""
import argparse
import hashlib
import json
import plistlib
import re
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ARCHIVE = Path("Contents/Resources/app.asar")


def rename_macos_executables(app, base, info, temp):
    previous = info["CFBundleExecutable"]
    if previous == "Core":
        return
    executable = app / "Contents/MacOS" / previous
    executable.rename(executable.with_name("Core"))
    info["CFBundleExecutable"] = info["CFBundleName"] = "Core"
    frameworks = app / "Contents/Frameworks"
    for helper in frameworks.glob(f"{previous} Helper*.app"):
        original = base / helper.relative_to(app)
        entitlements = subprocess.check_output(["codesign", "-d", "--entitlements", ":-", str(original)], stderr=subprocess.DEVNULL)
        name = helper.stem.replace(previous, "Core", 1)
        plist = helper / "Contents/Info.plist"
        data = plistlib.loads(plist.read_bytes())
        binary = helper / "Contents/MacOS" / data["CFBundleExecutable"]
        binary.rename(binary.with_name(name))
        data["CFBundleDisplayName"] = data["CFBundleExecutable"] = name
        plist.write_bytes(plistlib.dumps(data))
        dest = helper.rename(helper.with_name(name + ".app"))
        args = ["codesign", "--force", "--sign", "-"]
        if entitlements:
            ent = temp / "helper-entitlements.plist"
            ent.write_bytes(entitlements)
            args.extend(["--entitlements", str(ent)])
        subprocess.run([*args, str(dest)], check=True)


def build(base, output, *, test_profile=None):
    if output.exists() or output.suffix != ".app":
        raise ValueError("The destination must be a new .app")
    info = plistlib.loads((base / "Contents/Info.plist").read_bytes())
    resources = info["ElectronAsarIntegrity"]["Resources/app.asar"]
    with (base / ARCHIVE).open("rb") as original:
        header = struct.unpack("<4I", original.read(16))
        raw = original.read(header[3])
        if hashlib.sha256(raw).hexdigest() != resources["hash"]:
            raise ValueError("Application archive integrity mismatch")
        tree = json.loads(raw)
        start = 8 + header[1]

        def item(name):
            node = tree
            for part in name.split("/"):
                node = node["files"][part]
            return node

        def read(name):
            node = item(name)
            original.seek(start + int(node["offset"]))
            return original.read(node["size"])

        meta = json.loads(read("package.json"))
        if meta["version"] != "0.1.10-zh.1" or info["CFBundleIdentifier"] != "com.t3tools.t3code":
            raise ValueError("Expected the Chinese T3 v0.1.10-zh.1 desktop")
        edits = {}
        if meta.pop("projectWorkbenchIntegration", None) == 1:
            main = "apps/desktop/dist-electron/main.cjs"
            preload = "apps/desktop/dist-electron/preload.cjs"
            def remove(text, token):
                if text.count(token) != 1:
                    raise ValueError("Previous desktop integration did not match")
                return text.replace(token, "")
            host = remove(read(main).decode(), 'require("../project-runtime/main.cjs").attach(window);')
            edits[main] = remove(host, '{ label:"切换项目工作台", accelerator:"CmdOrCtrl+Alt+P", click:()=>require("../project-runtime/main.cjs").toggle() }, {type:"separator"},').encode()
            edits[preload] = remove(read(preload).decode(), ' openProjectWorkbench:()=>electron.ipcRenderer.invoke("t3:open-project-workbench"),').encode()
        if test_profile:
            host = "apps/desktop/dist-electron/main.cjs"
            source = edits.get(host, read(host))
            anchor = b"const homeDirectory = input.homeDirectory;"
            if source.count(anchor) != 1:
                raise ValueError("Cannot isolate the desktop test profile")
            edits[host] = source.replace(anchor, ("const homeDirectory = " + json.dumps(str(test_profile.resolve())) + ";").encode())
        host = "apps/desktop/dist-electron/main.cjs"
        source = edits.get(host, read(host))
        brand = b'APP_BASE_NAME = "T3 Code";'
        if source.count(brand) == 1:
            source = source.replace(brand,b'APP_BASE_NAME = "Core";')
        elif b'APP_BASE_NAME = "Core";' not in source:
            raise ValueError("Unsupported desktop branding")
        # The pinned host contains legacy storage paths and CLI ownership markers.
        # Restrict the name change to desktop modules that present UI copy.
        copy_modules = set("MacPermission MacPermissionHelper WindowsForeground DesktopWslEnvironment DesktopHomeOwner BrowserSession DesktopSshPasswordPrompts DesktopSshEnvironment DesktopUpdatePolicy DesktopUpdates NiriSnapShot HyprlandSnapShot KdeSnapShot SnapShotTransition snapShot LinuxSnapShot NiriCaptureShortcut PortalCaptureShortcut GnomeCaptureSetup DesktopSnapShot DesktopLocalEnvironmentAuth DesktopWslBackend DesktopAppActivationBroker DesktopAppActivation DesktopCliCommandMessages DesktopStartupRecovery".split())
        chunks = re.split(rb"(?m)^(// [^\n]+\.(?:ts|js|cjs))$", source)
        for i in range(1, len(chunks), 2):
            header = chunks[i].decode()
            if header.startswith("// src/") and Path(header).stem in copy_modules:
                chunks[i + 1] = chunks[i + 1].replace(b"T3 Code", b"Core")
        source = b"".join(chunks)
        source = source.replace(b'displayName: `${APP_BASE_NAME} (${stageLabel})`', b'displayName: APP_BASE_NAME')
        source = source.replace(b'electronApp.setName(`${environment.branding.baseName} ${environment.branding.stageLabel}`)', b'electronApp.setName(environment.branding.baseName)')
        main_binding = b'setMain: fn("ElectronWindow.setMain")(function(window) {'
        hook = b'require("./coreAppshot.cjs").bindCoreAppshot(window, captureMacWindowSnapshot);'
        if hook not in source:
            if source.count(main_binding) != 1:
                raise ValueError("Unsupported main window binding")
            source = source.replace(main_binding,main_binding+b"\n"+hook)
        edits["apps/desktop/dist-electron/coreAppshot.cjs"] = ROOT/"apps/desktop/src/snapShot/coreAppshot.cjs"
        preload = "apps/desktop/dist-electron/preload.cjs"
        bridge = edits.get(preload,read(preload))
        if b'coreAppshotTarget:' not in bridge:
            anchor = b'getSnapShotState: () =>'
            if bridge.count(anchor) != 1:
                raise ValueError("Unsupported snapshot bridge")
            edits[preload] = bridge.replace(anchor,b'coreAppshotTarget: () => electron.ipcRenderer.invoke("core:appshot-target"), coreAppshotCapture: key => electron.ipcRenderer.invoke("core:appshot-capture",key), '+anchor)
        bridge = edits.get(preload, read(preload))
        if b'corePickFilesAndFolders:' not in bridge:
            anchor = b'coreAppshotTarget:'
            if bridge.count(anchor) != 1: raise ValueError("Unsupported attachment bridge")
            edits[preload] = bridge.replace(anchor, b'...(process.platform === "darwin" ? {corePickFilesAndFolders: () => electron.ipcRenderer.invoke("core:pick-files-and-folders"), coreReadPickedFile: key => electron.ipcRenderer.invoke("core:read-picked-file",key)} : {}), '+anchor)
        # The localized desktop shell is precompiled in the pinned base. Limit edits to its
        # menu, recovery copy and tray service; provider identities and storage keys are stable.
        for start_marker in (b"// src/window/DesktopApplicationMenuMessages.ts", b"// src/app/DesktopStartupRecoveryMessages.ts"):
            begin = source.index(start_marker)
            end = source.index(b"\n// src/", begin + len(start_marker))
            section = source[begin:end].replace(b"(?:T3 Code|Core)", b"Core").replace(b"T3 Code", b"Core")
            section = section.replace(b"manages Core updates\\.", b"manages (?:T3 Code|Core) updates\\.")
            section = section.replace(b"because Core cannot use the managed policy at (.*)", b"because (?:T3 Code|Core) cannot use the managed policy at (.*)")
            source = source[:begin] + section + source[end:]
        # This localized host is pinned and precompiled. Apply the macOS branch of
        # ElectronSafeStorage here too, so a Keychain prompt cannot block its main loop.
        begin = source.index(b"// src/electron/ElectronSafeStorage.ts")
        end = source.index(b"\n// src/", begin)
        storage = source[begin:end]
        if b"electron.safeStorage.isAsyncEncryptionAvailable()" not in storage:
            if storage.count(b"try_({") != 3:
                raise ValueError("Unsupported macOS safeStorage wrapper")
            storage = storage.replace(b"try_({", b"tryPromise({")
            for old, new in (
                (b"electron.safeStorage.isEncryptionAvailable()", b"electron.safeStorage.isAsyncEncryptionAvailable()"),
                (b"electron.safeStorage.encryptString(value)", b"electron.safeStorage.encryptStringAsync(value)"),
                (b"electron.safeStorage.decryptString(Buffer.from(value))", b"electron.safeStorage.decryptStringAsync(Buffer.from(value)).then(value => value.result)"),
            ):
                if storage.count(old) != 1: raise ValueError("Unsupported macOS Keychain binding")
                storage = storage.replace(old, new)
            source = source[:begin] + storage + source[end:]
        begin = source.index(b"const migrateLegacyCatalog =")
        end = source.index(b"return DesktopConnectionCatalogStore.of(", begin)
        migration = source[begin:end]
        lazy_guard = b"if (records.length === 0 || !(yield* encryptionAvailable))"
        if lazy_guard not in migration:
            eager_guard = b"\n\t\tif (!(yield* encryptionAvailable)) return none$1();"
            empty_guard = b"if (records.length === 0)"
            if migration.count(eager_guard) != 1 or migration.count(empty_guard) != 1:
                raise ValueError("Unsupported desktop connection catalog migration")
            migration = migration.replace(eager_guard, b"").replace(empty_guard, lazy_guard)
            source = source[:begin] + migration + source[end:]
        begin = source.index(b'ensure: fn("desktop.tray.ensure")')
        end = source.index(b"\n// src/", begin)
        tray = source[begin:end]
        if b"CoreTemplate.png" not in tray:
            for old, new in (
                (b'environment.platform !== "win32" || !environment.isPackaged', b'!["darwin","win32"].includes(environment.platform) || !environment.isPackaged'),
                (b'environment.resourcesPath, "icon.ico"', b'environment.resourcesPath, environment.platform === "darwin" ? "CoreTemplate.png" : "icon.ico"'),
                (b'nextTray.on("click", open);', b'if (environment.platform === "win32") nextTray.on("click", open);'),
                (b'nextTray.on("double-click", open);', b'if (environment.platform === "win32") nextTray.on("double-click", open);'),
                (b'shouldHideOnClose: () => tray !==', b'shouldHideOnClose: () => environment.platform === "win32" && tray !=='),
            ):
                if tray.count(old) != 1:
                    raise ValueError("Incompatible localized desktop tray")
                tray = tray.replace(old, new)
        source = source[:begin] + tray + source[end:]
        begin = source.index(b"// src/app/DesktopAppIdentity.ts")
        end = source.index(b"\n// src/", begin+1)
        identity = source[begin:end]
        old = b'environment.platform === "darwin" && !environment.isPackaged'
        if old in identity:
            identity = identity.replace(old,b'environment.platform === "darwin"')
        if b"onSome: electronApp.setDockIcon" not in identity or b'if (environment.platform === "darwin")' not in identity:
            raise ValueError("Unsupported Dock icon loader")
        edits[host] = source[:begin] + identity + source[end:]
        for filename, asset in (("icon.png","Core-mac-1024.png"),("icon.icns","Core.icns")):
            edits["apps/desktop/prod-resources/" + filename] = ROOT / "assets/core" / asset
        info["CFBundleDisplayName"] = "Core"
        meta["productName"] = "Core"
        meta["nativeProjectCoordinator"] = 44
        info["CFBundleVersion"] = str(meta["nativeProjectCoordinator"])
        for protocol in info.get("CFBundleURLTypes", []):
            if "CFBundleURLName" in protocol:
                protocol["CFBundleURLName"] = "Core"
        info["CFBundleIconFile"] = "Core.icns"
        for key, value in list(info.items()):
            if key.endswith("UsageDescription") and isinstance(value, str):
                info[key] = value.replace("T3 Code", "Core")
        edits["package.json"] = json.dumps(meta).encode()
        web = ROOT / "apps/web/dist"
        server = ROOT / "apps/server/dist"
        if not (web / "index.html").is_file() or not (server / "bin.mjs").is_file():
            raise ValueError("Build the web and server packages first")
        item("apps/server")["files"]["dist"] = {"files": {}}
        item("apps/desktop")["files"].pop("project-runtime", None)
        if "web" in item("apps")["files"]:
            item("apps/web/public")["files"].pop("project-mode", None)
        for path in server.glob("*.mjs"):
            edits["apps/server/dist/" + path.name] = path
        for path in web.rglob("*"):
            name = path.relative_to(web)
            if path.is_file() and name.parts[0] != "project-mode" and path.suffix != ".map":
                edits["apps/server/dist/client/" + str(name)] = path
        # pnpm already applied these at install time. Keep the patched modules and their licenses.
        patches = tree["files"].get("patches", {}).get("files", {})
        for name in list(patches):
            if name.endswith(".patch"):
                del patches[name]
        # Remove superseded entries before copying the base archive, so every byte in
        # the new payload belongs to a reachable file, including on successive upgrades.
        for name in edits:
            parts = name.split("/")
            parent = tree
            for part in parts[:-1]:
                parent = parent.get("files", {}).get(part, {})
            parent.get("files", {}).pop(parts[-1], None)
        with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
            temp = Path(tmp)
            app = temp / output.name
            subprocess.run(["ditto", str(base), str(app)], check=True)
            rename_macos_executables(app, base, info, temp)
            for asset in ("Core.icns", "CoreTemplate.png", "CoreTemplate@2x.png"):
                shutil.copyfile(ROOT / "assets/core" / asset, app / "Contents/Resources" / asset)
            # DesktopAssets and the native About panel also probe the generic resource name.
            shutil.copyfile(ROOT / "assets/core/Core.icns", app / "Contents/Resources/icon.icns")
            shutil.copyfile(ROOT / "assets/core/Core-mac-1024.png", app / "Contents/Resources/icon.png")
            with (temp / "payload").open("wb") as payload:
                def copy_original(node):
                    for child in node["files"].values():
                        if "files" in child:
                            copy_original(child)
                        elif "offset" in child:
                            original.seek(start + int(child["offset"]))
                            child["offset"] = str(payload.tell())
                            payload.write(original.read(child["size"]))
                copy_original(tree)
                for name, source in edits.items():
                    blob = source.read_bytes() if isinstance(source, Path) else source
                    dest = tree
                    parts = name.split("/")
                    for part in parts[:-1]:
                        dest = dest["files"].setdefault(part, {"files": {}})
                    size = 4194304
                    digest = lambda data: hashlib.sha256(data).hexdigest()
                    dest["files"][parts[-1]] = dict(offset=str(payload.tell()), size=len(blob), integrity=dict(
                        algorithm="SHA256", hash=digest(blob), blockSize=size,
                        blocks=[digest(blob[i:i+size]) for i in range(0,len(blob),size)] or [digest(b"")]))
                    payload.write(blob)
            raw = json.dumps(tree,separators=(",",":"),ensure_ascii=False).encode()
            pad = (-len(raw)) % 4
            with (app / ARCHIVE).open("wb") as out, (temp / "payload").open("rb") as payload:
                out.write(struct.pack("<4I",4,8+len(raw)+pad,4+len(raw)+pad,len(raw)))
                out.write(raw + b"\0" * pad)
                shutil.copyfileobj(payload,out,1024*1024)
            resources["hash"] = hashlib.sha256(raw).hexdigest()
            (app/"Contents/Info.plist").write_bytes(plistlib.dumps(info))
            ent = temp/"entitlements.plist"
            ent.write_bytes(subprocess.check_output(["codesign","-d","--entitlements",":-",str(base)],stderr=subprocess.DEVNULL))
            subprocess.run(["codesign","--force","--sign","-","--entitlements",str(ent),str(app)],check=True)
            subprocess.run(["codesign","--verify","--deep","--strict",str(app)],check=True)
            app.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output",type=Path)
    parser.add_argument("--base",type=Path,default=next((path for path in (Path("/Applications/Core.app"), Path("/Applications/T3 Code (Beta).app")) if path.is_dir()), None))
    parser.add_argument("--test-profile",type=Path,help="Isolate macOS desktop settings for package smoke tests")
    args=parser.parse_args()
    if not args.base:
        parser.error("Provide the installed Chinese base app with --base")
    build(args.base,args.output,test_profile=args.test_profile)
