"""Build the offline project preview from the Chinese T3 0.1.10 release on a Mac."""
import argparse
import hashlib
import json
import plistlib
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

BASE = Path("/Applications/T3 Code (Beta).app")
SOURCE = Path(__file__).resolve().parents[3]
ASAR = Path("Contents/Resources/app.asar")
PLIST = Path("Contents/Info.plist")

def sha(data):
    return hashlib.sha256(data).hexdigest()

def extend_renderer(base, bundle, info):
    with (base / ASAR).open("rb") as original:
        head = struct.unpack("<4I", original.read(16))
        raw = original.read(head[3])
        integrity = info["ElectronAsarIntegrity"]["Resources/app.asar"]
        if integrity["hash"] != sha(raw):
            raise ValueError("T3 archive integrity does not match its Info.plist")
        header = json.loads(raw)
        data_start = 8 + head[1]
        pkg = header["files"]["package.json"]
        original.seek(data_start + int(pkg["offset"]))
        meta = json.loads(original.read(pkg["size"]))
        if meta["version"] != "0.1.10-zh.1":
            raise ValueError("This preview targets T3 0.1.10-zh.1")
        main = "apps/desktop/project-mode-preview/main.cjs"
        meta.update(main=main, productName="T3 项目预览")
        additions = {"package.json": json.dumps(meta, ensure_ascii=False).encode()}
        for name in ("index.html", "state.js", "view.js", "project.css"):
            key = "apps/web/public/project-mode/" + name
            additions[key] = (SOURCE / key).read_bytes()
        additions[main] = (SOURCE / main).read_bytes()

        # Keep every upstream asset and its original data offset intact.
        offset = (base / ASAR).stat().st_size - data_start
        block = 4194304
        for name, data in additions.items():
            parts = name.split("/")
            entries = header["files"]
            for directory in parts[:-1]:
                entries = entries.setdefault(directory, {"files": {}})["files"]
            entries[parts[-1]] = {
                "offset": str(offset), "size": len(data),
                "integrity": {
                    "algorithm": "SHA256", "hash": sha(data), "blockSize": block,
                    "blocks": [sha(data[i:i + block]) for i in range(0, len(data), block)],
                },
            }
            offset += len(data)
        raw = json.dumps(header, separators=(",", ":"), ensure_ascii=False).encode()
        padding = bytes(-len(raw) % 4)
        size = 4 + len(raw) + len(padding)
        with (bundle / ASAR).open("wb") as out:
            out.write(struct.pack("<4I", 4, 4 + size, size, len(raw)) + raw + padding)
            original.seek(data_start)
            shutil.copyfileobj(original, out, length=1024 * 1024)
            for data in additions.values():
                out.write(data)
        integrity["hash"] = sha(raw)

def build(base, dest):
    dest = dest.resolve()
    if dest.exists() or dest.suffix != ".app":
        raise ValueError("Choose a new .app path for the preview")
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        bundle = Path(tmp) / dest.name
        subprocess.run(["ditto", str(base), str(bundle)], check=True)
        info = plistlib.loads((base / PLIST).read_bytes())
        extend_renderer(base, bundle, info)
        # Electron derives helper executable names from the original CFBundleName.
        info.update(CFBundleIdentifier="local.t3code.projectpreview.desktop", CFBundleDisplayName="T3 项目预览")
        for key in ("CFBundleURLTypes", "CFBundleDocumentTypes"):
            info.pop(key, None)
        (bundle / PLIST).write_bytes(plistlib.dumps(info))
        entitlements = Path(tmp) / "entitlements.plist"
        entitlements.write_bytes(subprocess.check_output(["codesign", "-d", "--entitlements", ":-", str(base)], stderr=subprocess.DEVNULL))
        subprocess.run(["codesign", "--force", "--sign", "-", "--entitlements", str(entitlements), str(bundle)], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(bundle)], check=True)
        bundle.rename(dest)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--base", type=Path, default=BASE)
    args = parser.parse_args()
    build(args.base, args.output)
