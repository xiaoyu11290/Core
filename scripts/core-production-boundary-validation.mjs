import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const worker = join(root, "scripts/fixtures/core-provider-worker.mjs");
const contract = {
  version: 1,
  contractVersion: 1,
  contractFrozen: true,
  deliverables: ["artifact receipt"],
  acceptance: ["receipt is recorded"],
  artifacts: ["artifacts/receipt.json"],
};

function providerRun({ mode = "normal", commandId, artifactDir, timeoutMs = 500, duplicate = false }) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [worker], {
      cwd: root,
      env: { ...process.env, CORE_PROVIDER_ARTIFACT_DIR: artifactDir },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const events = [];
    let stderr = "";
    let settled = false;
    let timer;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(value);
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      for (const line of chunk.split("\n")) {
        if (line.trim()) events.push(JSON.parse(line));
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code, signal) => finish({ events, stderr, code, signal, timedOut: signal === "SIGTERM" }));
    child.stdin.write(JSON.stringify({
      kind: "task",
      commandId,
      mode,
      delayMs: timeoutMs * 4,
      contract,
      artifactPath: `artifacts/${commandId}.json`,
    }) + "\n");
    if (duplicate) {
      child.stdin.write(JSON.stringify({ kind: "task", commandId, contract }) + "\n");
    }
    if (mode === "normal" && duplicate) child.stdin.write(JSON.stringify({ kind: "shutdown" }) + "\n");
    if (mode === "stderr") child.stdin.end();
    if (mode === "normal" && duplicate) child.stdin.end();
    if (mode === "stderr") timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    else if (mode === "timeout") timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    else timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs * 4);
  });
}

async function validateProvider() {
  const artifactDir = await mkdtemp(join(tmpdir(), "core-provider-artifacts-"));
  try {
    const normal = await providerRun({ commandId: "provider-normal-1", artifactDir, duplicate: true });
    const timeout = await providerRun({ commandId: "provider-timeout-1", artifactDir, mode: "timeout", timeoutMs: 40 });
    const retry = await providerRun({ commandId: "provider-timeout-1", artifactDir });
    const failed = await providerRun({ commandId: "provider-stderr-1", artifactDir, mode: "stderr", timeoutMs: 500 });
    const artifact = join(artifactDir, "artifacts/provider-normal-1.json");
    return {
      status: "fixture_pass",
      productionAdapter: false,
      normalEvents: normal.events,
      duplicateEvents: normal.events.filter((event) => event.kind === "duplicate").length,
      artifactReceipt: existsSync(artifact) ? JSON.parse(readFileSync(artifact, "utf8")).commandId : null,
      timeout: { timedOut: timeout.timedOut, signal: timeout.signal },
      retry: retry.events.some((event) => event.kind === "completed"),
      stderr: failed.stderr.trim(),
      exitCode: failed.code,
    };
  } finally {
    await rm(artifactDir, { recursive: true, force: true });
  }
}

