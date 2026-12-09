// Run after the web build: node --test scripts/thread-route-bundle.test.mjs
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

const dist =
  process.env.CORE_WEB_DIST ?? NodeURL.fileURLToPath(new URL("../dist/", import.meta.url));
const manifest = JSON.parse(
  NodeFS.readFileSync(NodePath.join(dist, ".vite/manifest.json"), "utf8"),
);
const editor = "src/components/ThreadRouteView.tsx";
const route = (file) => `src/routes/${file}.tsx?tsr-split=component`;

function staticClosure(entries) {
  const result = new Set();
  function visit(key) {
    if (result.has(key)) return;
    const chunk = manifest[key];
    NodeAssert.ok(chunk, `Missing manifest entry: ${key}`);
    result.add(key);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  for (const key of entries) visit(key);
  return result;
}

for (const [surface, layout] of [
  ["empty home", [route("_chat.index")]],
  ["appearance settings", [route("_chat.settings"), route("_chat.settings.appearance")]],
]) {
  NodeTest.test(`${surface} does not eagerly load the thread editor`, () => {
    // bootstrap unconditionally imports main. The router loads only the selected route ancestors.
    const shell = staticClosure(["index.html", "src/main.tsx", route("_chat"), ...layout]);
    NodeAssert.ok(manifest[editor]?.isDynamicEntry, "Expected a separately loadable thread editor");
    NodeAssert.ok(
      !shell.has(editor),
      "The thread editor leaked back into the shell's static imports",
    );
    NodeAssert.ok(
      [...shell].some((key) => manifest[key].dynamicImports?.includes(editor)),
      "Active thread routes must still be able to request the editor",
    );
  });
}
