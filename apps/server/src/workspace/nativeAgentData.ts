// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type {
  AgentDataTransferInput,
  AgentDataTransferResult,
  NativeDataEntry,
  NativeDataKind,
  NativeDataSource,
} from "@t3tools/contracts";

const maxFileBytes = 1024 * 1024;
const maxEntries = 600;
const validId = /^[0-9a-f]{64}$/;
interface Candidate {
  entry: NativeDataEntry;
  file: string;
}
function hasCode(error: unknown, ...codes: string[]) {
  return error instanceof Error && "code" in error && codes.includes(String(error.code));
}
async function children(folder: string) {
  try {
    return await NodeFSP.readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (hasCode(error, "ENOENT", "ENOTDIR")) return [];
    throw error;
  }
}
async function readBounded(file: string) {
  const handle = await NodeFSP.open(
    file,
    NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxFileBytes) throw new Error("Unsupported source file");
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return buffer.subarray(0, offset).toString("utf8");
  } finally {
    await handle.close();
  }
}
async function discover(
  home: string,
  env: Readonly<Record<string, string | undefined>>,
  warnings: Set<string>,
) {
  const found: Candidate[] = [];
  let inspected = 0;
  async function walk(
    source: NativeDataSource,
    kind: NativeDataKind,
    root: string,
    relative: string,
    depth: number,
  ) {
    if (inspected >= maxEntries * 8 || found.length >= maxEntries) {
      warnings.add("scan-limit");
      return;
    }
    for (const item of await children(NodePath.join(root, relative))) {
      if (++inspected > maxEntries * 8 || found.length >= maxEntries) {
        warnings.add("scan-limit");
        break;
      }
      if (item.name.startsWith(".") || item.isSymbolicLink()) continue;
      const name = NodePath.join(relative, item.name);
      if (item.isDirectory()) {
        if (depth > 0 && item.name !== "skills" && item.name !== "node_modules")
          await walk(source, kind, root, name, depth - 1);
        continue;
      }
      if (
        !item.isFile() ||
        (kind === "schedule" ? item.name !== "automation.toml" : !/\.md$/i.test(item.name))
      )
        continue;
      const id = NodeCrypto.createHash("sha256")
        .update(JSON.stringify([source, kind, name.split(NodePath.sep).join("/")]))
        .digest("hex");
      found.push({
        entry: {
          id,
          source,
          kind,
          name: kind === "schedule" ? NodePath.basename(NodePath.dirname(name)) : name,
          imported: false,
        },
        file: NodePath.join(root, name),
      });
    }
  }
  const codex = env.CODEX_HOME || NodePath.join(home, ".codex");
  const claude = env.CLAUDE_CONFIG_DIR || NodePath.join(home, ".claude");
  const buddy = env.WORKBUDDY_HOME || NodePath.join(home, ".workbuddy");
  const safe = async (operation: () => Promise<void>, source: string) => {
    try {
      await operation();
    } catch {
      warnings.add(source + "-unreadable");
    }
  };
  await safe(() => walk("codex", "schedule", NodePath.join(codex, "automations"), "", 1), "codex");
  await safe(() => walk("codex", "memory", NodePath.join(codex, "memories"), "", 2), "codex");
  await safe(async () => {
    const root = NodePath.join(claude, "projects");
    for (const item of (await children(root)).slice(0, maxEntries)) {
      if (!item.isDirectory()) continue;
      const rel = NodePath.join(item.name, "memory");
      const stat = await NodeFSP.lstat(NodePath.join(root, rel)).catch(() => null);
      if (stat?.isDirectory()) await walk("claude", "memory", root, rel, 1);
    }
  }, "claude");
  await safe(
    () => walk("workbuddy", "memory", NodePath.join(buddy, "memories"), "", 2),
    "workbuddy",
  );
  return found;
}
async function publish(root: string, candidate: Candidate) {
  const { entry, file } = candidate,
    body = await readBounded(file);
  const folder = await NodeFSP.mkdtemp(NodePath.join(root, ".import-"));
  try {
    await NodeFSP.writeFile(NodePath.join(folder, "body"), body, { mode: 0o600 });
    await NodeFSP.writeFile(
      NodePath.join(folder, "entry.json"),
      JSON.stringify({ ...entry, imported: true }),
      { mode: 0o600 },
    );
    try {
      await NodeFSP.rename(folder, NodePath.join(root, entry.id));
      return true;
    } catch (error) {
      if (hasCode(error, "EEXIST", "ENOTEMPTY")) return false;
      throw error;
    }
  } finally {
    await NodeFSP.rm(folder, { recursive: true, force: true });
  }
}
export async function transferNativeData(
  home: string,
  stateDir: string,
  env: Readonly<Record<string, string | undefined>>,
  input: AgentDataTransferInput,
): Promise<AgentDataTransferResult> {
  const root = NodePath.join(stateDir, "imported-agent-data");
  if (input.action === "read") {
    if (!validId.test(input.id)) throw new Error("Invalid record");
    return {
      entries: [],
      body: await readBounded(NodePath.join(root, input.id, "body")),
      warnings: [],
      imported: 0,
      skipped: 0,
    };
  }
  const warnings = new Set<string>(),
    found = await discover(home, env, warnings);
  const entries = new Map(found.map(({ entry }) => [entry.id, entry]));
  for (const folder of await children(root)) {
    if (!folder.isDirectory() || !validId.test(folder.name)) continue;
    try {
      const entry = JSON.parse(
        await readBounded(NodePath.join(root, folder.name, "entry.json")),
      ) as NativeDataEntry;
      if (entry.id === folder.name) entries.set(entry.id, { ...entry, imported: true });
    } catch {
      warnings.add("stored-unreadable");
    }
  }
  let imported = 0,
    skipped = 0;
  if (input.action === "import") {
    await NodeFSP.mkdir(root, { recursive: true, mode: 0o700 });
    for (const candidate of found) {
      const { entry } = candidate;
      if (
        entry.source !== input.source ||
        entry.kind !== input.kind ||
        entries.get(entry.id)?.imported
      )
        continue;
      try {
        if (await publish(root, candidate)) imported++;
        entries.set(entry.id, { ...entry, imported: true });
      } catch {
        skipped++;
      }
    }
  }
  return {
    entries: [...entries.values()].sort((a, b) => a.name.localeCompare(b.name)),
    imported,
    skipped,
    warnings: [...warnings],
  };
}
