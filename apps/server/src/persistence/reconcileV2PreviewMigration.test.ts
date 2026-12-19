import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationManifest, runMigrations } from "./Migrations.ts";
import PullRequestFilesViewed from "./Migrations/053_PullRequestFilesViewed.ts";
import RemoveRedundantProjectionIndexes from "./Migrations/056_RemoveRedundantProjectionIndexes.ts";
import OrchestrationV2 from "./Migrations/055_OrchestrationV2.ts";

// Preview 53 already created V2: reconciliation moves its ledger row to 55 without replaying it.
const expectedPreviewUpgrade: Array<readonly [number, string]> = [
  [53, "PullRequestFilesViewed"],
  [54, "ProjectionThreadsAutoSettleDisabledAt"],
  [56, "RemoveRedundantProjectionIndexes"],
  [57, "ScheduledTaskWebhooks"],
  [58, "WebhookRelayDeliveries"],
  [59, "McpAppModelContext"],
  [60, "ThreadSnapshotWindowIndexes"],
  [61, "PullRequestReviewGuides"],
  [62, "ThreadFailureLookupIndex"],
  [63, "DropUnusedV1Projections"],
  [64, "CanonicalizeThreadPullRequestLinks"],
  [65, "CodexUsageNativeTurnIndex"],
  [66, "RepairClientSettlementTimestamps"],
  [67, "WebhookDedupe"],
  [68, "ShellStopRequestIndex"],
  [69, "ThreadMessageSearch"],
  [70, "PeerLinks"],
  [71, "PeerLinkFence"],
  [72, "WaitingLinkRequestIndex"],
  [73, "ActiveTurnItemIndexes"],
  [74, "ExcludeAttachmentPlaceholdersFromSearch"],
  [75, "SubagentDeliveryState"],
  [76, "ProjectionProjectsPinArchive"],
  [77, "RepairBooleanSettledOverride"],
  [78, "DropOrchestrationEventCorrelationIndex"],
  [79, "DelegatedRecoveryIndexes"],
  [80, "ScheduledTaskThreadMode"],
  [81, "ProjectionMessageSearchText"],
  [82, "TurnItemConversationIndex"],
  [83, "CommandReadIndexes"],
  [84, "LastExecutedRunIndex"],
  [85, "TurnItemCounts"],
  [86, "QueuedTurnInputIndex"],
  [87, "ProjectionProjectsCustomTitle"],
  [88, "TurnItemTypeStatusIndex"],
  [89, "ShellThreadReadIndexes"],
  [90, "AuthConnectDevices"],
  [91, "AuthConnectDeniedRequests"],
  [92, "QueuedTurnInputIndexJsonValid"],
  [93, "ProviderTurnAttemptIndex"],
  [94, "TurnItemMessageOrdinalIndex"],
  [95, "TurnItemInlineWorkOutput"],
  [96, "RepairStaleTitleRegeneration"],
  [97, "CoreDispatch"],
  [98, "ProjectAdditionalFolders"],
  [99, "CoreTaskRoutingIndexes"],
  [100, "CoreTaskProgress"],
  [101, "ShellContextUsageIndex"],
  [102, "ProviderAccounts"],
  [103, "ProviderAccountFailoverEvents"],
  [104, "ProviderAccountCleanup"],
  [105, "ProjectReportRevision"],
  [106, "CoreDispatchBatch"],
  [107, "CoreReviewFiles"],
  [108, "CoreVersions"],
  [109, "CoreWorkflows"],
  [110, "CoreCoordination"],
  [111, "CoreInsights"],
  [112, "CoreTaskTimeline"],
  [113, "CoreTaskTimelineIndexes"],
  [114, "CoreTaskReadableTree"],
  [115, "CoreTaskEmptyShellCleanup"],
];

const seedPreview = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* runMigrations({ toMigrationInclusive: 52 });
  yield* Migrator.make({})({
    loader: Migrator.fromRecord({ "53_OrchestrationV2": OrchestrationV2 }),
  });
  yield* sql`
    INSERT INTO orchestration_v2_legacy_imports
      (thread_id, source_updated_at, shell_imported_at, transcript_imported_at, imported_message_count)
    VALUES ('preview-thread', '2026-09-15', '2026-09-15', '2026-09-16', 42)
  `;
  yield* sql`
    UPDATE effect_sql_migrations SET created_at = '2026-09-15 00:00:00' WHERE migration_id = 53
  `;
});

