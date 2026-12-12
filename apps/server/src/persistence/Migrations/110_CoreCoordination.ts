import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE core_inbox_items (
    project_id TEXT NOT NULL, item_id TEXT NOT NULL,
    title TEXT, note TEXT, source_state TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    version INTEGER NOT NULL, due_at INTEGER, snoozed_until INTEGER, completed_at INTEGER,
    PRIMARY KEY(project_id,item_id)
  )`;
  yield* sql`CREATE TABLE core_project_exchanges (
    id TEXT PRIMARY KEY, version INTEGER NOT NULL,
    source_project TEXT NOT NULL, source_thread TEXT NOT NULL,
    target_project TEXT NOT NULL, target_thread TEXT NOT NULL,
    request_json TEXT NOT NULL, response_json TEXT,
    request_run TEXT, return_run TEXT, attempt INTEGER NOT NULL,
    state TEXT NOT NULL, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    CHECK(source_project != target_project AND source_thread != target_thread)
  )`;
  yield* sql`CREATE INDEX core_exchange_activity ON core_project_exchanges(state,updated_at DESC,id)`;
  yield* sql`CREATE TABLE core_exchange_log (
    exchange_id TEXT NOT NULL REFERENCES core_project_exchanges(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, at INTEGER NOT NULL,state TEXT NOT NULL,message_id TEXT,
    PRIMARY KEY(exchange_id,version)
  )`;
  yield* sql`CREATE INDEX core_inbox_pending ON orchestration_v2_projection_runtime_requests(status,thread_id)
    WHERE status='pending'`;
});
