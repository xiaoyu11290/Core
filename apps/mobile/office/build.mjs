import { build } from "vite-plus";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));

async function bundle(name, out) {
  const [result] = await build({
    root: here,
    configFile: false,
    publicDir: false,
    logLevel: "error",
    define: { "import.meta.url": JSON.stringify("about:blank") },
    build: {
      target: "chrome102",
      write: false,
      lib: { entry: NodePath.join(here, name + ".mjs"), name: "CoreOffice", formats: ["iife"] },
    },
  });
  // The editor worker also embeds the slide engine. Only ship the standalone reader.
  const entry = result.output.find((chunk) => chunk.type === "chunk" && chunk.isEntry);
  if (!entry) throw new Error("Missing offline Office viewer entry");
  await NodeFSP.writeFile(NodePath.join(out, name + ".js"), entry.code);
}

export async function buildOfficeViewer(assets) {
  const out = NodePath.join(assets, "core-office");
  await NodeFSP.mkdir(out, { recursive: true });
  await Promise.all([
    bundle("viewer", out),
    bundle("slides", out),
    NodeFSP.copyFile(NodePath.join(here, "index.html"), NodePath.join(out, "index.html")),
    NodeFSP.copyFile(NodePath.join(here, "viewer.css"), NodePath.join(out, "viewer.css")),
    NodeFSP.copyFile(
      NodePath.join(here, "../node_modules/@betteroffice/pptx/LICENSE"),
      NodePath.join(out, "LICENSE-pptx.txt"),
    ),
  ]);
}
