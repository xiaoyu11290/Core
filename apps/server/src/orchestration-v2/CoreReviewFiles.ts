// @effect-diagnostics nodeBuiltinImport:off - descriptor checks, no-follow opens and nanosecond stat fields protect the read.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import {
  CoreProjectError,
  type CoreFileReview,
  type ProjectCoordinator,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { reportRevision, type MemoryEntry } from "@t3tools/shared/coreProjectMemory";
import { extractMarkdownLinks } from "@t3tools/shared/markdownLinks";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

type Entry = Pick<MemoryEntry, "id" | "source" | "text">;
type Reviews = ProjectCoordinator["reportReviews"];
type Change = CoreFileReview["changes"][number];
type Snapshot = { path: string; sha256: string; size: number; stamp: string };
type Check = { fileRevision: string; fileReview: CoreFileReview };
const maxFiles = 24;
const maxBytes = 128 * 1024 * 1024;
const maxTotal = 256 * 1024 * 1024;

// Revisions with files must be rechecked by the calling service before the pure goal gate.
export class VerifiedFileRevisions extends Context.Reference<ReadonlyMap<string, string>>(
  "core/VerifiedFileRevisions",
  { defaultValue: () => new Map() },
) {}

export function reviewFilePaths(text: string) {
  const clean = text.replace(/^`{3,}[^\n]*\n[\s\S]*?^`{3,}[^\n]*/gmu, "");
  const files = new Set<string>();
  for (const { label, href } of extractMarkdownLinks(clean)) {
    if (/参考|来源|引用|\b(?:reference|source|citation)s?\b/iu.test(label)) continue;
    const entry = href.replace(/^<(.+)>$/u, "$1");
    if (
      /^(?!file:|[a-z]:[\\/])[a-z][a-z\d+.-]*:/iu.test(entry) ||
      !/\.[a-z][\w-]{0,15}$/iu.test(entry)
    )
      continue;
    try {
      files.add(/^file:/iu.test(entry) ? entry : decodeURIComponent(entry));
    } catch {
      files.add(entry);
    }
  }
  for (const fragment of clean.split(/[\n。！？]/u)) {
    if (/参考|来源|引用|\b(?:reference|source|citation)s?\b/iu.test(fragment)) continue;
    for (const match of fragment.matchAll(/`([^`\n]+)`/gu)) {
      const name = match[1]!.trim();
      if (
        !/[^/\\\s.]\.(?:pdf|docx?|xlsx?|pptx?|html?|md|txt|csv|tsv|rtf|odt|ods|odp|zip|7z|jpe?g|png|webp|gif|svg|bmp|jsonl?|mp4|mov|webm|wav|mp3|glb|stl|ipynb|py|[jt]sx?|vue|css|rs|go|swift|kt|cpp|tex|bib|sql)$/iu.test(
          name,
        )
      )
        continue;
      if (
        /^(?:cat|less|open|python3?|node|cd|ls|rm|cp|git|sh|bash|npm|pnpm|bun|rg|vp)\s/iu.test(name)
      )
        continue;
      files.add(name);
    }
  }
  return [...files];
}

const stamp = (s: NodeFS.BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
const available = (s: NodeFS.BigIntStats) =>
  s.isFile() && s.nlink === 1n && s.size <= BigInt(maxBytes);
const privateName =
  /^(?:\.git|\.svn|\.hg|\.ssh|\.aws|\.gnupg|\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials(?:\..+)?|.+\.(?:key|pem|p12|pfx))$/iu;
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
    relative
      .split(NodePath.sep)
      .some((part) => part === ".." || privateName.test(part) || part.includes(":"))
  )
    return;
  return relative.split(NodePath.sep).join("/");
}
async function fileSnapshot(
  root: string,
  value: string,
  previous?: Snapshot,
): Promise<Snapshot | Change> {
  const unavailable = { path: value, state: "unavailable" as const };
  let relative: string | undefined;
  try {
    if (!NodePath.isAbsolute(root)) return unavailable;
    const canonical = await NodeFSP.realpath(root);
    relative = relativeFile(root, canonical, value);
    if (!relative) return unavailable;
    const file = NodePath.join(canonical, relative);
    const parent = NodePath.dirname(file);
    if ((await NodeFSP.realpath(parent)) !== parent) return unavailable;
    const before = await NodeFSP.lstat(file, { bigint: true });
    if (!available(before)) return unavailable;
    const version = stamp(before);
    if (previous?.stamp === version && previous.path === relative) return previous;
    if (previous && previous.size !== Number(before.size))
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
      const hash = NodeCrypto.createHash("sha256");
      const buffer = Buffer.alloc(Math.min(Number(actual.size) + 1, 256 * 1024));
      let size = 0;
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, size);
        if (!bytesRead) break;
        size += bytesRead;
        if (size > Number(actual.size)) return unavailable;
        hash.update(buffer.subarray(0, bytesRead));
      }
      const after = await NodeFSP.lstat(file, { bigint: true });
      if (
        !available(after) ||
        size !== Number(after.size) ||
        version !== stamp(after) ||
        (await NodeFSP.realpath(parent)) !== parent
      )
        return unavailable;
      return { path: relative, sha256: hash.digest("hex"), size, stamp: version };
    } finally {
      await handle.close();
    }
  } catch (error) {
    return relative && error instanceof Error && "code" in error && error.code === "ENOENT"
      ? { path: relative, state: "missing" }
      : unavailable;
  }
}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const isReviewError = Schema.is(CoreProjectError);
const storageError = () => new CoreProjectError({ message: "无法读取或保存文件验收记录。" });
const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const workspace = sql`COALESCE(NULLIF(json_extract(owner.payload_json,'$.worktreePath'),''),p.workspace_root)`;
  const scope = sql`JOIN orchestration_v2_projection_threads owner ON owner.project_id=main.project_id AND owner.deleted_at IS NULL
    LEFT JOIN projection_projects p ON p.project_id=main.project_id AND p.deleted_at IS NULL`;
  const sameWorkspace = sql`${workspace}=COALESCE(NULLIF(json_extract(main.payload_json,'$.worktreePath'),''),p.workspace_root)`;
  const inspect = Effect.fn("CoreReviewFiles.inspect")(
    function* (
      project: ProjectId,
      root: ThreadId,
      entry: Entry,
      verdict?: { revision: string; outcome: "accepted" | "needs_work" },
    ) {
      const revision = reportRevision(entry);
      const paths = reviewFilePaths(entry.text);
      const rows = paths.length
        ? yield* sql<{ root: string }>`SELECT ${workspace} AS root
      FROM orchestration_v2_projection_threads main ${scope}
      WHERE main.thread_id=${root} AND main.project_id=${project} AND main.deleted_at IS NULL
      AND owner.thread_id=${entry.source} AND ${sameWorkspace} LIMIT 1`
        : [];
      const folder = rows[0]?.root;
      const files = new Map<string, Snapshot>();
      const issues: Change[] = [];
      let bytes = 0;
      for (const value of paths.slice(0, maxFiles)) {
        const read =
          folder && bytes <= maxTotal
            ? yield* Effect.promise(() => fileSnapshot(folder, value))
            : { path: value, state: "unavailable" as const };
        if ("state" in read) issues.push(read);
        else if (!files.has(read.path)) {
          bytes += read.size;
          files.set(read.path, read);
        }
      }
      const fingerprint =
        paths.length === 0
          ? revision
          : NodeCrypto.createHash("sha256")
              .update(
                encodeJson([
                  revision,
                  ...[...files].map(([name, file]) => [name, file.sha256]),
                  issues,
                ]),
              )
              .digest("hex")
              .slice(0, 20);
      if (verdict) {
        if (verdict.revision !== fingerprint)
          return yield* new CoreProjectError({
            message: "成果或文件已更新，请用 t3_project_memory 重新读取并核对当前版本。",
          });
        if (verdict.outcome === "accepted" && paths.length) {
          if (paths.length > maxFiles || bytes > maxTotal)
            return yield* new CoreProjectError({
              message: "本次文件过多或过大，请拆分交付后验收。",
            });
          if (issues.length)
            return yield* new CoreProjectError({
              message: "交付文件缺失、超出项目范围或无法核对，请补齐后再验收。",
            });
          const now = yield* Clock.currentTimeMillis;
          const rows = [...files.values()].map((file) => ({
            project_id: project,
            root_thread_id: root,
            source_thread_id: entry.source,
            entry_id: entry.id,
            report_revision: revision,
            file_revision: fingerprint,
            relative_path: file.path,
            sha256: file.sha256,
            size_bytes: file.size,
            stamp: file.stamp,
            reviewed_at: now,
          }));
          if (!Arr.isArrayNonEmpty(rows)) return yield* storageError();
          yield* sql`INSERT INTO core_review_files ${sql.insert(rows)} ON CONFLICT DO UPDATE SET stamp=excluded.stamp,reviewed_at=excluded.reviewed_at`;
        }
      }
      return {
        revision,
        currentRevision: fingerprint,
        fileRevision: files.size && verdict?.outcome === "accepted" ? fingerprint : null,
        issues,
      };
    },
    Effect.mapError((error) => (isReviewError(error) ? error : storageError())),
  );

  const check = Effect.fn("CoreReviewFiles.check")(function* (
    project: ProjectId,
    root: ThreadId,
    reviews: Reviews,
  ) {
    const result = new Map<string, Check>();
    const targets = Object.entries(reviews ?? {}).flatMap(([id, r]) =>
      r.fileRevision && r.outcome === "accepted" ? [[id, r.revision, r.fileRevision] as const] : [],
    );
    if (!targets.length) return result;
    const rows = yield* sql<Snapshot & { id: string; root: string | null; fileRevision: string }>`
      SELECT files.entry_id AS id, files.file_revision AS fileRevision, files.relative_path AS path,
        files.sha256,files.stamp,files.size_bytes AS size,CASE WHEN ${sameWorkspace} THEN ${workspace} END AS root
      FROM json_each(${encodeJson(targets)}) target
      JOIN core_review_files files ON files.project_id=${project} AND files.root_thread_id=${root}
        AND files.entry_id=json_extract(target.value,'$[0]') AND files.report_revision=json_extract(target.value,'$[1]')
        AND files.file_revision=json_extract(target.value,'$[2]')
      JOIN orchestration_v2_projection_threads main ON main.thread_id=files.root_thread_id
        AND main.project_id=files.project_id AND main.deleted_at IS NULL
      ${scope}
      WHERE owner.thread_id=files.source_thread_id`;
    const checked = yield* Effect.forEach(
      rows,
      (row) =>
        Effect.promise(async () => {
          const current = row.root
            ? await fileSnapshot(row.root, row.path, row)
            : { path: row.path, state: "unavailable" as const };
          const issue: Change | undefined =
            "state" in current
              ? current
              : current.sha256 !== row.sha256
                ? { path: row.path, state: "changed" }
                : undefined;
          return { row, issue };
        }),
      { concurrency: 4 },
    );
    for (const { row, issue } of checked) {
      const previous = result.get(row.id)?.fileReview;
      result.set(row.id, {
        fileRevision: row.fileRevision,
        fileReview: {
          checked: (previous?.checked ?? 0) + 1,
          changes: [...(previous?.changes ?? []), ...(issue ? [issue] : [])],
        },
      });
    }
    for (const [id, , fileRevision] of targets)
      if (!result.has(id))
        result.set(id, {
          fileRevision,
          fileReview: { checked: 0, changes: [{ path: "验收记录", state: "unavailable" }] },
        });
    return result;
  }, Effect.mapError(storageError));

  const memory = Effect.fn("CoreReviewFiles.memory")(function* (
    project: ProjectId,
    root: ThreadId,
    entries: MemoryEntry[],
    entryId?: string,
  ) {
    const reviews = Object.fromEntries(
      entries.flatMap((entry) =>
        entry.review?.fileRevision && (!entryId || entry.id === entryId)
          ? [[entry.id, entry.review]]
          : [],
      ),
    );
    const checks = yield* check(project, root, reviews);
    for (const entry of entries) {
      const status = checks.get(entry.id);
      if (status) entry.fileReview = status.fileReview;
      if (entry.id === entryId && entry.id.startsWith("r/")) {
        const snapshot = yield* inspect(project, root, entry);
        entry.currentRevision = snapshot.currentRevision;
        if (!status && snapshot.issues.length)
          entry.fileReview = { checked: 0, changes: snapshot.issues };
      }
    }
    return entries;
  });
  return { inspect, check, memory };
});
export class CoreReviewFiles extends Context.Service<
  CoreReviewFiles,
  Effect.Success<typeof make>
>()("t3/orchestration-v2/CoreReviewFiles") {}
export const layer = Layer.effect(CoreReviewFiles, make);