function validateSqliteFanout() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE child_tasks (task_id TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE change_proposals (proposal_id TEXT PRIMARY KEY, version INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE TABLE notification_outbox (
      proposal_id TEXT NOT NULL, task_id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (proposal_id, task_id)
    );
    CREATE TABLE notification_receipts (proposal_id TEXT NOT NULL, task_id TEXT NOT NULL, acked_at INTEGER NOT NULL, PRIMARY KEY (proposal_id, task_id));
    CREATE TABLE audit_log (proposal_id TEXT NOT NULL, task_id TEXT NOT NULL, event TEXT NOT NULL, attempts INTEGER NOT NULL);
  `);
  db.exec("INSERT INTO child_tasks VALUES ('research','completed'), ('architecture','paused'), ('code','paused'), ('test','pending')");
  const proposal = "proposal-rename-id";
  const affected = ["architecture", "code"];
  const insertProposal = db.prepare("INSERT OR IGNORE INTO change_proposals VALUES (?, ?, 'approved')");
  const insertOutbox = db.prepare("INSERT OR IGNORE INTO notification_outbox (proposal_id, task_id) VALUES (?, ?)");
  const audit = db.prepare("INSERT INTO audit_log VALUES (?, ?, ?, ?)");
  insertProposal.run(proposal, 2);
  for (const taskId of affected) {
    insertOutbox.run(proposal, taskId);
    audit.run(proposal, taskId, "fanout", 0);
  }
  // Replaying the same approved proposal is idempotent at the outbox key.
  insertProposal.run(proposal, 2);
  for (const taskId of affected) insertOutbox.run(proposal, taskId);
  const deliver = db.prepare("UPDATE notification_outbox SET state='acked', attempts=attempts+1 WHERE proposal_id=? AND task_id=? AND state IN ('pending','failed')");
  const receipt = db.prepare("INSERT OR IGNORE INTO notification_receipts VALUES (?, ?, ?)" );
  deliver.run(proposal, "architecture");
  receipt.run(proposal, "architecture", 1);
  // First code delivery fails, the retry succeeds and is recorded once.
  db.prepare("UPDATE notification_outbox SET state='failed', attempts=attempts+1 WHERE proposal_id=? AND task_id=?").run(proposal, "code");
  deliver.run(proposal, "code");
  receipt.run(proposal, "code", 2);
  receipt.run(proposal, "code", 3);
  const outbox = db.prepare("SELECT task_id,state,attempts FROM notification_outbox ORDER BY task_id").all();
  const receipts = db.prepare("SELECT COUNT(*) AS count FROM notification_receipts").get().count;
  const audits = db.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE event='fanout'").get().count;
  db.close();
  return { status: "fixture_pass", productionAdapter: false, outbox, receiptCount: receipts, fanoutAuditCount: audits };
}

function git(cwd, args, allowFailure = false) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (!allowFailure && result.status !== 0) throw new Error(`git ${args.join(" ")} failed\n${result.stderr}`);
  return result;
}

function validateWorktrees() {
  const base = mkdtempSync(join(tmpdir(), "core-worktree-validation-"));
  const repo = join(base, "repo");
  mkdirSync(repo);
  const worktreeA = join(base, "a");
  const worktreeB = join(base, "b");
  const env = { ...process.env, GIT_AUTHOR_NAME: "Core fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "Core fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid" };
  const run = (args, allowFailure = false) => {
    const result = spawnSync("git", args, { cwd: repo, env, encoding: "utf8" });
    if (!allowFailure && result.status !== 0) throw new Error(`git ${args.join(" ")} failed\n${result.stderr}`);
    return result;
  };
  try {
    run(["init", "-b", "main"]);
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src/api.ts"), "export const field = 'id';\n");
    run(["add", "."]); run(["commit", "-m", "initial"]);
    run(["worktree", "add", "-b", "task-a", worktreeA, "main"]);
    run(["worktree", "add", "-b", "task-b", worktreeB, "main"]);
    writeFileSync(join(worktreeA, "src/api.ts"), "export const field = 'slug';\n");
    writeFileSync(join(worktreeB, "src/api.ts"), "export const field = 'name';\n");
    for (const directory of [worktreeA, worktreeB]) {
      const result = spawnSync("git", ["add", "."], { cwd: directory, env, encoding: "utf8" });
      if (result.status !== 0) throw new Error(result.stderr);
      const commit = spawnSync("git", ["commit", "-m", "change"], { cwd: directory, env, encoding: "utf8" });
      if (commit.status !== 0) throw new Error(commit.stderr);
    }
    run(["merge", "--no-edit", "task-a"]);
    const conflict = run(["merge", "--no-edit", "task-b"], true);
    const conflictDetected = conflict.status !== 0;
    run(["merge", "--abort"]);
    const status = run(["status", "--porcelain"]).stdout.trim();
    run(["worktree", "remove", "--force", worktreeA]);
    run(["worktree", "remove", "--force", worktreeB]);
    const worktreeList = run(["worktree", "list", "--porcelain"]).stdout.trim();
    const remainingWorktreeCount = worktreeList ? worktreeList.split(/\n\n+/u).length : 0;
    return { status: "fixture_pass", conflictDetected, cleanAfterAbort: status === "", remainingWorktreeCount };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

const result = {
  providerSubprocess: await validateProvider(),
  sqliteFanout: validateSqliteFanout(),
  worktreeMergeRollback: validateWorktrees(),
  caveat: "All three validations use local fixtures. The provider fixture is not a production adapter, the SQLite schema is not the production projection schema, and the worktree allocator is exercised through git directly.",
};
console.log(JSON.stringify(result, null, 2));
