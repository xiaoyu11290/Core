import {
  CoreProjectError,
  type CoreVersionRecord,
  type CoreVersionFile,
  type CoreVersionsQuery,
  type CoreVersionsAction,
  type CoreVersionsView,
  type ProjectId,
  type ThreadId,
  CORE_VERSION_PAGE_BYTES,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerConfig } from "../config.ts";
import * as Files from "./CoreVersionsFiles.ts";

type Metadata = Pick<CoreVersionRecord, "reason" | "author" | "source"> & {
  threadId?: ThreadId | null;
  entryId?: string | null;
};
export type Workspace = Files.VersionWorkspace & { rootThreadId: ThreadId };
type Budget = { usedBytes: number; hashes: Set<string> };
type Staged = Files.Snapshot & Metadata;
type Saved = CoreVersionRecord & { stamp: string };
type ListQuery = Extract<CoreVersionsQuery, { kind: "list" }>;
type ReadQuery = Extract<CoreVersionsQuery, { kind: "read" }>;
type Restore = Extract<CoreVersionsAction, { kind: "restore" | "merge" }>;
const isFailure = Schema.is(CoreProjectError);
const error = (message: string) => new CoreProjectError({ message });
const quota = 2 * 1024 * 1024 * 1024;
const pageSize = 40;
export const versionFailure = (cause: unknown) =>
  isFailure(cause) ? cause : error("无法处理版本文件，请检查目录权限和剩余空间。");
