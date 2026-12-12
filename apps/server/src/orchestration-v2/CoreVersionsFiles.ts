// @effect-diagnostics nodeBuiltinImport:off - descriptor checks, no-follow opens and nanosecond stat fields protect the read.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  CoreProjectError,
  CORE_VERSION_MERGE_BYTES,
  CORE_SNAPSHOT_FILE_LIMIT,
  CORE_SNAPSHOT_BYTE_LIMIT,
  type CoreFileReview,
  type ProjectId,
} from "@t3tools/contracts";
import { isNetworkPath } from "@t3tools/shared/path";
import { validateOfficeTextPackage } from "../workspace/officeTextPackage.ts";

type Change = CoreFileReview["changes"][number];
export type Snapshot = { path: string; sha256: string; size: number; stamp: string };
const maxBytes = 128 * 1024 * 1024;
const stamp = (s: NodeFS.BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
const available = (s: NodeFS.BigIntStats) =>
  s.isFile() && s.nlink === 1n && s.size <= BigInt(maxBytes);
const privateName =
  /^(?:\.git|\.svn|\.hg|\.ssh|\.aws|\.gnupg|\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials(?:\..+)?|.+\.(?:key|pem|p12|pfx))$/iu;
function allowedPart(part: string) {
  return (
    !!part &&
    part.trim() === part &&
    !part.startsWith(".") &&
    !privateName.test(part) &&
    !/^(?:token|password|service[-_]?account|client[-_]?secret|credentials?)(?:[_-].*)?\.\w+$/iu.test(
      part,
    ) &&
    !/[\\:\x00-\x1f]|[. ]$/u.test(part) &&
    !/^(?:(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?|git~\d|secrets?|secrets?\.\w+|auth\.json|\.?\w*\.sqlite(?:-wal|-shm)?|[^/]*\.kdbx)$/iu.test(
      part,
    )
  );
}
function relativeFile(root: string, canonicalRoot: string, value: string) {
  if (
    !value ||
    value.length > 1024 ||
    /[\x00-\x1f]|^[\\/]{2}|(?:^|[\\/])\.\.(?:[\\/]|$)/u.test(value)
  )
    return;
  const target = /^file:/iu.test(value) ? NodeURL.fileURLToPath(value) : value;
  if (/^[\\/]{2}/u.test(target)) return;
  const resolved = NodePath.resolve(root, target);
  const raw = NodePath.relative(root, resolved);
  const relative = raw.startsWith(".." + NodePath.sep)
    ? NodePath.relative(canonicalRoot, resolved)
    : raw;
  if (
    !relative ||
    NodePath.isAbsolute(relative) ||
    relative.split(NodePath.sep).some((part) => !allowedPart(part))
  )
    return;
  return relative.split(NodePath.sep).join("/");
}
export async function fileSnapshot(
  root: string,
  value: string,
  previous?: Snapshot,
  collect?: (chunk: Buffer, start: number, total: number) => void,
  range?: { offset: number; length: number },
): Promise<Snapshot | Change> {
  const unavailable = { path: value, state: "unavailable" as const };
  let relative: string | undefined;
  try {
    if (!NodePath.isAbsolute(root) || isNetworkPath(root)) return unavailable;
    const canonical = await NodeFSP.realpath(root);
    relative = relativeFile(root, canonical, value);
    if (!relative) return unavailable;
    const file = NodePath.join(canonical, relative);
    const parent = NodePath.dirname(file);
    if ((await NodeFSP.realpath(parent)) !== parent) return unavailable;
    const before = await NodeFSP.lstat(file, { bigint: true });
    if (!available(before)) return unavailable;
    const version = stamp(before);
    const current =
      previous?.stamp === version && previous.path === relative ? previous : undefined;
    if (current && !collect) return current;
    if (previous && !collect && previous.size !== Number(before.size))
      return { path: relative, state: "changed" };
    const handle = await NodeFSP.open(
      file,
      NodeFS.constants.O_RDONLY |
        (NodeFS.constants.O_NOFOLLOW ?? 0) |
        (NodeFS.constants.O_NONBLOCK ?? 0),
    );
    try {
      const actual = await handle.stat({ bigint: true });
      if (
        !available(actual) ||
        version !== stamp(actual) ||
        (await NodeFSP.realpath(parent)) !== parent
      )
        return unavailable;
      // A verified identity lets later pages read their range without hashing the prefix again.
      const slice = current && range;
      const hash = slice ? null : NodeCrypto.createHash("sha256");
      const total = Number(actual.size);
      const buffer = Buffer.alloc(Math.min(total + 1, 256 * 1024));
      let size = slice ? Math.min(total, slice.offset) : 0;
      const end = slice ? Math.min(total, size + slice.length) : total;
      while (size < end) {
        const { bytesRead } = await handle.read(
          buffer,
          0,
          Math.min(buffer.length, end - size),
          size,
        );
        if (!bytesRead) return unavailable;
        const bytes = buffer.subarray(0, bytesRead);
        hash?.update(bytes);
        collect?.(bytes, size, total);
        size += bytesRead;
      }
      const after = await NodeFSP.lstat(file, { bigint: true });
      if (
        !available(after) ||
        total !== Number(after.size) ||
        version !== stamp(after) ||
        (await NodeFSP.realpath(parent)) !== parent
      )
        return unavailable;
      return {
        path: relative,
        sha256: hash?.digest("hex") ?? current!.sha256,
        size: total,
        stamp: version,
      };
    } finally {
      await handle.close();
    }
  } catch (error) {
    return relative && error instanceof Error && "code" in error && error.code === "ENOENT"
      ? { path: relative, state: "missing" }
      : unavailable;
  }
}

export type VersionWorkspace = {
  root: string;
  canonical: string;
  projectId: ProjectId;
  stateDir: string;
  offline?: true;
  excluded?: readonly string[];
  platform: NodeJS.Platform;
};
const denied = () =>
  new CoreProjectError({
    message: "路径不可用。请选项目中的普通文件，避开链接、隐藏目录、服务数据和凭据。",
  });
const changed = () =>
  new CoreProjectError({ message: "文件内容已变更。请刷新并再次核对当前版本。" });
const damaged = () => new CoreProjectError({ message: "历史文件缺失或校验失败，原文件未改动。" });
const missing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";
const inside = (root: string, file: string) => {
  const relative = NodePath.relative(root, file);
  return (
    !NodePath.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + NodePath.sep)
  );
};
// macOS exposes /var and /tmp as aliases for their /private counterparts.
function comparisonPath(value: string, platform: NodeJS.Platform) {
  const resolved = NodePath.resolve(value);
  if (platform === "darwin")
    return resolved
      .replace(/^\/(?:tmp|var|etc)(?=\/|$)/u, (part) => "/private" + part)
      .normalize("NFC")
      .toLowerCase();
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}
function excluded(scope: VersionWorkspace, value: string) {
  const file = comparisonPath(NodePath.join(scope.canonical, value), scope.platform);
  return (
    inside(comparisonPath(scope.stateDir, scope.platform), file) ||
    scope.excluded?.some((dir) => inside(dir, file))
  );
}
export const versionId = () => NodeCrypto.randomUUID();
export const digest = (data: string | Buffer) =>
  NodeCrypto.createHash("sha256").update(data).digest("hex");
export const safePath = (scope: VersionWorkspace, value: string) => {
  const name = relativeFile(scope.root, scope.canonical, value);
  if (!name || excluded(scope, name) || name.length > 1024) throw denied();
  return name;
};
export async function workspace(
  root: string,
  projectId: ProjectId,
  stateDir: string,
  allowMissing = false,
  peerRoots: readonly string[] = [],
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
  homeDir: string = HostProcess.HomeDirectory.defaultValue(),
): Promise<VersionWorkspace> {
  if (!NodePath.isAbsolute(root) || isNetworkPath(root)) throw denied();
  const state = await NodeFSP.realpath(stateDir);
  const entry = await NodeFSP.lstat(root).catch(() => null);
  if (!entry?.isDirectory()) {
    if (allowMissing)
      return {
        root,
        canonical: NodePath.resolve(root),
        projectId,
        stateDir: state,
        platform,
        offline: true,
      };
    throw denied();
  }
  const canonical = await NodeFSP.realpath(root);
  const home = await NodeFSP.realpath(homeDir);
  const normalized = comparisonPath(canonical, platform);
  const nested = peerRoots
    .filter((dir) => NodePath.isAbsolute(dir) && !isNetworkPath(dir))
    .map((dir) => comparisonPath(dir, platform))
    .filter((dir) => inside(normalized, dir));
  if (normalized !== comparisonPath(root, platform) || nested.includes(normalized))
    throw new CoreProjectError({ message: "该目录指向别处或同时绑定了其他项目，请核对项目路径。" });
  if (
    inside(state, canonical) ||
    inside(canonical, home) ||
    isNetworkPath(canonical) ||
    !(await NodeFSP.lstat(canonical)).isDirectory() ||
    [".ssh", ".gnupg", ".config", ".aws", ".kube"].some((key) =>
      inside(NodePath.join(home, key), canonical),
    )
  )
    throw denied();
  return { root, canonical, stateDir: state, projectId, platform, excluded: nested };
}

async function childDirectory(parent: string, name: string, create: boolean) {
  if (!allowedPart(name)) throw denied();
  const target = NodePath.join(parent, name);
  if (create)
    await NodeFSP.mkdir(target, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  if (!(await NodeFSP.lstat(target)).isDirectory() || (await NodeFSP.realpath(target)) !== target)
    throw denied();
  return target;
}
async function vault(scope: VersionWorkspace, create = false) {
  const base = await childDirectory(scope.stateDir, "core-versions", create);
  return childDirectory(base, digest(scope.projectId), create);
}
export async function readContent(
  root: string,
  name: string,
  range?: { offset: number; length: number },
  previous?: Snapshot,
) {
  if ((await NodeFSP.realpath(root)) !== root) throw denied();
  let bytes: Buffer | undefined;
  const snapshot = await fileSnapshot(
    root,
    name,
    previous,
    (chunk, start, total) => {
      const offset = range?.offset ?? 0;
      bytes ??= Buffer.alloc(Math.max(0, Math.min(range?.length ?? total, total - offset)));
      const from = Math.max(start, offset),
        until = Math.min(start + chunk.length, offset + bytes.length);
      if (until > from) chunk.copy(bytes, from - offset, from - start, until - start);
    },
    range,
  );
  if ("state" in snapshot) return snapshot;
  return { ...snapshot, bytes: bytes ?? Buffer.alloc(0) };
}

function blobName(hash: string) {
  if (!/^[a-f0-9]{64}$/u.test(hash)) throw damaged();
  return hash;
}
export async function readBlob(
  scope: VersionWorkspace,
  hash: string,
  range?: { offset: number; length: number },
  previous?: Snapshot,
) {
  const directory = await vault(scope);
  const file = await readContent(directory, blobName(hash), range, previous);
  if ("state" in file || file.sha256 !== hash) throw damaged();
  return file;
}

async function staged(
  directory: string,
  bytes: Buffer,
  mode: number,
  commit: (tmp: string) => Promise<void>,
) {
  const staging = await NodeFSP.mkdtemp(NodePath.join(directory, ".core-stage-"));
  const tmp = NodePath.join(staging, "next");
  try {
    const handle = await NodeFSP.open(tmp, "wx", mode);
    try {
      await handle.writeFile(bytes);
      await handle.chmod(mode);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (
      (await NodeFSP.realpath(directory)) !== directory ||
      (await NodeFSP.realpath(staging)) !== staging
    )
      throw denied();
    await commit(tmp);
  } finally {
    if ((await NodeFSP.realpath(staging).catch(() => null)) === staging) {
      await NodeFSP.unlink(tmp).catch(() => undefined);
      await NodeFSP.rmdir(staging).catch(() => undefined);
    }
  }
}
export async function putBlob(scope: VersionWorkspace, hash: string, bytes: Buffer) {
  if (bytes.length > maxBytes || digest(bytes) !== hash) throw damaged();
  const directory = await vault(scope, true);
  const file = NodePath.join(directory, blobName(hash));
  const existing = await fileSnapshot(directory, hash);
  if (!("state" in existing) && existing.sha256 === hash) return;
  if ("state" in existing && existing.state !== "missing") throw damaged();
  await staged(directory, bytes, 0o600, (tmp) => NodeFSP.rename(tmp, file));
}
export async function discardBlob(scope: VersionWorkspace, hash: string) {
  try {
    const file = NodePath.join(await vault(scope), blobName(hash));
    if (!(await NodeFSP.lstat(file)).isFile()) throw damaged();
    await NodeFSP.unlink(file);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

export async function mergeBytes(name: string, current: Buffer, encoded: string) {
  const next = Buffer.from(encoded, "base64");
  if (next.toString("base64") !== encoded || next.length > CORE_VERSION_MERGE_BYTES)
    throw new CoreProjectError({ message: "合并内容编码无效或超过 6 MiB。" });
  if (/\.(?:docx|pptx)$/iu.test(name)) {
    await validateOfficeTextPackage(current, next, name).catch(() => {
      throw new CoreProjectError({
        message: "Office 合并仅支持同结构的文本更新，无法安全合并这些改动。",
      });
    });
  } else {
    if (
      !/\.(?:txt|md|mdx|tex|bib|html?|csv|tsv|ya?ml|jsonl?|toml|xml|svg|css|[jt]sx?|py|rs|swift|cpp|[ch]|go|java|kt|vue|sql|log|ini)$/iu.test(
        name,
      ) ||
      next.includes(0) ||
      current.includes(0)
    )
      throw new CoreProjectError({ message: "该格式只能整版恢复。" });
    const decoder = new TextDecoder("utf-8", { fatal: true });
    decoder.decode(current);
    decoder.decode(next);
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    if (current.subarray(0, 3).equals(bom) && !next.subarray(0, 3).equals(bom))
      return Buffer.concat([bom, next]);
  }
  return next;
}

async function targetDirectory(root: string, name: string, create: boolean) {
  let parent = root;
  for (const part of name.split("/").slice(0, -1))
    parent = await childDirectory(parent, part, create);
  return parent;
}
async function assertNormalDirectory(folder: string) {
  const markers = await Promise.all(
    ["HEAD", "objects", "refs", "commondir"].map((name) =>
      NodeFSP.lstat(NodePath.join(folder, name)).catch((error) => {
        if (!missing(error)) throw error;
        return null;
      }),
    ),
  );
  if (markers[0] && (markers[3] || (markers[1] && markers[2]))) throw denied();
}
export async function replaceContent(
  scope: VersionWorkspace,
  name: string,
  bytes: Buffer,
  expected: Snapshot | null,
) {
  if (safePath(scope, name) !== name) throw denied();
  const target = NodePath.join(scope.canonical, name);
  const parent = await targetDirectory(scope.canonical, name, expected === null);
  for (let folder = parent; inside(scope.canonical, folder); folder = NodePath.dirname(folder)) {
    await assertNormalDirectory(folder);
    if (folder === scope.canonical) break;
  }
  const mode = expected ? (await NodeFSP.lstat(target)).mode & 0o777 : 0o600;
  await staged(parent, bytes, mode, async (tmp) => {
    if ((await NodeFSP.realpath(scope.root)) !== scope.canonical) throw changed();
    if (expected === null) {
      await NodeFSP.link(tmp, target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST") throw changed();
        throw error;
      });
      return;
    }
    const live = await fileSnapshot(scope.canonical, name);
    if ("state" in live || live.stamp !== expected.stamp || live.sha256 !== expected.sha256)
      throw changed();
    await NodeFSP.rename(tmp, target);
  });
}

export async function exploreFolder(scope: VersionWorkspace, baseDir: string) {
  const base = await NodeFSP.realpath(baseDir);
  if (inside(scope.canonical, base)) throw denied();
  const projects = await childDirectory(base, "projects", true);
  return NodeFSP.mkdtemp(NodePath.join(projects, "history-"));
}
export async function exportFile(destination: string, name: string, bytes: Buffer) {
  if (relativeFile(destination, destination, name) !== name) throw denied();
  const parent = await targetDirectory(destination, name, true);
  if ((await NodeFSP.realpath(parent)) !== parent) throw denied();
  await NodeFSP.writeFile(NodePath.join(destination, name), bytes, { flag: "wx", mode: 0o600 });
}

const skipFolder =
  /^(?:node_modules|bower_components|__pycache__|venv|dist-cache|target|build-cache|coverage|DerivedData|Pods|out-cache|vendor|Library|Cache|caches?)$/iu;
const skipFile =
  /^(?:.*\.(?:log|pyc|o|dylib|dll|exe|db|db3|sqlite3|pyo|sock|lockb|safetensors|gguf|pt|pth)|(?:token|password|private|service[-_]?account|client[-_]?secret|credentials?)(?:[_-].*)?\.\w+)$/iu;
export async function inventory(work: VersionWorkspace) {
  const candidates: { path: string; stamp: string; size: number }[] = [];
  let bytes = 0,
    skipped = 0,
    visited = 0;
  const folders = [{ name: "", depth: 0 }];
  for (let k = 0; k < folders.length; k++) {
    const next = folders[k]!;
    const dir = NodePath.join(work.canonical, next.name);
    if ((await NodeFSP.realpath(dir).catch(() => null)) !== dir) {
      if (!k) throw denied();
      skipped++;
      continue;
    }
    const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => null);
    if (!entries) {
      if (!k) throw denied();
      skipped++;
      continue;
    }
    for (const item of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (++visited > 12000 || candidates.length >= CORE_SNAPSHOT_FILE_LIMIT) {
        skipped += entries.length - entries.indexOf(item) + folders.length - k - 1;
        return { candidates, skipped, bytes };
      }
      const name = next.name ? next.name + "/" + item.name : item.name;
      if (!allowedPart(item.name) || name.length > 1024 || excluded(work, name)) {
        skipped++;
        continue;
      }
      if (item.isDirectory()) {
        if (next.depth >= 15 || skipFolder.test(item.name)) {
          skipped++;
          continue;
        }
        folders.push({ name, depth: next.depth + 1 });
        continue;
      }
      if (!item.isFile() || skipFile.test(item.name)) {
        skipped++;
        continue;
      }
      const status = await NodeFSP.lstat(NodePath.join(work.canonical, name), {
        bigint: true,
      }).catch(() => null);
      if (!status || !available(status) || bytes + Number(status.size) > CORE_SNAPSHOT_BYTE_LIMIT) {
        skipped++;
        continue;
      }
      bytes += Number(status.size);
      candidates.push({ path: name, stamp: stamp(status), size: Number(status.size) });
    }
  }
  return { candidates, skipped, bytes };
}

export async function removeEmptyOrIncompleteExport(folder: string, baseDir: string) {
  const parent = NodePath.join(await NodeFSP.realpath(baseDir), "projects");
  if (
    NodePath.dirname(folder) !== parent ||
    !/^history-[a-zA-Z0-9]{6}$/u.test(NodePath.basename(folder))
  )
    return;
  if ((await NodeFSP.realpath(folder).catch(() => null)) !== folder) return;
  await NodeFSP.rm(folder, { recursive: true, force: true });
}

export async function forkFile(
  scope: VersionWorkspace,
  name: string,
  bytes: Buffer,
  number: number,
) {
  if (safePath(scope, name) !== name) throw denied();
  const parent = await targetDirectory(scope.canonical, name, true);
  for (let folder = parent; inside(scope.canonical, folder); folder = NodePath.dirname(folder)) {
    await assertNormalDirectory(folder);
    if (folder === scope.canonical) break;
  }
  const ext = NodePath.extname(name);
  let stem = NodePath.basename(name, ext);
  while (stem && Buffer.byteLength(stem + ext) > 220) stem = [...stem].slice(0, -1).join("");
  if (!stem) throw denied();
  let copyPath: string | undefined;
  await staged(parent, bytes, 0o600, async (tmp) => {
    for (let i = 1; i <= 1000; i++) {
      const target = NodePath.join(
        parent,
        `${stem}-v${number}-副本${i === 1 ? "" : "-" + i}${ext}`,
      );
      const candidate = safePath(scope, target);
      try {
        await NodeFSP.link(tmp, target);
        copyPath = candidate;
        return;
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      }
    }
  });
  if (!copyPath) throw new CoreProjectError({ message: "同名副本过多，请更改文件名后再试。" });
  return copyPath;
}
