import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import sharp from "sharp";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const root = NodeURL.fileURLToPath(new URL("../", import.meta.url));
const core = NodePath.join(root, "assets/core");
const web = NodePath.join(root, "apps/web/public");
const svg = await NodeFSP.readFile(NodePath.join(core, "icon.svg"));
const icon = (size) => sharp(svg, { density: 288 }).resize(size, size).png().toBuffer();
const full = await icon(1024);
const { data, info } = await sharp(full).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
for (let y = 0; y < info.height; y++) {
  for (let x = 0; x < info.width; x++) {
    if (Math.min(x, y, 1023 - x, 1023 - y) < 46)
      NodeAssert.equal(data[(1024 * y + x) * 4 + 3], 0, "Unexpected pixels outside Core tile");
  }
}
await NodeFSP.writeFile(NodePath.join(core, "Core-1024.png"), full);
const macArtwork = await sharp(full).trim({ background: "#00000000", threshold: 0 }).toBuffer();
const macIcon = await sharp(macArtwork)
  .resize(824, 824)
  .extend({ top: 100, bottom: 100, left: 100, right: 100, background: "#00000000" })
  .png()
  .toBuffer();
await NodeFSP.writeFile(NodePath.join(core, "Core-mac-1024.png"), macIcon);
for (const [size, file] of [
  [16, "favicon-16x16.png"],
  [32, "favicon-32x32.png"],
  [180, "apple-touch-icon.png"],
  [192, "icon-192x192.png"],
  [512, "icon-512x512.png"],
]) {
  await NodeFSP.writeFile(NodePath.join(web, file), await icon(size));
}
const ico = encodePngIco(
  await Promise.all(WINDOWS_ICON_SIZES.map(async (size) => ({ size, contents: await icon(size) }))),
);
await NodeFSP.writeFile(NodePath.join(core, "Core.ico"), ico);
await NodeFSP.writeFile(NodePath.join(web, "favicon.ico"), ico);
// The download site and the installed app should carry the same mark.
for (const file of [
  "favicon.ico",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "apple-touch-icon.png",
]) {
  await NodeFSP.copyFile(
    NodePath.join(web, file),
    NodePath.join(root, "apps/marketing/public", file),
  );
}
const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "core-icon-"));
try {
  const iconset = NodePath.join(temp, "Core.iconset");
  await NodeFSP.mkdir(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      await NodeFSP.writeFile(
        NodePath.join(iconset, name),
        await sharp(macIcon)
          .resize(size * scale)
          .png()
          .toBuffer(),
      );
    }
  }
  NodeChildProcess.execFileSync("/usr/bin/iconutil", [
    "-c",
    "icns",
    iconset,
    "-o",
    NodePath.join(core, "Core.icns"),
  ]);
} finally {
  await NodeFSP.rm(temp, { recursive: true, force: true });
}