describe("V2 preview upgrade", () => {
  it.effect("upgrades a published preview without replaying V2 or losing import progress", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seedPreview;
      yield* sql`
        INSERT INTO orchestration_v2_projection_subagents
          (subagent_id, thread_id, parent_node_id, provider, origin, status, updated_at, payload_json)
        VALUES
          ('active', 'preview-thread', 'parent', 'codex', 'app_owned', 'running', '2026-09-16', '{"progress":"  Active progress  "}'),
          ('finished', 'preview-thread', 'parent', 'codex', 'app_owned', 'completed', '2026-09-15', '{"progress":"Finished progress"}')
      `;
      const imports = yield* sql`SELECT * FROM orchestration_v2_legacy_imports`;
      assert.deepStrictEqual(yield* runMigrations(), expectedPreviewUpgrade);
      assert.deepStrictEqual(yield* runMigrations(), []);
      assert.deepStrictEqual(yield* sql`SELECT * FROM orchestration_v2_legacy_imports`, imports);
      // Opening the database must not materialize tasks for the preview's existing assignments.
      assert.deepStrictEqual(yield* sql`SELECT * FROM core_task_backfills`, []);
      assert.deepStrictEqual(yield* sql`SELECT * FROM core_project_tasks`, []);
      assert.deepStrictEqual(yield* sql`SELECT * FROM core_task_timeline_nodes`, []);
      // Migration 100 backfills only active progress; reopening must not append it a second time.
      assert.deepStrictEqual(yield* sql`SELECT subagent_id, at, detail FROM core_task_progress`, [
        { subagent_id: "active", at: "2026-09-16", detail: "Active progress" },
      ]);
      assert.deepStrictEqual(
        yield* sql`SELECT subagent_id, status FROM orchestration_v2_projection_subagents ORDER BY subagent_id`,
        [
          { subagent_id: "active", status: "running" },
          { subagent_id: "finished", status: "completed" },
        ],
      );
      const history = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
      `;
      assert.deepStrictEqual(
        history.map((row) => [row.migration_id, row.name] as const),
        migrationManifest,
      );
      assert.deepStrictEqual(
        yield* sql`SELECT created_at FROM effect_sql_migrations WHERE migration_id = 55`,
        [{ created_at: "2026-09-15 00:00:00" }],
      );
      yield* sql`
        INSERT INTO pull_request_files_viewed
          (provider, host, repository, number, viewer, path, revision, viewed_at)
        VALUES ('github', 'github.com', 'owner/repo', 1, 'viewer', 'file.ts', 'revision', '2026-09-17')
      `;
      assert.strictEqual((yield* sql`SELECT * FROM pull_request_files_viewed`).length, 1);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect(
    "repairs projected receipts in 113 without resetting cards, revisions or manual nodes",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 113 });
        yield* sql`INSERT INTO core_project_tasks(card_id,project_id,root_thread_id,seq_num,title,current_revision,created_at,updated_at) VALUES('c','p','root',1,'Edited title',2,'1','9')`;
        yield* sql`INSERT INTO core_task_backfills VALUES('root','1')`;
        yield* sql`INSERT INTO core_task_revisions VALUES('c',1,'Saved summary','7')`;
        yield* sql`INSERT INTO core_task_timeline_nodes(node_id,root_thread_id,card_id,seq,kind,parent_node_id,title,preview_text,created_at,updated_at) VALUES
        ('delivery/a','root','c',1,'child_delivery',null,'Edited title','**核对初赛时间。**','1','1'),
        ('origin/c/wake','root','c',2,'user_request','delivery/a','Edited title','Delegated task node:delegated-task:command%3Amcp sourceThreadId=thread:delegated-1','2','2'),
        ('message/root/a','root','c',3,'boss_decision','origin/c/wake','主对话决策','**主对话决策**：**更正初赛要求。** [赛程原文](/Users/demo/test.md)','3','3'),
        ('message/root/b','root','c',4,'boss_delivery','delivery/a','主对话决策','[[core:acknowledged]]','4','4'),
        ('manual','root','c',5,'dispatch',null,'Keep my title','**手工节点**','5','5')`;
        const quote =
          "[Assistant quote](t3-citation://v1/a/b/c?text=" +
          "x".repeat(250) +
          "&start=0&end=250&prefix=&suffix=&comment=Please+check+this)";
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES('revised','root','follow','user',0,'6','6',json_object('text',${quote}))`;
        yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,run_id,parent_node_id,provider,origin,status,updated_at,payload_json)
        VALUES('next','root','follow','root','codex','app_owned','completed','7','{}')`;
        yield* sql`INSERT INTO core_task_timeline_nodes(node_id,root_thread_id,card_id,seq,revision_num,kind,parent_node_id,title,preview_text,created_at,updated_at,thread_id,message_id,run_id,assignment_id) VALUES
        ('origin/c/revised','root','c',6,2,'user_request',null,'Edited title',substr(${quote},1,240),'6','6','root','revised','follow',null),
        ('dispatch/next','root','c',7,2,'dispatch','delivery/a','Edited title','核对补充信息。','7','7','worker',null,null,'next')`;
        assert.deepStrictEqual(yield* runMigrations(), [
          [114, "CoreTaskReadableTree"],
          [115, "CoreTaskEmptyShellCleanup"],
        ]);
        assert.deepStrictEqual(yield* runMigrations(), []);
        assert.deepStrictEqual(
          yield* sql`SELECT seq,title,parent_node_id FROM core_task_timeline_nodes ORDER BY seq`,
          [
            { seq: 1, title: "核对初赛时间。", parent_node_id: null },
            { seq: 3, title: "更正初赛要求。", parent_node_id: "delivery/a" },
            { seq: 5, title: "Keep my title", parent_node_id: null },
            { seq: 6, title: "Please check this", parent_node_id: null },
            { seq: 7, title: "核对补充信息。", parent_node_id: "origin/c/revised" },
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT source_node_id FROM core_task_timeline_nodes WHERE seq=7`,
          [{ source_node_id: "delivery/a" }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT title,current_revision,updated_at FROM core_project_tasks`,
          [{ title: "Edited title", current_revision: 2, updated_at: "9" }],
        );
        assert.deepStrictEqual(yield* sql`SELECT summary FROM core_task_revisions`, [
          { summary: "Saved summary" },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT completed_at FROM core_task_backfills`, [
          { completed_at: "1" },
        ]);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect.each([false, true])(
    "upgrades preview migration 54 with index cleanup %s",
    (withIndexes) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 52 });
        yield* Migrator.make({})({
          loader: Migrator.fromRecord({
            "53_PullRequestFilesViewed": PullRequestFilesViewed,
            "54_OrchestrationV2": OrchestrationV2,
            ...(withIndexes
              ? { "55_RemoveRedundantProjectionIndexes": RemoveRedundantProjectionIndexes }
              : {}),
          }),
        });
        yield* runMigrations();
        assert.deepStrictEqual(yield* runMigrations(), []);
        const history = yield* sql<{
          readonly migration_id: number;
          readonly name: string;
        }>`SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id`;
        assert.deepStrictEqual(
          history.map((row) => [row.migration_id, row.name] as const),
          migrationManifest,
        );
        const columns = yield* sql<{
          readonly name: string;
        }>`PRAGMA table_info(projection_threads)`;
        assert.ok(columns.some((column) => column.name === "auto_settle_disabled_at"));
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("rolls back schema and ledger together on failure and can retry", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seedPreview;
      yield* sql`
        CREATE TRIGGER fail_preview_upgrade BEFORE INSERT ON effect_sql_migrations
        WHEN NEW.name = 'PullRequestFilesViewed'
        BEGIN SELECT RAISE(ABORT, 'injected failure'); END
      `;
      assert.ok(Exit.isFailure(yield* Effect.exit(runMigrations())));
      assert.deepStrictEqual(
        yield* sql`SELECT migration_id, name FROM effect_sql_migrations WHERE migration_id >= 53`,
        [{ migration_id: 53, name: "OrchestrationV2" }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT name FROM sqlite_master WHERE name IN ('pull_request_files_viewed', 'core_dispatch', 'core_task_progress')`,
        [],
      );
      assert.strictEqual((yield* sql`SELECT * FROM orchestration_v2_legacy_imports`).length, 1);
      yield* sql`DROP TRIGGER fail_preview_upgrade`;
      assert.deepStrictEqual(yield* runMigrations(), expectedPreviewUpgrade);
      assert.deepStrictEqual(yield* runMigrations(), []);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("refuses unexpected later migrations without modifying their history", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seedPreview;
      yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (54, 'UnknownFork')`;
      const history = yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
      assert.ok(Exit.isFailure(yield* Effect.exit(runMigrations())));
      assert.deepStrictEqual(
        yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`,
        history,
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
