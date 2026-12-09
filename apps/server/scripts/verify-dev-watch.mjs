// Manual, isolated black-box regression: node apps/server/scripts/verify-dev-watch.mjs.
// Run the actual dev command on a tiny HTTP fixture, never on the user's server or project data.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

const { scripts } = JSON.parse(
  await NodeFSP.readFile(new URL("../package.json", import.meta.url), "utf8"),
);
const [node, ...args] = scripts.dev.split(" ");
NodeAssert.equal(node, "node");
const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "core-dev-watch-"));
const server = NodePath.join(root, "apps/server");
const shared = NodePath.join(root, "packages/shared");
const state = NodePath.join(root, "endpoint.json");
const serverManifest = (version) => JSON.stringify({ type: "module", version });

async function probe() {
  const { port } = JSON.parse(await NodeFSP.readFile(state, "utf8"));
  const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
  NodeAssert.equal(response.status, 200);
  return response.json();
}

let watcher;
let done;
try {
  for (const dir of [
    NodePath.join(server, "src"),
    NodePath.join(server, "node_modules"),
    NodePath.join(shared, "src"),
    NodePath.join(shared, "node_modules/.vite-temp"),
  ]) {
    await NodeFSP.mkdir(dir, { recursive: true });
  }
  await NodeFSP.writeFile(NodePath.join(server, "package.json"), serverManifest("1.0.0"));
  // pnpm links workspace modules into node_modules; Node resolves them to the source tree.
  await NodeFSP.symlink(shared, NodePath.join(server, "node_modules/watch-shared"), "junction");
  await NodeFSP.writeFile(
    NodePath.join(shared, "package.json"),
    JSON.stringify({ name: "watch-shared", type: "module", exports: "./src/value.ts" }),
  );
  await NodeFSP.writeFile(NodePath.join(shared, "src/value.ts"), 'export default "before";');
  await NodeFSP.writeFile(NodePath.join(server, "src/local.ts"), 'export default "before";');
  await NodeFSP.writeFile(NodePath.join(server, "src/bin.ts"), 'await import("./start.mjs");');
  await NodeFSP.writeFile(
    NodePath.join(server, "src/start.mjs"),
    `
    import http from "node:http";
    import { writeFileSync } from "node:fs";
    import manifest from "../package.json" with { type: "json" };
    import local from "./local.ts";
    import shared from "watch-shared";
    const body = JSON.stringify({ pid: process.pid, local, shared, version: manifest.version });
    const app = http.createServer((_req, res) => res.end(body));
    app.listen(0, "127.0.0.1", () => writeFileSync(process.env.STATE, JSON.stringify(app.address())));
  `,
  );
  watcher = NodeChildProcess.spawn(process.execPath, args, {
    cwd: server,
    env: {
      STATE: state,
      PATH: process.env.PATH,
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    },
    stdio: "inherit",
  });
  done = NodeEvents.once(watcher, "exit");
  const until = async (match) => {
    const end = Date.now() + 10000;
    do {
      if (watcher.exitCode !== null) throw Error(`Watcher exited (${watcher.exitCode})`);
      const next = await probe().catch(() => null);
      if (next && match(next)) return next;
      await NodeTimersPromises.setTimeout(50);
    } while (Date.now() < end);
    throw Error("Timed out waiting for watched server to serve the expected source");
  };
  const first = await until(() => true);
  await NodeFSP.writeFile(NodePath.join(server, "src/unused.test.ts"), "export {};");
  await NodeFSP.writeFile(
    NodePath.join(shared, "node_modules/.vite-temp/vite.config.ts.timestamp-fixture.mjs"),
    "export {};",
  );
  // Check actual HTTP availability throughout a quiet interval longer than Node's debounce.
  const quietEnd = Date.now() + 1200;
  do {
    NodeAssert.deepEqual(await probe(), first, "An unrelated file restarted the server");
    await NodeTimersPromises.setTimeout(50);
  } while (Date.now() < quietEnd);
  console.log("Unimported tests and Vite-generated files: same server PID; HTTP stayed available.");

  let previous = first;
  for (const [file, contents, field, value] of [
    [NodePath.join(server, "src/local.ts"), 'export default "after";', "local", "after"],
    [NodePath.join(shared, "src/value.ts"), 'export default "after";', "shared", "after"],
    [NodePath.join(server, "package.json"), serverManifest("2.0.0"), "version", "2.0.0"],
  ]) {
    await NodeFSP.writeFile(file, contents);
    const next = await until((result) => result[field] === value);
    NodeAssert.notEqual(next.pid, previous.pid);
    console.log(`${NodePath.relative(root, file)}: fresh PID served new value.`);
    previous = next;
  }
} finally {
  if (watcher && watcher.exitCode === null) watcher.kill("SIGTERM");
  await done;
  await NodeFSP.rm(root, { recursive: true, force: true });
}
