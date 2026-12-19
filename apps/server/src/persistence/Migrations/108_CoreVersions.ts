import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE core_versions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL, path TEXT NOT NULL,
    number INTEGER NOT NULL, hash TEXT NOT NULL, size INTEGER NOT NULL, stamp TEXT NOT NULL,
    created_at TEXT NOT NULL, reason TEXT NOT NULL, author TEXT NOT NULL, source TEXT NOT NULL,
    thread_id TEXT, entry_id TEXT, UNIQUE (project_id,path,number)
  )`;
  yield* sql`CREATE INDEX core_versions_chronology ON core_versions(project_id,created_at)`;
  yield* sql`CREATE INDEX core_versions_storage ON core_versions(project_id,hash)`;
  yield* sql`CREATE TABLE core_version_counters (
    project_id TEXT NOT NULL, path TEXT NOT NULL, last_number INTEGER NOT NULL,
    PRIMARY KEY(project_id,path)
  )`;
  yield* sql`CREATE TABLE core_snapshots (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL, label TEXT NOT NULL,
    created_at TEXT NOT NULL, count INTEGER NOT NULL, size INTEGER NOT NULL, skipped INTEGER NOT NULL,
    context_json TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX core_snapshots_project ON core_snapshots(project_id,created_at)`;
  yield* sql`CREATE TABLE core_snapshot_files (
    snapshot_id TEXT NOT NULL REFERENCES core_snapshots(id) ON DELETE CASCADE,
    version_id TEXT NOT NULL REFERENCES core_versions(id) ON DELETE RESTRICT,
    PRIMARY KEY(snapshot_id,version_id)
  )`;
  yield* sql`CREATE INDEX core_snapshot_files_version ON core_snapshot_files(version_id)`;
});
