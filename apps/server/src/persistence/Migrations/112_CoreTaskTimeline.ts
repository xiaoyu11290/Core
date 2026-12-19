import * as Predicate from "effect/Predicate";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE orchestration_v2_projection_subagents ADD COLUMN task_artifact_paths TEXT`;
  yield* sql`CREATE TABLE core_project_tasks (
 card_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL,
 seq_num INTEGER NOT NULL, title TEXT NOT NULL, goal_summary TEXT, status TEXT NOT NULL DEFAULT 'open',
 completion_mode TEXT, current_revision INTEGER NOT NULL DEFAULT 1, archive_summary TEXT, archive_keywords TEXT,
 created_from_run_id TEXT, created_from_message_id TEXT, completed_at TEXT, closed_at TEXT, snooze_until TEXT,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(project_id,root_thread_id,seq_num)
)`;
  yield* sql`CREATE INDEX core_tasks_by_status ON core_project_tasks(project_id,root_thread_id,status,updated_at DESC)`;
  yield* sql`CREATE INDEX core_tasks_by_update ON core_project_tasks(project_id,root_thread_id,updated_at DESC,card_id)`;
  yield* sql`CREATE TABLE core_task_timeline_nodes (
 node_id TEXT PRIMARY KEY, root_thread_id TEXT NOT NULL,card_id TEXT REFERENCES core_project_tasks(card_id),
 revision_num INTEGER NOT NULL DEFAULT 1, seq INTEGER NOT NULL, kind TEXT NOT NULL,
 parent_node_id TEXT,source_card_id TEXT,source_node_id TEXT,assignment_id TEXT,thread_id TEXT,
 run_id TEXT,message_id TEXT,turn_id TEXT,turn_item_id TEXT,review_id TEXT,title TEXT NOT NULL,preview_text TEXT NOT NULL CHECK(length(preview_text)<=240),
 tool_count INTEGER NOT NULL DEFAULT 0,sync_state TEXT NOT NULL DEFAULT 'synced',status TEXT,
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL, UNIQUE(card_id,seq)
)`;
  yield* sql`CREATE INDEX core_nodes_assignment ON core_task_timeline_nodes(assignment_id)`;
  yield* sql`CREATE INDEX core_nodes_run ON core_task_timeline_nodes(run_id)`;
  yield* sql`CREATE INDEX core_nodes_message ON core_task_timeline_nodes(thread_id,message_id)`;
  yield* sql`CREATE INDEX core_nodes_sync ON core_task_timeline_nodes(card_id,sync_state)`;
  yield* sql`CREATE INDEX core_nodes_claim ON core_task_timeline_nodes(root_thread_id,sync_state,created_at)`;
  yield* sql`CREATE TABLE core_task_thread_bindings (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL,child_thread_id TEXT NOT NULL,
 card_id TEXT NOT NULL REFERENCES core_project_tasks(card_id),binding_mode TEXT NOT NULL,latest_assignment_id TEXT,
 is_user_default INTEGER NOT NULL DEFAULT 0,last_active_at TEXT NOT NULL, UNIQUE(root_thread_id,child_thread_id,card_id)
)`;
  yield* sql`CREATE UNIQUE INDEX core_binding_default ON core_task_thread_bindings(root_thread_id,child_thread_id) WHERE is_user_default=1`;
  yield* sql`CREATE TABLE core_task_root_anchors (
 id TEXT PRIMARY KEY,card_id TEXT NOT NULL REFERENCES core_project_tasks(card_id), root_thread_id TEXT NOT NULL,
 message_id TEXT NOT NULL,run_id TEXT,excerpt_text TEXT,relation TEXT NOT NULL,created_at TEXT NOT NULL
)`;
  yield* sql`CREATE TABLE core_task_revisions (
 card_id TEXT NOT NULL REFERENCES core_project_tasks(card_id),revision_num INTEGER NOT NULL,
 summary TEXT NOT NULL,completed_at TEXT NOT NULL,PRIMARY KEY(card_id,revision_num)
)`;
  yield* sql`CREATE TABLE core_task_lifecycle_details(node_id TEXT PRIMARY KEY REFERENCES core_task_timeline_nodes(node_id), subtype TEXT NOT NULL,body TEXT NOT NULL)`;
  yield* sql`CREATE TABLE core_task_backfills (root_thread_id TEXT PRIMARY KEY, completed_at TEXT NOT NULL)`;
  yield* sql`CREATE TABLE core_task_dirty_assignments(root_thread_id TEXT NOT NULL,assignment_id TEXT NOT NULL,PRIMARY KEY(root_thread_id,assignment_id))`;
  for (const operation of ["INSERT", "UPDATE"]) {
    yield* sql.unsafe(`CREATE TRIGGER core_task_assignment_${operation} AFTER ${operation} ON orchestration_v2_projection_subagents
 WHEN NEW.origin='app_owned'
 BEGIN INSERT INTO core_task_dirty_assignments SELECT root_thread_id,NEW.subagent_id FROM core_task_backfills WHERE root_thread_id=NEW.thread_id
 UNION SELECT root_thread_id,NEW.subagent_id FROM core_task_thread_bindings WHERE child_thread_id=NEW.thread_id AND card_id='manager:'||NEW.thread_id ON CONFLICT DO NOTHING; END`);
  }

  yield* sql`CREATE INDEX core_bindings_child ON core_task_thread_bindings(child_thread_id,root_thread_id)`;
  yield* sql`CREATE INDEX core_root_anchor_card ON core_task_root_anchors(card_id)`;
  yield* sql`CREATE INDEX core_root_anchor_run ON core_task_root_anchors(root_thread_id,run_id,card_id)`;
  yield* sql`CREATE TABLE core_task_dirty_messages(root_thread_id TEXT NOT NULL,message_id TEXT NOT NULL,PRIMARY KEY(root_thread_id,message_id))`;
  for (const operation of ["INSERT", "UPDATE"]) {
    yield* sql.unsafe(`CREATE TRIGGER core_task_message_${operation} AFTER ${operation} ON orchestration_v2_projection_messages WHEN NEW.streaming=0 BEGIN
 INSERT INTO core_task_dirty_messages SELECT root_thread_id,NEW.message_id FROM core_task_backfills WHERE root_thread_id=NEW.thread_id
 UNION SELECT root_thread_id,NEW.message_id FROM core_task_thread_bindings WHERE child_thread_id=NEW.thread_id ON CONFLICT DO NOTHING; END`);
  }

  yield* sql`CREATE TABLE core_task_dirty_items(root_thread_id TEXT NOT NULL,item_id TEXT NOT NULL,PRIMARY KEY(root_thread_id,item_id))`;
  for (const operation of ["INSERT", "UPDATE"]) {
    yield* sql.unsafe(`CREATE TRIGGER core_task_item_${operation} AFTER ${operation} ON orchestration_v2_projection_turn_items WHEN NEW.type='user_input_request' OR (NEW.type='assistant_message' AND NEW.status='completed') BEGIN
 INSERT INTO core_task_dirty_items SELECT root_thread_id,NEW.turn_item_id FROM core_task_backfills WHERE root_thread_id=NEW.thread_id
 UNION SELECT root_thread_id,NEW.turn_item_id FROM core_task_thread_bindings WHERE child_thread_id=NEW.thread_id ON CONFLICT DO NOTHING; END`);
  }

  yield* sql`CREATE TRIGGER core_task_bind_history AFTER INSERT ON core_task_thread_bindings WHEN NOT EXISTS(SELECT 1 FROM core_task_thread_bindings b WHERE b.root_thread_id=NEW.root_thread_id AND b.child_thread_id=NEW.child_thread_id AND b.id!=NEW.id) BEGIN
 INSERT INTO core_task_dirty_messages SELECT NEW.root_thread_id,message_id FROM orchestration_v2_projection_messages WHERE thread_id=NEW.child_thread_id AND streaming=0 ORDER BY created_at,message_id ON CONFLICT DO NOTHING;
 INSERT INTO core_task_dirty_items SELECT NEW.root_thread_id,turn_item_id FROM orchestration_v2_projection_turn_items WHERE thread_id=NEW.child_thread_id AND (type='user_input_request' OR (type='assistant_message' AND status='completed')) ORDER BY ordinal ON CONFLICT DO NOTHING; END`;
  const searchable =
    yield* sql`CREATE VIRTUAL TABLE core_task_search USING fts5(text,tokenize='trigram')`.pipe(
      Effect.as(true),
      Effect.catchIf(
        (e) => Predicate.hasProperty(e.reason.cause, "errcode") && e.reason.cause.errcode === 1,
        () => Effect.succeed(false),
      ),
    );
  if (searchable) {
    yield* sql`CREATE TABLE core_task_search_keys(id INTEGER PRIMARY KEY,card_id TEXT NOT NULL UNIQUE)`;
    yield* sql`CREATE TRIGGER core_task_search_insert AFTER INSERT ON core_project_tasks BEGIN
 INSERT INTO core_task_search_keys(card_id) VALUES(NEW.card_id);
 INSERT INTO core_task_search(rowid,text) VALUES(last_insert_rowid(), NEW.title||' '||coalesce(NEW.goal_summary,'')||' '||coalesce(NEW.archive_keywords,'')); END`;
    yield* sql`CREATE TRIGGER core_task_search_update AFTER UPDATE OF title,goal_summary,archive_keywords ON core_project_tasks WHEN OLD.title IS NOT NEW.title OR OLD.goal_summary IS NOT NEW.goal_summary OR OLD.archive_keywords IS NOT NEW.archive_keywords BEGIN
 UPDATE core_task_search SET text=NEW.title||' '||coalesce(NEW.goal_summary,'')||' '||coalesce(NEW.archive_keywords,'') WHERE rowid=(SELECT id FROM core_task_search_keys WHERE card_id=NEW.card_id); END`;
  }
});
