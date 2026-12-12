import {
  type CoreImpactAction,
  type CoreImpactQuery,
  type CoreImpactView,
  type CoreImpactEdge,
  type CoreImpactFinding,
  coreTaskCardId,
  CORE_SNAPSHOT_FILE_LIMIT,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { reportedFiles } from "@t3tools/shared/coreProjectMemory";
import { ServerConfig } from "../config.ts";
import { officeReferenceText } from "../workspace/officeTextPackage.ts";
import * as Files from "./CoreVersionsFiles.ts";
import { impactGraph, indexText, type FileIndex } from "./CoreImpactGraph.ts";
import {
  digestText,
  encodeInsight,
  insightError,
  insightFailure,
  makeInsightScope,
} from "./CoreInsightScope.ts";

const decodeBaseline = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
);
const textFile =
  /\.(?:[cm]?[jt]sx?|vue|css|s[ac]ss|html?|svelte|mdx?|rst|typ|tex|bib|txt|tsv|csv|sql|ipynb|py|r|h|cpp|c|sh|go|rs|toml|jsonl?|ya?ml|xml|svg|swift|kt|java|rb)$/iu;
type Candidate = Awaited<ReturnType<typeof Files.inventory>>["candidates"][number];
type RecordFile = { stamp: string; file: FileIndex };
const unavailable = () => insightError("无法读取项目目录，请检查项目是否仍在本机。");
const stale = () => insightError("文件或依赖关系已变化，请刷新结果再核对。");

async function indexFile(folder: Files.VersionWorkspace, candidate: Candidate, parse: boolean) {
  const chunks: Buffer[] = [];
  const snapshot = await Files.fileSnapshot(
    folder.canonical,
    candidate.path,
    undefined,
    (chunk) => {
      if (parse) chunks.push(Buffer.from(chunk));
    },
  );
  if ("state" in snapshot || snapshot.stamp !== candidate.stamp) return;
  const binary = { hash: snapshot.sha256, refs: [], interactions: [], limited: false };
  if (!parse) return binary;
  const bytes = Buffer.concat(chunks);
  if (/\.(pptx|docx)$/iu.test(candidate.path)) {
    const source = await officeReferenceText(bytes).catch(() => null);
    if (source === null) return { ...binary, limited: true };
    return indexText(candidate.path, snapshot.sha256, source);
  }
  if (bytes.includes(0)) return { ...binary, limited: true };
  return indexText(candidate.path, snapshot.sha256, bytes.toString("utf8"));
}

