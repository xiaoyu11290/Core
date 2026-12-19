import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CORE_VERSION_PAGE_BYTES,
  NodeId,
  MessageId,
  type OrchestrationV2DomainEvent,
  CoreVersionsView,
  ProjectId,
  ThreadId,
  type Project,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";
import { ServerConfig } from "../config.ts";
import { layerMemory } from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Settings from "../serverSettings.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { makeCoreVersions } from "./CoreVersions.ts";
import * as Store from "./CoreVersionsStore.ts";
import * as Files from "./CoreVersionsFiles.ts";
import * as Reviews from "./CoreReviewFiles.ts";

const projectId = ProjectId.make("a");
const rootThreadId = ThreadId.make("root:a");
const target = { projectId, rootThreadId };
const other = { projectId: ProjectId.make("b"), rootThreadId: ThreadId.make("root:b") };
const at = "2026-10-08T10:00:00.000Z";
const isVersionView = Schema.is(CoreVersionsView);
const service = Reviews.layer.pipe(
  Layer.provideMerge(Store.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      layerMemory,
      ServerConfig.layerTest("/test", { prefix: "core-versions-" }),
      Settings.layerTest({
        projectCoordinators: {
          [projectId]: {
            enabled: true,
            rootThreadId,
            decisions: { [at + "-one"]: { sourceThreadId: rootThreadId, text: "Use one unit" } },
          },
          [other.projectId]: { enabled: true, rootThreadId: other.rootThreadId },
        },
      }),
      Layer.mock(ProjectService.ProjectService)({
        create: (input) => Effect.succeed({ id: input.projectId } as Project),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        streamDomainEvents: Stream.fromIterable([
          {
            type: "message.updated",
            payload: {
              id: MessageId.make("draft"),
              threadId: rootThreadId,
              role: "assistant",
              streaming: true,
              text: "已完成 [Draft](draft.md)",
            },
          },
          {
            type: "message.updated",
            payload: {
              id: MessageId.make("ask"),
              threadId: rootThreadId,
              role: "user",
              streaming: false,
              text: "已生成 [Question](prompt.md)",
            },
          },
          {
            type: "message.updated",
            payload: {
              id: MessageId.make("deliver"),
              threadId: rootThreadId,
              role: "assistant",
              streaming: false,
              text: "已交付 [一页](page.html)",
            },
          },
          {
            type: "subagent.updated",
            payload: {
              id: NodeId.make("task"),
              threadId: rootThreadId,
              childThreadId: ThreadId.make("worker"),
              origin: "app_owned",
              status: "completed",
              title: "写作",
              result: "已导出 [论文](paper.md)",
            },
          },
        ] as OrchestrationV2DomainEvent[]),
      }),
    ),
  ),
  Layer.provideMerge(NodeServices.layer),
);
const setup = Effect.fn("CoreVersionsTest.setup")(function* () {
  yield* TestClock.setTime(Date.parse(at));
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const server = yield* ServerConfig;
  const temp = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const root = path.join(temp, "a");
  for (const scoped of [target, other]) {
    const directory = path.join(temp, scoped.projectId);
    yield* fs.makeDirectory(directory);
    yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES(${scoped.projectId},'test',${directory},'[]',${at},${at})`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES (${scoped.rootThreadId},${scoped.projectId},'main','codex','full-access','default',${at},${at},'{"modelSelection":{"instanceId":"codex","model":"fixture"}}')`;
  }
  const api = yield* makeCoreVersions;
  const file = (name: string) => path.join(root, name);
  return { ...api, fs, path, sql, root, temp, server, file };
});

