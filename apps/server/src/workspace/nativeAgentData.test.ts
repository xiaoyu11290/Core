// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { transferNativeData } from "./nativeAgentData.ts";

it("imports only the selected source and category, preserving its first copy across retries and source removal", async () => {
  await using temp = await NodeFSP.mkdtempDisposable(
    NodePath.join(NodeOS.tmpdir(), "core-data-import-"),
  );
  const root = temp.path,
    state = NodePath.join(root, "state"),
    codex = NodePath.join(root, ".codex");
  await NodeFSP.mkdir(NodePath.join(codex, "memories"), { recursive: true });
  await NodeFSP.mkdir(NodePath.join(codex, "automations", "daily"), { recursive: true });
  await NodeFSP.writeFile(NodePath.join(codex, "memories", "note.md"), "# First note");
  await NodeFSP.writeFile(
    NodePath.join(codex, "automations", "daily", "automation.toml"),
    'name = "Daily"\nprompt = "Review"\nrrule = "FREQ=DAILY;BYHOUR=8;BYMINUTE=0"',
  );
  await NodeFSP.symlink(
    NodePath.join(codex, "automations", "daily", "automation.toml"),
    NodePath.join(codex, "memories", "other.md"),
  );
  const scan = await transferNativeData(root, state, {}, { action: "scan" });
  expect(scan.entries.map((e) => e.kind).sort()).toEqual(["memory", "schedule"]);
  const input = { action: "import", source: "codex", kind: "memory" } as const;
  const [a, b] = await Promise.all([
    transferNativeData(root, state, {}, input),
    transferNativeData(root, state, {}, input),
  ]);
  expect(a.imported + b.imported).toBe(1);
  await NodeFSP.writeFile(NodePath.join(codex, "memories", "note.md"), "changed");
  expect((await transferNativeData(root, state, {}, input)).imported).toBe(0);
  await NodeFSP.unlink(NodePath.join(codex, "memories", "note.md"));
  const entry = (await transferNativeData(root, state, {}, { action: "scan" })).entries.find(
    (e) => e.imported,
  )!;
  expect((await transferNativeData(root, state, {}, { action: "read", id: entry.id })).body).toBe(
    "# First note",
  );
  await expect(
    transferNativeData(root, state, {}, { action: "read", id: "../outside" }),
  ).rejects.toThrow();
});
