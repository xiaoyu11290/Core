import type {
  CoreTaskActivity,
  CoreTaskActivityEntry,
  CoreTaskMember,
  NodeId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export const readTaskActivity = Effect.fn("CoreProjects.readTaskActivity")(function* (input: {
  projectId: ProjectId;
  root: ThreadId;
  taskId: string;
  title: string;
  number: number | null;
  runIds: readonly string[];
  members: readonly CoreTaskMember[];
  summaryId: TurnItemId | null;
  offset: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const memberIds = encodeIds(input.members.map((m) => m.id));
  const models = yield* sql<{ id: NodeId; model: string | null }>`
    SELECT s.subagent_id AS id, COALESCE(json_extract(s.payload_json,'$.executedModel'),
      json_extract(s.payload_json,'$.modelSelection.model'), json_extract(s.payload_json,'$.model')) AS model
    FROM json_each(${memberIds}) wanted JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
    WHERE s.thread_id=${input.root}`;
  const modelById = new Map(models.map((m) => [m.id, m.model]));
  // A reused child has several assignments. Its run's delegation id (or original fork) identifies the right one.
  const rows = yield* sql<CoreTaskActivityEntry & { total: number }>`
    WITH work AS (
      SELECT s.* FROM json_each(${memberIds}) wanted
      JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value WHERE s.thread_id=${input.root}
    ), related AS (
      SELECT r.thread_id, r.run_id, NULL AS member FROM json_each(${encodeIds(input.runIds)}) wanted
      JOIN orchestration_v2_projection_runs r ON r.run_id=wanted.value WHERE r.thread_id=${input.root}
      UNION ALL
      SELECT r.thread_id, r.run_id, s.subagent_id FROM work s
      JOIN orchestration_v2_projection_threads t ON t.thread_id=s.child_thread_id AND t.project_id=${input.projectId} AND t.deleted_at IS NULL
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.status!='rolled_back'
        AND COALESCE(json_extract(r.payload_json,'$.delegatedTaskId'),json_extract(t.payload_json,'$.forkedFrom.nodeId'))=s.subagent_id
    ), questions AS (
      SELECT i.turn_item_id, x.member, json_extract(q.value,'$.id') AS qid, json_extract(q.value,'$.question') AS question,
        COALESCE(req.created_at,json_extract(i.payload_json,'$.startedAt')) AS asked,
        COALESCE(req.resolved_at,json_extract(i.payload_json,'$.completedAt')) AS answered,
        COALESCE(json_extract(req.payload_json,'$.answers'),json_extract(i.payload_json,'$.questionAnswer.answers')) AS answers
      FROM related x JOIN orchestration_v2_projection_turn_items i ON i.run_id=x.run_id AND i.thread_id=x.thread_id AND i.type='user_input_request'
      JOIN json_each(i.payload_json,'$.questions') q
      LEFT JOIN orchestration_v2_projection_runtime_requests req ON req.runtime_request_id=json_extract(i.payload_json,'$.requestId')
        AND req.thread_id=x.thread_id AND req.kind='user_input'
    ), events(id, at, rank, kind, memberId, text) AS (
      SELECT 'input/'||m.message_id, m.created_at, 0, 'request', x.member, json_extract(m.payload_json,'$.text')
        FROM related x JOIN orchestration_v2_projection_messages m ON m.run_id=x.run_id AND m.thread_id=x.thread_id
        WHERE m.role='user' AND COALESCE(json_extract(m.payload_json,'$.createdBy'),'user')='user'
          AND json_type(m.payload_json,'$.notification') IS NULL AND json_type(m.payload_json,'$.idleCompaction') IS NULL
          AND json_type(m.payload_json,'$.delegatedCompletion') IS NULL AND json_type(m.payload_json,'$.senderThreadId') IS NOT 'text'
      UNION ALL
      SELECT 'dispatch/'||subagent_id, started_at, 1, 'dispatch', subagent_id, COALESCE(json_extract(payload_json,'$.prompt'),'') FROM work
      UNION ALL
      SELECT 'assistant/'||i.turn_item_id, COALESCE(json_extract(i.payload_json,'$.completedAt'),i.updated_at), 7,
        CASE WHEN x.member IS NOT NULL THEN 'workerUpdate' WHEN i.turn_item_id=${input.summaryId} THEN 'summary' ELSE 'managerUpdate' END,
        x.member, json_extract(i.payload_json,'$.text')
        FROM related x JOIN orchestration_v2_projection_turn_items i ON i.thread_id=x.thread_id AND i.run_id=x.run_id
        LEFT JOIN work s ON s.subagent_id=x.member
        WHERE i.type='assistant_message' AND i.status='completed' AND length(trim(json_extract(i.payload_json,'$.text')))>0
          AND COALESCE(json_extract(i.payload_json,'$.phase'),'final_answer') IN ('commentary','final_answer')
          AND (x.member IS NULL OR trim(json_extract(i.payload_json,'$.text')) IS NOT trim(json_extract(s.payload_json,'$.result')))
      UNION ALL
      SELECT 'note/'||m.message_id, m.created_at, 3, 'workerUpdate', s.subagent_id, json_extract(m.payload_json,'$.text')
        FROM work s JOIN orchestration_v2_projection_messages m ON m.thread_id=${input.root} AND m.role='user'
          AND json_extract(m.payload_json,'$.senderThreadId')=s.child_thread_id AND json_extract(m.payload_json,'$.createdBy')='agent'
          AND m.created_at>=s.started_at AND (s.completed_at IS NULL OR m.created_at<=s.completed_at)
        WHERE json_type(m.payload_json,'$.delegatedCompletion') IS NULL AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_subagents other WHERE other.thread_id=s.thread_id
            AND other.child_thread_id=s.child_thread_id AND other.subagent_id!=s.subagent_id AND m.created_at>=other.started_at
            AND (other.completed_at IS NULL OR m.created_at<=other.completed_at))
      UNION ALL
      SELECT 'progress/'||p.id, p.at, 3, 'workerUpdate', s.subagent_id, p.detail
        FROM work s JOIN core_task_progress p ON p.subagent_id=s.subagent_id
      UNION ALL
      SELECT 'finish/'||subagent_id, completed_at, 5, CASE WHEN status='completed' THEN 'delivery' ELSE status END,
        subagent_id, COALESCE(json_extract(payload_json,'$.result'),'') FROM work WHERE status IN ('completed','failed','interrupted','cancelled')
      UNION ALL
      SELECT 'receipt/'||m.message_id||'/'||s.subagent_id, m.created_at, 6, 'received', s.subagent_id, ''
        FROM related x JOIN orchestration_v2_projection_messages m ON x.member IS NULL AND m.run_id=x.run_id AND m.thread_id=x.thread_id
        JOIN json_each(m.payload_json,'$.delegatedCompletion.taskIds') ids JOIN work s ON s.subagent_id=ids.value
      UNION ALL
      SELECT 'ask/'||turn_item_id||'/'||qid, asked, 2, 'question', member, question FROM questions
      UNION ALL
      SELECT 'answer/'||q.turn_item_id||'/'||q.qid, q.answered, 4, 'answer', q.member,
        CASE WHEN a.type='text' THEN a.value WHEN a.type IN ('array','object') THEN
          (SELECT group_concat(value,char(10)) FROM json_each(CASE WHEN a.type='array' THEN a.value
            ELSE json_extract(a.value,'$.answers') END) WHERE type='text') END
        FROM questions q JOIN json_each(q.answers) a ON a.key=q.qid WHERE q.answered IS NOT NULL
    )
    SELECT id,at,kind,memberId,COALESCE(text,'') AS text,COUNT(*) OVER() AS total FROM events
      WHERE kind NOT IN ('answer','question','workerUpdate') OR length(trim(text))>0
      ORDER BY at IS NULL,at,rank,id LIMIT 24 OFFSET ${input.offset}`;
  return {
    taskId: input.taskId,
    title: input.title,
    number: input.number,
    members: input.members.map((member) => ({
      ...member,
      model: modelById.get(member.id) ?? null,
    })),
    entries: rows.map(({ id, at, kind, memberId, text }) => ({ id, at, kind, memberId, text })),
    total: rows[0]?.total ?? 0,
  } satisfies CoreTaskActivity;
});
