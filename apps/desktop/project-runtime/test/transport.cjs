const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
// Usage: node test/transport.cjs "/absolute/path/T3 项目工作台.app"
const os = require("node:os");
if (!process.argv[2]) throw Error("Pass the packaged macOS workbench path");
const app = path.resolve(process.argv[2], "Contents"),
  lib = path.dirname(__dirname),
  test = __dirname;
const { T3 } = require(lib + "/t3.cjs"),
  { ProjectStore } = require(lib + "/store.cjs"),
  { Controller } = require(lib + "/controller.cjs");
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-project-transport-")),
    home = path.join(dir, "t3"),
    folder = path.join(dir, "fixture"),
    store = new ProjectStore(dir);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "numbers.txt"), "jade=17\namber=25\n");
  fs.mkdirSync(path.join(home, "userdata"), { recursive: true });
  fs.writeFileSync(
    path.join(home, "userdata/settings.json"),
    JSON.stringify({
      defaultModelSelection: { instanceId: "codex", model: "gpt-6.2-sol" },
      providerInstances: {
        codex: {
          driver: "codex",
          enabled: true,
          config: {
            setupMode: "existing",
            binaryPath: path.join(test, "protocol-peer.cjs"),
          },
        },
        antigravity: { driver: "antigravity", enabled: false },
      },
    }),
  );
  const make = () => {
    const b = new T3({
      executable: path.join(app, "MacOS/T3 Code (Beta)"),
      archive: path.join(app, "Resources/app.asar"),
      home,
      storeFile: store.file,
    });
    b.env.FIXTURE_T3_EXE = b.executable;
    b.env.FIXTURE_T3_BIN = b.bin;
    return b;
  };
  const t = make(),
    c = new Controller(store, t);
  let last;
  try {
    await t.start();
    let caps;
    for (let i = 0; i < 20; i++) {
      caps = await t.call("orchestrator_capabilities");
      if (caps.providers.find((p) => p.driverKind === "codex").canRunChildTask)
        break;
      await sleep(700);
    }
    const row = await t.add(folder);
    await c.enable(row);
    const pid = row.id,
      root = store.get(pid).root;
    await c.saveRules(pid, "读文件核实数字。", "只采用本轮数据。");
    await c.send(pid, root, "FIXTURE_DISPATCH");
    for (let i = 0; i < 30; i++) {
      last = await c.snapshot(pid);
      if (
        last.tasks.length &&
        last.tasks[0].status === "completed" &&
        last.main.items.some((i) => i.text.includes("已收到真实"))
      )
        break;
      if (last.main.items.some((i) => i.text.includes("FIXTURE ERROR")))
        throw Error(last.main.items.at(-1).text);
      if (i % 4 === 0)
        console.log(
          i,
          last.main.thread.status,
          last.tasks.map((t) => t.status),
          last.main.items.at(-1)?.text.slice(-170),
        );
      await sleep(400);
    }
    assert.equal(last.tasks.length, 1);
    const child = last.tasks[0];
    assert.equal(child.parentThreadId, root);
    assert.equal(child.status, "completed");
    const detail = await c.snapshot(pid, child.threadId);
    assert.match(detail.detail.items.map((i) => i.text).join("\n"), /42/);
    assert.match(last.main.items.map((i) => i.text).join("\n"), /已收到真实/);
    assert.equal(
      fs.readFileSync(path.join(folder, "result.txt"), "utf8"),
      "42",
    );
    assert.ok(detail.files.includes("result.txt"));
    await c.accept(
      pid,
      child.threadId,
      child.latestRunId,
      detail.project.revision,
    );
    await c.saveRules(pid, "按新要求复核。", "优先准确率。");
    const updated = await c.snapshot(pid);
    assert.equal(updated.tasks[0].accepted, false);
    const restored = new Controller(new ProjectStore(dir), t);
    assert.equal(await restored.root(pid), root);
    assert.equal((await restored.tree(pid)).length, 2);
    await c.send(pid, root, "FIXTURE_QUOTA");
    let failed;
    for (let i = 0; i < 12; i++) {
      failed = await c.snapshot(pid);
      if (failed.project.quotaHold) break;
      await sleep(250);
    }
    assert.equal(failed.main.thread.status, "failed");
    assert.equal(failed.project.quotaHold, true);
    await assert.rejects(c.send(pid, root, "不应发送"), /暂停/);
    console.log("PASS native quota error holds new requests");
    console.log(
      "PASS real T3 transport and native delegation with deterministic protocol peer; report returned to parent; accepted, invalidated by changed requirements and restored.",
    );
  } finally {
    const exited =
      t.server && t.server.exitCode === null
        ? new Promise((r) => t.server.once("exit", r))
        : Promise.resolve();
    t.close();
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
