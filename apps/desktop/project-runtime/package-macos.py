"""Integrate the project workbench into the pinned Chinese T3 desktop release."""

import hashlib
import json
import plistlib
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path
import argparse

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def build(base, output):
    if output.exists() or output.suffix != ".app":
        raise ValueError("Choose a new .app path")
    info = plistlib.loads((base / "Contents/Info.plist").read_bytes())
    rel = Path("Contents/Resources/app.asar")
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        dst = Path(tmp) / output.name
        subprocess.run(["ditto", str(base), str(dst)], check=True)
        with (base / rel).open("rb") as old:
            head = struct.unpack("<4I", old.read(16))
            raw = old.read(head[3])
            start = 8 + head[1]

            def digest(blob):
                return hashlib.sha256(blob).hexdigest()

            integrity = info["ElectronAsarIntegrity"]["Resources/app.asar"]
            if digest(raw) != integrity["hash"]:
                raise ValueError("T3 archive integrity mismatch")
            tree = json.loads(raw)

            def read(name):
                item = tree
                for k in name.split("/"):
                    item = item["files"][k]
                old.seek(start + int(item["offset"]))
                return old.read(item["size"])

            meta = json.loads(read("package.json"))
            if meta["version"] != "0.1.10-zh.1":
                raise ValueError("Expected T3 0.1.10-zh.1")
            prefix = "apps/desktop/project-runtime/"
            if (
                info.get("CFBundleIdentifier") != "com.t3tools.t3code"
                or meta.get("main") != "apps/desktop/dist-electron/boot.cjs"
            ):
                raise ValueError("Expected the original Chinese T3 desktop application")
            integrated = meta.get("projectWorkbenchIntegration")
            if integrated not in (None, 1):
                raise ValueError("This integration version is newer than the packager")
            meta["projectWorkbenchIntegration"] = 1
            entries = {"package.json": json.dumps(meta, ensure_ascii=False).encode()}

            def replace_once(text, old, new):
                if text.count(old) != 1:
                    raise ValueError("Unexpected T3 integration entry: " + old[:80])
                return text.replace(old, new)

            if not integrated:
                chunk = "apps/server/dist/binCli-choofz1u.mjs"
                js = read(chunk).decode()
                anchor = 'const threadCommand = make$1("thread")'
                register = "\n\tthreadShowCommand\n]));"
                if js.count(anchor) != 1 or js.count(register) != 1:
                    raise ValueError("Unexpected T3 CLI bundle")
                body = (
                    (HERE / "bridge-body.inc")
                    .read_text()
                    .replace("BRIDGE_UNKNOWN", "Unknown")
                )
                command = (
                    'const projectBridgeCommand=make$1("project-bridge",projectLocationFlags).pipe(withHandler(flags=>gen(function*(){'
                    + body
                    + "}).pipe(reportThreadErrors)));\n"
                )
                js = js.replace(anchor, command + anchor).replace(
                    register, "\n\tthreadShowCommand,projectBridgeCommand\n]));"
                )
                if js.count('label: "t3 thread cli"') != 1:
                    raise ValueError("Unexpected T3 session issuer")
                entries[chunk] = js.replace(
                    'label: "t3 thread cli"',
                    'label: process.env.T3_PROJECT_MODE_CALLER || "t3 thread cli"',
                ).encode()
                server = "apps/server/dist/server-Bg1QdJic.mjs"
                runtime = read(server).decode()

                entry = 'fs.writeFileString(path.join(acpDirectory, "settings.json"), antigravityProfileSettings(auth))'
                runtime = replace_once(
                    runtime,
                    entry,
                    'fs.writeFileString(path.join(acpDirectory,"settings.json"),process.env.T3_PROJECT_MODE_STORE ? JSON.stringify({...JSON.parse(antigravityProfileSettings(auth)),useG1Credits:false}) : antigravityProfileSettings(auth))',
                )
                entry = "...CODEX_THREAD_CONFIG,"
                runtime = replace_once(
                    runtime,
                    entry,
                    entry
                    + '...(process.env.T3_PROJECT_MODE_STORE ? {"features.multi_agent":false,"features.multi_agent_v2":false} : {}),',
                )
                entry = 'delegateTask: fn("OrchestratorMcpService.delegateTask")(function* (callerScope, input) {'
                runtime = replace_once(
                    runtime,
                    entry,
                    entry
                    + """
                    if(process.env.T3_PROJECT_MODE_STORE && input.target?.environmentId)
                      return yield* failure$2("invalid_request","项目任务仅在本机执行。");
                """,
                )
                entry = 'parent: yield* loadCallerRecords(threadScope.thread.threadId, ["runs"])'
                runtime = replace_once(
                    runtime,
                    entry,
                    'parent: yield* loadCallerRecords(threadScope.thread.threadId, process.env.T3_PROJECT_MODE_STORE && operation==="delegate_task" ? ["runs","subagents"] : ["runs"])',
                )
                entry = 'const { scope, parent } = yield* loadThreadCaller(callerScope, "delegate_task");'
                runtime = replace_once(
                    runtime,
                    entry,
                    entry
                    + """
                    if(process.env.T3_PROJECT_MODE_STORE) {
                      try {input=projectModePolicy.prepareDelegation(input,parent.thread,parent.subagents.length,process.env.T3_PROJECT_MODE_STORE,parent.runs.filter(isActiveRun).toSorted((a,b)=>b.ordinal-a.ordinal)[0]);}
                      catch(error){return yield* failure$2("invalid_request",String(error.message));}
                    }
                """,
                )
                entry = 'createThreads: fn("OrchestratorMcpService.createThreads")(function* (callerScope, input) {'
                runtime = replace_once(
                    runtime,
                    entry,
                    entry
                    + 'if(process.env.T3_PROJECT_MODE_STORE && callerScope.thread)return yield* failure$2("invalid_request","请通过 delegate_task 给本项目派单。");',
                )
                entry = "t3_thread_launch: startsThreads((input) => input, (input, { runtimeMode, interactionMode, linkOrigin }) => gen(function* () {\n\t\tconst scope = yield* McpInvocationContext;"
                runtime = replace_once(
                    runtime,
                    entry,
                    entry
                    + 'if(process.env.T3_PROJECT_MODE_STORE && scope.thread)return yield* failure$2("invalid_request","请通过 delegate_task 给本项目派单。");',
                )
                runtime = replace_once(
                    runtime,
                    "requestNamespace: `client:${client.sessionId}`",
                    "requestNamespace: process.env.T3_PROJECT_MODE_CALLER && client.label===process.env.T3_PROJECT_MODE_CALLER ? `workbench:${environmentId}:${client.label}` : `client:${client.sessionId}`",
                )
                entry = 'const modelSelection = yield* required(input.modelSelection, "modelSelection");'
                runtime = replace_once(
                    runtime,
                    entry,
                    'if(process.env.T3_PROJECT_MODE_STORE)return yield* failure$2("invalid_request","执行中的模型仅能由用户在工作台确认。");'
                    + entry,
                )
                entries[server] = runtime.replace(
                    "#!/usr/bin/env node\n",
                    '#!/usr/bin/env node\nimport projectModePolicy from "../../desktop/project-runtime/policy.cjs";\n',
                    1,
                ).encode()
                # Install into the release's actual primary BrowserWindow and sidebar.
                host = "apps/desktop/dist-electron/main.cjs"
                main = read(host).decode()
                module = 'require("../project-runtime/main.cjs")'
                anchor = "pendingMainReveals.set(window, void_$1);"
                main = replace_once(
                    main, anchor, module + ".attach(window);\n\t\t" + anchor
                )
                anchor = "label: messages.view,\n\t\t\tsubmenu: ["
                main = replace_once(
                    main,
                    anchor,
                    anchor
                    + '{ label:"切换项目工作台", accelerator:"CmdOrCtrl+Alt+P", click:()=>'
                    + module
                    + '.toggle() }, {type:"separator"},',
                )
                entries[host] = main.encode()
                preload = "apps/desktop/dist-electron/preload.cjs"
                anchor = 'electron.contextBridge.exposeInMainWorld("desktopBridge", {'
                entries[preload] = replace_once(
                    read(preload).decode(),
                    anchor,
                    anchor
                    + '\n openProjectWorkbench:()=>electron.ipcRenderer.invoke("t3:open-project-workbench"),',
                ).encode()
                renderer = "apps/server/dist/client/assets/main-DEpT9ENK.js"
                anchor = "(0,Q.jsxs)(Oh,{children:[(0,Q.jsx)(ZR,{}),(0,Q.jsx)(kB,{}),(0,Q.jsx)(WB,{})]})"
                button = 'window.desktopBridge?.openProjectWorkbench?(0,Q.jsx)("button",{type:"button",className:"no-drag flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent focus-visible:ring-2",onClick:()=>window.desktopBridge.openProjectWorkbench(),children:"项目工作台"}):null,'
                entries[renderer] = replace_once(
                    read(renderer).decode(),
                    anchor,
                    anchor.replace("children:[", "children:[" + button),
                ).encode()
            for name in [
                "main.cjs",
                "preload.cjs",
                "native-preload.cjs",
                "store.cjs",
                "controller.cjs",
                "t3.cjs",
                "policy.cjs",
                "models.cjs",
            ]:
                entries[prefix + name] = (HERE / name).read_bytes()
            web = "apps/web/public/project-mode/"
            for name in ["live.html", "live.js", "live.css", "project.css"]:
                entries[web + name] = (ROOT / web / name).read_bytes()
            size = (base / rel).stat().st_size - start
            for name, blob in entries.items():
                keys = name.split("/")
                table = tree["files"]
                for key in keys[:-1]:
                    table = table.setdefault(key, {"files": {}})["files"]
                unit = 4194304
                table[keys[-1]] = {
                    "offset": str(size),
                    "size": len(blob),
                    "integrity": {
                        "algorithm": "SHA256",
                        "hash": digest(blob),
                        "blockSize": unit,
                        "blocks": [
                            digest(blob[i : i + unit])
                            for i in range(0, len(blob), unit)
                        ],
                    },
                }
                size += len(blob)
            raw = json.dumps(tree, separators=(",", ":"), ensure_ascii=False).encode()
            pad = bytes(-len(raw) % 4)
            sz = 4 + len(raw) + len(pad)
            with (dst / rel).open("wb") as out:
                out.write(struct.pack("<4I", 4, 4 + sz, sz, len(raw)) + raw + pad)
                old.seek(start)
                shutil.copyfileobj(old, out, 1024 * 1024)
                for blob in entries.values():
                    out.write(blob)
            integrity["hash"] = digest(raw)
        (dst / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
        ent = Path(tmp) / "entitlements.plist"
        ent.write_bytes(
            subprocess.check_output(
                ["codesign", "-d", "--entitlements", ":-", str(base)],
                stderr=subprocess.DEVNULL,
            )
        )
        subprocess.run(
            [
                "codesign",
                "--force",
                "--sign",
                "-",
                "--entitlements",
                str(ent),
                str(dst),
            ],
            check=True,
        )
        subprocess.run(
            ["codesign", "--verify", "--deep", "--strict", str(dst)], check=True
        )
        dst.rename(output)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("output", type=Path)
    ap.add_argument(
        "--base", type=Path, default=Path("/Applications/T3 Code (Beta).app")
    )
    opts = ap.parse_args()
    build(opts.base, opts.output)