it.effect(
  "deduplicates bytes, keeps an automatic recovery point, rejects concurrent replacement and verifies every read",
  () =>
    Effect.gen(function* () {
      const {
        fs,
        file,
        versionsAction: act,
        versionsQuery: get,
        server,
        root,
        path,
      } = yield* setup();
      const name = "发布说明.md";
      const capture = { ...target, path: name, kind: "capture" as const };
      yield* fs.writeFileString(file(name), "a");
      const initial = (yield* act(capture)).version!;
      assert.equal((yield* act(capture)).version?.id, initial.id);
      assert.equal(initial.number, 1);
      yield* fs.writeFileString(file(name), "b");
      const list = yield* get({ ...target, kind: "list", path: name });
      if (list.kind !== "list") throw Error();
      assert.equal(list.files[0]?.state, "changed");
      const hash = list.files[0]!.currentHash!;
      yield* fs.writeFileString(file(name), "c");
      assert.isTrue(
        yield* Effect.isFailure(
          act({ ...target, kind: "restore", versionId: initial.id, expectedHash: hash }),
        ),
      );
      assert.equal(yield* fs.readFileString(file(name)), "c");
      const reloaded = yield* makeCoreVersions;
      const restored = yield* reloaded.versionsAction({
        ...target,
        kind: "restore",
        versionId: initial.id,
        expectedHash: Files.digest("c"),
      });
      assert.equal(restored.version?.number, 3);
      assert.equal(yield* fs.readFileString(file(name)), "a");
      const page = yield* get({ ...target, kind: "list", path: name });
      if (page.kind !== "list") throw Error();
      assert.deepEqual(
        page.versions.map((v) => v.source),
        ["restore", "backup", "manual"],
      );
      assert.equal(page.usedBytes, 2);
      const historical = yield* get({ ...target, kind: "read", versionId: page.versions[1]!.id });
      if (historical.kind !== "read") throw Error();
      assert.equal(Buffer.from(historical.contentBase64, "base64").toString(), "c");
      yield* fs.writeFileString(file("发布说明-v1-副本.md"), "untouched");
      const copy = yield* act({ ...target, kind: "fork", versionId: initial.id });
      assert.equal(copy.copyPath, "发布说明-v1-副本-2.md");
      assert.equal(yield* fs.readFileString(file("发布说明-v1-副本.md")), "untouched");
      assert.equal(yield* fs.readFileString(file(copy.copyPath!)), "a");
      const merged = yield* act({
        ...target,
        kind: "merge",
        versionId: initial.id,
        expectedHash: initial.hash,
        contentsBase64: Buffer.from("d").toString("base64"),
      });
      assert.equal(merged.version?.number, 4);
      assert.equal(yield* fs.readFileString(file(name)), "d");
      assert.isTrue(
        yield* Effect.isFailure(get({ ...other, kind: "read", versionId: initial.id })),
      );
      assert.isTrue(
        yield* Effect.isFailure(act({ ...other, kind: "remove", versionId: initial.id })),
      );
      assert.isTrue(
        yield* Effect.isFailure(get({ ...target, rootThreadId: other.rootThreadId, kind: "list" })),
      );
      yield* fs.remove(file(name));
      yield* act({ ...target, kind: "restore", versionId: initial.id, expectedHash: null });
      assert.equal(yield* fs.readFileString(file(name)), "a");
      yield* fs.writeFileString(
        path.join(server.stateDir, "core-versions", Files.digest(projectId), initial.hash),
        "f",
      );
      assert.isTrue(
        yield* Effect.isFailure(get({ ...target, kind: "read", versionId: initial.id })),
      );
      assert.isTrue(
        yield* Effect.isFailure(
          act({ ...target, kind: "restore", versionId: initial.id, expectedHash: initial.hash }),
        ),
      );
      assert.equal(yield* fs.readFileString(file(name)), "a");
      for (const targetPath of [
        "../b/private.csv",
        "/etc/hosts",
        ".git/config",
        "../userdata/statev2.sqlite",
      ])
        assert.isTrue(yield* Effect.isFailure(act({ ...capture, path: targetPath })));
      yield* fs.symlink(file(name), file("alias.md"));
      assert.isTrue(yield* Effect.isFailure(act({ ...capture, path: "alias.md" })));
      const store = yield* Store.CoreVersionsStore;
      yield* store.protectEdit(root, name, fs.writeFileString(file(name), "e"));
      const edits = yield* get({ ...target, kind: "list", path: name });
      if (edits.kind !== "list") throw Error();
      assert.equal(edits.versions[0]?.source, "edit");
    }).pipe(Effect.provide(service)),
);

it.effect(
  "locates an older version on the correct page and never follows an anchor into a different file",
  () =>
    Effect.gen(function* () {
      const { versionsQuery: get, sql } = yield* setup();
      yield* sql`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<43)
   INSERT INTO core_versions(id,project_id,root_thread_id,path,number,hash,size,stamp,created_at,reason,author,source)
   SELECT 'v'||x,${projectId},${rootThreadId},'report.md',x,${Files.digest("file")},4,'',${at},'test','test','manual' FROM n`;
      const found = yield* get({ ...target, kind: "list", versionId: "v2" });
      if (found.kind !== "list") throw Error();
      assert.equal(found.offset, 40);
      assert.equal(found.files[0]?.latest.id, "v43");
      assert.deepEqual(
        found.versions.map((v) => v.id),
        ["v3", "v2", "v1"],
      );
      assert.isTrue(
        yield* Effect.isFailure(
          get({ ...target, kind: "list", path: "another.md", versionId: "v2" }),
        ),
      );
    }).pipe(Effect.provide(service)),
);