export const fileOperation = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: versionFailure });
const publicRecord = (item: Saved): CoreVersionRecord => ({
  id: item.id,
  path: item.path,
  hash: item.hash,
  size: item.size,
  number: item.number,
  createdAt: item.createdAt,
  author: item.author,
  reason: item.reason,
  source: item.source,
  threadId: item.threadId,
  entryId: item.entryId,
  snapshotCount: item.snapshotCount,
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const locks = yield* KeyedLock.make<ProjectId>();
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  const fingerprints = new Map<string, Files.Snapshot>();
  const remember = (key: string, file: Files.Snapshot) => {
    fingerprints.delete(key);
    if (fingerprints.size >= 256) fingerprints.delete(fingerprints.keys().next().value!);
    fingerprints.set(key, {
      path: file.path,
      size: file.size,
      sha256: file.sha256,
      stamp: file.stamp,
    });
  };
  const config = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));
  const required = () => (config ? { baseDir: config.baseDir } : null);
  const fields = sql`v.id,v.path,v.number,v.hash,v.size,v.created_at AS createdAt,v.reason,v.source,v.author,
    CASE WHEN EXISTS (SELECT 1 FROM orchestration_v2_projection_threads source WHERE source.thread_id=v.thread_id
       AND source.project_id=v.project_id AND source.archived_at IS NULL AND source.deleted_at IS NULL)
    THEN v.thread_id END AS threadId,v.entry_id AS entryId,
    (SELECT count(*) FROM core_snapshot_files s WHERE s.version_id=v.id) AS snapshotCount`;
  const scope = Effect.fn("CoreVersionsStore.workspace")(function* (
    projectId: ProjectId,
    rootThreadId: ThreadId,
    folder: string,
    allowMissing = false,
  ) {
    if (!config) return yield* error("未配置版本存储目录。");
    const peers = yield* sql<{
      folder: string;
    }>`SELECT workspace_root AS folder FROM projection_projects WHERE deleted_at IS NULL AND project_id!=${projectId}`.pipe(
      Effect.mapError(versionFailure),
    );
    const work = yield* fileOperation(() =>
      Files.workspace(
        folder,
        projectId,
        config.stateDir,
        allowMissing,
        peers.map((p) => p.folder),
        platform,
        home,
      ),
    );
    return { ...work, rootThreadId };
  });
  const resolve = Effect.fn("CoreVersionsStore.resolve")(function* (work: Workspace, name: string) {
    return yield* Effect.try({ try: () => Files.safePath(work, name), catch: versionFailure });
  });
  const budget = Effect.fn("CoreVersionsStore.budget")(function* (projectId: ProjectId) {
    const rows = yield* sql<{
      hash: string;
      size: number;
    }>`SELECT hash,max(size) AS size FROM core_versions WHERE project_id=${projectId} GROUP BY hash`;
    return {
      usedBytes: rows.reduce((n, row) => n + row.size, 0),
      hashes: new Set(rows.map((row) => row.hash)),
    };
  }, Effect.mapError(versionFailure));
  const usage = Effect.fn("CoreVersionsStore.usage")(function* (projectId: ProjectId) {
    const [used] = yield* sql<{ bytes: number }>`SELECT coalesce(sum(size),0) AS bytes FROM
       (SELECT max(size) AS size FROM core_versions WHERE project_id=${projectId} GROUP BY hash)`;
    return { usedBytes: used?.bytes ?? 0, limitBytes: quota };
  }, Effect.mapError(versionFailure));
  const version = Effect.fn("CoreVersionsStore.version")(function* (
    projectId: ProjectId,
    id: string,
  ) {
    const [record] =
      yield* sql<Saved>`SELECT ${fields},v.stamp FROM core_versions v WHERE v.project_id=${projectId} AND v.id=${id}`;
    if (!record) return yield* error("当前项目没有这份版本，可能已移除。");
    return record;
  }, Effect.mapError(versionFailure));

  const stageBytes = Effect.fn("CoreVersionsStore.stageBytes")(function* (
    work: Workspace,
    current: Budget,
    file: Files.Snapshot,
    bytes: Buffer,
    meta: Metadata,
  ) {
    const novel = !current.hashes.has(file.sha256);
    if (novel && current.usedBytes + file.size > quota)
      return yield* error("该项目的版本空间已满，请先移除不再需要的版本或快照。");
    yield* fileOperation(() => Files.putBlob(work, file.sha256, bytes));
    if (novel) {
      current.usedBytes += file.size;
      current.hashes.add(file.sha256);
    }
    return { path: file.path, sha256: file.sha256, stamp: file.stamp, size: file.size, ...meta };
  });
  const stage = Effect.fn("CoreVersionsStore.stage")(function* (
    work: Workspace,
    current: Budget,
    name: string,
    meta: Metadata,
    expectedHash?: string,
  ) {
    const path = yield* resolve(work, name);
    // Without a previous stamp, an empty range still hashes the entire file but retains no payload.
    const verifyOnly = { offset: 0, length: 0 };
    const reuse =
      expectedHash !== undefined &&
      current.hashes.has(expectedHash) &&
      (yield* Effect.isSuccess(
        fileOperation(() => Files.readBlob(work, expectedHash, verifyOnly)),
      ));
    const file = yield* fileOperation(() =>
      Files.readContent(work.canonical, path, reuse ? verifyOnly : undefined),
    );
    if ("state" in file)
      return yield* error(
        file.state === "missing"
          ? "没找到这个文件，请确认相对项目根目录的路径。"
          : "文件无法安全读取或超过单个版本上限 128 MiB。",
      );
    if (expectedHash !== undefined && file.sha256 !== expectedHash)
      return yield* error("文件在验收过程中有变化，请重新核对。");
    if (reuse)
      return { path: file.path, sha256: file.sha256, stamp: file.stamp, size: file.size, ...meta };
    return yield* stageBytes(work, current, file, file.bytes, meta);
  });
  const record = Effect.fn("CoreVersionsStore.record")(function* (
    work: Workspace,
    file: Staged,
    at: string,
  ) {
    const [previous] =
      yield* sql<Saved>`SELECT ${fields},v.stamp FROM core_versions v WHERE v.project_id=${work.projectId} AND v.path=${file.path} ORDER BY v.number DESC LIMIT 1`;
    if (
      previous &&
      previous.hash === file.sha256 &&
      (previous.source !== "snapshot" || file.source === "snapshot")
    ) {
      if (file.stamp && file.stamp !== previous.stamp)
        yield* sql`UPDATE core_versions SET stamp=${file.stamp} WHERE id=${previous.id}`;
      return publicRecord(previous);
    }
    const [counter] = yield* sql<{
      number: number;
    }>`INSERT INTO core_version_counters(project_id,path,last_number) VALUES(${work.projectId},${file.path},1)
      ON CONFLICT(project_id,path) DO UPDATE SET last_number=last_number+1 RETURNING last_number AS number`;
    if (!counter) return yield* error("版本编号未能保存。");
    const item: CoreVersionRecord = {
      id: Files.versionId(),
      path: file.path,
      number: counter.number,
      hash: file.sha256,
      size: file.size,
      reason: file.reason.slice(0, 400),
      author: file.author.slice(0, 160),
      source: file.source,
      threadId: file.threadId ?? null,
      entryId: file.entryId ?? null,
      createdAt: at,
      snapshotCount: 0,
    };
    yield* sql`INSERT INTO core_versions(id,project_id,root_thread_id,path,number,hash,size,stamp,created_at,reason,author,source,thread_id,entry_id)
      VALUES (${item.id},${work.projectId},${work.rootThreadId},${item.path},${item.number},${item.hash},${item.size},${file.stamp},${item.createdAt},${item.reason},${item.author},${item.source},${item.threadId},${item.entryId})`;
    return item;
  }, Effect.mapError(versionFailure));
  const release = Effect.fn("CoreVersionsStore.release")(function* (
    work: Workspace,
    hashes: readonly string[],
  ) {
    let reclaimed = 0;
    for (const hash of new Set(hashes)) {
      const rows =
        yield* sql`SELECT 1 FROM core_versions WHERE project_id=${work.projectId} AND hash=${hash} LIMIT 1`;
      if (rows.length) continue;
      yield* fileOperation(() => Files.discardBlob(work, hash));
      reclaimed++;
    }
    return reclaimed;
  }, Effect.mapError(versionFailure));

  const save = Effect.fn("CoreVersionsStore.save")(function* (work: Workspace, file: Staged) {
    const at = DateTime.formatIso(yield* DateTime.now);
    return yield* sql
      .withTransaction(record(work, file, at))
      .pipe(Effect.onError(() => release(work, [file.sha256]).pipe(Effect.ignore)));
  }, Effect.mapError(versionFailure));
  const capture = Effect.fn("CoreVersionsStore.capture")(function* (
    work: Workspace,
    name: string,
    meta: Metadata,
  ) {
    const file = yield* stage(work, yield* budget(work.projectId), name, meta);
    return yield* save(work, file);
  });
  const captureGroup = Effect.fn("CoreVersionsStore.captureGroup")(function* (
    projectId: ProjectId,
    rootThreadId: ThreadId,
    folder: string,
    files: readonly { path: string; sha256?: string }[],
    meta: Metadata,
  ) {
    if (!config || !files.length) return;
    const [registered] = yield* sql<{
      folder: string;
    }>`SELECT p.workspace_root AS folder FROM projection_projects p JOIN orchestration_v2_projection_threads t
      ON t.thread_id=${rootThreadId} AND t.project_id=p.project_id WHERE p.project_id=${projectId} AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND p.archived_at IS NULL
        AND t.archived_at IS NULL AND COALESCE(NULLIF(json_extract(t.payload_json,'$.worktreePath'),''),p.workspace_root)=p.workspace_root`;
    if (!registered || registered.folder !== folder)
      return yield* error("交付工作区已变化，请在当前项目中核对文件。");
    const work = yield* scope(projectId, rootThreadId, folder);
    const records: Staged[] = [];
    yield* locks.withLock(
      projectId,
      Effect.gen(function* () {
        const current = yield* budget(projectId);
        let retainedBytes = 0;
        for (const file of files) {
          if (meta.source === "delivery" && retainedBytes >= 256 * 1024 * 1024) break;
          const prepared = yield* stage(work, current, file.path, meta, file.sha256).pipe(
            Effect.result,
          );
          if (prepared._tag === "Failure") {
            if (meta.source === "delivery") continue;
            return yield* prepared.failure;
          }
          records.push(prepared.success);
          retainedBytes += prepared.success.size;
        }
        const at = DateTime.formatIso(yield* DateTime.now);
        yield* sql.withTransaction(
          Effect.forEach(records, (item) => record(work, item, at), { discard: true }),
        );
      }).pipe(
        Effect.onError(() =>
          release(
            work,
            records.map((r) => r.sha256),
          ).pipe(Effect.ignore),
        ),
      ),
    );
  }, Effect.mapError(versionFailure));

  const list = Effect.fn("CoreVersionsStore.list")(function* (
    work: Workspace,
    input: ListQuery,
  ): Effect.fn.Return<Extract<CoreVersionsView, { kind: "list" }>, CoreProjectError> {
    const anchor = input.versionId ? yield* version(work.projectId, input.versionId) : undefined;
    const path = input.path ? yield* resolve(work, input.path) : (anchor?.path ?? null);
    if (anchor && path !== anchor.path) return yield* error("该版本不属于所选文件。");
    let offset = input.offset ?? 0;
    if (anchor) {
      const [rank] = yield* sql<{
        n: number;
      }>`SELECT count(*) AS n FROM core_versions WHERE project_id=${work.projectId} AND path=${path} AND number>${anchor.number}`.pipe(
        Effect.mapError(versionFailure),
      );
      offset = Math.floor((rank?.n ?? 0) / pageSize) * pageSize;
    }
    if (offset > 0) {
      const [count] = yield* sql<{
        n: number;
      }>`SELECT CASE WHEN ${path} IS NULL THEN count(DISTINCT path) ELSE count(*) END AS n FROM core_versions WHERE project_id=${work.projectId} AND (${path} IS NULL OR path=${path})`.pipe(
        Effect.mapError(versionFailure),
      );
      offset = Math.min(
        offset,
        Math.max(0, Math.floor(((count?.n ?? 0) - 1) / pageSize) * pageSize),
      );
    }
    const rows = yield* sql<Saved & { amount: number; total: number }>`WITH latest AS (
      SELECT path,max(number) AS number,count(*) AS amount FROM core_versions WHERE project_id=${work.projectId}
        AND (${path} IS NULL OR path=${path}) GROUP BY path
    ) SELECT ${fields},v.stamp,latest.amount,count(*) OVER() AS total FROM latest
      JOIN core_versions v ON v.path=latest.path AND v.project_id=${work.projectId}
        AND (${path} IS NOT NULL OR v.number=latest.number)
      ORDER BY CASE WHEN ${path} IS NOT NULL THEN v.number END DESC,v.created_at DESC,v.rowid DESC LIMIT ${pageSize} OFFSET ${offset}`.pipe(
      Effect.mapError(versionFailure),
    );
    const total = rows[0]?.total ?? 0;
    const heads =
      path && offset > 0
        ? yield* sql<
            Saved & { amount: number }
          >`SELECT ${fields},v.stamp,count(*) OVER() AS amount FROM core_versions v
      WHERE project_id=${work.projectId} AND path=${path} ORDER BY number DESC LIMIT 1`.pipe(
            Effect.mapError(versionFailure),
          )
        : path
          ? rows.slice(0, 1)
          : rows;
    const files: CoreVersionFile[] = yield* Effect.forEach(
      heads,
      (head) =>
        Effect.gen(function* () {
          const cacheKey = work.canonical + "\0" + head.path;
          const current = work.offline
            ? null
            : yield* fileOperation(async () => {
                const name = Files.safePath(work, head.path);
                const known = fingerprints.get(cacheKey) ?? {
                  path: name,
                  stamp: head.stamp,
                  size: head.size,
                  sha256: head.hash,
                };
                const snapshot = await Files.fileSnapshot(work.canonical, name, known);
                return "state" in snapshot && snapshot.state === "changed"
                  ? Files.fileSnapshot(work.canonical, name)
                  : snapshot;
              });
          if (current && !("state" in current)) remember(cacheKey, current);
          const hash = current && !("state" in current) ? current.sha256 : null;
          const state: CoreVersionFile["state"] = hash
            ? hash === head.hash
              ? "current"
              : "changed"
            : current && "state" in current && current.state === "missing"
              ? "missing"
              : "unavailable";
          const { amount, ...row } = head;
          return {
            path: head.path,
            latest: publicRecord(row),
            count: amount,
            currentHash: hash,
            state,
          };
        }),
      { concurrency: 3 },
    );
    return {
      kind: "list",
      offset,
      pageSize,
      files,
      versions: path ? rows.map(publicRecord) : [],
      total,
      nextOffset: offset + rows.length < total ? offset + rows.length : null,
      ...(yield* usage(work.projectId)),
    };
  });

  const read = Effect.fn("CoreVersionsStore.read")(function* (work: Workspace, input: ReadQuery) {
    if (!!input.path === !!input.versionId) return yield* error("请指定当前文件或一份历史版本。");
    const offset = input.offset ?? 0;
    if (offset > 0 && !input.expectedHash) return yield* error("继续读取前请指定文件版本。");
    const range = { offset, length: CORE_VERSION_PAGE_BYTES };
    const stored = input.versionId ? yield* version(work.projectId, input.versionId) : null;
    const path = stored?.path ?? (yield* resolve(work, input.path!));
    if (
      !stored &&
      !(yield* sql`SELECT 1 FROM core_versions WHERE path=${path} AND project_id=${work.projectId} LIMIT 1`)
        .length
    )
      return yield* error("请先为这个文件保存一个版本。");
    if (work.offline && !stored) return yield* error("原项目目录不可用，请先查看已保存的版本。");
    const cacheKey = stored
      ? work.projectId + "\0vault\0" + stored.hash
      : work.canonical + "\0" + path;
    const known = fingerprints.get(cacheKey);
    const file = yield* fileOperation(() =>
      stored
        ? Files.readBlob(work, stored.hash, range, known)
        : Files.readContent(work.canonical, path, range, known),
    );
    if ("state" in file) return yield* error("当前文件不存在或无法安全读取。");
    remember(cacheKey, file);
    if (input.expectedHash && file.sha256 !== input.expectedHash)
      return yield* error("文件已变化，请重新读取。");
    if (offset > file.size) return yield* error("读取位置超出文件长度。");
    const end = offset + file.bytes.length;
    return {
      kind: "read" as const,
      path,
      hash: file.sha256,
      size: file.size,
      contentBase64: file.bytes.toString("base64"),
      offset,
      nextOffset: end < file.size ? end : null,
    };
  }, Effect.mapError(versionFailure));

  const fork = Effect.fn("CoreVersionsStore.fork")(function* (work: Workspace, id: string) {
    const original = yield* version(work.projectId, id);
    const source = yield* fileOperation(() => Files.readBlob(work, original.hash));
    const name = yield* fileOperation(() =>
      Files.forkFile(work, original.path, source.bytes, original.number),
    );
    const copy = yield* save(work, {
      path: name,
      sha256: original.hash,
      size: original.size,
      stamp: "",
      source: "manual",
      author: "你",
      reason: `从 ${original.path} 第 ${original.number} 版另存`,
    });
    return { copyPath: name, version: copy, message: "已另存为独立副本。" };
  }, Effect.uninterruptible);

  const restore = Effect.fn("CoreVersionsStore.restore")(function* (
    work: Workspace,
    input: Restore,
  ) {
    const stored = yield* version(work.projectId, input.versionId);
    const path = yield* resolve(work, stored.path);
    const before = yield* fileOperation(() => Files.readContent(work.canonical, path));
    if (
      "state" in before
        ? before.state !== "missing" || input.expectedHash !== null
        : before.sha256 !== input.expectedHash
    )
      return yield* error("当前文件已变化或不可用，请先刷新并核对内容。");
    const historical = yield* fileOperation(() => Files.readBlob(work, stored.hash));
    const previous = "state" in before ? null : before;
    if (input.kind === "merge" && !previous) return yield* error("部分采纳需要现有文件。");
    const bytes =
      input.kind === "merge"
        ? yield* fileOperation(() => Files.mergeBytes(path, previous!.bytes, input.contentsBase64))
        : historical.bytes;
    const hash = Files.digest(bytes);
    const current = yield* budget(work.projectId);
    if (previous) {
      const backup = yield* stageBytes(work, current, previous, previous.bytes, {
        author: "你",
        source: "backup",
        reason: "替换前自动保存",
      });
      yield* save(work, backup);
    }
    const next = yield* stageBytes(
      work,
      current,
      { path, size: bytes.length, sha256: hash, stamp: "" },
      bytes,
      {
        author: "你",
        source: input.kind,
        reason:
          input.reason ??
          (input.kind === "restore"
            ? `恢复第 ${stored.number} 版`
            : `采纳第 ${stored.number} 版的部分内容`),
      },
    );
    if (hash !== previous?.sha256)
      yield* fileOperation(() => Files.replaceContent(work, path, bytes, previous)).pipe(
        Effect.onError(() => release(work, [next.sha256]).pipe(Effect.ignore)),
      );
    return yield* save(work, next).pipe(
      Effect.mapError(() => error("文件已写入，但新版本未能登记。请刷新后手动保存。")),
    );
  }, Effect.uninterruptible);

  const remove = Effect.fn("CoreVersionsStore.remove")(function* (work: Workspace, id: string) {
    const item = yield* version(work.projectId, id);
    if (item.snapshotCount) return yield* error("这个版本由项目快照保留，请先移除对应快照。");
    yield* sql`DELETE FROM core_versions WHERE project_id=${work.projectId} AND id=${id}`;
    const freed = yield* release(work, [item.hash]);
    return freed ? item.size : 0;
  }, Effect.mapError(versionFailure));

  const protectEdit = Effect.fn("CoreVersionsStore.protectEdit")(function* <A, E, R>(
    cwd: string,
    name: string,
    edit: Effect.Effect<A, E, R>,
  ) {
    if (!config) return yield* edit;
    const [tracked] = yield* sql<{
      projectId: ProjectId;
      rootThreadId: ThreadId;
    }>`SELECT v.project_id AS projectId,v.root_thread_id AS rootThreadId FROM projection_projects p
      JOIN core_versions v ON v.project_id=p.project_id AND v.path=${name}
      WHERE p.workspace_root=${cwd} AND p.deleted_at IS NULL ORDER BY number DESC LIMIT 1`.pipe(
      Effect.orElseSucceed(() => []),
    );
    if (!tracked) return yield* edit;
    const work = yield* scope(tracked.projectId, tracked.rootThreadId, cwd).pipe(Effect.option);
    if (Option.isNone(work)) return yield* edit;
    return yield* locks.withLock(
      tracked.projectId,
      Effect.gen(function* () {
        const automatic = (source: "edit" | "backup") =>
          capture(work.value, name, {
            source,
            author: "你",
            reason: source === "edit" ? "在 Core 中编辑" : "编辑前自动保存",
          }).pipe(
            Effect.catch(() => Effect.logWarning("Core version capture skipped for this edit.")),
          );
        yield* automatic("backup");
        const result = yield* edit;
        yield* automatic("edit");
        return result;
      }),
    );
  });
  return {
    required,
    scope,
    resolve,
    withLock: locks.withLock,
    budget,
    usage,
    stage,
    record,
    capture,
    captureGroup,
    list,
    read,
    restore,
    fork,
    remove,
    release,
    fields,
    protectEdit,
  };
});
export class CoreVersionsStore extends Context.Service<
  CoreVersionsStore,
  Effect.Success<typeof make>
>()("t3/orchestration-v2/CoreVersionsStore") {}
export const layer = Layer.effect(CoreVersionsStore, make);
