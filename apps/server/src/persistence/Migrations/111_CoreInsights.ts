import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE core_model_outcomes (
    project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL, assignment_id TEXT NOT NULL,
    revision TEXT NOT NULL, choice TEXT NOT NULL, note TEXT NOT NULL, reviewed_at INTEGER NOT NULL,
    PRIMARY KEY(project_id,root_thread_id,assignment_id)
  )`;
  yield* sql`CREATE TABLE core_impact_links (
    project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL,
    note TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(project_id,root_thread_id,source,target)
  )`;
  yield* sql`CREATE TABLE core_impact_baselines (
    project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL, captured_at INTEGER NOT NULL,
    files_json TEXT NOT NULL, PRIMARY KEY(project_id,root_thread_id)
  )`;
  yield* sql`CREATE TABLE core_impact_checks (
    project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL, target TEXT NOT NULL, fingerprint TEXT NOT NULL,
    note TEXT NOT NULL, reviewed_at INTEGER NOT NULL,
    PRIMARY KEY(project_id,root_thread_id,target,fingerprint)
  )`;
});
