import type {
  CoreTaskActivity,
  CoreTaskActivityEntry,
  CoreTaskDiscussion,
  CoreTaskActorRole,
  CoreTaskMember,
  NodeId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { CORE_TASK_ACTIVITY_PAGE_SIZE } from "@t3tools/contracts";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import {
  extractMarkdownLinkHrefs,
  parseMarkdownFileLink,
  resolveMarkdownFileLinkTarget,
} from "@t3tools/shared/markdownLinks";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { readCoreModelHistory } from "./CoreModelHistory.ts";
import { readTaskUsage } from "./CoreTaskUsage.ts";

const decodeEvidencePaths = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeReuseTimes = Schema.encodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const sentItemPayload = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      toolName: Schema.optionalKey(Schema.NullOr(Schema.String)),
      output: Schema.optionalKey(Schema.Unknown),
    }),
  ),
);
const encodeSentMessages = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        at: Schema.String,
        text: Schema.String,
      }),
    ),
  ),
);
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
  sharedUsageRuns: readonly string[];
  resolveSourceTask: (assignment: NodeId) => CoreTaskActivity["members"][number]["sourceTask"];
  unsuccessfulWakes: readonly string[];
  members: readonly CoreTaskMember[];
  workerSubagents: readonly CoreTaskMember[];
  summaryId: TurnItemId | null;
  offset: number;
  progressOnly: boolean;
  discussions?: ReadonlyMap<string, CoreTaskDiscussion> | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rootMemberIds = encodeIds(input.members.map((m) => m.id));
  const workerMemberIds = encodeIds(input.workerSubagents.map((m) => m.id));
  const allMemberList = [...input.members, ...input.workerSubagents];
  const allMemberIds = encodeIds(allMemberList.map((member) => member.id));
  const discussionIds = input.progressOnly
    ? new Set(
        (yield* sql<{ id: NodeId }>`
    SELECT s.subagent_id AS id FROM json_each(${allMemberIds}) wanted
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
    WHERE json_extract(s.payload_json,'$.createdBy')='user' OR json_type(s.payload_json,'$.quote')='object'`).map(
          (row) => row.id,
        ),
      )
    : new Set<NodeId>();
  const discussionKeys = encodeIds([...discussionIds]);
  const shownDiscussions = encodeIds([...(input.discussions?.keys() ?? [])]);
  const managerThreadId = input.managerThreadId;
  const rootRole = input.isThreeTier ? "manager" : "worker";
  const includeLocalProgress = input.includeLocalProgress && !input.progressOnly ? 1 : 0;
  const scopedDispatches = input.taskId.startsWith("task:") ? 1 : 0;
  const sharedRuns = encodeIds(input.sharedDispatchRuns);
  // A fork identifies the initial assignment, not the lifetime owner of a reusable worker.
  // Preserve older single-owner continuations, but never invent a stage after redispatch.
  const boardTaskKey = input.taskId.slice(input.taskId.indexOf(":") + 1);
  // Read the first competing assignment per selected fork outside the recursive query:
  // expanding that check inside related/dispatches exceeds SQLite's subquery-depth limit.
  const reuse = yield* sql<{ child: string; since: string }>`
    SELECT first.child_thread_id AS child,MIN(COALESCE(other.started_at,'')) AS since
    FROM json_each(${allMemberIds}) wanted
    JOIN orchestration_v2_projection_subagents first ON first.subagent_id=wanted.value
    JOIN orchestration_v2_projection_threads t ON t.thread_id=first.child_thread_id
      AND t.project_id=${input.projectId} AND t.deleted_at IS NULL
      AND json_extract(t.payload_json,'$.forkedFrom.nodeId')=first.subagent_id
    JOIN orchestration_v2_projection_subagents other
      ON other.child_thread_id=t.thread_id AND other.thread_id=first.thread_id
      AND other.origin='app_owned' AND other.subagent_id!=first.subagent_id
    GROUP BY first.child_thread_id`;
  const reusedAt = encodeReuseTimes(
    Object.fromEntries(reuse.map(({ child, since }) => [child, since])),
  );
  const workerRunAssignment = sql`COALESCE(json_extract(r.payload_json,'$.delegatedTaskId'), CASE
    WHEN (json_extract(r.payload_json,'$.projectTaskThreadId') IS NULL
      OR json_extract(r.payload_json,'$.projectTaskThreadId')=${boardTaskKey})
      AND (r.ordinal=1 OR COALESCE(r.requested_at<json_extract(${reusedAt},'$.'||json_quote(t.thread_id)),1))
    THEN json_extract(t.payload_json,'$.forkedFrom.nodeId') END)`;

  const sentItems = yield* sql<{ id: string; at: string; payload: string }>`
    SELECT i.turn_item_id AS id, COALESCE(json_extract(i.payload_json,'$.completedAt'),i.updated_at) AS at,
      i.payload_json AS payload
    FROM json_each(${encodeIds(input.runIds)}) wanted
    JOIN orchestration_v2_projection_turn_items i ON i.run_id=wanted.value AND i.thread_id=${input.root}
    WHERE i.type='dynamic_tool' AND i.status='completed' AND i.payload_json LIKE '%sentMessage%'
      AND i.run_id NOT IN (SELECT value FROM json_each(${sharedRuns}))`;
  const sentMessages = sentItems.flatMap(({ id, at, payload }) => {
    const { toolName, output } = sentItemPayload(payload);
    const text = sentMessageFromToolItem({ toolName, output });
    return text ? [{ id, at, text }] : [];
  });

  // Expand up to 2 delegation hops: Boss (root) -> Task Manager -> Execution Workers.
  // For legacy 2-tier tasks (managerThreadId IS NULL), worker_work is empty and child runs stay scoped per assignment.
  // Drive history lookups from the selected runs so SQLite seeks their items instead of scanning other chats.
  const relatedRuns = sql`
    WITH RECURSIVE root_work AS (
      SELECT s.*, s.rowid AS sort_rowid FROM json_each(${rootMemberIds}) wanted
      JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
      WHERE s.origin='app_owned' AND s.thread_id=${input.root}
    ), worker_work AS (
      SELECT s.*,
        COALESCE(
          (SELECT rw.subagent_id FROM root_work rw WHERE rw.subagent_id=json_extract(mr.payload_json,'$.delegatedTaskId')),
          (SELECT rw.subagent_id FROM root_work rw
           WHERE rw.started_at<=s.started_at
           ORDER BY rw.started_at DESC, rw.sort_rowid DESC LIMIT 1),
          (SELECT rw.subagent_id FROM root_work rw ORDER BY rw.started_at, rw.sort_rowid LIMIT 1)
        ) AS parent_member_id
      FROM json_each(${workerMemberIds}) wanted
      JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
      LEFT JOIN orchestration_v2_projection_runs mr ON mr.thread_id=s.thread_id AND mr.run_id=s.run_id
      WHERE s.origin='app_owned' AND ${managerThreadId} IS NOT NULL AND s.thread_id=${managerThreadId}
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
        AND ${workerRunAssignment}=s.subagent_id
      WHERE ${managerThreadId} IS NULL
      UNION ALL
      SELECT r.thread_id, r.run_id, 'worker', s.subagent_id, s.parent_member_id
      FROM worker_work s
      JOIN orchestration_v2_projection_threads t ON t.thread_id=s.child_thread_id
        AND t.project_id=${input.projectId} AND t.deleted_at IS NULL
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.status!='rolled_back'
        AND ${workerRunAssignment}=s.subagent_id
    )`;
  const usage = yield* readTaskUsage(
    relatedRuns,
    encodeIds(input.sharedUsageRuns),
    input.isThreeTier ? null : boardTaskKey,
    input.projectId,
  );
  const evidence = input.discussions
    ? yield* sql<{ memberId: NodeId; commands: number; searches: number; paths: string }>`
    ${relatedRuns}
    SELECT x.member AS memberId,
      SUM(i.type='command_execution' AND json_extract(i.payload_json,'$.exitCode')=0) AS commands,
      SUM(i.type IN ('web_search','file_search')) AS searches,
      json_group_array(DISTINCT json_extract(i.payload_json,'$.fileName')) FILTER(WHERE i.type='file_change') AS paths
    FROM related x CROSS JOIN orchestration_v2_projection_turn_items i
    WHERE x.member IS NOT NULL AND i.thread_id=x.thread_id AND i.run_id=x.run_id AND i.status='completed'
      AND i.type IN ('file_change','file_search','command_execution','web_search')
    GROUP BY x.member`
    : [];
  const rows = yield* sql<
    Omit<CoreTaskActivityEntry, "actorRole" | "parentMemberId" | "receivedAt" | "userFacing"> & {
      actorRole: CoreTaskActorRole;
      parentMemberId: NodeId | null;
      answerThreadId: ThreadId | null;
      answerRole: CoreTaskActorRole | null;
      sourceThreadId: ThreadId;
      sourceId: string;
      receivedAt: string | null;
      userFacing: number | null;
      dispatchAt: string | null;
      dispatchText: string | null;
      dispatchRun: string | null;
      total: number;
      latestDelivery: number | null;
      latestDiscussion: number | null;
      latestFailure: number | null;
      latestStop: number | null;
    }
  >`
    ${relatedRuns}, assignments AS (
      SELECT subagent_id, run_id, thread_id, child_thread_id, started_at, completed_at, status, payload_json,
        ${rootRole} AS role, 'boss' AS parent_role, NULL AS parent_member FROM root_work
      UNION ALL
      SELECT subagent_id, run_id, thread_id, child_thread_id, started_at, completed_at, status, payload_json,
        'worker', 'manager', parent_member_id FROM worker_work
    ), discussion_edges AS (
      SELECT s.subagent_id AS child, parent.subagent_id AS previous
      -- This recursive walk needs only two scoped IDs. Expanding the full assignments
      -- union twice here exceeds SQLite 3.54's subquery-depth limit before it can run.
      FROM json_each(${input.discussions ? "[]" : discussionKeys}) wanted
      JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
      JOIN orchestration_v2_projection_subagents parent
        ON parent.subagent_id=COALESCE(json_extract(s.payload_json,'$.followupToAssignmentId'),
          json_extract(s.payload_json,'$.quote.delegatedTaskId'))
        AND parent.thread_id=s.thread_id AND parent.child_thread_id=s.child_thread_id
      WHERE (
        s.thread_id=${input.root}
        AND s.subagent_id IN (SELECT value FROM json_each(${rootMemberIds}))
        AND parent.subagent_id IN (SELECT value FROM json_each(${rootMemberIds}))
      ) OR (
        s.thread_id=${managerThreadId}
        AND s.subagent_id IN (SELECT value FROM json_each(${workerMemberIds}))
        AND parent.subagent_id IN (SELECT value FROM json_each(${workerMemberIds}))
        AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs mr
          WHERE mr.thread_id=s.thread_id AND mr.run_id IN (s.run_id,parent.run_id) AND mr.status='rolled_back')
      )
    ), result_owners(member, owner) AS (
      SELECT subagent_id,subagent_id FROM assignments
      WHERE ${input.progressOnly ? 1 : 0}=0 OR subagent_id NOT IN (SELECT value FROM json_each(${discussionKeys}))
      UNION
      SELECT e.child,r.owner FROM result_owners r JOIN discussion_edges e ON e.previous=r.member
    ), completed_results AS (
      SELECT s.*, trim(json_extract(s.payload_json,'$.result'), char(9,10,11,12,13,32,160)) AS body
      FROM assignments s WHERE s.status='completed'
    ), deliveries AS (
      SELECT s.*,r.owner,ROW_NUMBER() OVER (
        PARTITION BY r.owner ORDER BY s.started_at DESC,s.completed_at DESC,s.subagent_id DESC
      ) AS priority
      FROM result_owners r JOIN completed_results s ON s.subagent_id=r.member
      WHERE r.owner=r.member OR (
        length(s.body)>0 AND s.body!=${quietChildReceipt}
        AND s.body NOT GLOB 'Child task completed without an assistant result.*'
        AND s.body NOT GLOB
          ('Requested model *; the provider reported running *.'||char(10,10)||'Child task completed without an assistant result.*')
        AND NOT (s.body GLOB ('Requested model *; the provider reported running *.'||char(10,10)||'*')
          AND substr(s.body,instr(s.body,char(10,10))+2)=${quietChildReceipt})
      )
    ), completion_receipts AS (
      SELECT s.subagent_id AS member, s.parent_member, s.parent_role, s.status, m.message_id, m.thread_id, m.created_at
      FROM related x CROSS JOIN orchestration_v2_projection_messages m
        ON m.run_id=x.run_id AND m.thread_id=x.thread_id AND m.role='user'
      JOIN json_each(m.payload_json,'$.delegatedCompletion.taskIds') ids
      JOIN assignments s ON s.subagent_id=ids.value AND s.thread_id=x.thread_id AND s.parent_role=x.actor_role
    ), first_receipts AS (
      SELECT member, MIN(created_at) AS receivedAt FROM completion_receipts
      WHERE status='completed' GROUP BY member
    ), completion_wakes AS (
      SELECT m.run_id, COUNT(DISTINCT ids.value) AS count, MIN(ids.value) AS member
      FROM related x CROSS JOIN orchestration_v2_projection_messages m
        ON x.actor_role='boss' AND m.run_id=x.run_id AND m.thread_id=x.thread_id AND m.role='user'
      JOIN json_each(m.payload_json,'$.delegatedCompletion.taskIds') ids
      GROUP BY m.run_id
    ), dispatches AS (
      SELECT s.*, COALESCE(
        CASE WHEN json_extract(s.payload_json,'$.createdBy')='user' THEN COALESCE((
          SELECT json_extract(original.payload_json,'$.prompt')
          FROM orchestration_v2_projection_messages m
          JOIN json_each(m.payload_json,'$.context.records') context
          JOIN orchestration_v2_projection_turn_items item ON item.thread_id=s.child_thread_id
            AND item.turn_item_id=json_extract(context.value,'$.itemId')
          JOIN orchestration_v2_projection_runs r ON r.thread_id=item.thread_id AND r.run_id=item.run_id
          JOIN orchestration_v2_projection_threads t ON t.thread_id=item.thread_id
          JOIN orchestration_v2_projection_subagents original
            ON original.subagent_id=${workerRunAssignment}
            AND original.thread_id=s.thread_id AND original.child_thread_id=s.child_thread_id
          WHERE m.thread_id=s.child_thread_id AND m.created_at=s.started_at
            AND json_extract(context.value,'$.kind')='response'
            AND (${scopedDispatches}=0 OR original.subagent_id IN (SELECT value FROM json_each(${allMemberIds})))
            AND original.started_at<s.started_at LIMIT 1
        ), (
          SELECT json_extract(original.payload_json,'$.prompt')
          FROM orchestration_v2_projection_subagents original
          WHERE original.thread_id=s.thread_id AND original.child_thread_id=s.child_thread_id
            AND original.started_at<s.started_at
            AND (${scopedDispatches}=0 OR original.subagent_id IN (SELECT value FROM json_each(${allMemberIds})))
            AND COALESCE(json_extract(original.payload_json,'$.createdBy'),'agent')='agent'
          ORDER BY original.started_at DESC,original.rowid DESC LIMIT 1
        ), json_extract(s.payload_json,'$.title')) END, json_extract(s.payload_json,'$.prompt'),'') AS brief FROM assignments s
      WHERE json_type(s.payload_json,'$.quote') IS NULL
        AND (json_extract(s.payload_json,'$.createdBy') IS NOT 'user' OR
          json_type(s.payload_json,'$.followupToAssignmentId') IS NULL)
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
      CROSS JOIN orchestration_v2_projection_turn_items i ON i.run_id=x.run_id AND i.thread_id=x.thread_id AND i.type='user_input_request'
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
        FROM related x CROSS JOIN orchestration_v2_projection_messages m ON m.run_id=x.run_id AND m.thread_id=x.thread_id
        WHERE m.role='user' AND COALESCE(json_extract(m.payload_json,'$.createdBy'),'user')='user'
          AND json_type(m.payload_json,'$.notification') IS NULL AND json_type(m.payload_json,'$.idleCompaction') IS NULL
          AND json_type(m.payload_json,'$.delegatedCompletion') IS NULL AND json_type(m.payload_json,'$.senderThreadId') IS NOT 'text'
          AND m.message_id NOT GLOB 'async-answer:*'
          AND NOT EXISTS (SELECT 1 FROM assignments s WHERE s.subagent_id=x.member
            AND json_extract(s.payload_json,'$.createdBy')='user'
            AND json_type(s.payload_json,'$.followupToAssignmentId')='text'
            AND m.message_id=(SELECT json_extract(r.payload_json,'$.userMessageId')
              FROM orchestration_v2_projection_runs r WHERE r.thread_id=x.thread_id AND r.run_id=x.run_id))
          AND (x.run_id NOT IN (SELECT value FROM json_each(${sharedRuns}))
            OR m.message_id=(SELECT m0.message_id FROM orchestration_v2_projection_messages m0
              WHERE m0.thread_id=x.thread_id AND m0.run_id=x.run_id AND m0.role='user'
              ORDER BY m0.created_at,m0.rowid LIMIT 1))
      UNION ALL
      SELECT 'comment/'||s.subagent_id, CASE WHEN ${input.discussions ? 1 : 0}=1 THEN COALESCE(s.completed_at,s.started_at) ELSE s.started_at END, 0, 'request', 'user', s.subagent_id,
        s.parent_member, json_extract(s.payload_json,'$.prompt'), s.thread_id, s.subagent_id
      FROM assignments s WHERE json_type(s.payload_json,'$.quote')='object'
        OR (json_extract(s.payload_json,'$.createdBy')='user'
          AND json_type(s.payload_json,'$.followupToAssignmentId')='text')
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
        'boss', CASE
          WHEN i.turn_item_id IS ${input.summaryId} THEN NULL
          WHEN wake.count IS NOT NULL THEN (
            SELECT s.subagent_id FROM root_work s WHERE wake.count=1 AND s.subagent_id=wake.member
          )
          ELSE (
            SELECT MIN(d.subagent_id) FROM dispatches d
            WHERE d.thread_id=i.thread_id AND d.run_id=i.run_id
              AND d.started_at<=COALESCE(json_extract(i.payload_json,'$.completedAt'),i.updated_at)
            HAVING COUNT(*)=1
          )
        END, NULL, json_extract(i.payload_json,'$.text'), i.thread_id, i.turn_item_id
        FROM related x CROSS JOIN orchestration_v2_projection_turn_items i ON i.thread_id=x.thread_id AND i.run_id=x.run_id
        LEFT JOIN completion_wakes wake ON wake.run_id=i.run_id
        WHERE x.actor_role='boss' AND x.run_id NOT IN (SELECT value FROM json_each(${sharedRuns}))
          AND i.type='assistant_message' AND i.status='completed'
          AND COALESCE(json_extract(i.payload_json,'$.phase'),'final_answer') IN ('commentary','partial_answer','final_answer')
          AND trim(json_extract(i.payload_json,'$.text'))!=${quietChildReceipt}
      UNION ALL
      SELECT 'error/'||i.turn_item_id, i.updated_at, 7, 'failed', 'boss', NULL, NULL,
        json_extract(i.payload_json,'$.failure.message'), i.thread_id, i.turn_item_id
        FROM related x CROSS JOIN orchestration_v2_projection_turn_items i ON i.thread_id=x.thread_id AND i.run_id=x.run_id
        WHERE x.actor_role='boss' AND x.run_id NOT IN (SELECT value FROM json_each(${sharedRuns}))
          AND i.type='error' AND length(trim(json_extract(i.payload_json,'$.failure.message')))>0
      UNION ALL
      SELECT 'wake/'||r.run_id, COALESCE(r.completed_at,r.requested_at), 7, r.status, 'boss', NULL,NULL,
        '', r.thread_id,r.run_id
        FROM json_each(${encodeIds(input.unsuccessfulWakes)}) wanted
        JOIN orchestration_v2_projection_runs r ON r.run_id=wanted.value AND r.thread_id=${input.root}
        WHERE r.status IN ('failed','cancelled','interrupted')
          AND r.run_id NOT IN (SELECT value FROM json_each(${sharedRuns}))
          AND (r.status!='failed' OR NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_turn_items i
            WHERE i.thread_id=r.thread_id AND i.run_id=r.run_id AND i.type='error'
              AND length(trim(json_extract(i.payload_json,'$.failure.message')))>0))
      UNION ALL
      -- A direct follow-up can end after the manager has delivered. Its original assignment stays closed.
      SELECT 'followup/'||r.run_id, COALESCE(r.completed_at,r.requested_at), 7, r.status, 'manager', x.member, NULL,
        CASE WHEN r.status='failed' THEN COALESCE((
          SELECT json_extract(i.payload_json,'$.failure.message')
          FROM orchestration_v2_projection_turn_items i
          WHERE i.thread_id=x.thread_id AND i.run_id=x.run_id AND i.type='error'
            AND length(trim(json_extract(i.payload_json,'$.failure.message')))>0
          ORDER BY i.ordinal DESC LIMIT 1
        ),'') ELSE '' END, r.thread_id, r.run_id
        FROM related x JOIN root_work s ON s.subagent_id=x.member
        JOIN orchestration_v2_projection_runs r ON r.thread_id=x.thread_id AND r.run_id=x.run_id
        WHERE x.actor_role='manager' AND r.status IN ('failed','interrupted','cancelled')
          AND COALESCE(r.completed_at,r.requested_at)>s.completed_at
          AND json_extract(r.payload_json,'$.delegatedTaskId') IS NULL
          AND (r.status!='interrupted' OR json_extract(r.payload_json,'$.delegationYieldAttemptId') IS NULL)
      UNION ALL
      SELECT 'sent/'||json_extract(value,'$.id'), json_extract(value,'$.at'), 7, 'managerUpdate',
        'boss', NULL, NULL, json_extract(value,'$.text'), ${input.root}, json_extract(value,'$.id')
        FROM json_each(${encodeSentMessages(sentMessages)})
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
          AND NOT EXISTS (SELECT 1 FROM core_task_progress p WHERE p.subagent_id=s.subagent_id
            AND trim(json_extract(m.payload_json,'$.text'))=p.detail)
          AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents other WHERE other.thread_id=s.thread_id
            AND other.child_thread_id=s.child_thread_id AND other.subagent_id!=s.subagent_id AND m.created_at>=other.started_at
            AND (other.completed_at IS NULL OR m.created_at<=other.completed_at))
      UNION ALL
      SELECT 'progress/'||p.id, p.at, 3, CASE WHEN s.role='worker' THEN 'workerUpdate' ELSE 'managerUpdate' END,
        s.role, s.subagent_id, s.parent_member, p.detail, s.thread_id, CAST(p.id AS TEXT)
        FROM assignments s JOIN core_task_progress p ON p.subagent_id=s.subagent_id
      UNION ALL
      SELECT 'finish/'||subagent_id, completed_at, 5, 'delivery',
        role, owner, parent_member, COALESCE(json_extract(payload_json,'$.result'),''), thread_id, subagent_id
        FROM deliveries WHERE priority=1
      UNION ALL
      SELECT 'finish/'||subagent_id, completed_at, 5, status,
        role, subagent_id, parent_member, COALESCE(json_extract(payload_json,'$.result'),''), thread_id, subagent_id
        FROM assignments WHERE status IN ('failed','interrupted','cancelled')
      UNION ALL
      SELECT 'receipt/'||message_id||'/'||member,created_at,6,'received',parent_role,member,parent_member,'',thread_id,message_id
        FROM completion_receipts WHERE status!='completed'
      UNION ALL
      SELECT 'ask/'||turn_item_id||'/'||qid, asked, 2, 'question', actor_role, member, parent_member, question,thread_id,turn_item_id FROM questions
      UNION ALL
      SELECT id, answered, 4, 'answer', answer_author, member, parent_member, body,COALESCE(response_thread,thread_id),COALESCE(response_request,turn_item_id) FROM answers
    ), ordered AS (
    SELECT e.id,e.at,e.rank,e.kind,e.actorRole,e.memberId,e.parentMemberId,
      CASE WHEN length(e.text)>16384 THEN substr(e.text,1,16384)||'…' ELSE e.text END AS text,
      e.sourceThreadId,e.sourceId,a.answer_author AS answerRole,a.answer_thread AS answerThreadId,receipt.receivedAt,
      (e.id GLOB 'sent/*' OR json_extract(source.payload_json,'$.phase')='partial_answer') AS userFacing,
      d.run_id AS dispatchRun,d.started_at AS dispatchAt,d.brief AS dispatchText,
      ROW_NUMBER() OVER (ORDER BY e.at IS NULL,e.at,e.rank,e.id)-1 AS position FROM events e
      LEFT JOIN orchestration_v2_projection_turn_items source ON e.kind='managerUpdate'
        AND e.actorRole='boss' AND e.id GLOB 'assistant/*'
        AND source.thread_id=e.sourceThreadId AND source.turn_item_id=e.sourceId
      LEFT JOIN answers a ON e.kind IN ('answer','question') AND a.id=CASE WHEN e.kind='question' THEN 'answer/'||substr(e.id,5) ELSE e.id END
      LEFT JOIN dispatches d ON d.subagent_id=e.memberId
      LEFT JOIN first_receipts receipt ON e.kind='delivery' AND receipt.member=e.sourceId
      WHERE (e.kind NOT IN ('answer','question','workerUpdate','managerUpdate') OR length(trim(text))>0)
        AND (e.kind IN ('delivery','failed','interrupted','cancelled')
          OR e.id GLOB 'comment/*'
          OR NOT EXISTS (SELECT 1 FROM assignments s WHERE s.subagent_id=e.memberId AND json_type(s.payload_json,'$.quote')='object'))
        AND (${input.progressOnly ? 1 : 0}=0 OR (e.id GLOB 'comment/*' AND e.memberId IN (SELECT value FROM json_each(${shownDiscussions}))) OR (
          (e.memberId IS NULL OR e.memberId NOT IN (SELECT value FROM json_each(${discussionKeys})))
          AND NOT (e.kind='request' AND e.memberId IS NOT NULL)
        ))
    )
    SELECT *,COUNT(*) OVER () AS total,
      MAX(position) FILTER (WHERE kind='delivery' AND length(trim(text,char(9,10,11,12,13,32,96,160)))>0
        AND text NOT LIKE 'Child task ended with status%' AND trim(text)!=${quietChildReceipt}
        AND text NOT LIKE 'Child task completed without an assistant result%') OVER () AS latestDelivery,
      MAX(position) FILTER (WHERE id GLOB 'comment/*') OVER () AS latestDiscussion,
      MAX(position) FILTER (WHERE kind='failed') OVER () AS latestFailure,
      MAX(position) FILTER (WHERE kind IN ('cancelled','interrupted')) OVER () AS latestStop
    FROM ordered ORDER BY position LIMIT ${CORE_TASK_ACTIVITY_PAGE_SIZE} OFFSET ${input.offset}`;

  const memberLabels = allMemberList.length
    ? yield* sql<{
        memberId: NodeId;
        title: string | null;
        stageTitle: string | null;
        previousId: NodeId | null;
        afterTaskId: NodeId | null;
        startedAt: string | null;
        completedAt: string | null;
        pendingKind: string | null;
      }>`
    SELECT s.subagent_id AS memberId, COALESCE(t.title,json_extract(s.payload_json,'$.remoteChild.title')) AS title,
      json_extract(s.payload_json,'$.stageTitle') AS stageTitle,
      json_extract(s.payload_json,'$.followupToAssignmentId') AS previousId,
      json_extract(s.payload_json,'$.afterTaskId') AS afterTaskId,
      s.started_at AS startedAt, s.completed_at AS completedAt,
      CASE WHEN s.status IN ('running','waiting','pending') THEN (
        SELECT req.kind FROM orchestration_v2_projection_runtime_requests req
        JOIN orchestration_v2_projection_nodes n ON n.node_id=req.node_id AND n.thread_id=req.thread_id
        JOIN orchestration_v2_projection_runs r ON r.thread_id=n.thread_id AND r.run_id=n.run_id
        WHERE req.thread_id=t.thread_id AND req.status='pending' AND req.kind NOT IN ('dynamic_tool_call','auth_refresh')
          AND r.status IN ('starting','running','waiting')
          AND ${workerRunAssignment}=s.subagent_id
        ORDER BY req.created_at LIMIT 1
      ) END AS pendingKind
    FROM json_each(${allMemberIds}) wanted
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
    LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id=s.child_thread_id
      AND t.project_id=${input.projectId} AND t.deleted_at IS NULL`
    : [];
  const labels = new Map(memberLabels.map((label) => [label.memberId, label]));
  const stageRoots = new Map<NodeId, NodeId>();
  for (const label of memberLabels) {
    if (label.stageTitle || stageRoots.has(label.memberId)) continue;
    const path = new Set<NodeId>();
    let current = label;
    while (current.previousId && !stageRoots.has(current.memberId) && !path.has(current.memberId)) {
      path.add(current.memberId);
      const parent = labels.get(current.previousId);
      if (!parent || parent.stageTitle) break;
      current = parent;
    }
    const root = stageRoots.get(current.memberId) ?? current.memberId;
    for (const id of path) stageRoots.set(id, root);
  }
  const history = allMemberList.some(
    (member) => member.status === "running" && member.model && !member.environmentId,
  )
    ? yield* readCoreModelHistory(input.projectId, input.root)
    : [];
  const activityMember = (member: CoreTaskMember) => {
    const label = labels.get(member.id);
    const sourceTask =
      label?.afterTaskId && !labels.has(label.afterTaskId)
        ? input.resolveSourceTask(label.afterTaskId)
        : undefined;
    const sample =
      member.status === "running" && !member.environmentId
        ? history.find((h) => h.model === member.model && h.instanceId === member.instanceId)
        : undefined;
    const waitingFor = label?.pendingKind
      ? label.pendingKind === "user_input"
        ? ("answer" as const)
        : ("approval" as const)
      : member.role === "manager" &&
          member.status === "waiting" &&
          input.workers.some((w) => ["pending", "waiting", "running"].includes(w.status))
        ? ("workers" as const)
        : null;
    return {
      ...(waitingFor ? { waitingFor } : {}),
      ...(sourceTask ? { sourceTask } : {}),
      ...(label?.startedAt ? { startedAt: label.startedAt } : {}),
      ...(label?.completedAt ? { completedAt: label.completedAt } : {}),
      ...(sample?.medianDurationMs && sample.sampleCount >= 3
        ? {
            estimate: {
              medianDurationMs: sample.medianDurationMs,
              sampleCount: sample.sampleCount,
            },
          }
        : {}),
      ...(label?.afterTaskId && labels.has(label.afterTaskId)
        ? { afterTaskId: label.afterTaskId }
        : {}),
      ...member,
      model: member.model ?? null,
      ...(label?.title ? { threadTitle: label.title } : {}),
      ...(stageRoots.has(member.id) ? { stageAssignmentId: stageRoots.get(member.id)! } : {}),
      ...(label?.stageTitle ? { stageTitle: label.stageTitle } : {}),
    };
  };
  const comments =
    input.progressOnly && !input.discussions
      ? []
      : yield* sql<
          Omit<NonNullable<CoreTaskActivity["comments"]>[number], "notified"> & { notified: number }
        >`
    SELECT s.subagent_id AS memberId, COALESCE(json_extract(s.payload_json,'$.quote.delegatedTaskId'),
      (SELECT source.subagent_id FROM orchestration_v2_projection_subagents source
       WHERE source.subagent_id=json_extract(s.payload_json,'$.followupToAssignmentId')
         AND source.thread_id=s.thread_id AND source.child_thread_id=s.child_thread_id
         AND source.subagent_id IN (SELECT value FROM json_each(${allMemberIds}))),
      s.subagent_id) AS quotedMemberId,
      substr(COALESCE(json_extract(s.payload_json,'$.quote.snippet'), (
        SELECT group_concat(COALESCE(json_extract(context.value,'$.citation.text'),json_extract(context.value,'$.label')),char(10))
        FROM orchestration_v2_projection_messages m JOIN json_each(m.payload_json,'$.context.records') context
        WHERE m.thread_id=s.child_thread_id AND m.created_at=s.started_at AND json_extract(context.value,'$.kind')='response'
      ),''),1,16384) AS snippet,
      substr(json_extract(s.payload_json,'$.prompt'),1,16384) AS text,
      CASE WHEN json_type(s.payload_json,'$.quote')='object' OR json_type(s.payload_json,'$.followupToAssignmentId')='text'
        THEN substr(json_extract(s.payload_json,'$.result'),1,16384) END AS result, s.status, s.started_at AS at,
      json_extract(s.payload_json,'$.completionDelivery.state') IN ('delivered','acknowledged') AS notified
    FROM json_each(${allMemberIds}) wanted
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
    WHERE s.subagent_id IN (SELECT value FROM json_each(${encodeIds(rows.filter((row) => row.id.startsWith("comment/") && row.memberId !== null).map((row) => row.memberId!))}))
      OR (${input.discussions ? 0 : 1}=1 AND json_type(s.payload_json,'$.quote') IS NULL AND json_type(s.payload_json,'$.followupToAssignmentId') IS NULL
        AND json_extract(s.payload_json,'$.createdBy')='user')
    ORDER BY s.started_at,s.rowid`;

  const discussionDetails = new Map(comments.map((comment) => [comment.memberId, comment]));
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
    -- Visit the selected runs, not every pair of messages and assignments in the root.
    -- SQLite keeps CROSS JOIN order; the run index and assignment primary key are sufficient.
    FROM json_each(${encodeIds(input.runIds)}) r
    CROSS JOIN orchestration_v2_projection_messages m ON m.run_id=r.value AND m.thread_id=${input.root} AND m.role='user'
    CROSS JOIN json_each(m.payload_json,'$.delegatedCompletion.taskIds') ids
    CROSS JOIN orchestration_v2_projection_subagents s ON s.subagent_id=ids.value AND s.thread_id=m.thread_id AND s.origin='app_owned'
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
  const followupSources = new Map(
    (yield* sql<{ memberId: NodeId; sourceId: NodeId }>`
      SELECT s.subagent_id AS memberId, source.subagent_id AS sourceId
      FROM json_each(${encodeIds(rows.flatMap((row) => (row.memberId ? [row.memberId] : [])))}) wanted
      JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
      JOIN orchestration_v2_projection_subagents source ON source.subagent_id=json_extract(s.payload_json,'$.followupToAssignmentId')
        AND source.thread_id=s.thread_id AND source.child_thread_id=s.child_thread_id
      WHERE json_extract(s.payload_json,'$.createdBy')='agent'
        AND source.subagent_id IN (SELECT value FROM json_each(${allMemberIds}))`).map(
      ({ memberId, sourceId }) => [memberId, sourceId],
    ),
  );
  const quotedRounds = comments.length
    ? yield* sql<Dispatch>`
    SELECT s.subagent_id AS memberId,s.started_at AS at,substr(COALESCE(json_extract(s.payload_json,'$.prompt'),''),1,16384) AS text
    FROM json_each(${encodeIds(comments.filter((comment) => comment.memberId !== comment.quotedMemberId).map((comment) => comment.quotedMemberId))}) wanted
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=wanted.value
    WHERE s.subagent_id IN (SELECT value FROM json_each(${allMemberIds}))`
    : [];
  for (const { memberId, dispatchAt, dispatchText, dispatchRun } of rows) {
    if (!memberId || dispatchText === null || dispatches.has(memberId)) continue;
    const references = reports.length
      ? mentionedFiles(dispatchText, reports[0]!.cwd)
      : new Set<string>();
    const sources = new Map<NodeId, { memberId: NodeId; files: string[] }>();
    for (const report of reports) {
      if (
        discussionIds.has(report.memberId) ||
        !dispatchAt ||
        report.receivedAt > dispatchAt ||
        report.memberId === memberId
      )
        continue;
      const files = [...report.files].filter((path) => references.has(path));
      if (files.length || report.runId === dispatchRun) {
        sources.set(report.memberId, { memberId: report.memberId, files });
      }
    }
    const prerequisite = labels.get(memberId)?.afterTaskId;
    if (
      prerequisite &&
      prerequisite !== memberId &&
      labels.has(prerequisite) &&
      !discussionIds.has(prerequisite) &&
      !sources.has(prerequisite)
    )
      sources.set(prerequisite, { memberId: prerequisite, files: [] });
    const followupSource = followupSources.get(memberId);
    if (followupSource && !discussionIds.has(followupSource) && !sources.has(followupSource))
      sources.set(followupSource, { memberId: followupSource, files: [] });
    dispatches.set(memberId, {
      memberId,
      at: dispatchAt,
      text:
        dispatchText.length > 16_384
          ? dispatchText.slice(0, 16_384).replace(/[\uD800-\uDBFF]$/u, "") + "…"
          : dispatchText,
      ...(sources.size ? { sources: [...sources.values()] } : {}),
    });
  }
  for (const round of quotedRounds)
    if (!dispatches.has(round.memberId)) dispatches.set(round.memberId, round);
  return {
    taskId: input.taskId,
    usage,
    ...(input.discussions
      ? {
          evidence: evidence.map(({ paths, commands, ...row }) => ({
            ...row,
            commands: commands ?? 0,
            files: decodeEvidencePaths(paths).slice(0, 12),
          })),
        }
      : {}),
    rootThreadId: input.root,
    title: input.title,
    number: input.number,
    manager: input.manager ? activityMember(input.manager) : null,
    workers: input.workers.filter((m) => !discussionIds.has(m.id)).map(activityMember),
    members: allMemberList.filter((m) => !discussionIds.has(m.id)).map(activityMember),
    dispatches: [...dispatches.values()],
    comments: input.discussions
      ? []
      : comments.map((comment) => {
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
        receivedAt,
        userFacing,
      }) => {
        const discussion =
          memberId && id.startsWith("comment/") ? input.discussions?.get(memberId) : undefined;
        const details = memberId && discussion ? discussionDetails.get(memberId) : undefined;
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
              author = { role: "boss", id: null };
              recipient = userFacing ? human : null;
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
          case "failed":
            if (actorRole === "boss") break;
            recipient = null;
            break;
          case "interrupted":
          case "cancelled":
            recipient = null;
            break;
          case "question":
            // No answer yet prompts the user; a recorded answer of unknown origin does not.
            recipient = answerRole === null ? human : respondent;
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
          ...(discussion
            ? {
                discussion: {
                  ...discussion,
                  question: assistantCitationsToPlainText(
                    replaceComposerContextReferences(
                      details?.text ?? discussion.question,
                      (ref) => ref.label,
                    ),
                  ),
                  reply: discussion.reply ? (details?.result ?? discussion.reply) : "",
                },
              }
            : {}),
          memberId,
          text: discussion
            ? ""
            : kind === "failed"
              ? (text?.split(failureContextSeparator, 1)[0] ?? "")
              : (text ?? ""),
          sourceThreadId,
          sourceId,
          ...(receivedAt ? { receivedAt } : {}),
          ...(userFacing ? { userFacing: true } : {}),
          ...(parentMemberId ? { parentMemberId } : {}),
          ...(author.id ? { actorMemberId: author.id } : {}),
          ...(recipient ? { recipientRole: recipient.role } : {}),
          ...(recipient?.id ? { recipientMemberId: recipient.id } : {}),
        };
      },
    ),
    destinations: {
      delivery: rows[0]?.latestDelivery ?? null,
      ...(input.discussions ? { discussion: rows[0]?.latestDiscussion ?? null } : {}),
      failed: rows[0]?.latestFailure ?? null,
      stopped: rows[0]?.latestStop ?? null,
    },
    total: rows[0]?.total ?? 0,
  } satisfies CoreTaskActivity;
});
