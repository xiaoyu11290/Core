const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = readFileSync(path.join(__dirname, "../../web/public/project-mode/state.js"), "utf8");

function preview() {
  const storage = new Map();
  let now = 0;
  function load() {
    const context = vm.createContext({
      crypto: { randomUUID },
      Date: { now: () => now },
      localStorage: {
        getItem: (key) => storage.get(key),
        setItem: (key, value) => storage.set(key, value),
      },
    });
    return vm.runInContext(source + "\nProjectPreview", context);
  }
  return {
    load,
    advanceClock: () => {
      now += 5000;
    },
  };
}

test("a batch may be retried or restored without starting or reporting it twice", () => {
  const clock = preview();
  let e = clock.load(),
    p = e.openProject();
  const suggestions = p.messages.at(-1).suggestions;
  e.spawnBatch(p, suggestions);
  e.spawnBatch(p, suggestions);
  assert.equal(p.tasks.length, 3);
  assert.equal(p.messages.filter((m) => m.taskIds).length, 1);
  e.save();
  e = clock.load();
  p = e.openProject();
  clock.advanceClock();
  assert.equal(e.advance(), true);
  assert.equal(e.advance(), false);
  assert.equal(p.tasks.filter((t) => t.block === "question").length, 1);
  assert.equal(p.tasks.filter((t) => t.status === "ready").length, 1);
});

test("an exhausted task can wait across a restart and changes provider only after selection", () => {
  const clock = preview();
  const e = clock.load(),
    p = e.openProject();
  const t = e.spawn(p, p.messages.at(-1).suggestions[0]);
  const original = t.model;
  e.setQuota(p, t);
  e.quotaChoice(p, t, "wait");
  e.save();
  const after = clock.load(),
    project = after.openProject(),
    task = project.tasks.find((x) => x.id === t.id);
  clock.advanceClock();
  assert.equal(after.advance(), false);
  assert.equal(task.model, original);
  assert.equal(task.block, "reset");
  after.quotaChoice(project, task, "unknown");
  assert.equal(task.model, original);
  assert.equal(task.status, "waiting");
  after.quotaChoice(project, task, "Gemini 3.8 Flash");
  assert.equal(task.model, "Gemini 3.8 Flash");
  assert.equal(task.status, "working");
});

test("a changed acceptance requirement invalidates an existing result", () => {
  const clock = preview(),
    e = clock.load(),
    p = e.openProject();
  const t = e.spawn(p, p.messages.at(-1).suggestions[0]);
  clock.advanceClock();
  e.advance();
  e.updateMemory(p, { memory: "先验收准确率" });
  assert.equal(t.needsReview, true);
  e.accept(p, t);
  assert.equal(t.status, "ready");
  e.reply(p, t, "按新要求核对");
  clock.advanceClock();
  e.advance();
  assert.match(p.files.find((f) => f.id === t.files[0]).body, /先验收准确率/);
  e.accept(p, t);
  assert.equal(t.status, "resolved");
});
