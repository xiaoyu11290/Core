import type {
  CoreTaskActivity,
  CoreTaskActivityEntry,
  CoreTaskActorRole,
  CoreTaskMember,
  NodeId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import {
  extractMarkdownLinkHrefs,
  parseMarkdownFileLink,
  resolveMarkdownFileLinkTarget,
} from "@t3tools/shared/markdownLinks";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const failureContextSeparator = "\n\nLast assistant message before the run failed:\n\n";

function mentionedFiles(text: string, cwd: string): Set<string> {
  const paths = new Set<string>();
  const references = [
    ...extractMarkdownLinkHrefs(text),
    ...Array.from(text.matchAll(/`([^`\n]+)`/gu), (match) => match[1]!),
    ...Array.from(
      text.matchAll(/(?:^|\s)((?:[.\w-]+\/)+[\w.-]+\.[a-z0-9]+)(?=$|[\s,;，。])/gimu),
      (match) => match[1]!,
    ),
  ];
  for (const ref of references) {
    const resolved = resolveMarkdownFileLinkTarget(ref, cwd);
    const file = resolved && parseMarkdownFileLink(resolved);
    const relative = file && workspaceRelativeFilePath(file.path, cwd);
    if (relative) paths.add(relative);
  }
  return paths;
}

export const readTaskActivity = Effect.fn("CoreProjects.readTaskActivity")(function* (input: {
  projectId: ProjectId;
  root: ThreadId;
  taskId: string;
  title: string;
  number: number | null;
  isThreeTier: boolean;
  includeLocalProgress: boolean;
  managerThreadId: ThreadId | null;
  manager: CoreTaskMember | null;
  workers: readonly CoreTaskMember[];
  runIds: readonly string[];
  sharedDispatchRuns: readonly string[];
  members: readonly CoreTaskMember[];
  workerSubagents: readonly CoreTaskMember[];
  summaryId: TurnItemId | null;
  offset: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rootMemberIds = encodeIds(input.members.map((m) => m.id));
  const allMemberList = [...input.members, ...input.workerSubagents];
  const managerThreadId = input.managerThreadId;
  const rootRole = input.isThreeTier ? "manager" : "worker";
  const includeLocalProgress = input.includeLocalProgress ? 1 : 0;
  const sharedRuns = encodeIds(input.sharedDispatchRuns);

  // Expand up to 2 delegation hops: Boss (root) -> Task Manager -> Execution Workers.
  // For legacy 2-tier tasks (managerThreadId IS NULL), worker_work is empty and child runs stay scoped per assignment.
  const rows = yield* sql<
    Omit<CoreTaskActivityEntry, "actorRole" | "parentMemberId"> & {
      actorRole: CoreTaskActorRole;
      parentMemberId: NodeId | null;
      answerThreadId: ThreadId | null;
      answerRole: CoreTaskActorRole | null;
      sourceThreadId: ThreadId;
      sourceId: string;
      dispatchAt: string | null;
      dispatchText: string | null;
      dispatchRun: string | null;
      total: number;
    }
  >`
    WITH RECURSIVE root_work AS (
      SELECT s.*, s.rowid AS sort_rowid FROM json_each(${rootMemberIds}) wanted
      JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
      WHERE s.thread_id=${input.root}
    ), worker_work AS (
      SELECT s.*,
        COALESCE(
          (SELECT rw.subagent_id FROM root_work rw WHERE rw.subagent_id=json_extract(mr.payload_json,'$.delegatedTaskId')),
          (SELECT rw.subagent_id FROM root_work rw
           WHERE rw.started_at<=s.started_at
           ORDER BY rw.started_at DESC, rw.sort_rowid DESC LIMIT 1),
          (SELECT rw.subagent_id FROM root_work rw ORDER BY rw.started_at, rw.sort_rowid LIMIT 1)
        ) AS parent_member_id
      FROM json_each(${encodeIds(input.workerSubagents.map((worker) => worker.id))}) wanted
      JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
      LEFT JOIN orchestration_v2_projection_runs mr ON mr.thread_id=s.thread_id AND mr.run_id=s.run_id
      WHERE ${managerThreadId} IS NOT NULL AND s.thread_id=${managerThreadId}
        AND (mr.status IS NULL OR mr.status!='rolled_back')
    ), related(thread_id, run_id, actor_role, member, parent_member) AS (
      SELECT r.thread_id, r.run_id, 'boss', NULL, NULL
      FROM json_each(${encodeIds(input.runIds)}) wanted
      JOIN orchestration_v2_projection_runs r ON r.run_id=wanted.value
      WHERE r.thread_id=${input.root}
      UNION ALL
      SELECT r.thread_id, r.run_id, 'manager',
        COALESCE(
          (SELECT rw.subagent_id FROM root_work rw
           WHERE rw.subagent_id=json_extract(r.payload_json,'$.delegatedTaskId')
           LIMIT 1),
          (SELECT rw.subagent_id FROM root_work rw
           WHERE rw.started_at<=r.requested_at
           ORDER BY rw.started_at DESC, rw.sort_rowid DESC LIMIT 1),
          (SELECT rw.subagent_id FROM root_work rw ORDER BY rw.started_at, rw.sort_rowid LIMIT 1)
        ),
        NULL
      FROM orchestration_v2_projection_threads t
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.status!='rolled_back'
      WHERE ${managerThreadId} IS NOT NULL AND t.thread_id=${managerThreadId}
        AND (json_extract(r.payload_json,'$.delegatedTaskId') IS NULL OR
          json_extract(r.payload_json,'$.delegatedTaskId') IN (SELECT subagent_id FROM root_work))
        AND t.project_id=${input.projectId} AND t.deleted_at IS NULL
      UNION ALL
      SELECT r.thread_id, r.run_id, 'worker', s.subagent_id, NULL
      FROM root_work s
      JOIN orchestration_v2_projection_threads t ON t.thread_id=s.child_thread_id
        AND t.project_id=${input.projectId} AND t.deleted_at IS NULL
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.status!='rolled_back'
        AND COALESCE(json_extract(r.payload_json,'$.delegatedTaskId'),json_extract(t.payload_json,'$.forkedFrom.nodeId'))=s.subagent_id
      WHERE ${managerThreadId} IS NULL
      UNION ALL
      SELECT r.thread_id, r.run_id, 'worker', w.subagent_id, w.parent_member_id
      FROM worker_work w
      JOIN orchestration_v2_projection_threads t ON t.thread_id=w.child_thread_id
        AND t.project_id=${input.projectId} AND t.deleted_at IS NULL
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.status!='rolled_back'
        AND COALESCE(json_extract(r.payload_json,'$.delegatedTaskId'),json_extract(t.payload_json,'$.forkedFrom.nodeId'))=w.subagent_id
    ), assignments AS (
      SELECT subagent_id, run_id, thread_id, child_thread_id, started_at, completed_at, status, payload_json,
        ${rootRole} AS role, 'boss' AS parent_role, NULL AS parent_member FROM root_work
      UNION ALL
      SELECT subagent_id, run_id, thread_id, child_thread_id, started_at, completed_at, status, payload_json,
        'worker', 'manager', parent_member_id FROM worker_work
    ), dispatches AS (
      SELECT s.*, COALESCE(
        CASE WHEN json_extract(s.payload_json,'$.createdBy')='user' THEN COALESCE((
          SELECT json_extract(original.payload_json,'$.prompt')
          FROM orchestration_v2_projection_messages m
          JOIN json_each(m.payload_json,'$.context.records') context
          JOIN orchestration_v2_projection_turn_items item ON item.thread_id=s.child_thread_id
            AND item.turn_item_id=json_extract(context.value,'$.itemId')
          JOIN orchestration_v2_projection_runs run ON run.thread_id=item.thread_id AND run.run_id=item.run_id
          JOIN orchestration_v2_projection_threads child ON child.thread_id=item.thread_id
          JOIN orchestration_v2_projection_subagents original
            ON original.subagent_id=COALESCE(json_extract(run.payload_json,'$.delegatedTaskId'),
              json_extract(child.payload_json,'$.forkedFrom.nodeId'))
            AND original.thread_id=s.thread_id AND original.child_thread_id=s.child_thread_id
          WHERE m.thread_id=s.child_thread_id AND m.created_at=s.started_at
            AND json_extract(context.value,'$.kind')='response'
            AND original.started_at<s.started_at LIMIT 1
        ), (
          SELECT json_extract(original.payload_json,'$.prompt')
          FROM orchestration_v2_projection_subagents original
          WHERE original.thread_id=s.thread_id AND original.child_thread_id=s.child_thread_id
            AND original.started_at<s.started_at
            AND COALESCE(json_extract(original.payload_json,'$.createdBy'),'agent')='agent'
          ORDER BY original.started_at DESC,original.rowid DESC LIMIT 1
        ), json_extract(s.payload_json,'$.title')) END, json_extract(s.payload_json,'$.prompt'),'') AS brief FROM assignments s
      WHERE json_type(s.payload_json,'$.quote') IS NULL
        AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r
          JOIN orchestration_v2_projection_messages m ON m.message_id=json_extract(r.payload_json,'$.userMessageId')
          WHERE r.thread_id=s.child_thread_id AND json_extract(r.payload_json,'$.delegatedTaskId')=s.subagent_id
            AND (m.message_id GLOB 'async-answer:*' OR json_type(m.payload_json,'$.notification')='object'))
    ), originals AS (
      SELECT i.turn_item_id, i.thread_id, x.actor_role, x.member, x.parent_member, i.payload_json AS item,
        req.runtime_request_id AS request_id,
        CASE WHEN i.status='completed' AND COALESCE(req.status,'resolved')='resolved'
          AND COALESCE(json_extract(req.payload_json,'$.decision'),'') NOT IN ('cancel','decline')
          THEN json_extract(i.payload_json,'$.questionAnswer.answers') END AS item_answers,
        COALESCE(req.created_at,json_extract(i.payload_json,'$.startedAt')) AS asked
      FROM related x
      JOIN orchestration_v2_projection_turn_items i ON i.run_id=x.run_id AND i.thread_id=x.thread_id AND i.type='user_input_request'
      LEFT JOIN orchestration_v2_projection_runtime_requests req ON req.runtime_request_id=json_extract(i.payload_json,'$.requestId')
        AND req.thread_id=x.thread_id AND req.kind='user_input'
      WHERE json_extract(req.payload_json,'$.delegatedQuestion') IS NULL
        AND i.run_id NOT IN (SELECT value FROM json_each(${sharedRuns}))
    ), cards(origin,thread_id,request_id,depth) AS (
      SELECT turn_item_id,thread_id,request_id,0 FROM originals
      UNION ALL
      SELECT c.origin,proxy.thread_id,proxy.runtime_request_id,c.depth+1
      FROM cards c JOIN orchestration_v2_projection_runtime_requests proxy
        ON proxy.thread_id IN (${input.root},${managerThreadId}) AND proxy.kind='user_input'
        AND json_extract(proxy.payload_json,'$.delegatedQuestion.threadId')=c.thread_id
        AND json_extract(proxy.payload_json,'$.delegatedQuestion.requestId')=c.request_id
      JOIN orchestration_v2_projection_turn_items card ON card.node_id=proxy.node_id AND card.thread_id=proxy.thread_id
        AND card.type='user_input_request' AND json_extract(card.payload_json,'$.requestId')=proxy.runtime_request_id
      JOIN orchestration_v2_projection_runs r ON r.run_id=card.run_id AND r.status!='rolled_back'
      WHERE c.depth<2
    ), resolutions AS (
      SELECT c.origin,c.thread_id,c.request_id,req.resolved_at,req.payload_json,
        CASE WHEN json_extract(req.payload_json,'$.answerAuthor') IS NULL THEN (
          SELECT e.command_id FROM orchestration_events e WHERE e.aggregate_kind='thread'
            AND e.stream_id=c.thread_id AND e.event_type='runtime-request.updated'
            AND e.occurred_at=req.resolved_at AND json_extract(e.payload_json,'$.id')=c.request_id
            AND json_extract(e.payload_json,'$.status')='resolved' ORDER BY e.sequence DESC LIMIT 1
        ) END AS historical_command,
        ROW_NUMBER() OVER (PARTITION BY c.origin ORDER BY c.depth DESC,req.resolved_at,c.request_id) AS priority
      FROM cards c JOIN orchestration_v2_projection_runtime_requests req ON req.runtime_request_id=c.request_id
      WHERE req.status='resolved' AND json_type(req.payload_json,'$.answers')='object'
        AND COALESCE(json_extract(req.payload_json,'$.decision'),'') NOT IN ('cancel','decline')
    ), questions AS (
      SELECT o.*,r.thread_id AS response_thread,r.request_id AS response_request,json_extract(q.value,'$.id') AS qid,json_extract(q.value,'$.question') AS question,
        COALESCE(r.resolved_at,json_extract(o.item,'$.completedAt')) AS answered,
        COALESCE(json_extract(r.payload_json,'$.answers'),o.item_answers) AS answers,
        COALESCE(json_extract(r.payload_json,'$.answerAuthor.type'), CASE
          WHEN r.historical_command GLOB 'mcp:*' THEN 'agent'
          WHEN r.historical_command GLOB '????????-????-4???-????-????????????' THEN 'user'
          ELSE 'unknown' END) AS answer_author,
        json_extract(r.payload_json,'$.answerAuthor.threadId') AS answer_thread
      FROM originals o JOIN json_each(o.item,'$.questions') q
      LEFT JOIN resolutions r ON r.origin=o.turn_item_id AND r.priority=1
    ), answers AS (
      SELECT 'answer/'||q.turn_item_id||'/'||q.qid AS id, q.*, CASE
        WHEN a.type='text' THEN a.value WHEN a.type IN ('array','object') THEN
          (SELECT group_concat(value,char(10)) FROM json_each(CASE WHEN a.type='array' THEN a.value
            ELSE json_extract(a.value,'$.answers') END) WHERE type='text') END AS body
      FROM questions q JOIN json_each(q.answers) a ON a.key=q.qid WHERE q.answered IS NOT NULL
    ), events(id, at, rank, kind, actorRole, memberId, parentMemberId, text,sourceThreadId,sourceId) AS (
      SELECT 'input/'||m.message_id, m.created_at, 0, 'request', 'user', x.member, x.parent_member, json_extract(m.payload_json,'$.text'), m.thread_id, m.message_id
        FROM related x JOIN orchestration_v2_projection_messages m ON m.run_id=x.run_id AND m.thread_id=x.thread_id
        WHERE m.role='user' AND COALESCE(json_extract(m.payload_json,'$.createdBy'),'user')='user'
          AND json_type(m.payload_json,'$.notification') IS NULL AND json_type(m.payload_json,'$.idleCompaction') IS NULL
          AND json_type(m.payload_json,'$.delegatedCompletion') IS NULL AND json_type(m.payload_json,'$.senderThreadId') IS NOT 'text'
          AND m.message_id NOT GLOB 'async-answer:*'
          AND (x.run_id NOT IN (SELECT value FROM json_each(${sharedRuns}))
            OR m.message_id=(SELECT m0.message_id FROM orchestration_v2_projection_messages m0
              WHERE m0.thread_id=x.thread_id AND m0.run_id=x.run_id AND m0.role='user'
              ORDER BY m0.created_at,m0.rowid LIMIT 1))
      UNION ALL
      SELECT 'dispatch/'||s.subagent_id, s.started_at, 1, 'dispatch', s.parent_role, s.subagent_id, s.parent_member,
        s.brief, s.thread_id, s.subagent_id FROM dispatches s
        WHERE COALESCE(json_extract(s.payload_json,'$.createdBy'),'agent')='agent'
      UNION ALL
      SELECT 'instruction/'||m.message_id,m.created_at,1,'dispatch',s.parent_role,s.subagent_id,s.parent_member,
        json_extract(m.payload_json,'$.text'),m.thread_id,m.message_id
      FROM related x JOIN assignments s ON s.subagent_id=x.member
      JOIN orchestration_v2_projection_runs r ON r.run_id=x.run_id
      JOIN orchestration_v2_projection_messages m ON m.thread_id=x.thread_id AND m.run_id=x.run_id AND m.role='user'
      WHERE json_extract(m.payload_json,'$.createdBy')='agent' AND json_extract(m.payload_json,'$.senderThreadId')=s.thread_id
        AND m.message_id NOT GLOB 'async-answer:*' AND json_extract(m.payload_json,'$.notification') IS NULL
        AND json_extract(m.payload_json,'$.delegatedCompletion') IS NULL AND length(trim(json_extract(m.payload_json,'$.text')))>0
        AND (m.message_id IS NOT json_extract(r.payload_json,'$.userMessageId')
          OR json_extract(m.payload_json,'$.text') IS NOT json_extract(s.payload_json,'$.prompt'))
      UNION ALL
      SELECT 'assistant/'||i.turn_item_id, COALESCE(json_extract(i.payload_json,'$.completedAt'),i.updated_at), 7,
        CASE WHEN i.turn_item_id=${input.summaryId} THEN 'summary' ELSE 'managerUpdate' END,
        'boss', CASE WHEN i.turn_item_id IS NOT ${input.summaryId} THEN (
          -- A root run can dispatch several workers. Attach progress only while its
          -- run identifies exactly one started assignment; never guess by wall time alone.
          SELECT MIN(d.subagent_id) FROM dispatches d
          WHERE d.thread_id=i.thread_id AND d.run_id=i.run_id
            AND d.started_at<=COALESCE(json_extract(i.payload_json,'$.completedAt'),i.updated_at)
          HAVING COUNT(*)=1
        ) END, NULL, json_extract(i.payload_json,'$.text'), i.thread_id, i.turn_item_id
        FROM related x JOIN orchestration_v2_projection_turn_items i ON i.thread_id=x.thread_id AND i.run_id=x.run_id
        WHERE x.actor_role='boss' AND x.run_id NOT IN (SELECT value FROM json_each(${sharedRuns}))
          AND i.type='assistant_message' AND i.status='completed'
          AND COALESCE(json_extract(i.payload_json,'$.phase'),'final_answer') IN ('commentary','final_answer')
          AND trim(json_extract(i.payload_json,'$.text'))!=${quietChildReceipt}
      UNION ALL
      -- Role-less historical assignments and managers retain their local progress.
      SELECT 'assistant/'||i.turn_item_id, COALESCE(json_extract(i.payload_json,'$.completedAt'),i.updated_at), 3,
        CASE WHEN x.actor_role='worker' THEN 'workerUpdate' ELSE 'managerUpdate' END,x.actor_role,x.member,NULL,json_extract(i.payload_json,'$.text'),i.thread_id,i.turn_item_id
      FROM related x JOIN root_work s ON s.subagent_id=x.member AND s.child_thread_id=x.thread_id
      JOIN orchestration_v2_projection_turn_items i ON i.thread_id=x.thread_id AND i.run_id=x.run_id
      WHERE ${includeLocalProgress}=1
        AND x.actor_role IN ('manager','worker') AND i.type='assistant_message' AND i.status='completed'
        AND COALESCE(json_extract(i.payload_json,'$.phase'),'final_answer') IN ('commentary','final_answer')
        AND trim(json_extract(i.payload_json,'$.text'))!=${quietChildReceipt}
        AND trim(json_extract(i.payload_json,'$.text')) IS NOT trim(json_extract(s.payload_json,'$.result'))
        AND NOT EXISTS (SELECT 1 FROM core_task_progress p WHERE p.subagent_id=s.subagent_id
          AND p.detail=trim(json_extract(i.payload_json,'$.text')))
        AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.thread_id=s.thread_id
          AND m.role='user' AND json_extract(m.payload_json,'$.senderThreadId')=x.thread_id
          AND m.created_at>=s.started_at AND (s.completed_at IS NULL OR m.created_at<=s.completed_at)
          AND trim(json_extract(m.payload_json,'$.text'))=trim(json_extract(i.payload_json,'$.text')))
      UNION ALL
      SELECT 'note/'||m.message_id, m.created_at, 3,
        CASE WHEN s.role='worker' THEN 'workerUpdate' ELSE 'managerUpdate' END,
        s.role, s.subagent_id, s.parent_member, json_extract(m.payload_json,'$.text'), m.thread_id, m.message_id
        FROM assignments s JOIN orchestration_v2_projection_messages m ON m.thread_id=s.thread_id AND m.role='user'
          AND json_extract(m.payload_json,'$.senderThreadId')=s.child_thread_id AND json_extract(m.payload_json,'$.createdBy')='agent'
          AND m.created_at>=s.started_at AND (s.completed_at IS NULL OR m.created_at<=s.completed_at)
        LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id
        WHERE (r.status IS NULL OR r.status!='rolled_back') AND json_extract(m.payload_json,'$.notification') IS NULL
          AND json_extract(m.payload_json,'$.delegatedCompletion') IS NULL
          AND trim(json_extract(m.payload_json,'$.text')) IS NOT trim(json_extract(s.payload_json,'$.result'))
          AND NOT EXISTS (SELECT 1 FROM core_task_progress p WHERE ${includeLocalProgress}=1
            AND p.subagent_id=s.subagent_id AND trim(json_extract(m.payload_json,'$.text'))=p.detail)
          AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents other WHERE other.thread_id=s.thread_id
            AND other.child_thread_id=s.child_thread_id AND other.subagent_id!=s.subagent_id AND m.created_at>=other.started_at
            AND (other.completed_at IS NULL OR m.created_at<=other.completed_at))
      UNION ALL
      SELECT 'progress/'||p.id, p.at, 3, CASE WHEN s.role='worker' THEN 'workerUpdate' ELSE 'managerUpdate' END,
        s.role, s.subagent_id, s.parent_member, p.detail, s.thread_id, CAST(p.id AS TEXT)
        FROM assignments s JOIN core_task_progress p ON p.subagent_id=s.subagent_id
        WHERE ${includeLocalProgress}=1
      UNION ALL
      SELECT 'finish/'||subagent_id, completed_at, 5, CASE WHEN status='completed' THEN 'delivery' ELSE status END,
        role, subagent_id, parent_member, COALESCE(json_extract(payload_json,'$.result'),''), thread_id, subagent_id
        FROM assignments WHERE status IN ('completed','failed','interrupted','cancelled')
      UNION ALL
      SELECT 'receipt/'||m.message_id||'/'||s.subagent_id, m.created_at, 6, 'received', 'boss', s.subagent_id, NULL, '', m.thread_id, m.message_id
        FROM related x JOIN orchestration_v2_projection_messages m ON x.actor_role='boss' AND m.run_id=x.run_id AND m.thread_id=x.thread_id
        JOIN json_each(m.payload_json,'$.delegatedCompletion.taskIds') ids JOIN root_work s ON s.subagent_id=ids.value
      UNION ALL
      SELECT 'receipt/'||m.message_id||'/'||w.subagent_id, m.created_at, 6, 'received', 'manager', w.subagent_id, w.parent_member_id, '', m.thread_id, m.message_id
        FROM related x JOIN orchestration_v2_projection_messages m ON x.actor_role='manager' AND m.run_id=x.run_id AND m.thread_id=x.thread_id
        JOIN json_each(m.payload_json,'$.delegatedCompletion.taskIds') ids JOIN worker_work w ON w.subagent_id=ids.value
      UNION ALL
      SELECT 'ask/'||turn_item_id||'/'||qid, asked, 2, 'question', actor_role, member, parent_member, question,thread_id,turn_item_id FROM questions
      UNION ALL
      SELECT id, answered, 4, 'answer', answer_author, member, parent_member, body,COALESCE(response_thread,thread_id),COALESCE(response_request,turn_item_id) FROM answers
    )
    SELECT e.*,a.answer_author AS answerRole,a.answer_thread AS answerThreadId,
      d.run_id AS dispatchRun,d.started_at AS dispatchAt,d.brief AS dispatchText,COUNT(*) OVER() AS total FROM events e
      LEFT JOIN answers a ON e.kind IN ('answer','question') AND a.id=CASE WHEN e.kind='question' THEN 'answer/'||substr(e.id,5) ELSE e.id END
      LEFT JOIN dispatches d ON d.subagent_id=e.memberId
      WHERE (e.kind NOT IN ('answer','question','workerUpdate','managerUpdate') OR length(trim(text))>0)
        AND NOT EXISTS (SELECT 1 FROM assignments s WHERE s.subagent_id=e.memberId AND json_type(s.payload_json,'$.quote')='object')
      ORDER BY at IS NULL,at,rank,e.id LIMIT 24 OFFSET ${input.offset}`;

  const withModel = (member: CoreTaskMember) => ({
    ...member,
    model: member.model ?? null,
  });
  const comments = yield* sql<
    Omit<NonNullable<CoreTaskActivity["comments"]>[number], "notified"> & { notified: number }
  >`
    SELECT s.subagent_id AS memberId, COALESCE(json_extract(s.payload_json,'$.quote.delegatedTaskId'),s.subagent_id) AS quotedMemberId,
      COALESCE(json_extract(s.payload_json,'$.quote.snippet'), (
        SELECT group_concat(COALESCE(json_extract(context.value,'$.citation.text'),json_extract(context.value,'$.label')),char(10))
        FROM orchestration_v2_projection_messages m JOIN json_each(m.payload_json,'$.context.records') context
        WHERE m.thread_id=s.child_thread_id AND m.created_at=s.started_at AND json_extract(context.value,'$.kind')='response'
      ),'') AS snippet,
      json_extract(s.payload_json,'$.prompt') AS text,
      CASE WHEN json_type(s.payload_json,'$.quote')='object' THEN json_extract(s.payload_json,'$.result') END AS result, s.status, s.started_at AS at,
      json_extract(s.payload_json,'$.completionDelivery.state') IN ('delivered','acknowledged') AS notified
    FROM json_each(${encodeIds(allMemberList.map((member) => member.id))}) wanted
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
    WHERE json_type(s.payload_json,'$.quote')='object' OR json_extract(s.payload_json,'$.createdBy')='user' ORDER BY s.started_at,s.rowid`;

  const membersById = new Map(allMemberList.map((member) => [member.id, member]));
  // Receipts and file references can precede every event on the current page.
  const receipts =
    !input.isThreeTier && input.members.length > 1
      ? yield* sql<{
          memberId: NodeId;
          receivedAt: string;
          runId: string;
          result: string;
          cwd: string;
        }>`
    SELECT s.subagent_id AS memberId,m.created_at AS receivedAt,m.run_id AS runId,
      CASE WHEN s.status='completed' THEN COALESCE(json_extract(s.payload_json,'$.result'),'') ELSE '' END AS result,
      COALESCE(p.workspace_root,'') AS cwd
    FROM json_each(${encodeIds(input.runIds)}) r
    JOIN orchestration_v2_projection_messages m ON m.run_id=r.value AND m.thread_id=${input.root} AND m.role='user'
    JOIN json_each(m.payload_json,'$.delegatedCompletion.taskIds') ids
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=ids.value AND s.thread_id=m.thread_id
    LEFT JOIN projection_projects p ON p.project_id=${input.projectId}
    WHERE s.subagent_id IN (SELECT value FROM json_each(${rootMemberIds}))
      AND s.completed_at<=m.created_at ORDER BY m.created_at,s.subagent_id`
      : [];
  const reports = receipts.map(({ result, ...receipt }) => ({
    ...receipt,
    files: mentionedFiles(result, receipt.cwd),
  }));
  type Dispatch = NonNullable<CoreTaskActivity["dispatches"]>[number];
  const dispatches = new Map<NodeId, Dispatch>();
  const quotedRounds = comments.length
    ? yield* sql<Dispatch>`
    SELECT s.subagent_id AS memberId,s.started_at AS at,COALESCE(json_extract(s.payload_json,'$.prompt'),'') AS text
    FROM json_each(${encodeIds(comments.filter((comment) => comment.memberId !== comment.quotedMemberId).map((comment) => comment.quotedMemberId))}) wanted
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
    WHERE s.subagent_id IN (SELECT value FROM json_each(${encodeIds(allMemberList.map((member) => member.id))}))`
    : [];
  for (const { memberId, dispatchAt, dispatchText, dispatchRun } of rows) {
    if (!memberId || dispatchText === null || dispatches.has(memberId)) continue;
    const references = reports.length
      ? mentionedFiles(dispatchText, reports[0]!.cwd)
      : new Set<string>();
    const sources = new Map<NodeId, { memberId: NodeId; files: string[] }>();
    for (const report of reports) {
      if (!dispatchAt || report.receivedAt > dispatchAt || report.memberId === memberId) continue;
      const files = [...report.files].filter((path) => references.has(path));
      if (files.length || report.runId === dispatchRun) {
        sources.set(report.memberId, { memberId: report.memberId, files });
      }
    }
    dispatches.set(memberId, {
      memberId,
      at: dispatchAt,
      text: dispatchText,
      ...(sources.size ? { sources: [...sources.values()] } : {}),
    });
  }
  for (const round of quotedRounds)
    if (!dispatches.has(round.memberId)) dispatches.set(round.memberId, round);
  return {
    taskId: input.taskId,
    rootThreadId: input.root,
    title: input.title,
    number: input.number,
    manager: input.manager ? withModel(input.manager) : null,
    workers: input.workers.map(withModel),
    members: allMemberList.map(withModel),
    dispatches: [...dispatches.values()],
    comments: comments.map((comment) => {
      const references: string[] = [];
      const text = replaceComposerContextReferences(comment.text, (ref) => {
        if (ref.kind !== "response") return ref.label;
        references.push(ref.label);
        return "";
      }).trim();
      return {
        ...comment,
        notified: !!comment.notified,
        snippet: comment.snippet || references.join("\n"),
        text,
      };
    }),
    entries: rows.map(
      ({
        id,
        at,
        kind,
        actorRole,
        memberId,
        parentMemberId,
        text,
        answerThreadId,
        answerRole,
        sourceThreadId,
        sourceId,
      }) => {
        const member = {
          role: memberId ? (membersById.get(memberId)?.role ?? "worker") : "boss",
          id: memberId,
        } as const;
        const parent = { role: parentMemberId ? "manager" : "boss", id: parentMemberId } as const;
        const human = { role: "user", id: null } as const;
        type Participant = { role: CoreTaskActorRole; id: NodeId | null };
        let respondent: Participant = { role: answerRole ?? "unknown", id: null };
        if (answerRole === "agent" && answerThreadId) {
          if (answerThreadId === input.root) respondent = { role: "boss", id: null };
          else if (answerThreadId === managerThreadId)
            respondent = { role: "manager", id: parentMemberId ?? input.manager?.id ?? null };
          else {
            const sender = allMemberList.find((member) => member.threadId === answerThreadId);
            if (sender?.role) respondent = { role: sender.role, id: sender.id };
          }
        }
        let author: Participant = { role: actorRole, id: memberId };
        let recipient: Participant | null = memberId ? parent : human;
        switch (kind) {
          case "managerUpdate":
            if (actorRole === "boss") {
              // memberId associates the round; the root still speaks to the user.
              author = { role: "boss", id: null };
              recipient = human;
            } else if (sourceThreadId === managerThreadId) recipient = null;
            break;
          case "request":
            author = human;
            recipient = member;
            break;
          case "dispatch":
            author = parent;
            recipient = member;
            break;
          case "received":
            author = parent;
            recipient = null;
            break;
          case "delivery":
          case "failed":
          case "interrupted":
          case "cancelled":
            recipient = null;
            break;
          case "question":
            recipient = respondent.role === "unknown" ? human : respondent;
            break;
          case "answer":
            author = respondent;
            recipient = member;
            break;
        }
        return {
          id,
          at,
          kind,
          actorRole: author.role,
          memberId,
          text:
            kind === "failed" ? (text?.split(failureContextSeparator, 1)[0] ?? "") : (text ?? ""),
          sourceThreadId,
          sourceId,
          ...(parentMemberId ? { parentMemberId } : {}),
          ...(author.id ? { actorMemberId: author.id } : {}),
          ...(recipient ? { recipientRole: recipient.role } : {}),
          ...(recipient?.id ? { recipientMemberId: recipient.id } : {}),
        };
      },
    ),
    total: rows[0]?.total ?? 0,
  } satisfies CoreTaskActivity;
});
