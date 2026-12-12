import {
  CommandId,
  ProjectId,
  CoreProjectError,
  CoreSnapshotContext,
  CORE_SNAPSHOT_FILE_LIMIT,
  type CoreSnapshot,
  type CoreVersionHistory,
  type CoreVersionRecord,
  type CoreVersionsQuery,
  type CoreVersionsAction,
  type ServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import { projectMemoryEntries } from "@t3tools/shared/coreProjectMemory";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as ProjectService from "../project/ProjectService.ts";
import * as Versions from "./CoreVersionsStore.ts";
import * as Files from "./CoreVersionsFiles.ts";

const encodeContext = Schema.encodeEffect(Schema.fromJsonString(CoreSnapshotContext));
const decodeContext = Schema.decodeEffect(Schema.fromJsonString(CoreSnapshotContext));
const ids = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const unavailable = () => new CoreProjectError({ message: "找不到当前项目的快照，请刷新后再试。" });
const invalidTime = () => new CoreProjectError({ message: "请选择有效的历史时间。" });
const pageSize = 25;
type Workspace = Versions.Workspace;
type HistoryQuery = Extract<CoreVersionsQuery, { kind: "history" }>;
type Selection = Pick<HistoryQuery, "at" | "snapshotId">;

export const makeHistory = Effect.gen(function* () {
  const store = yield* Versions.CoreVersionsStore;
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectService.ProjectService;
  const summaries = sql`id,label,created_at AS createdAt,count,size,skipped`;

  const context = Effect.fn("CoreVersionsHistory.context")(function* (
    work: Workspace,
    at: string,
    settings: ServerSettings,
    capturing: boolean,
  ) {
    const threads = yield* sql<{
      id: ThreadId;
      title: string;
      model: string | null;
      provider: string | null;
    }>`
      WITH candidates AS (
        SELECT t.thread_id,t.updated_at,t.payload_json,t.title FROM orchestration_v2_projection_threads t
        WHERE t.project_id=${work.projectId} AND t.deleted_at IS NULL AND t.created_at<=${at}
          AND COALESCE(json_extract(t.payload_json,'$.lineage.sideChat'),0)=0
          AND json_type(t.payload_json,'$.delegatedFrom') IS NOT 'object'
        ORDER BY t.thread_id=${work.rootThreadId} DESC,t.updated_at DESC,t.thread_id LIMIT 121
      ), historical AS MATERIALIZED (
        SELECT t.*,CASE WHEN t.updated_at<=${at} THEN t.payload_json ELSE
          (SELECT e.payload_json FROM orchestration_events e
           WHERE e.aggregate_kind='thread' AND e.application_event_version=2 AND e.stream_id=t.thread_id
             AND e.event_type IN ('thread.created','thread.metadata-updated','thread.model-selection-updated','thread.provider-switched')
             AND e.occurred_at<=${at}
           ORDER BY e.sequence DESC LIMIT 1) END AS data FROM candidates t
      )
      SELECT thread_id AS id,
        substr(COALESCE(json_extract(data,'$.title'),CASE WHEN updated_at<=${at} THEN title END,CASE WHEN thread_id=${work.rootThreadId} THEN '项目主对话' ELSE '项目对话' END),1,180) AS title,
        json_extract(data,'$.modelSelection.model') AS model,
        json_extract(data,'$.modelSelection.instanceId') AS provider
      FROM historical WHERE COALESCE(json_extract(data,'$.projectId'),${work.projectId})=${work.projectId}`;
    const titles = new Map(threads.slice(0, 120).map((t) => [t.id, t.title]));
    const eligible = ids([...titles.keys()]);
    const messages = yield* sql<{
      id: string;
      threadId: ThreadId;
      role: string;
      at: string;
      text: string;
    }>`
      SELECT m.message_id AS id,m.thread_id AS threadId,m.role,m.created_at AS at,substr(json_extract(m.payload_json,'$.text'),1,1600) AS text
      FROM json_each(${eligible}) allowed CROSS JOIN orchestration_v2_projection_messages m ON m.thread_id=allowed.value
      WHERE m.created_at<=${at} AND m.updated_at<=${at} AND m.streaming=0 AND m.role IN ('user','assistant')
        AND json_type(m.payload_json,'$.notification') IS NOT 'object' AND json_type(m.payload_json,'$.delegatedCompletion') IS NOT 'object'
        AND (m.role='assistant' OR coalesce(json_extract(m.payload_json,'$.createdBy'),'user')='user')
        AND json_type(m.payload_json,'$.text')='text' AND length(trim(json_extract(m.payload_json,'$.text')))>0
      ORDER BY m.created_at DESC,m.rowid DESC LIMIT 61`;
    const tasks = yield* sql<{
      id: string;
      threadId: ThreadId | null;
      title: string;
      state: string;
      owner: string;
      at: string;
    }>`
      WITH assignments AS MATERIALIZED (
         SELECT s.subagent_id,s.child_thread_id,s.updated_at,s.started_at,s.status,s.payload_json,
            CASE WHEN s.updated_at>${at} THEN (
              SELECT e.sequence FROM orchestration_events e WHERE e.stream_id=s.thread_id
                AND e.aggregate_kind='thread' AND e.application_event_version=2 AND e.event_type='subagent.updated'
                AND e.occurred_at<=${at} AND json_extract(e.payload_json,'$.id')=s.subagent_id
              ORDER BY e.sequence DESC LIMIT 1) END AS last_event
         FROM json_each(${eligible}) allowed CROSS JOIN orchestration_v2_projection_subagents s ON s.thread_id=allowed.value
         WHERE s.started_at<=${at} AND s.origin='app_owned' AND (s.child_thread_id IS NULL OR s.child_thread_id IN (SELECT value FROM json_each(${eligible})))
           AND NOT (json_extract(s.payload_json,'$.createdBy') IS 'user' AND (json_type(s.payload_json,'$.quote') IS 'object' OR json_type(s.payload_json,'$.followupToAssignmentId') IS 'text'))
         ORDER BY s.started_at DESC,s.rowid DESC LIMIT 81
      ), latest AS (
        SELECT a.subagent_id AS id,a.child_thread_id AS threadId,COALESCE(e.occurred_at,a.updated_at) AS at,
          COALESCE(e.payload_json,a.payload_json) AS data,COALESCE(json_extract(e.payload_json,'$.status'),a.status) AS state
        FROM assignments a LEFT JOIN orchestration_events e ON e.sequence=a.last_event
        WHERE a.updated_at<=${at} OR a.last_event IS NOT NULL
      )
      SELECT id,threadId,state,at,substr(COALESCE(json_extract(data,'$.projectTaskTitle'),json_extract(data,'$.title'),'项目任务'),1,180) AS title,
        substr(COALESCE(json_extract(data,'$.executedModel'),json_extract(data,'$.modelSelection.model'),json_extract(data,'$.model'),json_extract(data,'$.title'),''),1,140) AS owner
      FROM latest ORDER BY at DESC`;
    const checkpoints = yield* sql<CoreSnapshotContext["checkpoints"][number]>`
      SELECT c.checkpoint_id AS id,c.thread_id AS threadId,c.captured_at AS at,
        COALESCE(json_extract(c.payload_json,'$.filesTotal.count'),json_array_length(c.payload_json,'$.files'),0) AS count,
        substr(COALESCE(json_extract(c.payload_json,'$.files[0].path'),''),1,300) AS sample
      FROM json_each(${eligible}) allowed CROSS JOIN orchestration_v2_projection_checkpoints c ON c.thread_id=allowed.value
      WHERE c.captured_at<=${at} AND c.status='ready' AND json_array_length(c.payload_json,'$.files')>0
      ORDER BY c.captured_at DESC LIMIT 21`;
    const coordinator = settings.projectCoordinators[work.projectId]!;
    const decisions = projectMemoryEntries(coordinator, [], {
      now: Date.parse(at),
      includeInactiveDecisions: true,
    }).filter((e) => e.date && e.date <= at && titles.has(e.source));
    return {
      tasks: tasks.slice(0, 80),
      messages: messages
        .slice(0, 60)
        .map((m) => ({ ...m, threadTitle: titles.get(m.threadId) ?? "项目对话" })),
      models: threads
        .slice(0, 120)
        .flatMap((t) =>
          t.model ? [{ model: t.model, provider: t.provider ?? "", threadTitle: t.title }] : [],
        ),
      decisions: decisions
        .slice(0, 80)
        .map((d) => ({ id: d.id, text: d.text, at: d.date, threadId: d.source })),
      checkpoints: checkpoints.slice(0, 20),
      settings: capturing
        ? [
            {
              label: "policy",
              value: coordinator.workerPolicy ?? settings.coreDefaultWorkerPolicy,
            },
            {
              label: "dispatch",
              value: coordinator.dispatchDetail ?? settings.coreDispatchDetail ?? "normal",
            },
            {
              label: "confirmation",
              value: String(coordinator.confirmationSeconds ?? settings.coreConfirmationSeconds),
            },
            { label: "memory", value: String(coordinator.memoryAutoRecall ?? true) },
            { label: "timeline", value: coordinator.timelineMode ?? settings.coreTimelineMode },
          ]
        : [],
      truncated:
        threads.length > 120 ||
        tasks.length > 80 ||
        messages.length > 60 ||
        decisions.length > 80 ||
        checkpoints.length > 20,
    } satisfies CoreSnapshotContext;
  });

  const capture = Effect.fn("CoreVersionsHistory.capture")(function* (
    work: Workspace,
    label: string,
    settings: ServerSettings,
  ) {
    const scan = yield* Versions.fileOperation(() => Files.inventory(work));
    const room = yield* store.budget(work.projectId);
    const previous = new Set(room.hashes);
    const save = Effect.gen(function* () {
      const staged = yield* Effect.forEach(scan.candidates, (candidate) =>
        Effect.gen(function* () {
          const item = yield* store.stage(work, room, candidate.path, {
            source: "snapshot",
            author: "你",
            reason: label,
          });
          if (candidate.stamp !== item.stamp)
            return yield* new CoreProjectError({
              message: "保存时项目文件有变化，请稍后重新创建快照。",
            });
          return item;
        }),
      );
      const finalScan = yield* Versions.fileOperation(() => Files.inventory(work));
      if (
        finalScan.candidates.length !== staged.length ||
        finalScan.candidates.some(
          (candidate, i) =>
            candidate.path !== staged[i]?.path || candidate.stamp !== staged[i]?.stamp,
        )
      )
        return yield* new CoreProjectError({ message: "项目在创建快照时被修改，请重新保存。" });
      const now = DateTime.formatIso(yield* DateTime.now);
      const snapshot: CoreSnapshot = {
        id: Files.versionId(),
        label,
        createdAt: now,
        count: staged.length,
        size: scan.bytes,
        skipped: scan.skipped,
      };
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const state = yield* context(work, now, settings, true);
          const data = yield* encodeContext(state);
          yield* sql`INSERT INTO core_snapshots(id,project_id,root_thread_id,label,created_at,count,size,skipped,context_json)
          VALUES (${snapshot.id},${work.projectId},${work.rootThreadId},${label},${now},${snapshot.count},${scan.bytes},${snapshot.skipped},${data})`;
          for (const file of staged) {
            const record = yield* store.record(work, file, now);
            yield* sql`INSERT INTO core_snapshot_files(snapshot_id,version_id) VALUES (${snapshot.id},${record.id})`;
          }
        }),
      );
      return snapshot;
    });
    return yield* save.pipe(
      Effect.onError(() =>
        store
          .release(
            work,
            [...room.hashes].filter((h) => !previous.has(h)),
          )
          .pipe(Effect.ignore),
      ),
    );
  }, Effect.mapError(Versions.versionFailure));

  const readPoint = Effect.fn("CoreVersionsHistory.readPoint")(function* (
    work: Workspace,
    selection: Selection,
    settings: ServerSettings,
  ) {
    if (!!selection.at === !!selection.snapshotId) return yield* invalidTime();
    if (selection.snapshotId) {
      const [row] = yield* sql<
        CoreSnapshot & { context: string }
      >`SELECT ${summaries},context_json AS context FROM core_snapshots WHERE id=${selection.snapshotId} AND project_id=${work.projectId}`;
      if (!row) return yield* unavailable();
      const { context: data, ...snapshot } = row;
      const stored = yield* decodeContext(data);
      const files =
        yield* sql<CoreVersionRecord>`SELECT ${store.fields} FROM core_snapshot_files f JOIN core_versions v ON v.id=f.version_id AND v.project_id=${work.projectId}
        WHERE f.snapshot_id=${snapshot.id} ORDER BY v.path`;
      if (files.length !== snapshot.count)
        return yield* new CoreProjectError({ message: "快照文件记录不完整，已中止读取。" });
      return { ...stored, snapshot, at: snapshot.createdAt, files } satisfies CoreVersionHistory;
    }
    const moment = Date.parse(selection.at!);
    if (!Number.isFinite(moment) || moment > (yield* Clock.currentTimeMillis))
      return yield* invalidTime();
    const at = DateTime.formatIso(DateTime.makeUnsafe(moment));
    const data = yield* context(work, at, settings, false);
    const files = yield* sql<CoreVersionRecord>`SELECT ${store.fields} FROM core_versions v JOIN (
      SELECT path,max(number) AS number FROM core_versions WHERE project_id=${work.projectId} AND created_at<=${at} GROUP BY path
    ) latest ON latest.path=v.path AND v.number=latest.number
      WHERE v.project_id=${work.projectId} ORDER BY v.created_at DESC,v.path LIMIT ${CORE_SNAPSHOT_FILE_LIMIT + 1}`;
    return {
      ...data,
      snapshot: null,
      at,
      files: files.slice(0, CORE_SNAPSHOT_FILE_LIMIT),
      truncated: data.truncated || files.length > CORE_SNAPSHOT_FILE_LIMIT,
    } satisfies CoreVersionHistory;
  }, Effect.mapError(Versions.versionFailure));

  const history = Effect.fn("CoreVersionsHistory.history")(function* (
    work: Workspace,
    input: HistoryQuery,
    settings: ServerSettings,
  ) {
    const offset = input.offset ?? 0;
    const rows =
      yield* sql<CoreSnapshot>`SELECT ${summaries} FROM core_snapshots WHERE project_id=${work.projectId} ORDER BY created_at DESC,rowid DESC LIMIT ${pageSize + 1} OFFSET ${offset}`;
    const selection =
      input.snapshotId || input.at ? input : rows[0] ? { snapshotId: rows[0].id } : undefined;
    const detail = selection ? yield* readPoint(work, selection, settings) : null;
    return {
      kind: "history" as const,
      snapshots: rows.slice(0, pageSize),
      nextOffset: rows.length > pageSize ? offset + pageSize : null,
      detail,
      ...(yield* store.usage(work.projectId)),
    };
  }, Effect.mapError(Versions.versionFailure));

  const remove = Effect.fn("CoreVersionsHistory.remove")(function* (
    work: Workspace,
    input: Extract<CoreVersionsAction, { kind: "removeSnapshot" }>,
  ) {
    const released = yield* sql.withTransaction(
      Effect.gen(function* () {
        const [row] = yield* sql<{
          id: string;
        }>`SELECT id FROM core_snapshots WHERE id=${input.snapshotId} AND project_id=${work.projectId}`;
        if (!row) return yield* unavailable();
        const references = yield* sql<{
          id: string;
          hash: string;
        }>`SELECT v.id,v.hash FROM core_versions v JOIN core_snapshot_files f ON f.version_id=v.id
       WHERE v.project_id=${work.projectId} AND f.snapshot_id=${input.snapshotId} AND v.source='snapshot'
        AND NOT EXISTS(SELECT 1 FROM core_snapshot_files x WHERE x.version_id=v.id AND x.snapshot_id!=${input.snapshotId})`;
        yield* sql`DELETE FROM core_snapshot_files WHERE snapshot_id=${input.snapshotId}`;
        yield* sql`DELETE FROM core_snapshots WHERE project_id=${work.projectId} AND id=${input.snapshotId}`;
        if (!input.pruneFiles) return [];
        yield* sql`DELETE FROM core_versions WHERE project_id=${work.projectId} AND id IN (SELECT value FROM json_each(${ids(references.map((r) => r.id))}))`;
        return references;
      }),
    );
    yield* store.release(
      work,
      released.map((r) => r.hash),
    );
    return {
      message: released.length
        ? `已移除快照及 ${released.length} 条独有文件记录，项目文件未改动。`
        : "已移除快照，保留独立版本和项目文件。",
    };
  }, Effect.mapError(Versions.versionFailure));

  const explore = Effect.fn("CoreVersionsHistory.explore")(function* (
    work: Workspace,
    input: Selection,
    settings: ServerSettings,
    projectTitle: string,
  ) {
    const server = store.required();
    if (!server) return yield* unavailable();
    const point = yield* readPoint(work, input, settings);
    if (!point.files.length)
      return yield* new CoreProjectError({ message: "这个时间还没有保存过文件。" });
    const directory = yield* Versions.fileOperation(() =>
      Files.exploreFolder(work, server.baseDir),
    );
    const exportFiles = Effect.forEach(
      point.files,
      (v) =>
        Effect.gen(function* () {
          const saved = yield* Versions.fileOperation(() => Files.readBlob(work, v.hash));
          yield* Versions.fileOperation(() => Files.exportFile(directory, v.path, saved.bytes));
        }),
      { discard: true },
    );
    yield* exportFiles.pipe(
      Effect.onError(() =>
        Versions.fileOperation(() =>
          Files.removeEmptyOrIncompleteExport(directory, server.baseDir),
        ).pipe(Effect.ignore),
      ),
    );
    const id = ProjectId.make(Files.versionId());
    const project = yield* projects
      .create({
        commandId: CommandId.make("history-project:" + id),
        projectId: id,
        workspaceRoot: directory,
        title: `${projectTitle.slice(0, 60)} · ${point.snapshot?.label.slice(0, 50) ?? point.at.slice(0, 10)} · 副本`,
      })
      .pipe(Effect.option);
    return {
      directory,
      ...(project._tag === "Some" ? { createdProjectId: project.value.id } : {}),
      message:
        project._tag === "Some"
          ? "已创建独立副本，原项目未改动。"
          : "已导出文件，请通过新建项目打开副本目录。",
    };
  }, Effect.mapError(Versions.versionFailure));

  return { history, capture, remove, explore };
});
