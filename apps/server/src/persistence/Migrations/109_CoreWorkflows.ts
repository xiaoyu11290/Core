import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE core_workflow_templates(
   project_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL,
   definition_json TEXT NOT NULL, PRIMARY KEY(project_id,id), UNIQUE(project_id,name)
 )`;
  yield* sql`CREATE TABLE core_workflow_runs(
   id TEXT PRIMARY KEY,project_id TEXT NOT NULL,root_thread_id TEXT NOT NULL,state TEXT NOT NULL,
   revision INTEGER NOT NULL,updated_at INTEGER NOT NULL,in_flight INTEGER NOT NULL,summary_json TEXT NOT NULL,run_json TEXT NOT NULL
 )`;
  yield* sql`CREATE INDEX core_workflow_history ON core_workflow_runs(project_id,root_thread_id,updated_at DESC,id)`;
  yield* sql`CREATE INDEX core_workflow_recovery ON core_workflow_runs(project_id,state) WHERE state IN ('running','cancelling') OR in_flight>0`;
  yield* sql`CREATE TABLE core_workflow_receipts(
   project_id TEXT NOT NULL,root_thread_id TEXT NOT NULL,request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, receipt_json TEXT NOT NULL,
   PRIMARY KEY(project_id,root_thread_id,request_id)
 )`;
});
