import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE core_review_files (
    project_id TEXT NOT NULL,
    root_thread_id TEXT NOT NULL,
    source_thread_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    report_revision TEXT NOT NULL,
    file_revision TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    stamp TEXT NOT NULL,
    reviewed_at INTEGER NOT NULL,
    PRIMARY KEY(project_id, root_thread_id, entry_id, file_revision, relative_path)
  )`;
});
