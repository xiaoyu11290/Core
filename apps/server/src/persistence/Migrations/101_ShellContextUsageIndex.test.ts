import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { latestShellContextUsageSql } from "../../orchestration-v2/shellContextUsageSql.ts";
import { runMigrations } from "../Migrations.ts";
import { addShellUsageDate, addShellUsageIndex } from "./101_ShellContextUsageIndex.ts";

it.effect(
  "upgrades malformed/legacy provider turns without rewriting payloads; keeps dated reads indexed",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const insert = (ordinal: number, raw: string) =>
        sql`INSERT INTO orchestration_v2_projection_provider_turns
        (provider_turn_id,thread_id,provider_thread_id,node_id,ordinal,status,payload_json)
        VALUES (${"turn-" + ordinal},'thread','provider','node',${ordinal},'completed',${raw})`;
      const payload = (usedTokens: number, updatedAt?: string) =>
        JSON.stringify({
          tokenUsage: { usedTokens, ...(updatedAt === undefined ? {} : { updatedAt }) },
        });
      const read = `SELECT (${latestShellContextUsageSql}) AS usage FROM
      (SELECT 'provider' AS active_provider_thread_id) AS t`;
      const winner = sql
        .unsafe<{ readonly usage: string }>(read)
        .pipe(Effect.map((rows) => rows[0]?.usage));
      yield* runMigrations({ toMigrationInclusive: 100 });
      // Schema 65 already rejects a syntactically invalid outer JSON payload.
      yield* insert(1, '{"tokenUsage":"legacy-bad"}');
      yield* insert(2, payload(2, "2000-01-01T00:00:00Z"));
      yield* insert(3, payload(3, "NOW"));
      yield* insert(4, payload(4));
      const before =
        yield* sql`SELECT provider_turn_id,payload_json FROM orchestration_v2_projection_provider_turns ORDER BY ordinal`;
      assert.deepEqual(
        (yield* runMigrations({ toMigrationInclusive: 101 })).map(([id]) => id),
        [101],
      );
      assert.deepEqual(
        yield* sql`SELECT provider_turn_id,payload_json FROM orchestration_v2_projection_provider_turns ORDER BY ordinal`,
        before,
      );
      assert.equal(yield* winner, JSON.stringify({ usedTokens: 3, updatedAt: "NOW" }));
      yield* insert(5, '{"tokenUsage":[]}');
      yield* insert(6, payload(6, "2999-01-01T00:00:00Z"));
      assert.equal(
        yield* winner,
        JSON.stringify({ usedTokens: 6, updatedAt: "2999-01-01T00:00:00Z" }),
      );
      yield* sql`UPDATE orchestration_v2_projection_provider_turns SET payload_json='{}' WHERE ordinal=3`;
      yield* sql`UPDATE orchestration_v2_projection_provider_turns SET payload_json='null' WHERE ordinal=6`;
      assert.equal(
        yield* winner,
        JSON.stringify({ usedTokens: 2, updatedAt: "2000-01-01T00:00:00Z" }),
      );
      yield* sql`DELETE FROM orchestration_v2_projection_provider_turns WHERE ordinal=2`;
      assert.equal(yield* winner, JSON.stringify({ usedTokens: 4 }));
      const plan = yield* sql.unsafe<{ readonly detail: string }>("EXPLAIN QUERY PLAN " + read);
      assert.isTrue(
        plan.some((row) =>
          row.detail.includes(
            "SEARCH pt USING INDEX orchestration_v2_provider_turns_shell_usage_idx",
          ),
        ),
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);


// Simulate a legacy import without migration 65's unrelated native-turn expression index.
it.effect("upgrades malformed/legacy provider turns even if a legacy import contains invalid JSON", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE orchestration_v2_projection_provider_turns(provider_thread_id TEXT, ordinal INTEGER, payload_json TEXT)`;
    yield* sql`INSERT INTO orchestration_v2_projection_provider_turns VALUES ('old',1,'not json')`;
    yield* sql.unsafe(addShellUsageDate);
    yield* sql.unsafe(addShellUsageIndex);
    yield* sql`INSERT INTO orchestration_v2_projection_provider_turns VALUES ('old',2,'still not json')`;
    const rows = yield* sql<{ readonly payload_json: string; readonly shell_usage_date: number | null }>`SELECT payload_json,shell_usage_date FROM orchestration_v2_projection_provider_turns ORDER BY ordinal`;
    assert.deepEqual(rows, [
      { payload_json: "not json", shell_usage_date: null },
      { payload_json: "still not json", shell_usage_date: null },
    ]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
