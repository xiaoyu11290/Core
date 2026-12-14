import { isTaskReceipt, taskInputText, taskNodeTitle } from "@t3tools/shared/coreTaskText";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Only derived rows are eligible. Never replay assignments, reset backfills or renumber revisions.
  yield* sql`CREATE TEMP TABLE core_task_receipts(id TEXT PRIMARY KEY, parent TEXT)`;
  let cursor = 0;
  while (true) {
    const rows = yield* sql<{
      position: number;
      id: string;
      title: string;
      text: string;
      citation: string | null;
      internal: number;
      derived: number;
      parent: string | null;
    }>`SELECT n.rowid AS position, n.node_id AS id,n.title,n.preview_text AS text,
      CASE WHEN n.kind IN ('user_request','child_followup_comment') AND instr(n.preview_text,'t3-citation://')>0
        THEN substr(coalesce(json_extract(m.payload_json,'$.text'),json_extract(s.payload_json,'$.prompt')),1,262144)
      END AS citation,
      n.kind IN ('user_request','child_followup_comment') AND (
        m.role!='user' OR coalesce(json_extract(m.payload_json,'$.createdBy'),'user')!='user'
        OR json_extract(m.payload_json,'$.delegatedCompletion') IS NOT NULL
        OR json_extract(m.payload_json,'$.notification') IS NOT NULL
        OR json_extract(m.payload_json,'$.senderThreadId') IS NOT NULL
        OR n.message_id GLOB 'core:sync:*' OR n.message_id GLOB 'message:delegated-task-*'
      ) AS internal,
      n.title IN ('提问','提问与答复','主对话决策','主对话答复','主对话交付','子对话追问','子对话回复','执行进展','用户请求')
         OR n.title=t.title OR n.title=coalesce(json_extract(s.payload_json,'$.projectTaskTitle'),json_extract(s.payload_json,'$.title')) AS derived,
      coalesce(n.parent_node_id,CASE WHEN n.kind='user_request' THEN (
        SELECT d.node_id FROM json_each(m.payload_json,'$.delegatedCompletion.taskIds') refs
        JOIN core_task_timeline_nodes d ON d.node_id='delivery/'||refs.value
        WHERE d.root_thread_id=n.root_thread_id AND d.card_id=n.card_id ORDER BY d.seq DESC LIMIT 1
      ) END) AS parent
      FROM core_task_timeline_nodes n
      LEFT JOIN core_project_tasks t ON t.card_id=n.card_id
      LEFT JOIN orchestration_v2_projection_messages m ON m.thread_id=n.thread_id AND m.message_id=n.message_id
      LEFT JOIN orchestration_v2_projection_subagents s ON s.subagent_id=n.assignment_id
      WHERE n.rowid>${cursor} AND n.kind!='task_lifecycle' AND (
        n.node_id GLOB 'origin/*' OR n.node_id GLOB 'message/*' OR n.node_id GLOB 'item/*'
        OR n.node_id GLOB 'delivery/*' OR n.node_id GLOB 'dispatch/*' OR n.node_id GLOB 'merged/*'
      ) ORDER BY n.rowid LIMIT 128`;
    if (!rows.length) break;
    for (const row of rows) {
      cursor = row.position;
      if (row.internal || isTaskReceipt(row.text)) {
        yield* sql`INSERT INTO core_task_receipts VALUES(${row.id},${row.parent})`;
      } else if (row.derived) {
        const text = row.citation ? taskInputText(row.citation) : row.text;
        const title = taskNodeTitle(text, row.title);
        if (title !== row.title || row.text !== text)
          yield* sql`UPDATE core_task_timeline_nodes SET title=${title},preview_text=substr(${text},1,240) WHERE node_id=${row.id}`;
      }
    }
  }
  // Resolve chains once before redirecting edges, without a table scan per receipt.
  yield* sql`WITH RECURSIVE keep(id,parent) AS (
    SELECT id,parent FROM core_task_receipts WHERE parent IS NULL OR parent NOT IN (SELECT id FROM core_task_receipts)
    UNION ALL SELECT r.id,k.parent FROM core_task_receipts r JOIN keep k ON r.parent=k.id
  ) UPDATE core_task_receipts SET parent=(SELECT k.parent FROM keep k WHERE k.id=core_task_receipts.id)`;
  yield* sql`UPDATE core_task_timeline_nodes AS n SET parent_node_id=r.parent FROM core_task_receipts r WHERE n.parent_node_id=r.id`;
  yield* sql`UPDATE core_task_timeline_nodes AS n SET source_node_id=r.parent FROM core_task_receipts r WHERE n.source_node_id=r.id`;
  yield* sql`DELETE FROM core_task_root_anchors WHERE id IN (SELECT id FROM core_task_receipts)`;
  yield* sql`DELETE FROM core_task_timeline_nodes WHERE node_id IN (SELECT id FROM core_task_receipts)`;
  yield* sql`DROP TABLE core_task_receipts`;

  // An earlier revision is a reuse source. A request in this assignment's own run is its parent.
  yield* sql`WITH links AS (
    SELECT n.node_id, max(u.seq),u.node_id AS request
    FROM core_task_timeline_nodes n
    JOIN core_task_timeline_nodes p ON p.node_id=n.parent_node_id AND p.card_id=n.card_id AND p.revision_num<n.revision_num
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=n.assignment_id AND s.thread_id=n.root_thread_id
    JOIN core_task_timeline_nodes u ON u.run_id=s.run_id AND u.kind='user_request' AND u.root_thread_id=n.root_thread_id AND u.card_id=n.card_id AND u.revision_num=n.revision_num AND u.seq<n.seq
    WHERE n.node_id='dispatch/'||n.assignment_id AND n.kind='dispatch' AND n.source_card_id IS NULL AND n.source_node_id IS NULL
    GROUP BY n.node_id
  ) UPDATE core_task_timeline_nodes AS n SET source_card_id=n.card_id,source_node_id=n.parent_node_id,parent_node_id=links.request
    FROM links WHERE links.node_id=n.node_id`;
});