it.effect(
  "pins acknowledged bytes, pages binary data and refuses recombining two live versions",
  () =>
    Effect.gen(function* () {
      const { fs, file, sql, root, path, server, versionsQuery: get } = yield* setup();
      const reviews = yield* Reviews.CoreReviewFiles;
      const owner = ThreadId.make("worker");
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES (${owner},${projectId},'worker','codex','auto','default',${at},${at},'{}')`;
      const bytes = Buffer.alloc(CORE_VERSION_PAGE_BYTES + 17, 123);
      yield* fs.writeFile(file("chart.png"), bytes);
      const report = { id: "r/one", source: owner, text: "[图表](chart.png)" };
      const read = yield* reviews.inspect(projectId, rootThreadId, report);
      yield* reviews.inspect(projectId, rootThreadId, report, {
        revision: read.currentRevision,
        outcome: "accepted",
        note: "图表已校对",
      });
      const saved = yield* get({ ...target, kind: "list" });
      if (saved.kind !== "list") throw Error();
      assert.equal(saved.files[0]?.latest.reason, "图表已校对");
      const store = yield* Store.CoreVersionsStore;
      const hash = saved.files[0]!.latest.hash;
      const recheck = store.captureGroup(
        projectId,
        rootThreadId,
        root,
        [{ path: "chart.png", sha256: hash }],
        { source: "review", reason: "复核", author: "lead" },
      );
      {
        using allocations = vi.spyOn(Buffer, "alloc");
        yield* recheck;
        assert.isFalse(allocations.mock.calls.some(([size]) => size >= bytes.length));
      }
      const blob = path.join(server.stateDir, "core-versions", Files.digest(projectId), hash);
      yield* fs.writeFileString(blob, "damaged");
      yield* recheck;
      assert.equal(Files.digest(Buffer.from(yield* fs.readFile(blob))), hash);
      const query = { ...target, kind: "read" as const, path: "chart.png" };
      const first = yield* get(query);
      if (first.kind !== "read") throw Error();
      assert.equal(first.nextOffset, CORE_VERSION_PAGE_BYTES);
      const verified = yield* get({
        ...query,
        offset: first.nextOffset!,
        expectedHash: first.hash,
      });
      if (verified.kind !== "read") throw Error();
      assert.deepEqual(
        Buffer.from(verified.contentBase64, "base64"),
        bytes.subarray(CORE_VERSION_PAGE_BYTES),
      );
      yield* fs.writeFile(file("chart.png"), Buffer.alloc(bytes.length, 1));
      assert.isTrue(yield* Effect.isFailure(recheck));
      assert.isTrue(
        yield* Effect.isFailure(
          get({ ...query, offset: first.nextOffset!, expectedHash: first.hash }),
        ),
      );
      const tail = yield* get({
        ...target,
        kind: "read",
        versionId: saved.files[0]!.latest.id,
        offset: first.nextOffset!,
        expectedHash: first.hash,
      });
      if (tail.kind !== "read") throw Error();
      assert.equal(tail.nextOffset, null);
      assert.deepEqual(
        Buffer.from(tail.contentBase64, "base64"),
        bytes.subarray(CORE_VERSION_PAGE_BYTES),
      );
    }).pipe(Effect.provide(service)),
);

it.effect(
  "replays only pre-cutoff records and exports an isolated snapshot without live files or secrets",
  () =>
    Effect.gen(function* () {
      const { fs, file, path, root, sql, versionsAction: act, versionsQuery: get } = yield* setup();
      yield* fs.writeFileString(file("plan.md"), "first");
      yield* fs.makeDirectory(file("docs"));
      yield* fs.writeFileString(file("docs/data.csv"), "days,5");
      yield* fs.writeFileString(file(".env"), "fixture");
      yield* fs.symlink(file("plan.md"), file("alias.md"));
      for (const scope of [target, other])
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
      VALUES (${scope.projectId},${scope.rootThreadId},'user',0,${at},${at},${scope.projectId === projectId ? '{"text":"a","createdBy":"user"}' : '{"text":"b","createdBy":"user"}'})`;
      const then = "2026-10-08T10:05:00.000Z";
      yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,parent_node_id,provider,origin,status,started_at,updated_at,payload_json)
      VALUES('job',${rootThreadId},'n','codex','app_owned','completed',${at},${then},'{"title":"future rename"}')`;
      yield* sql`INSERT INTO orchestration_events(event_id,aggregate_kind,stream_id,stream_version,event_type,occurred_at,actor_kind,payload_json,metadata_json,application_event_version)
      VALUES('e','thread',${rootThreadId},1,'subagent.updated',${at},'server','{"id":"job","title":"稿件","status":"running"}','{}',2)`;
      const old = yield* get({ ...target, kind: "history", at });
      if (old.kind !== "history") throw Error();
      assert.isEmpty(old.detail!.files);
      assert.equal(old.detail?.tasks[0]?.state, "running");
      assert.equal(old.detail?.tasks[0]?.title, "稿件");
      yield* TestClock.setTime(Date.parse(then));
      const point = (yield* act({ ...target, kind: "snapshot", label: "准备发布" })).snapshot!;
      assert.equal(point.count, 2);
      assert.equal(point.skipped, 2);
      yield* fs.writeFileString(file("plan.md"), "latest");
      yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json='{"text":"later"}' WHERE thread_id=${rootThreadId}`;
      const history = yield* get({ ...target, kind: "history", snapshotId: point.id });
      assert.isTrue(isVersionView(history));
      if (history.kind !== "history") throw Error();
      const detail = history.detail!;
      assert.deepEqual(
        detail.messages.map((m) => m.text),
        ["a"],
      );
      assert.equal(detail.models[0]?.model, "fixture");
      assert.equal(detail.decisions[0]?.text, "Use one unit");
      assert.equal(detail.tasks[0]?.state, "completed");
      assert.isTrue(
        yield* Effect.isFailure(act({ ...other, kind: "explore", snapshotId: point.id })),
      );
      assert.isTrue(
        yield* Effect.isFailure(act({ ...target, kind: "remove", versionId: detail.files[0]!.id })),
      );
      const copy = yield* act({ ...target, kind: "explore", snapshotId: point.id });
      assert.isDefined(copy.createdProjectId);
      assert.isFalse(copy.directory!.startsWith(root));
      assert.equal(yield* fs.readFileString(path.join(copy.directory!, "plan.md")), "first");
      assert.isFalse(yield* fs.exists(path.join(copy.directory!, ".env")));
      assert.equal(yield* fs.readFileString(file("plan.md")), "latest");
      yield* act({ ...target, kind: "removeSnapshot", snapshotId: point.id, pruneFiles: true });
      const after = yield* get({ ...target, kind: "list" });
      if (after.kind !== "list") throw Error();
      assert.equal(after.usedBytes, 0);
      assert.equal(yield* fs.readFileString(file("plan.md")), "latest");
    }).pipe(Effect.provide(service)),
);

