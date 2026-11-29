const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ProjectStore } = require("./store.cjs");
const { Controller, findFiles } = require("./controller.cjs");
const {
  prepareDelegation,
  relatedResults,
  displayText,
} = require("./policy.cjs");

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "project-workbench-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new ProjectStore(dir);
  const row = { id: "project", title: "Test", workspaceRoot: dir };
  store.select(row);
  store.change(row.id, (p) =>
    Object.assign(p, {
      root: "root",
      revision: 2,
      rules: "只用本地数据",
      memory: "预算为一轮",
    }),
  );
  return { dir, store, pid: row.id };
}

test("dispatch checks the real parent, frozen model, scope and confirmation", (t) => {
  const { store, pid } = setup(t),
    thread = { id: "root", projectId: pid };
  const input = {
    task: "检查结果",
    mode: "wait",
    target: { model: "other", providerInstanceId: "other" },
  };
  const dispatch = (caller = thread, request = input, run = { id: "A" }) =>
    prepareDelegation(request, caller, 0, store.file, run);
  const job = dispatch();
  assert.deepEqual(job.target, {
    providerInstanceId: "codex",
    model: "gpt-6.2-sol",
    options: [],
  });
  assert.equal(job.mode, "async");
  for (const text of ["[项目要求 v2]", "只用本地数据", "预算为一轮"])
    assert.ok(job.task.includes(text));
  assert.throws(() => dispatch({ ...thread, id: "other" }), /主对话/);
  assert.throws(
    () => dispatch(thread, { ...input, target: { environmentId: "remote" } }),
    /本机/,
  );
  store.change(pid, (p) => {
    p.policy = "suggest";
    p.dispatchPermit = "B";
  });
  assert.throws(() => dispatch(), /先把任务建议/);
  assert.ok(dispatch(thread, input, { id: "B" }));
  store.change(pid, (p) => {
    p.quotaHold = true;
  });
  assert.throws(() => dispatch(thread, input, { id: "B" }), /等待用户/);
});

test("unacknowledged sends replay exactly once by original wire and key after restart", async (t) => {
  const { store, dir, pid } = setup(t);
  let reject = true;
  const received = [];
  const t3 = {
    threads: async () => [{ threadId: "root", status: "idle" }],
    call: async (tool, args) => {
      assert.equal(tool, "t3_thread_send");
      received.push(args);
      if (reject) throw Error("lost receipt");
      return { runId: "run-1" };
    },
  };
  const c = new Controller(store, t3);
  await assert.rejects(c.send(pid, "root", "检查一次"), /尚未确认/);
  const restarted = new ProjectStore(dir),
    next = new Controller(restarted, t3);
  await assert.rejects(next.send(pid, "root", "新请求"), /回执/);
  restarted.change(pid, (p) => {
    p.revision++;
    p.rules = "新版本";
  });
  reject = false;
  await next.retry(pid, restarted.get(pid).outbox[0].key);
  assert.deepEqual(received[0], received[1]);
  await assert.rejects(
    next.retry(pid, restarted.get(pid).outbox[0].key),
    /不能重试/,
  );
  await next.send(pid, "root", "开始新一轮");
  await next.send(pid, "root", "继续");
  assert.ok(received[2].message.includes("新版本"));
  assert.ok(!received[3].message.includes("新版本"));
  assert.equal(
    displayText({ type: "user_message", text: received[3].message }),
    "继续",
  );
});

test("reuse only relevant accepted results that match the current instructions", (t) => {
  const { store, pid } = setup(t),
    p = store.get(pid);
  const item = {
    at: "2026-01-01",
    title: "数字核查",
    excerpt: "数字之和为 42",
    revision: 2,
  };
  p.accepted = { a: item, b: { ...item, revision: 1, excerpt: "旧的数字" } };
  assert.deepEqual(relatedResults(p, "计算数字"), [
    "此前已验收的结果（数字核查）：数字之和为 42",
  ]);
  assert.equal(relatedResults(p, "画月亮").length, 0);
});
test("artifact references must resolve inside the workspace", (t) => {
  const { dir } = setup(t),
    work = path.join(dir, "workspace");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "result.txt"), "42");
  fs.writeFileSync(path.join(dir, "outside.txt"), "outside");
  fs.symlinkSync(path.join(dir, "outside.txt"), path.join(work, "link.txt"));
  assert.deepEqual(
    findFiles("`result.txt` `../outside.txt` `link.txt` `absent.txt`", work),
    ["result.txt"],
  );
});

test("mixed routing is optional and coding takes precedence over reading", () => {
  const { selectWorker } = require("./models.cjs");
  const p = {
    provider: "antigravity",
    model: "gemini-3.8-flash",
    workerMode: "mixed",
  };
  assert.equal(selectWorker(p, "阅读材料并整理资料").instanceId, "antigravity");
  assert.equal(selectWorker(p, "阅读材料并修复代码").instanceId, "codex");
  assert.equal(
    selectWorker({ ...p, workerMode: "same" }, "修复代码").instanceId,
    "antigravity",
  );
});
