// Run with Node 24+: node apps/server/scripts/bench-shell-context-usage.mjs
// Synthetic in-memory database only. These are query and update measurements, not end-to-end UI latency.
import { deepStrictEqual } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { performance } from "node:perf_hooks";
import { latestShellContextUsageSql } from "../src/orchestration-v2/shellContextUsageSql.ts";
import {
  addShellUsageDate,
  addShellUsageIndex,
} from "../src/persistence/Migrations/101_ShellContextUsageIndex.ts";

const perThread = 512,
  threads = 12,
  timings = 31;
const db = new DatabaseSync(":memory:");
const table = "orchestration_v2_projection_provider_turns";
db.exec(`CREATE TABLE shell_threads (active_provider_thread_id TEXT);
  CREATE TABLE ${table}(provider_turn_id TEXT PRIMARY KEY,thread_id TEXT NOT NULL,provider_thread_id TEXT NOT NULL,
    node_id TEXT NOT NULL,run_attempt_id TEXT,ordinal INTEGER NOT NULL,status TEXT NOT NULL,
    started_at TEXT,completed_at TEXT,payload_json TEXT NOT NULL);
  CREATE UNIQUE INDEX previous_turn_order ON ${table}(provider_thread_id,ordinal);
  CREATE INDEX by_thread ON ${table}(thread_id); CREATE INDEX by_attempt ON ${table}(run_attempt_id)`);
const add =
    db.prepare(`INSERT INTO ${table}(provider_turn_id,thread_id,provider_thread_id,node_id,ordinal,status,payload_json)
  VALUES(?,?,?,?,?,'completed',?)`),
  thread = db.prepare("INSERT INTO shell_threads VALUES (?)");
db.exec("BEGIN");
for (let t = 0; t < threads; t++) {
  const provider = "p-thread-" + t;
  thread.run(provider);
  for (let i = 0; i < perThread; i++) {
    const id = "turn-" + t + "-" + i,
      node = "node-" + t + "-" + i;
    const usage =
      i % 4 === 0
        ? {}
        : {
            tokenUsage: {
              updatedAt: new Date(1.7e12 + ((i * 19) % perThread) * 1000).toISOString(),
              usedTokens: i,
              maxTokens: 200000,
            },
          };
    add.run(
      id,
      "thread-" + t,
      provider,
      node,
      i,
      JSON.stringify({
        id,
        nodeId: node,
        providerThreadId: provider,
        nativeTurnRef: "x".repeat(512),
        ordinal: i,
        status: "completed",
        ...usage,
      }),
    );
  }
}
db.exec("COMMIT");
const baseline = `SELECT json_extract(pt.payload_json,'$.tokenUsage') FROM ${table} pt
 WHERE pt.provider_thread_id=t.active_provider_thread_id AND json_type(pt.payload_json,'$.tokenUsage')='object'
 ORDER BY julianday(json_extract(pt.payload_json,'$.tokenUsage.updatedAt')) DESC,pt.ordinal DESC LIMIT 1`;
const asShell = (sql) => "SELECT (" + sql + ") AS usage FROM shell_threads t ORDER BY t.rowid";
function measure(fn) {
  fn();
  const ms = [];
  for (let i = 0; i < timings; i++) {
    const start = performance.now();
    fn();
    ms.push(performance.now() - start);
  }
  ms.sort((a, b) => a - b);
  return { p50_ms: +ms[15].toFixed(3), p95_ms: +ms[29].toFixed(3) };
}
const update = db.prepare(
  `UPDATE ${table} SET payload_json=json_set(payload_json,'$.tokenUsage.usedTokens',999) WHERE provider_turn_id=?`,
);
function writeBatch() {
  db.exec("SAVEPOINT trial");
  try {
    for (let i = 1; i < perThread; i += 8) update.run("turn-2-" + i);
  } finally {
    db.exec("ROLLBACK TO trial; RELEASE trial");
  }
}
const currentPages = () => db.prepare("PRAGMA page_count").get().page_count;
const old = db.prepare(asShell(baseline));
const expected = old.all(),
  oldRead = measure(() => old.all()),
  oldWrite = measure(writeBatch);
const beforePages = currentPages(),
  start = performance.now();
db.exec(addShellUsageDate);
db.exec(addShellUsageIndex);
const buildMs = performance.now() - start,
  extraBytes = (currentPages() - beforePages) * db.prepare("PRAGMA page_size").get().page_size;
const next = db.prepare(asShell(latestShellContextUsageSql));
deepStrictEqual(next.all(), expected);
const newRead = measure(() => next.all()),
  newWrite = measure(writeBatch);
const dbVersion = db.prepare("select sqlite_version() AS v").get().v;
console.log(
  JSON.stringify(
    {
      sqlite: dbVersion,
      threads,
      turns_per_thread: perThread,
      usage_rows: threads * perThread * 0.75,
      samples: timings,
      median_and_p95: "warm ms",
      read_before: oldRead,
      read_after: newRead,
      write_64_updates_before: oldWrite,
      write_64_updates_after: newWrite,
      index_build_ms: +buildMs.toFixed(3),
      added_database_page_bytes: extraBytes,
      equal_results: true,
    },
    null,
    2,
  ),
);
db.close();