it.effect(
  "archives completed handoffs only, once per version, and refuses an archived project's records",
  () =>
    Effect.gen(function* () {
      const { fs, file, sql, versionsQuery: get, watchVersionDeliveries } = yield* setup();
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES ('worker',${projectId},'worker','codex','auto','default',${at},${at},'{}')`;
      for (const name of ["draft.md", "prompt.md", "page.html", "paper.md"])
        yield* fs.writeFileString(file(name), "内容");
      yield* watchVersionDeliveries();
      yield* fs.writeFileString(file("paper.md"), "after review");
      yield* watchVersionDeliveries();
      const list = yield* get({ ...target, kind: "list" });
      if (list.kind !== "list") throw Error();
      assert.sameMembers(
        list.files.map((f) => f.path),
        ["page.html", "paper.md"],
      );
      assert.equal(list.usedBytes, Buffer.byteLength("内容"));
      assert.isTrue(list.files.every((f) => f.count === 1));
      yield* sql`UPDATE projection_projects SET archived_at=${at} WHERE project_id=${projectId}`;
      assert.isTrue(yield* Effect.isFailure(get({ ...target, kind: "list" })));
    }).pipe(Effect.provide(service)),
);

it.effect(
  "keeps recorded file bytes accessible offline but never writes into a missing or redirected project",
  () =>
    Effect.gen(function* () {
      const {
        fs,
        file,
        root,
        temp,
        path,
        versionsAction: act,
        versionsQuery: get,
      } = yield* setup();
      yield* fs.writeFileString(file("plan.md"), "release");
      const point = (yield* act({ ...target, kind: "snapshot", label: "stable" })).snapshot!;
      yield* fs.rename(root, path.join(temp, "old-root"));
      const list = yield* get({ ...target, kind: "list" });
      if (list.kind !== "list") throw Error();
      assert.equal(list.files[0]?.state, "unavailable");
      const versionId = list.files[0]!.latest.id;
      const page = yield* get({ ...target, kind: "read", versionId });
      if (page.kind !== "read") throw Error();
      assert.equal(Buffer.from(page.contentBase64, "base64").toString(), "release");
      assert.isTrue(
        yield* Effect.isFailure(act({ ...target, kind: "restore", versionId, expectedHash: null })),
      );
      assert.isTrue(
        yield* Effect.isFailure(act({ ...target, kind: "snapshot", label: "no files" })),
      );
      const copy = yield* act({ ...target, kind: "explore", snapshotId: point.id });
      assert.equal(yield* fs.readFileString(path.join(copy.directory!, "plan.md")), "release");
      assert.isFalse(yield* fs.exists(root));
      const second = path.join(temp, "b");
      yield* fs.symlink(second, root);
      assert.isTrue(yield* Effect.isFailure(act({ ...target, kind: "fork", versionId })));
      assert.isEmpty(yield* fs.readDirectory(second));
    }).pipe(Effect.provide(service)),
);

it.effect(
  "does not orphan bytes on an interrupted group and keeps files shared by other snapshots pinned",
  () =>
    Effect.gen(function* () {
      const {
        versionsAction: act,
        versionsQuery: get,
        file,
        root,
        fs,
        path,
        server,
      } = yield* setup();
      const store = yield* Store.CoreVersionsStore;
      yield* fs.writeFileString(file("first.md"), "first");
      assert.isTrue(
        yield* Effect.isFailure(
          store.captureGroup(
            projectId,
            rootThreadId,
            root,
            [{ path: "first.md" }, { path: "missing.md" }],
            { reason: "review", author: "lead", source: "review" },
          ),
        ),
      );
      const vault = path.join(server.stateDir, "core-versions", Files.digest(projectId));
      assert.isFalse(yield* fs.exists(path.join(vault, Files.digest("first"))));
      const one = (yield* act({ ...target, kind: "snapshot", label: "one" })).snapshot!;
      const two = (yield* act({ ...target, kind: "snapshot", label: "two" })).snapshot!;
      yield* act({ ...target, kind: "removeSnapshot", snapshotId: one.id, pruneFiles: true });
      const current = yield* get({ ...target, kind: "history", snapshotId: two.id });
      if (current.kind !== "history") throw Error();
      assert.equal(current.detail?.files[0]?.snapshotCount, 1);
      assert.equal(current.usedBytes, 5);
      yield* act({ ...target, kind: "removeSnapshot", snapshotId: two.id });
      const list = yield* get({ ...target, kind: "list" });
      if (list.kind !== "list") throw Error();
      assert.equal(list.files[0]?.latest.snapshotCount, 0);
      assert.equal(list.usedBytes, 5);
    }).pipe(Effect.provide(service)),
);

it.effect(
  "separates nested project registrations, alternate checkouts and redirected root aliases",
  () =>
    Effect.gen(function* () {
      const {
        versionsAction: act,
        versionsQuery: get,
        file,
        root,
        temp,
        path,
        fs,
        sql,
      } = yield* setup();
      const nested = file("other");
      yield* fs.makeDirectory(nested);
      yield* fs.writeFileString(file("own.md"), "ours");
      yield* fs.writeFileString(file("other/private.md"), "separate");
      yield* sql`UPDATE projection_projects SET workspace_root=${nested} WHERE project_id=${other.projectId}`;
      assert.isTrue(
        yield* Effect.isFailure(act({ ...target, kind: "capture", path: "other/private.md" })),
      );
      assert.equal((yield* act({ ...target, kind: "snapshot", label: "one" })).snapshot?.count, 1);
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_set(payload_json,'$.worktreePath',${nested}) WHERE thread_id=${rootThreadId}`;
      assert.isTrue(yield* Effect.isFailure(get({ ...target, kind: "list" })));
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json='{}' WHERE thread_id=${rootThreadId}`;
      yield* fs.symlink(root, path.join(temp, "alias"));
      yield* sql`UPDATE projection_projects SET workspace_root=${path.join(temp, "alias", "other")} WHERE project_id=${projectId}`;
      assert.isTrue(
        yield* Effect.isFailure(act({ ...target, kind: "capture", path: "private.md" })),
      );
    }).pipe(Effect.provide(service)),
);