export const makeCoreImpact = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const config = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));
  const scope = yield* makeInsightScope;
  const lock = yield* KeyedLock.make<string>();
  const cache = new Map<string, RecordFile>();
  const scan = Effect.fn("CoreImpact.scan")(function* (input: CoreImpactQuery) {
    const { projectId, rootThreadId } = input;
    const { root } = yield* scope(input);
    if (!config) return yield* unavailable();
    const peers = yield* sql<{
      root: string;
    }>`SELECT workspace_root AS root FROM projection_projects WHERE project_id!=${projectId} AND deleted_at IS NULL`;
    const work = yield* Effect.tryPromise({
      try: () =>
        Files.workspace(
          root,
          projectId,
          config.stateDir,
          false,
          peers.map((peer) => peer.root),
        ),
      catch: unavailable,
    });
    function inScope(name: string) {
      try {
        return Files.safePath(work, name) === name;
      } catch {
        return false;
      }
    }
    const inventory = yield* Effect.tryPromise({
      try: () => Files.inventory(work),
      catch: unavailable,
    });
    const [saved] = yield* sql<{
      files_json: string;
      captured_at: number;
    }>`SELECT files_json,captured_at FROM core_impact_baselines
      WHERE project_id=${projectId} AND root_thread_id=${rootThreadId}`;
    const latest = yield* sql<{ path: string; hash: string; prior: string | null }>`
      WITH recent AS (
        SELECT path,hash,row_number() OVER(PARTITION BY path ORDER BY number DESC) AS rank,
          lead(hash) OVER(PARTITION BY path ORDER BY number DESC) AS prior
        FROM core_versions WHERE project_id=${projectId} AND root_thread_id=${rootThreadId}
      )
      SELECT path,hash,prior FROM recent WHERE rank=1 ORDER BY path LIMIT 1000`;
    const known = new Map<string, string>(
      saved
        ? yield* decodeBaseline(saved.files_json)
        : latest.map((v) => [v.path, v.prior ?? v.hash] as const),
    );
    for (const name of known.keys()) if (!inScope(name)) known.delete(name);
    let skipped = inventory.skipped;
    let truncated = inventory.candidates.length >= CORE_SNAPSHOT_FILE_LIMIT;
    const links = yield* sql<{
      source: string;
      target: string;
      note: string | null;
    }>`SELECT source,target,note FROM core_impact_links WHERE project_id=${projectId} AND root_thread_id=${rootThreadId} ORDER BY updated_at DESC`;
    const manual: CoreImpactEdge[] = links
      .filter((edge) => inScope(edge.source) && inScope(edge.target))
      .map((v) => ({
        source: v.source,
        target: v.target,
        reason: "manual",
        ...(v.note ? { note: v.note } : {}),
      }));
    const files = new Map<string, FileIndex>();
    let left = 24 * 1024 * 1024;
    const selected = inventory.candidates.map((c) => {
      const max = /\.(pptx|docx)$/iu.test(c.path)
        ? 5 * 1024 * 1024
        : textFile.test(c.path)
          ? 1024 * 1024
          : 0;
      const parse = max > 0 && c.size <= max && c.size <= left;
      if (parse) left -= c.size;
      else if (max > 0) {
        skipped++;
        truncated = true;
      }
      return { candidate: c, parse };
    });
    const indexed = yield* Effect.forEach(
      selected,
      ({ candidate, parse }) =>
        Effect.gen(function* () {
          const key = encodeInsight([work.canonical, candidate.path, parse]);
          const old = cache.get(key);
          if (old?.stamp === candidate.stamp) return old.file;
          const file = yield* Effect.tryPromise({
            try: () => indexFile(work, candidate, parse),
            catch: unavailable,
          });
          if (file) {
            if (cache.size >= 1600) cache.delete(cache.keys().next().value!);
            cache.set(key, { stamp: candidate.stamp, file });
          }
          return file;
        }),
      { concurrency: 4 },
    );
    for (const [i, file] of indexed.entries()) {
      if (file) files.set(selected[i]!.candidate.path, file);
      else {
        truncated = true;
        skipped++;
      }
    }
    const represented = new Set([
      ...known.keys(),
      ...files.keys(),
      ...manual.flatMap((v) => [v.source, v.target]),
    ]);
    const paths = Array.from(represented).sort();
    if (input.path && !represented.has(input.path))
      return yield* insightError("此文件不在当前项目的检查范围内。");
    const sources: CoreImpactView["sources"][number][] = [];
    if (input.path) sources.push({ path: input.path, state: "selected" });
    else {
      for (const [name, file] of files) {
        const previous = known.get(name);
        if (previous !== undefined && file.hash !== previous)
          sources.push({ path: name, state: "changed" });
        if (previous === undefined && saved) sources.push({ path: name, state: "added" });
      }
      for (const name of known.keys()) {
        if (files.has(name)) continue;
        const snapshot = yield* Effect.promise(() => Files.fileSnapshot(work.canonical, name));
        if ("state" in snapshot && snapshot.state === "missing")
          sources.push({ path: name, state: "missing" });
        else {
          truncated = true;
          skipped++;
        }
      }
    }

    const assignments = yield* sql<{
      id: string;
      card: string;
      title: string;
      parent: string | null;
      text: string;
    }>`
      SELECT s.subagent_id AS id,coalesce(json_extract(s.payload_json,'$.projectTaskThreadId'),s.child_thread_id) AS card,
        coalesce(json_extract(s.payload_json,'$.projectTaskTitle'),json_extract(s.payload_json,'$.title'),t.title) AS title,
        json_extract(s.payload_json,'$.afterTaskId') AS parent, substr(json_extract(s.payload_json,'$.result'),1,8000) AS text
      FROM orchestration_v2_projection_subagents s
      JOIN orchestration_v2_projection_threads t ON s.child_thread_id=t.thread_id AND t.project_id=${projectId} AND t.deleted_at IS NULL
      WHERE s.thread_id=${rootThreadId} AND s.origin='app_owned' AND s.status='completed' AND NOT (json_extract(s.payload_json,'$.createdBy') IS 'user' AND
            (json_type(s.payload_json,'$.followupToAssignmentId') IS 'text' OR json_type(s.payload_json,'$.quote') IS 'object'))
      ORDER BY s.started_at DESC LIMIT 300`;
    const tasks = new Map<string, Map<string, string>>();
    const outputs = new Map<string, string[]>();
    for (const assignment of assignments) {
      const names = reportedFiles(assignment.text ?? "")
        .flatMap((value) => {
          try {
            const file = Files.safePath(work, value);
            return represented.has(file) ? [file] : [];
          } catch {
            return [];
          }
        })
        .slice(0, 24);
      outputs.set(assignment.id, names);
      for (const name of names) {
        const linked = tasks.get(name) ?? new Map<string, string>();
        linked.set(coreTaskCardId(assignment.card), assignment.title.slice(0, 180));
        tasks.set(name, linked);
      }
    }
    const fixed = [...manual];
    for (const assignment of assignments) {
      if (!assignment.parent) continue;
      for (const source of outputs.get(assignment.parent) ?? []) {
        for (const target of outputs.get(assignment.id) ?? [])
          fixed.push({ source, target, reason: "handoff" });
      }
    }
    const graph = impactGraph(
      represented,
      files,
      fixed,
      sources.map((s) => s.path),
    );
    const checks = yield* sql<{
      target: string;
      fingerprint: string;
      note: string;
      at: number;
    }>`SELECT c.target,c.fingerprint,c.note,c.reviewed_at AS at
      FROM json_each(${encodeInsight(graph.results.map((r) => [r.path, r.fingerprint]))}) v
      JOIN core_impact_checks c ON c.project_id=${projectId} AND c.root_thread_id=${rootThreadId}
      AND c.target=json_extract(v.value,'$[0]') AND c.fingerprint=json_extract(v.value,'$[1]')`;
    const records = new Map(checks.map((c) => [c.target, { note: c.note, at: c.at }]));
    const results = graph.results.map((result): CoreImpactFinding => ({
      ...result,
      review: records.get(result.path) ?? null,
      tasks: Array.from(tasks.get(result.path) ?? [], ([id, title]) => ({ id, title })).slice(0, 5),
    }));
    const baseline = Array.from(files, ([name, entry]) => [name, entry.hash]);
    const fingerprint = digestText(encodeInsight(baseline));
    const view: CoreImpactView = {
      paths,
      links: manual,
      sources,
      results,
      fingerprint,
      capturedAt: saved?.captured_at ?? null,
      skipped,
      truncated: truncated || graph.limited,
    };
    return { view, baseline, files };
  });
  const impactQuery = Effect.fn("CoreImpact.query")(function* (input: CoreImpactQuery) {
    return (yield* lock.withLock(input.projectId, scan(input))).view;
  }, Effect.mapError(insightFailure));
  const change = Effect.fn("CoreImpact.change")(function* (input: CoreImpactAction) {
    const { projectId, rootThreadId } = input;
    const { view, baseline, files } = yield* scan({
      projectId,
      rootThreadId,
      ...(input.kind === "verify" && input.path ? { path: input.path } : {}),
    });
    const updatedAt = yield* Clock.currentTimeMillis;
    if (input.kind === "baseline") {
      if (view.fingerprint !== input.fingerprint) return yield* stale();
      yield* sql`INSERT INTO core_impact_baselines(project_id,root_thread_id,captured_at,files_json)
        VALUES(${projectId},${rootThreadId},${updatedAt},${encodeInsight(baseline)})
        ON CONFLICT(project_id,root_thread_id) DO UPDATE SET captured_at=excluded.captured_at,files_json=excluded.files_json`;
    } else if (input.kind === "link") {
      if (input.source === input.target || !files.has(input.source) || !files.has(input.target))
        return yield* insightError("请选择项目中两个不同的可用文件。");
      if (
        view.links.length >= 300 &&
        !view.links.some((l) => l.source === input.source && l.target === input.target)
      )
        return yield* insightError("关联已满，请先移除无需跟踪的关系。");
      yield* sql`INSERT INTO core_impact_links(project_id,root_thread_id,source,target,note,updated_at)
        VALUES(${projectId},${rootThreadId},${input.source},${input.target},${input.note ?? null},${updatedAt})
        ON CONFLICT(project_id,root_thread_id,source,target) DO UPDATE SET note=excluded.note,updated_at=excluded.updated_at`;
    } else if (input.kind === "unlink") {
      yield* sql`DELETE FROM core_impact_links WHERE project_id=${projectId} AND root_thread_id=${rootThreadId}
        AND source=${input.source} AND target=${input.target}`;
    } else {
      const match = view.results.find((result) => result.path === input.target);
      if (!match || match.fingerprint !== input.fingerprint) return yield* stale();
      if (input.note)
        yield* sql`INSERT INTO core_impact_checks(project_id,root_thread_id,target,fingerprint,note,reviewed_at)
        VALUES(${projectId},${rootThreadId},${input.target},${input.fingerprint},${input.note},${updatedAt})
        ON CONFLICT(project_id,root_thread_id,target,fingerprint) DO UPDATE SET note=excluded.note,reviewed_at=excluded.reviewed_at`;
      else
        yield* sql`DELETE FROM core_impact_checks WHERE project_id=${projectId} AND root_thread_id=${rootThreadId} AND target=${input.target} AND fingerprint=${input.fingerprint}`;
    }
    return { updatedAt };
  });
  const impactAction = Effect.fn("CoreImpact.action")(function* (input: CoreImpactAction) {
    return yield* lock.withLock(input.projectId, change(input));
  }, Effect.mapError(insightFailure));
  return { impactQuery, impactAction };
});
