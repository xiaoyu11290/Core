// @effect-diagnostics nodeBuiltinImport:off - stable content-derived card IDs use SHA-256.
import { isTaskReceipt, taskInputText, taskNodeTitle } from "@t3tools/shared/coreTaskText";
import { projectReportId } from "@t3tools/shared/coreProjectMemory";
import type { ProjectCoordinator, CoreFileReview } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as NodeCrypto from "node:crypto";
import {
  CoreProjectError,
  coreTaskKeyFromCard,
  coreTaskCardId,
  type CoreTaskTimelineNode,
  type CoreTaskBoardInput,
  type CoreTaskIndexEntry,
  type CoreTaskManageInput,
  type CoreTaskNodeDetailInput,
  type CoreProjectTaskAction,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

type Scope = { projectId: ProjectId; rootThreadId: ThreadId };
const invalid = (message: string) => new CoreProjectError({ message });
const encodeReviewMap = Schema.encodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
);
const timestamp = DateTime.now.pipe(Effect.map(DateTime.formatIso));
const selectNodeColumns = (parent: string) =>
  `node_id AS nodeId,card_id AS cardId,revision_num AS revisionNum,seq,kind,${parent} AS parentNodeId,source_card_id AS sourceCardId,source_node_id AS sourceNodeId,assignment_id AS assignmentId,thread_id AS threadId,run_id AS runId,message_id AS messageId,turn_id AS turnId,title,preview_text AS previewText,tool_count AS toolCount,sync_state AS syncState,status,created_at AS createdAt`;
const nodeColumns = selectNodeColumns("parent_node_id");
const indexColumns =
  "card_id AS cardId,title,status,current_revision AS revisionNum,seq_num AS number,coalesce(archive_summary,goal_summary,'') AS summary,updated_at AS updatedAt";

export const dispatchDraft = Effect.fn("core.dispatchDraft")(function* (
  scope: Scope,
  cardId: string,
  runId: string,
  messageId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [draft] =
    yield* sql<CoreTaskIndexEntry>`SELECT d.card_id AS cardId, d.title, d.goal AS summary, d.created_at AS updatedAt,
      'draft' AS status,0 AS revisionNum,0 AS number
    FROM core_task_drafts d JOIN orchestration_v2_projection_runs r ON d.run_id=r.run_id AND d.root_thread_id=r.thread_id
    WHERE d.card_id=${cardId} AND d.project_id=${scope.projectId} AND d.root_thread_id=${scope.rootThreadId}
      AND d.run_id=${runId} AND d.message_id=${messageId} AND r.status IN ('preparing','starting','running','waiting')`;
  return draft;
});

export const undispatchedOriginTitle = Effect.fn("core.undispatchedOriginTitle")(function* (
  root: ThreadId,
  key: ThreadId,
  origin: { projectId: ProjectId; runId: string; messageId: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const draft = yield* dispatchDraft(
    { rootThreadId: root, projectId: origin.projectId },
    coreTaskCardId(key),
    origin.runId,
    origin.messageId,
  );
  if (draft) return draft.title;
  // Assignments are committed before a board read projects their dispatch nodes and bindings.
  const [card] = yield* sql<{ title: string }>`
    SELECT t.title FROM core_project_tasks t
    WHERE t.card_id=${coreTaskCardId(key)} AND t.root_thread_id=${root} AND t.project_id=${origin.projectId}
      AND t.status='open' AND t.current_revision=1
      AND t.created_from_run_id=${origin.runId} AND t.created_from_message_id=${origin.messageId}
      AND EXISTS (SELECT 1 FROM core_task_root_anchors a WHERE a.card_id=t.card_id AND a.root_thread_id=${root}
        AND a.run_id=${origin.runId} AND a.message_id=${origin.messageId} AND a.relation='origin')
      AND NOT EXISTS (SELECT 1 FROM core_task_timeline_nodes n WHERE n.card_id=t.card_id
        AND (n.assignment_id IS NOT NULL OR n.kind IN ('dispatch','child_delivery','boss_delivery')))
      AND NOT EXISTS (SELECT 1 FROM core_task_thread_bindings b WHERE b.card_id=t.card_id AND b.root_thread_id=${root})
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.thread_id=${root}
        AND s.origin='app_owned' AND json_extract(s.payload_json,'$.projectTaskThreadId')=${key})`;
  return card?.title ?? null;
});

const createCard = Effect.fnUntraced(function* (
  scope: Scope,
  id: string,
  title: string,
  goal: string,
  at: string,
  run: string | null,
  message: string | null,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO core_project_tasks(card_id,project_id,root_thread_id,seq_num,title,goal_summary,created_at,updated_at,created_from_run_id,created_from_message_id)
 SELECT ${id},${scope.projectId},${scope.rootThreadId},coalesce(max(seq_num),0)+1,substr(${title},1,160),substr(${goal},1,480),${at},${at},${run},${message} FROM core_project_tasks WHERE project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId}
 ON CONFLICT(card_id) DO NOTHING`;
});
const append = Effect.fnUntraced(function* (
  scope: Scope,
  n: {
    id: string;
    card: string | null;
    kind: CoreTaskTimelineNode["kind"];
    text: string;
    at: string;
    title: string;
    thread?: string | null;
    turn?: string | null;
    item?: string | null;
    message?: string | null;
    run?: string | null;
    assignment?: string | null;
    parent?: string | null;
    state?: CoreTaskTimelineNode["syncState"];
    status?: string | null;
    sourceCard?: string | null;
    sourceNode?: string | null;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const text =
    n.kind === "user_request" || n.kind === "child_followup_comment"
      ? taskInputText(n.text)
      : n.text;
  const title = n.kind === "task_lifecycle" ? n.title : taskNodeTitle(text, n.title);
  yield* sql`INSERT INTO core_task_timeline_nodes(node_id,root_thread_id,card_id,revision_num,seq,kind,parent_node_id,source_card_id,source_node_id,assignment_id,thread_id,message_id,run_id,turn_id,turn_item_id,review_id,title,preview_text,sync_state,status,created_at,updated_at)
 SELECT ${n.id},${scope.rootThreadId},${n.card},coalesce((SELECT current_revision FROM core_project_tasks WHERE card_id=${n.card}),1),
 coalesce((SELECT max(seq) FROM core_task_timeline_nodes WHERE card_id=${n.card}),0)+1,${n.kind},${n.parent ?? null},${n.sourceCard ?? null},${n.sourceNode ?? null},${n.assignment ?? null},${n.thread ?? null},${n.message ?? null},${n.run ?? null},${n.turn ?? null},${n.item ?? null},${n.assignment && n.id === "dispatch/" + n.assignment ? projectReportId(n.assignment) : null},substr(${title},1,160),substr(${text},1,240),${n.state ?? "synced"},${n.status ?? null},${n.at},${n.at}
 WHERE ${n.card} IS NULL OR EXISTS(SELECT 1 FROM core_project_tasks WHERE card_id=${n.card} AND project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId})
 ON CONFLICT(node_id) DO UPDATE SET status=excluded.status,turn_item_id=coalesce(excluded.turn_item_id,turn_item_id),turn_id=coalesce(excluded.turn_id,turn_id),kind=excluded.kind,title=excluded.title,preview_text=excluded.preview_text,updated_at=excluded.updated_at WHERE core_task_timeline_nodes.root_thread_id=excluded.root_thread_id`;
});
const ensureCard = Effect.fnUntraced(function* (scope: Scope, id: string | undefined) {
  const sql = yield* SqlClient.SqlClient;
  const [row] =
    yield* sql<CoreTaskIndexEntry>`SELECT ${sql.literal(indexColumns)} FROM core_project_tasks WHERE project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId} AND card_id=${id ?? null} AND status!='deleted'`;
  if (!row) return yield* invalid("找不到当前主会话的任务。");
  return row;
});

const toolTypes = "('dynamic_tool','command_execution','file_change','web_search','file_search')";
const messagePreview = `substr(coalesce(json_extract(m.payload_json,'$.text'),''),1,
 CASE WHEN m.role='user' AND instr(substr(json_extract(m.payload_json,'$.text'),1,240),'t3-citation://')>0 THEN 262144 ELSE 240 END)`;
// Preserve the run input for causal attribution even when it is a wake, not a request.
const userInput = `m.role='user' AND coalesce(json_extract(m.payload_json,'$.createdBy'),'user')='user'
 AND json_extract(m.payload_json,'$.delegatedCompletion') IS NULL AND json_extract(m.payload_json,'$.notification') IS NULL
 AND json_extract(m.payload_json,'$.senderThreadId') IS NULL AND m.message_id NOT GLOB 'core:sync:*'
 AND m.message_id NOT GLOB 'message:delegated-task-*'`;
// Older runs only have the input message's run_id, without a userMessageId in the run payload.
const runInputId =
  "coalesce(json_extract(r.payload_json,'$.userMessageId'),(SELECT old.message_id FROM orchestration_v2_projection_messages old WHERE old.run_id=r.run_id AND old.thread_id=r.thread_id AND old.role='user' AND (coalesce(json_extract(old.payload_json,'$.createdBy'),'user')='user' OR json_type(old.payload_json,'$.delegatedCompletion')='object') ORDER BY old.created_at,old.rowid LIMIT 1))";
// A resumed director run can be anchored by its input receipt instead of a new user request.
const rootCause = Effect.fnUntraced(function* (scope: Scope, run: string | null) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    card: string;
    parent: string;
  }>`WITH input AS (SELECT m.message_id,m.payload_json FROM orchestration_v2_projection_runs r JOIN orchestration_v2_projection_messages m ON m.message_id=${sql.literal(runInputId)} AND m.thread_id=r.thread_id WHERE r.thread_id=${scope.rootThreadId} AND r.run_id=${run}), candidates AS (
 SELECT card_id,node_id FROM core_task_timeline_nodes WHERE root_thread_id=${scope.rootThreadId} AND run_id=${run} AND kind='user_request'
 UNION ALL SELECT n.card_id,n.node_id FROM input JOIN core_task_timeline_nodes n ON n.node_id=substr(input.message_id,11) WHERE input.message_id LIKE 'core:sync:%' AND n.root_thread_id=${scope.rootThreadId}
 UNION ALL SELECT n.card_id,n.node_id FROM input,json_each(input.payload_json,'$.delegatedCompletion.taskIds') refs JOIN core_task_timeline_nodes n ON n.node_id='delivery/'||refs.value WHERE n.root_thread_id=${scope.rootThreadId}
 ) SELECT card_id AS card,min(node_id) AS parent FROM candidates WHERE card_id IS NOT NULL GROUP BY card_id LIMIT 2`;
});
const projectMessages = Effect.fnUntraced(function* (scope: Scope) {
  const sql = yield* SqlClient.SqlClient;
  while (true) {
    const batch = yield* sql<{
      id: string;
    }>`SELECT message_id AS id FROM core_task_dirty_messages WHERE root_thread_id=${scope.rootThreadId} ORDER BY rowid LIMIT 64`;
    if (!batch.length) break;
    for (const { id } of batch) {
      const [m] = yield* sql<{
        thread: string;
        run: string | null;
        role: string;
        at: string;
        preview: string;
        assignment: string | null;
        key: string | null;
        userInput: number;
        runInput: string | null;
        question: string | null;
        phase: string | null;
        status: string | null;
        sentBy: string | null;
      }>`SELECT m.thread_id AS thread,m.run_id AS run,m.role,m.created_at AS at,${sql.literal(messagePreview)} AS preview,json_extract(r.payload_json,'$.delegatedTaskId') AS assignment,json_extract(r.payload_json,'$.projectTaskThreadId') AS key,(${sql.literal(userInput)}) AS userInput,json_extract(r.payload_json,'$.userMessageId') AS runInput,CASE WHEN m.message_id GLOB 'message:delegated-task-question:*' THEN json_extract(m.payload_json,'$.notification.source.taskIds[0]') END AS question,json_extract(m.payload_json,'$.phase') AS phase,r.status,json_extract(m.payload_json,'$.senderThreadId') AS sentBy FROM orchestration_v2_projection_messages m LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id WHERE m.message_id=${id} AND m.streaming=0 AND coalesce(json_extract(r.payload_json,'$.taskChatOnly'),0)=0 AND coalesce(r.status,'')!='rolled_back'`;
      if (m?.preview && !isTaskReceipt(m.preview)) {
        const root = m.thread === scope.rootThreadId;
        let card: string | null = null;
        let parent: string | null = null;
        const assignment = m.question ?? m.assignment;
        let followupInput = false;
        if (assignment) {
          const [anchor] = yield* sql<{
            id: string;
            card: string;
            kind: string;
            run: string | null;
          }>`SELECT node_id AS id,card_id AS card,kind,run_id AS run FROM core_task_timeline_nodes WHERE root_thread_id=${scope.rootThreadId} AND node_id=${"dispatch/" + assignment}`;
          card = anchor?.card ?? null;
          parent = anchor?.id ?? null;
          // A routed follow-up is already projected from its assignment. Attach the
          // original message for navigation without creating a second user comment.
          followupInput =
            !root &&
            !!m.userInput &&
            m.runInput === id &&
            anchor?.kind === "child_followup_comment" &&
            anchor.run === m.run;
          if (followupInput)
            yield* sql`UPDATE core_task_timeline_nodes SET message_id=${id} WHERE node_id=${parent} AND message_id IS NULL`;
        }
        if (!card && root && m.role === "assistant") {
          const anchors = yield* rootCause(scope, m.run);
          if (anchors.length === 1) {
            card = anchors[0]!.card;
            parent = anchors[0]!.parent;
          }
        }
        if (!card && !root) {
          const bindings = yield* sql<{
            card: string;
            preferred: number;
          }>`SELECT b.card_id AS card,b.is_user_default AS preferred FROM core_task_thread_bindings b JOIN core_project_tasks t USING(card_id) WHERE b.child_thread_id=${m.thread} AND b.root_thread_id=${scope.rootThreadId} AND (b.card_id=${m.key ? "task:" + m.key : null} OR (${m.key} IS NULL AND t.status NOT IN ('completed','closed','deleted'))) ORDER BY preferred DESC LIMIT 2`;
          if (bindings.length === 1 || bindings[0]?.preferred) card = bindings[0]!.card;
        }
        if (
          root
            ? (m.question || m.role === "assistant") && card
            : !followupInput && !m.sentBy && (m.role === "assistant" || !!m.userInput)
        ) {
          const kind = m.question
            ? "question_gate"
            : root
              ? m.phase === "final_answer"
                ? "boss_delivery"
                : "boss_decision"
              : m.role === "user"
                ? "child_followup_comment"
                : "child_interim";
          yield* append(scope, {
            id: "message/" + m.thread + "/" + id,
            card,
            kind,
            title: {
              question_gate: "提问",
              boss_delivery: "主对话交付",
              boss_decision: "主对话决策",
              child_followup_comment: "子对话追问",
              child_interim: "子对话回复",
            }[kind],
            text: m.preview,
            at: m.at,
            thread: m.thread,
            run: m.run,
            message: id,
            assignment,
            parent,
            state: root ? "synced" : card ? "pending_sync_to_boss" : "pending_claim",
          });
          if (m.role === "assistant" && m.run)
            yield* sql`UPDATE core_task_timeline_nodes SET tool_count=(SELECT count(*) FROM orchestration_v2_projection_turn_items WHERE thread_id=${m.thread} AND run_id=${m.run} AND type IN ${sql.literal(toolTypes)}) WHERE node_id=${"message/" + m.thread + "/" + id}`;
        }
      }
      yield* sql`DELETE FROM core_task_dirty_messages WHERE root_thread_id=${scope.rootThreadId} AND message_id=${id}`;
    }
  }
});
const projectItems = Effect.fnUntraced(function* (scope: Scope) {
  const sql = yield* SqlClient.SqlClient;
  while (true) {
    const batch = yield* sql<{
      id: string;
    }>`SELECT item_id AS id FROM core_task_dirty_items WHERE root_thread_id=${scope.rootThreadId} ORDER BY rowid LIMIT 64`;
    if (!batch.length) break;
    for (const { id } of batch) {
      const [item] = yield* sql<{
        thread: string;
        run: string;
        turn: string | null;
        type: string;
        status: string;
        at: string;
        message: string | null;
        preview: string;
        phase: string | null;
        assignment: string | null;
        ordinal: number;
      }>`SELECT i.thread_id AS thread,i.run_id AS run,i.provider_turn_id AS turn,i.type,i.status,i.updated_at AS at,i.ordinal,json_extract(i.payload_json,'$.messageId') AS message,substr(coalesce(json_extract(i.payload_json,'$.questionAnswer.answers'),json_extract(i.payload_json,'$.questions[0].question'),json_extract(i.payload_json,'$.text'),''),1,240) AS preview,json_extract(i.payload_json,'$.phase') AS phase,json_extract(r.payload_json,'$.delegatedTaskId') AS assignment FROM orchestration_v2_projection_turn_items i JOIN orchestration_v2_projection_runs r ON r.run_id=i.run_id WHERE i.turn_item_id=${id} AND coalesce(json_extract(r.payload_json,'$.taskChatOnly'),0)=0 AND r.status!='rolled_back'`;
      if (item && !isTaskReceipt(item.preview)) {
        const root = item.thread === scope.rootThreadId;
        const nid = item.message ? "message/" + item.thread + "/" + item.message : "item/" + id;
        const owners = root
          ? yield* rootCause(scope, item.run)
          : yield* sql<{
              card: string;
              parent: string;
            }>`SELECT card_id AS card,min(node_id) AS parent FROM core_task_timeline_nodes WHERE root_thread_id=${scope.rootThreadId} AND card_id IS NOT NULL AND (node_id IN (${nid},${"dispatch/" + item.assignment})) GROUP BY card_id LIMIT 2`;
        if (owners.length === 1) {
          const owner = owners[0]!;
          const kind =
            item.type === "user_input_request"
              ? "question_gate"
              : root
                ? item.phase === null || item.phase === "final_answer"
                  ? "boss_delivery"
                  : "boss_decision"
                : "child_interim";
          yield* append(scope, {
            id: nid,
            card: owner.card,
            parent: owner.parent === nid ? null : owner.parent,
            kind,
            text: item.preview,
            title: kind === "question_gate" ? "提问与答复" : root ? "主对话答复" : "执行进展",
            thread: item.thread,
            run: item.run,
            turn: item.turn,
            item: id,
            message: item.message,
            assignment: item.assignment,
            at: item.at,
            status: item.status,
            state: root ? "synced" : "pending_sync_to_boss",
          });
          yield* sql`UPDATE core_task_timeline_nodes SET tool_count=(SELECT count(*) FROM orchestration_v2_projection_turn_items WHERE run_id=${item.run} AND thread_id=${item.thread} AND type IN ${sql.literal(toolTypes)} AND ordinal<=${item.ordinal} AND ordinal>coalesce((SELECT max(ordinal) FROM orchestration_v2_projection_turn_items WHERE run_id=${item.run} AND thread_id=${item.thread} AND ordinal<${item.ordinal} AND type='assistant_message'),-1)) WHERE node_id=${nid}`;
        }
      }
      yield* sql`DELETE FROM core_task_dirty_items WHERE root_thread_id=${scope.rootThreadId} AND item_id=${id}`;
    }
  }
});
// A rollback can arrive after a timeline has already materialized the director's turn.
const reconcileRollbacks = Effect.fn("core.reconcileTaskRollbacks")(function* (scope: Scope) {
  const sql = yield* SqlClient.SqlClient;
  const affected = yield* sql<{ card: string; revision: number; run: string }>`
    WITH undone AS MATERIALIZED (
      SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=${scope.rootThreadId} AND status='rolled_back'
    ), removed AS (
      SELECT n.card_id,n.revision_num,u.run_id FROM undone u JOIN core_task_timeline_nodes n ON n.run_id=u.run_id
      WHERE n.root_thread_id=${scope.rootThreadId}
      UNION
      SELECT n.card_id,n.revision_num,u.run_id FROM undone u JOIN orchestration_v2_projection_subagents s ON s.run_id=u.run_id
      JOIN core_task_timeline_nodes n ON n.assignment_id=s.subagent_id WHERE n.root_thread_id=${scope.rootThreadId}
    ) SELECT card_id AS card,revision_num AS revision,run_id AS run FROM removed
      WHERE card_id IS NOT NULL ORDER BY revision_num DESC`;
  for (const { card, revision, run } of affected) {
    const owner = sql`card_id=${card} AND revision_num=${revision}`;
    const jobs = sql`SELECT subagent_id FROM orchestration_v2_projection_subagents WHERE thread_id=${scope.rootThreadId} AND run_id=${run}`;
    yield* sql`DELETE FROM core_task_root_anchors WHERE card_id=${card} AND run_id=${run}`;
    yield* sql`DELETE FROM core_task_timeline_nodes WHERE ${owner} AND (run_id=${run} OR assignment_id IN (${jobs}))`;
    yield* sql`DELETE FROM core_task_thread_bindings AS b WHERE card_id=${card} AND latest_assignment_id IN (${jobs})
      AND NOT EXISTS (SELECT 1 FROM core_task_timeline_nodes n WHERE n.card_id=b.card_id AND n.thread_id=b.child_thread_id AND n.review_id IS NOT NULL)`;
    yield* sql`UPDATE core_task_thread_bindings AS b SET (latest_assignment_id,last_active_at)=(
      SELECT assignment_id,updated_at FROM core_task_timeline_nodes n WHERE n.card_id=b.card_id AND n.thread_id=b.child_thread_id
      AND n.review_id IS NOT NULL ORDER BY seq DESC LIMIT 1
    ) WHERE card_id=${card} AND latest_assignment_id IN (${jobs})`;
    const [remaining] =
      yield* sql`SELECT 1 FROM core_task_timeline_nodes WHERE ${owner} AND kind!='task_lifecycle' LIMIT 1`;
    const [current] = yield* sql<{
      mode: string | null;
    }>`SELECT completion_mode AS mode FROM core_project_tasks
      WHERE card_id=${card} AND current_revision=${revision} AND status!='deleted'`;
    if (
      remaining &&
      (!current || current.mode === "manual_completed" || current.mode === "manual_closed")
    )
      continue;
    const completed = "lifecycle/" + card + "/" + revision + "/complete";
    const reopened = "lifecycle/" + card + "/" + (revision - 1) + "/reopen";
    const lifecycle = sql`node_id IN (${completed},${remaining ? null : reopened})`;
    yield* sql`DELETE FROM core_task_lifecycle_details WHERE ${lifecycle}`;
    yield* sql`DELETE FROM core_task_timeline_nodes WHERE ${owner} AND ${lifecycle}`;
    yield* sql`DELETE FROM core_task_revisions WHERE ${owner}`;
    if (!current) continue;
    const next = remaining ? revision : revision - 1;
    const [previous] = yield* sql<{
      at: string;
      summary: string;
    }>`SELECT completed_at AS at,summary FROM core_task_revisions
      WHERE card_id=${card} AND revision_num=${next}`;
    const [result] = yield* sql<{
      summary: string;
    }>`SELECT preview_text AS summary FROM core_task_timeline_nodes
      WHERE card_id=${card} AND kind='child_delivery' ORDER BY seq DESC LIMIT 1`;
    const summary = result?.summary ?? previous?.summary ?? null;
    yield* sql`UPDATE core_project_tasks SET current_revision=${Math.max(1, next)},
      status=${next === 0 ? "deleted" : previous ? "completed" : "open"},completion_mode=${previous ? "boss_delivered" : null},
      completed_at=${previous?.at ?? null},archive_summary=${summary},archive_keywords=lower(${summary})
      WHERE card_id=${card}`;
  }
});

const refreshTimeline = Effect.fnUntraced(function* (scope: Scope, config?: ProjectCoordinator) {
  const sql = yield* SqlClient.SqlClient;
  const [initialized] =
    yield* sql`SELECT 1 FROM core_task_backfills WHERE root_thread_id=${scope.rootThreadId}`;
  if (initialized) yield* reconcileRollbacks(scope);
  const inserted = initialized
    ? []
    : yield* sql`INSERT INTO core_task_backfills VALUES(${scope.rootThreadId},${yield* timestamp}) ON CONFLICT DO NOTHING RETURNING root_thread_id`;
  if (inserted.length)
    yield* sql`INSERT OR IGNORE INTO core_task_dirty_assignments SELECT thread_id,subagent_id FROM orchestration_v2_projection_subagents WHERE thread_id=${scope.rootThreadId} AND origin='app_owned' ORDER BY started_at,rowid`;
  while (true) {
    const batch = yield* sql<{
      id: string;
    }>`SELECT assignment_id AS id FROM core_task_dirty_assignments WHERE root_thread_id=${scope.rootThreadId} ORDER BY rowid LIMIT 64`;
    if (!batch.length) break;
    for (const { id } of batch) {
      const [s] = yield* sql<{
        card: string;
        title: string;
        prompt: string;
        paths: string | null;
        result: string;
        child: string | null;
        run: string | null;
        message: string | null;
        userText: string;
        userInput: number;
        status: string;
        at: string;
        updated: string;
        childRun: string | null;
        discussion: number;
        sourceCard: string | null;
        sourceNode: string | null;
        previous: string | null;
      }>`
 WITH assignment AS (SELECT CASE WHEN s.thread_id!=${scope.rootThreadId} THEN 'manager:'||s.thread_id WHEN json_extract(child.payload_json,'$.lineage.coreTaskRole')='manager' THEN 'manager:'||s.child_thread_id ELSE 'task:'||coalesce(json_extract(s.payload_json,'$.projectTaskThreadId'),json_extract(child.payload_json,'$.lineage.projectTaskThreadId'),s.child_thread_id,s.subagent_id) END AS card,
 coalesce(json_extract(s.payload_json,'$.projectTaskTitle'),json_extract(s.payload_json,'$.title'),'项目任务') AS title,substr(coalesce(json_extract(s.payload_json,'$.prompt'),''),1,CASE WHEN json_extract(s.payload_json,'$.createdBy')='user' AND instr(substr(json_extract(s.payload_json,'$.prompt'),1,240),'t3-citation://')>0 THEN 262144 ELSE 240 END) AS prompt,substr(coalesce(json_extract(s.payload_json,'$.result'),''),1,480) AS result,
 (SELECT cr.run_id FROM orchestration_v2_projection_runs cr WHERE cr.thread_id=s.child_thread_id AND (json_extract(cr.payload_json,'$.delegatedTaskId')=s.subagent_id OR (cr.ordinal=1 AND json_extract(child.payload_json,'$.forkedFrom.nodeId')=s.subagent_id)) ORDER BY cr.ordinal DESC LIMIT 1) AS childRun,s.child_thread_id AS child,s.run_id AS run,CASE WHEN s.thread_id=${scope.rootThreadId} THEN m.message_id END AS message,(${sql.literal(userInput)}) AS userInput,${sql.literal(messagePreview)} AS userText,s.status,s.task_artifact_paths AS paths,coalesce(s.started_at,s.updated_at) AS at,s.updated_at AS updated,
 coalesce(json_extract(s.payload_json,'$.createdBy')='user',0) AS discussion,json_extract(s.payload_json,'$.sourceCardId') AS sourceCard,json_extract(s.payload_json,'$.sourceNodeId') AS sourceNode,coalesce(json_extract(s.payload_json,'$.followupToAssignmentId'),json_extract(s.payload_json,'$.afterTaskId')) AS previous
 FROM orchestration_v2_projection_subagents s LEFT JOIN orchestration_v2_projection_threads child ON child.thread_id=s.child_thread_id LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=s.run_id LEFT JOIN orchestration_v2_projection_messages m ON m.message_id=${sql.literal(runInputId)} AND m.thread_id=s.thread_id
 WHERE (child.project_id IS NULL OR child.project_id=${scope.projectId}) AND s.subagent_id=${id} AND (s.thread_id=${scope.rootThreadId} OR EXISTS(SELECT 1 FROM core_task_thread_bindings b WHERE b.root_thread_id=${scope.rootThreadId} AND b.child_thread_id=s.thread_id AND b.card_id='manager:'||s.thread_id)) AND coalesce(r.status,'')!='rolled_back' AND (s.thread_id!=${scope.rootThreadId} OR json_extract(s.payload_json,'$.projectTaskThreadId') IS NOT NULL OR json_extract(child.payload_json,'$.lineage.projectTaskThreadId') IS NOT NULL OR json_extract(child.payload_json,'$.lineage.coreTaskRole') IN ('manager','worker'))) SELECT * FROM assignment WHERE NOT EXISTS(SELECT 1 FROM core_project_tasks t WHERE t.card_id=assignment.card AND (t.root_thread_id!=${scope.rootThreadId} OR t.project_id!=${scope.projectId}))`;
      if (s && !isTaskReceipt(s.prompt)) {
        const request = s.message && s.userInput && !isTaskReceipt(s.userText) ? s.message : null;
        const [existing] =
          yield* sql<CoreTaskIndexEntry>`SELECT ${sql.literal(indexColumns)} FROM core_project_tasks WHERE card_id=${s.card}`;
        // Only a new assignment can start a revision. Status refreshes and user discussion share the original assignment.
        if (s.discussion && !existing) {
          yield* sql`DELETE FROM core_task_dirty_assignments WHERE root_thread_id=${scope.rootThreadId} AND assignment_id=${id}`;
          continue;
        }
        const [draft] =
          !existing && request
            ? yield* sql<{ title: string; goal: string; excerpt: string }>`
          DELETE FROM core_task_drafts WHERE card_id=${s.card} AND project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId}
            AND run_id=${s.run} AND message_id=${request} RETURNING title,goal,excerpt`
            : [];
        if (!existing) {
          yield* createCard(
            scope,
            s.card,
            draft?.title ?? s.title,
            draft?.goal ?? taskInputText(s.prompt),
            s.at,
            s.run,
            request,
          );
        } else if (
          !s.discussion &&
          (existing.status === "closed" || existing.status === "completed")
        ) {
          const [seen] =
            yield* sql`SELECT 1 FROM core_task_timeline_nodes WHERE node_id=${"dispatch/" + id}`;
          if (!seen) yield* finish(scope, existing, true, s.title || "重新派单");
        }
        const [anchor] = yield* sql<{
          id: string;
        }>`SELECT id FROM core_task_root_anchors WHERE root_thread_id=${scope.rootThreadId} AND card_id=${s.card} AND run_id=${s.run} LIMIT 1`;
        const originId =
          anchor?.id ?? (request && !s.discussion ? "origin/" + s.card + "/" + request : null);
        if (draft && originId)
          yield* sql`INSERT INTO core_task_root_anchors VALUES(${originId},${s.card},${scope.rootThreadId},${request},${s.run},${draft.excerpt},'origin',${s.at}) ON CONFLICT DO NOTHING`;
        if (originId && !anchor)
          yield* append(scope, {
            id: originId,
            card: s.card,
            kind: "user_request",
            title: s.title,
            text: draft?.excerpt ?? s.userText,
            thread: scope.rootThreadId,
            message: s.message,
            run: s.run,
            at: s.at,
          });
        const [source] = s.previous
          ? yield* sql<{
              card: string;
              id: string;
              earlierRevision: number;
            }>`SELECT card_id AS card,node_id AS id,revision_num < (SELECT current_revision FROM core_project_tasks WHERE card_id=${s.card}) AS earlierRevision FROM core_task_timeline_nodes WHERE assignment_id=${s.previous} AND root_thread_id=${scope.rootThreadId} ORDER BY seq DESC LIMIT 1`
          : [];
        if (s.card === "manager:" + s.child && inserted.length)
          yield* sql`INSERT OR IGNORE INTO core_task_dirty_assignments SELECT ${scope.rootThreadId},subagent_id FROM orchestration_v2_projection_subagents WHERE thread_id=${s.child} AND origin='app_owned' ORDER BY started_at,rowid`;
        const wakeParent =
          !originId && s.message && !request && !source
            ? (yield* rootCause(scope, s.run)).find((cause) => cause.card === s.card)?.parent
            : null;
        const inlineSource =
          source?.card === s.card &&
          !(source.earlierRevision && originId && !s.sourceCard && !s.sourceNode && !s.discussion);
        const dispatch = "dispatch/" + id;
        yield* append(scope, {
          id: dispatch,
          card: s.card,
          kind: s.discussion ? "child_followup_comment" : "dispatch",
          title: s.title,
          text: s.prompt,
          at: s.at,
          thread: s.child,
          run: s.childRun,
          assignment: id,
          parent: inlineSource ? source.id : (originId ?? wakeParent ?? null),
          sourceCard: s.sourceCard ?? (inlineSource ? null : (source?.card ?? null)),
          sourceNode: s.sourceNode ?? (inlineSource ? null : (source?.id ?? null)),
          state: s.discussion ? "pending_sync_to_boss" : "synced",
          status: s.status,
        });
        if (s.child)
          yield* sql`INSERT INTO core_task_thread_bindings(id,project_id,root_thread_id,child_thread_id,card_id,binding_mode,latest_assignment_id,last_active_at) VALUES(json_array(${scope.rootThreadId},${s.child},${s.card}),${scope.projectId},${scope.rootThreadId},${s.child},${s.card},CASE WHEN EXISTS(SELECT 1 FROM core_task_thread_bindings WHERE root_thread_id=${scope.rootThreadId} AND child_thread_id=${s.child} AND card_id!=${s.card}) THEN 'shared_window' ELSE 'exclusive' END,${id},${s.updated}) ON CONFLICT(root_thread_id,child_thread_id,card_id) DO UPDATE SET latest_assignment_id=excluded.latest_assignment_id,last_active_at=excluded.last_active_at WHERE last_active_at<=excluded.last_active_at`;
        if (s.result && !isTaskReceipt(s.result)) {
          yield* append(scope, {
            id: "delivery/" + id,
            card: s.card,
            kind: s.discussion ? "child_interim" : "child_delivery",
            title: s.title,
            text: s.result,
            at: s.updated,
            thread: s.child,
            run: s.childRun,
            assignment: id,
            parent: dispatch,
            status: s.status,
            state: s.discussion ? "pending_sync_to_boss" : "synced",
          });
          if (s.childRun)
            yield* sql`UPDATE core_task_timeline_nodes SET tool_count=(SELECT count(*) FROM orchestration_v2_projection_turn_items WHERE thread_id=${s.child} AND run_id=${s.childRun} AND type IN ${sql.literal(toolTypes)}), run_id=${s.childRun} WHERE node_id=${"delivery/" + id}`;
          yield* sql`UPDATE core_project_tasks SET archive_summary=${[s.result, s.paths].filter(Boolean).join("\n")},archive_keywords=lower(title||' '||${s.result}||' '||${s.paths ?? ""}),updated_at=${s.updated} WHERE card_id=${s.card} AND root_thread_id=${scope.rootThreadId} AND updated_at<=${s.updated}`;
        }
      }
      yield* sql`DELETE FROM core_task_dirty_assignments WHERE root_thread_id=${scope.rootThreadId} AND assignment_id=${id}`;
    }
  }
  if (inserted.length)
    yield* sql`INSERT OR IGNORE INTO core_task_dirty_messages SELECT ${scope.rootThreadId},message_id FROM orchestration_v2_projection_messages WHERE streaming=0 AND thread_id IN (SELECT ${scope.rootThreadId} UNION SELECT child_thread_id FROM core_task_thread_bindings WHERE root_thread_id=${scope.rootThreadId}) ORDER BY created_at,message_id`;
  if (inserted.length)
    yield* sql`INSERT OR IGNORE INTO core_task_dirty_items SELECT ${scope.rootThreadId},turn_item_id FROM orchestration_v2_projection_turn_items WHERE (type='user_input_request' OR (type='assistant_message' AND status='completed')) AND thread_id IN (SELECT ${scope.rootThreadId} UNION SELECT child_thread_id FROM core_task_thread_bindings WHERE root_thread_id=${scope.rootThreadId}) ORDER BY updated_at,ordinal`;
  if (inserted.length && config?.rootThreadId === scope.rootThreadId) {
    const at = yield* timestamp;
    for (const [id, brief] of Object.entries(config.taskBriefs ?? {})) {
      if (!brief || !(id.startsWith("task:") || id.startsWith("manager:"))) continue;
      const [exists] = yield* sql`SELECT 1 FROM core_project_tasks WHERE card_id=${id}`;
      if (!exists)
        yield* createCard(scope, id, brief.goal || brief.stage || id, brief.goal, at, null, null);
    }
  }
  yield* projectMessages(scope);
  yield* projectItems(scope);
});
// Recheck the current revision after projection. A run may settle after its final item,
// and acknowledging a delivery advances updated_at without changing when work finished.
const completionState = Effect.fnUntraced(function* (
  card: CoreTaskIndexEntry,
  scope: Scope,
  callerRun?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [state] = yield* sql<{
    busy: number;
    pending: number;
    unfinished: number;
    delivery: string | null;
  }>`WITH nodes AS MATERIALIZED (
    SELECT kind,seq,assignment_id,thread_id,run_id,status,preview_text,created_at,updated_at
    FROM core_task_timeline_nodes
    WHERE card_id=${card.cardId} AND revision_num=${card.revisionNum}
  ), jobs AS (
    SELECT n.run_id AS childRun,s.run_id,s.thread_id,s.child_thread_id,s.subagent_id,s.status,n.kind,coalesce(s.completed_at,s.updated_at) AS finished
    FROM nodes n LEFT JOIN orchestration_v2_projection_subagents s ON s.subagent_id=n.assignment_id
    WHERE n.kind='dispatch' OR (n.kind='child_followup_comment' AND n.assignment_id IS NOT NULL)
  ), continued AS (
    SELECT json_extract(i.payload_json,'$.continuationOfSubagentId') AS previous,j.child_thread_id
    FROM jobs j JOIN orchestration_v2_projection_turn_items i
      ON i.thread_id=j.thread_id AND i.run_id=j.run_id AND i.type='subagent'
      AND json_extract(i.payload_json,'$.subagentId')=j.subagent_id
    WHERE json_extract(i.payload_json,'$.continuationOfSubagentId') IS NOT NULL
  ), runs AS (
    SELECT run_id FROM nodes WHERE run_id IS NOT NULL
    UNION SELECT run_id FROM jobs WHERE run_id IS NOT NULL
  ), threads AS (
    SELECT thread_id FROM nodes WHERE thread_id IS NOT NULL
    UNION SELECT ${scope.rootThreadId}
  ), final AS (
    SELECT n.* FROM nodes n WHERE kind='boss_delivery' AND thread_id=${scope.rootThreadId}
    ORDER BY updated_at DESC,seq DESC LIMIT 1
  )
  SELECT
    EXISTS(SELECT 1 FROM jobs WHERE status IN ('running','pending','waiting','idle'))
    OR EXISTS(SELECT 1 FROM threads t JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id
      WHERE r.status IN ('preparing','queued','starting','running','waiting')
      AND r.run_id IS NOT ${callerRun ?? null} AND
      (r.run_id IN runs OR 'task:'||json_extract(r.payload_json,'$.projectTaskThreadId')=${card.cardId}
        OR json_extract(r.payload_json,'$.delegatedTaskId') IN (SELECT assignment_id FROM nodes)))
    OR EXISTS(SELECT 1 FROM runs JOIN orchestration_v2_projection_messages m USING(run_id) WHERE m.streaming=1) AS busy,
    EXISTS(SELECT 1 FROM nodes WHERE kind='question_gate' AND status IN ('pending','running','waiting','in_progress'))
    OR EXISTS(SELECT 1 FROM threads t JOIN orchestration_v2_projection_runtime_requests q ON q.thread_id=t.thread_id
      LEFT JOIN orchestration_v2_projection_nodes p ON p.node_id=q.node_id
      WHERE q.status='pending' AND (p.run_id IN runs OR (p.run_id IS NULL AND EXISTS(SELECT 1 FROM nodes WHERE thread_id=q.thread_id))))
    OR EXISTS(SELECT 1 FROM core_dispatch d WHERE d.project_id=${scope.projectId} AND d.state IN ('pending','accepted')
      AND (json_extract(d.command_json,'$.parentRunId') IN runs OR 'task:'||json_extract(d.command_json,'$.projectTaskThreadId')=${card.cardId})) AS pending,
    EXISTS(SELECT 1 FROM jobs j LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=j.childRun
      WHERE (j.status IS NOT 'completed' OR (j.childRun IS NOT NULL AND r.status IS NOT 'completed'))
        AND NOT EXISTS (SELECT 1 FROM continued c WHERE c.previous=j.subagent_id AND c.child_thread_id=j.child_thread_id
          AND j.status IN ('failed','cancelled','interrupted'))) AS unfinished,
    (SELECT f.preview_text FROM final f JOIN orchestration_v2_projection_runs r ON r.run_id=f.run_id AND r.thread_id=f.thread_id
      WHERE r.status='completed' AND (f.status IS NULL OR f.status='completed') AND trim(f.preview_text)!=''
      AND EXISTS(SELECT 1 FROM jobs WHERE kind='dispatch')
      AND NOT EXISTS(SELECT 1 FROM jobs WHERE finished>f.updated_at)
      AND NOT EXISTS(SELECT 1 FROM nodes n WHERE n.kind IN ('user_request','child_followup_comment','boss_decision','question_gate')
        AND n.created_at>f.updated_at)) AS delivery`;
  return state!;
});

const readCardMembers = Effect.fnUntraced(function* (cardIds: readonly string[]) {
  const sql = yield* SqlClient.SqlClient;
  const members = yield* sql<
    NonNullable<CoreTaskIndexEntry["members"]>[number] & { cardId: string }
  >`SELECT b.card_id AS cardId,b.child_thread_id AS threadId,
 coalesce(json_extract(c.payload_json,'$.title'),json_extract(s.payload_json,'$.title'),b.child_thread_id) AS title,coalesce(s.status,'idle') AS status,
 (SELECT r.run_id FROM orchestration_v2_projection_runs r WHERE r.thread_id=b.child_thread_id AND r.status IN ('preparing','starting','running','waiting') AND (json_extract(r.payload_json,'$.delegatedTaskId')=s.subagent_id OR (r.ordinal=1 AND json_extract(c.payload_json,'$.forkedFrom.nodeId')=s.subagent_id)) ORDER BY r.ordinal DESC LIMIT 1) AS activeRunId
 FROM core_task_thread_bindings b LEFT JOIN orchestration_v2_projection_threads c ON c.thread_id=b.child_thread_id LEFT JOIN orchestration_v2_projection_subagents s ON s.subagent_id=b.latest_assignment_id WHERE b.card_id IN ${sql.in(cardIds)} AND EXISTS(SELECT 1 FROM core_project_tasks t WHERE t.card_id=b.card_id AND t.project_id=b.project_id AND t.root_thread_id=b.root_thread_id) ORDER BY b.last_active_at DESC`;
  const pending = yield* sql<{
    cardId: string;
    n: number;
  }>`SELECT b.card_id AS cardId, count(*) AS n FROM core_task_thread_bindings b JOIN core_task_timeline_nodes n ON n.root_thread_id=b.root_thread_id AND n.thread_id=b.child_thread_id AND n.sync_state='pending_claim' WHERE b.card_id IN ${sql.in(cardIds)} GROUP BY b.card_id`;
  const byCard = Map.groupBy(members, (member) => member.cardId);
  const counts = new Map(pending.map((row) => [row.cardId, row.n]));
  return (cardId: string) => ({
    members: (byCard.get(cardId) ?? []).map(({ cardId: _cardId, ...member }) => member),
    pendingCount: counts.get(cardId) ?? 0,
  });
});
// Keep the page boundary on a visible row, even if a worker reports progress much later.
const sectionId = (alias: "n" | "prev" | "src") => `CASE
 WHEN ${alias}.kind IN ('child_interim','question_gate','child_delivery') THEN coalesce((
   SELECT d.node_id FROM core_task_timeline_nodes d
   WHERE d.card_id=${alias}.card_id AND d.revision_num=${alias}.revision_num
     AND d.kind IN ('dispatch','child_followup_comment')
     AND d.node_id=coalesce('dispatch/'||${alias}.assignment_id,${alias}.parent_node_id,(
       SELECT 'dispatch/'||min(r.assignment_id) FROM core_task_timeline_nodes r
       WHERE r.run_id=${alias}.run_id AND r.thread_id=${alias}.thread_id
         AND r.card_id=${alias}.card_id AND r.revision_num=${alias}.revision_num
         AND r.kind IN ('dispatch','child_followup_comment','child_delivery')
       HAVING count(DISTINCT r.assignment_id)=1
     ))
 ),${alias}.node_id)
 ELSE ${alias}.node_id END`;

export const readTimeline = Effect.fnUntraced(function* (
  input: CoreTaskBoardInput,
  config: ProjectCoordinator,
  checks: ReadonlyMap<string, { fileRevision: string; fileReview: CoreFileReview }>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* refreshTimeline(input, config);
  const childCards = input.childThreadId
    ? yield* sql<{
        cardId: string;
        number: number;
        title: string;
      }>`SELECT t.card_id AS cardId,t.seq_num AS number,t.title FROM core_task_thread_bindings b JOIN core_project_tasks t USING(card_id) WHERE t.project_id=${input.projectId} AND t.root_thread_id=b.root_thread_id AND b.root_thread_id=${input.rootThreadId} AND b.child_thread_id=${input.childThreadId} AND t.status NOT IN ('deleted','closed','completed') ORDER BY t.seq_num`
    : undefined;
  const claimFilter = input.childThreadId
    ? sql`AND thread_id=${input.childThreadId}`
    : input.activityTaskId
      ? sql`AND thread_id IN (SELECT child_thread_id FROM core_task_thread_bindings WHERE card_id=${input.activityTaskId})`
      : sql``;
  const pendingClaims =
    yield* sql<CoreTaskTimelineNode>`SELECT ${sql.literal(nodeColumns)} FROM core_task_timeline_nodes WHERE root_thread_id=${input.rootThreadId} AND sync_state='pending_claim' ${claimFilter} ORDER BY created_at,node_id LIMIT 30 OFFSET ${input.pendingOffset ?? 0}`;
  const [count] = yield* sql<{
    n: number;
  }>`SELECT count(*) AS n FROM core_task_timeline_nodes WHERE root_thread_id=${input.rootThreadId} AND sync_state='pending_claim' ${claimFilter}`;
  const [binding] = input.childThreadId
    ? yield* sql<{
        card: string;
      }>`SELECT card_id AS card FROM core_task_thread_bindings WHERE root_thread_id=${input.rootThreadId} AND child_thread_id=${input.childThreadId} AND is_user_default=1`
    : [];
  if (input.attributionOnly && input.childThreadId)
    return {
      tasks: [],
      taskTotal: 0,
      nodeTotal: 0,
      nodes: [],
      revisions: [],
      open: [],
      closed: [],
      nextWakeAt: null,
      closedTotal: 0,
      childCards: childCards ?? [],
      pendingClaims,
      pendingClaimCount: count?.n ?? 0,
      childDefaultCard: binding?.card ?? null,
    };
  const tasks =
    yield* sql<CoreTaskIndexEntry>`SELECT ${sql.literal(indexColumns)} FROM core_project_tasks WHERE project_id=${input.projectId} AND root_thread_id=${input.rootThreadId} AND status!='deleted' ORDER BY updated_at DESC,card_id LIMIT 20 OFFSET ${input.taskOffset ?? 0}`;
  const card = input.activityTaskId ?? null;
  const extra =
    card && !tasks.some((entry) => entry.cardId === card)
      ? yield* sql<CoreTaskIndexEntry>`SELECT ${sql.literal(indexColumns)} FROM core_project_tasks WHERE card_id=${card} AND project_id=${input.projectId} AND root_thread_id=${input.rootThreadId} AND status!='deleted'`
      : [];
  const page: CoreTaskIndexEntry[] = [];
  const now = yield* Clock.currentTimeMillis;
  let nextWakeAt: number | null = null;
  let selectedCard: CoreTaskIndexEntry | undefined;
  const reviewMap: Record<string, string | null> = {};
  for (const [id, review] of Object.entries(config.reportReviews ?? {})) {
    const check = checks.get(id);
    reviewMap[id] =
      review.outcome === "accepted" &&
      (!review.fileRevision ||
        (check?.fileRevision === review.fileRevision && check.fileReview.changes.length === 0))
        ? review.revision
        : null;
  }
  const reviews = encodeReviewMap(reviewMap),
    submissions = encodeReviewMap(config.taskSubmissions ?? {});
  const entries = [...tasks, ...extra];
  const cardIds = entries.map((entry) => entry.cardId);
  const forCard = cardIds.length ? yield* readCardMembers(cardIds) : undefined;
  const states = cardIds.length
    ? yield* sql<{
        cardId: string;
        latest: string | null;
        mode: string | null;
        active: number;
        stages: number;
        accepted: number;
        needsReview: number;
      }>`WITH rounds AS MATERIALIZED (
    SELECT n.card_id AS card,s.subagent_id AS id,s.status,s.report_revision AS revision,
      coalesce(s.child_thread_id,s.subagent_id) AS owner,coalesce(json_extract(s.payload_json,'$.stageTitle'),'') AS stage,
      n.kind='child_followup_comment' AS discussion,n.seq,n.review_id AS reviewId
    FROM core_task_timeline_nodes n JOIN core_project_tasks t ON t.card_id=n.card_id AND t.current_revision=n.revision_num
    JOIN orchestration_v2_projection_subagents s ON s.subagent_id=n.assignment_id
    WHERE n.card_id IN ${sql.in(cardIds)} AND n.review_id IS NOT NULL
  ), ranked AS (
    SELECT *,row_number() OVER(PARTITION BY card,owner,stage,discussion ORDER BY seq DESC) AS rank
    FROM rounds WHERE discussion=0 OR (revision IS NOT NULL AND json_extract(${submissions},'$."'||reviewId||'"')=revision)
  )
  SELECT t.card_id AS cardId,t.completion_mode AS mode,
    (SELECT id FROM rounds WHERE card=t.card_id AND NOT discussion ORDER BY seq DESC LIMIT 1) AS latest,
    EXISTS(SELECT 1 FROM rounds WHERE card=t.card_id AND status IN ('running','pending','idle','waiting')) AS active,
    count(r.id) AS stages,
    coalesce(min(r.status='completed' AND (coalesce(json_extract(${reviews},'$."'||r.reviewId||'"')=r.revision,0)
      OR (t.card_id NOT GLOB 'task:project-task:v2:*' AND r.discussion=0 AND json_type(${reviews},'$."'||r.reviewId||'"') IS NULL))),0) AS accepted,
    max(json_type(${reviews},'$."'||r.reviewId||'"') IS NOT NULL AND NOT coalesce(json_extract(${reviews},'$."'||r.reviewId||'"')=r.revision,0)) AS needsReview
  FROM core_project_tasks t LEFT JOIN ranked r ON t.card_id=r.card AND r.rank=1
  WHERE t.card_id IN ${sql.in(cardIds)} GROUP BY t.card_id`
    : [];
  const statesByCard = new Map(states.map((s) => [s.cardId, s]));
  for (const entry of entries) {
    const aggregate = statesByCard.get(entry.cardId);
    const dispositionKey = aggregate?.latest ?? entry.cardId + "/v" + entry.revisionNum;
    const disposition = config.taskDispositions?.[dispositionKey];
    const summary = (config.taskBriefs?.[entry.cardId]?.goal ?? entry.summary).slice(0, 600);
    let status = entry.status;
    if (disposition === "deleted" && !aggregate?.active) {
      yield* sql`UPDATE core_project_tasks SET status='deleted' WHERE card_id=${entry.cardId}`;
      continue;
    }
    if (disposition === "closed" && aggregate?.mode !== "manual_completed") status = "closed";
    else if (aggregate?.active && entry.status !== "closed" && entry.status !== "completed")
      status = "in_progress";
    else if (
      disposition === "open" &&
      entry.revisionNum === 1 &&
      aggregate?.mode !== "boss_delivered" &&
      aggregate?.mode !== "manual_completed"
    )
      status = "open";
    else if (!aggregate?.latest && entry.revisionNum === 1 && entry.status === "in_progress")
      status = "open";
    else if (entry.status !== "completed" && entry.status !== "closed" && aggregate?.latest) {
      const state = yield* completionState(entry, input);
      const accepted =
        aggregate?.accepted === 1 &&
        (!entry.cardId.startsWith("task:project-task:v2:") || aggregate.mode === "auto_accepted");
      if (
        !state.busy &&
        !state.pending &&
        !state.unfinished &&
        !aggregate?.needsReview &&
        (state.delivery || accepted)
      ) {
        yield* finish(
          input,
          entry,
          false,
          state.delivery || summary,
          state.delivery ? "boss_delivered" : "auto_accepted",
        );
        status = "completed";
      } else if (state.busy) status = "in_progress";
      else if (aggregate?.stages && entry.status === "in_progress") status = "open";
    } else if (
      aggregate?.mode === "auto_accepted" &&
      aggregate.accepted !== 1 &&
      entry.status === "completed"
    )
      status = "open";
    if (
      status !== entry.status ||
      (config.taskBriefs?.[entry.cardId]?.goal !== undefined && summary !== entry.summary)
    )
      yield* sql`UPDATE core_project_tasks SET status=${status},goal_summary=coalesce(substr(${config.taskBriefs?.[entry.cardId]?.goal ?? null},1,480),goal_summary) WHERE card_id=${entry.cardId}`;
    if (
      typeof disposition === "object" &&
      disposition.snoozedUntil > now &&
      status !== "completed" &&
      status !== "closed"
    ) {
      nextWakeAt = Math.min(nextWakeAt ?? Infinity, disposition.snoozedUntil);
      status = "snoozed";
    }
    const row = {
      ...entry,
      dispositionKey,
      status,
      summary,
      ...forCard?.(entry.cardId),
    };
    if (entry.cardId === card) selectedCard = row;
    if (entry !== extra[0]) page.push(row);
  }
  const revision = input.revisionNum === 0 ? selectedCard?.revisionNum : input.revisionNum;
  const versionFilter = revision ? sql`AND revision_num=${revision}` : sql``;
  const grouped = input.activityProgressOnly && card;
  const pageFilter = grouped
    ? sql`AND n.node_id IN (
        WITH events AS MATERIALIZED (
          SELECT node_id,seq,kind,preview_text,status,${sql.literal(sectionId("n"))} AS owner
          FROM core_task_timeline_nodes n
          WHERE root_thread_id=${input.rootThreadId} AND card_id=${card} ${versionFilter}
        ), heads AS (
          SELECT node_id FROM events WHERE node_id=owner ORDER BY seq LIMIT 30 OFFSET ${input.activityOffset ?? 0}
        ), ranked AS (
          SELECT e.node_id,e.kind,e.owner,row_number() OVER (
            PARTITION BY e.owner,e.kind ORDER BY
            (e.kind='question_gate' AND e.status IN ('pending','waiting','running')) DESC,e.seq DESC
          ) AS position
          FROM events e JOIN heads h ON h.node_id=e.owner
          LEFT JOIN events result ON result.owner=e.owner AND result.kind='child_delivery'
          WHERE e.node_id=e.owner OR e.kind!='child_interim' OR result.preview_text IS NOT e.preview_text
        )
        SELECT node_id FROM ranked WHERE node_id=owner OR position<=CASE WHEN kind='child_interim' THEN 3 ELSE 1 END
      ) ORDER BY seq`
    : sql`ORDER BY seq LIMIT 30 OFFSET ${input.activityOffset ?? 0}`;
  const sourcePosition = grouped
    ? sql`SELECT count(*)/30*30 FROM core_task_timeline_nodes prev WHERE prev.card_id=src.card_id AND prev.revision_num=src.revision_num
        AND prev.seq<(SELECT seq FROM core_task_timeline_nodes WHERE node_id=${sql.literal(sectionId("src"))})
        AND prev.node_id=${sql.literal(sectionId("prev"))}`
    : sql`SELECT count(*)/30*30 FROM core_task_timeline_nodes prev WHERE prev.card_id=src.card_id AND prev.revision_num=src.revision_num AND prev.seq<src.seq`;
  const columns = grouped
    ? selectNodeColumns(`coalesce((SELECT ${sectionId("src")} FROM core_task_timeline_nodes src
      WHERE src.node_id=n.parent_node_id AND src.card_id=n.card_id AND src.revision_num=n.revision_num),n.parent_node_id)`)
    : nodeColumns;
  const nodes = selectedCard
    ? yield* sql<CoreTaskTimelineNode>`SELECT ${sql.literal(columns)},(SELECT json_extract(r.payload_json,'$.userMessageId') FROM orchestration_v2_projection_runs r WHERE r.run_id=n.run_id AND r.thread_id=n.thread_id) AS anchorMessageId,EXISTS(SELECT 1 FROM core_task_thread_bindings b WHERE n.kind='dispatch' AND b.root_thread_id=n.root_thread_id AND b.child_thread_id=n.thread_id AND b.card_id=n.card_id AND b.binding_mode='shared_window') AS reusedWindow,(SELECT seq_num FROM core_project_tasks src WHERE src.card_id=n.source_card_id AND src.root_thread_id=n.root_thread_id) AS sourceNumber,
 (SELECT src.title FROM core_task_timeline_nodes src WHERE src.node_id=n.source_node_id AND src.root_thread_id=n.root_thread_id) AS sourceTitle,
 (SELECT src.revision_num FROM core_task_timeline_nodes src JOIN core_project_tasks t USING(card_id) WHERE src.node_id=n.source_node_id AND src.root_thread_id=n.root_thread_id AND src.revision_num!=t.current_revision) AS sourceRevision,
 (SELECT (${sourcePosition}) FROM core_task_timeline_nodes src WHERE src.node_id=n.source_node_id AND src.root_thread_id=n.root_thread_id) AS sourceOffset,
 CASE WHEN kind='child_followup_comment' THEN coalesce((SELECT substr(json_extract(s.payload_json,'$.quote.snippet'),1,240) FROM orchestration_v2_projection_subagents s WHERE s.subagent_id=n.assignment_id),(SELECT substr(json_extract(ctx.value,'$.citation.text'),1,240) FROM orchestration_v2_projection_messages m,json_each(m.payload_json,'$.context.records') ctx WHERE m.message_id=n.message_id AND json_extract(ctx.value,'$.kind')='response' LIMIT 1)) END AS quotePreview FROM core_task_timeline_nodes n WHERE root_thread_id=${input.rootThreadId} AND card_id=${card} ${versionFilter} ${pageFilter}`
    : [];
  const revisions = selectedCard
    ? yield* sql<{
        revisionNum: number;
        summary: string;
        completedAt: string;
      }>`SELECT revision_num AS revisionNum,summary,completed_at AS completedAt FROM core_task_revisions WHERE card_id=(SELECT card_id FROM core_project_tasks WHERE card_id=${card} AND root_thread_id=${input.rootThreadId}) ORDER BY revision_num DESC LIMIT 30 OFFSET ${input.revisionOffset ?? 0}`
    : [];
  const counts = yield* sql<{
    status: string;
    n: number;
  }>`SELECT status,count(*) AS n FROM core_project_tasks WHERE project_id=${input.projectId} AND root_thread_id=${input.rootThreadId} AND status!='deleted' GROUP BY status`;
  const [size] = selectedCard
    ? yield* sql<{
        n: number;
      }>`SELECT count(*) AS n FROM core_task_timeline_nodes n WHERE root_thread_id=${input.rootThreadId} AND card_id=${card} ${versionFilter} ${grouped ? sql`AND n.node_id=${sql.literal(sectionId("n"))}` : sql``}`
    : [];
  return {
    ...(selectedCard ? { selectedCard } : {}),
    ...(childCards ? { childCards } : {}),
    tasks: page,
    taskTotal: counts.reduce((n, t) => n + t.n, 0),
    nodeTotal: size?.n ?? 0,
    nodes,
    revisions,
    pendingClaims,
    pendingClaimCount: count?.n ?? 0,
    childDefaultCard: binding?.card ?? null,
    open: [],
    closed: [],
    nextWakeAt,
    closedTotal: counts.reduce(
      (n, row) => n + (row.status === "closed" || row.status === "completed" ? row.n : 0),
      0,
    ),
  };
});
export const detail = Effect.fnUntraced(function* (input: CoreTaskNodeDetailInput) {
  const sql = yield* SqlClient.SqlClient;
  if (!input.nodeId && !(input.threadId && (input.messageId || input.runId || input.assignmentId)))
    return yield* invalid("需要节点 ID 或线程及原文锚点。");
  const rows =
    yield* sql<CoreTaskTimelineNode>`SELECT ${sql.literal(nodeColumns)} FROM core_task_timeline_nodes WHERE root_thread_id=${input.rootThreadId}
 ${input.nodeId ? sql`AND node_id=${input.nodeId}` : sql`AND thread_id=${input.threadId ?? null}`} ${input.messageId ? sql`AND message_id=${input.messageId}` : sql``} ${input.runId ? sql`AND run_id=${input.runId}` : sql``} ${input.assignmentId ? sql`AND assignment_id=${input.assignmentId}` : sql``} LIMIT 2`;
  const node = rows[0];
  if (!node) return null;
  if (rows.length > 1) return yield* invalid("原文锚点对应多个节点，请指定 nodeId。");
  const [message] = yield* sql<{
    body: string;
  }>`SELECT substr(json_extract(payload_json,'$.text'),1,16385) AS body FROM orchestration_v2_projection_messages WHERE thread_id=${node.threadId} AND message_id=${node.messageId}`;
  const [assignment] = yield* sql<{
    body: string;
  }>`SELECT substr(json_extract(payload_json,${node.kind === "dispatch" || node.kind === "child_followup_comment" ? "$.prompt" : "$.result"}),1,16385) AS body FROM orchestration_v2_projection_subagents WHERE subagent_id=${node.assignmentId} AND (thread_id=${input.rootThreadId} OR EXISTS(SELECT 1 FROM core_task_thread_bindings b WHERE b.child_thread_id=orchestration_v2_projection_subagents.thread_id AND b.root_thread_id=${input.rootThreadId} AND b.card_id='manager:'||b.child_thread_id))`;
  const [item] = yield* sql<{
    body: string;
    ordinal: number;
  }>`SELECT substr(coalesce(json_extract(i.payload_json,'$.text'),json_extract(i.payload_json,'$.questionAnswer.answers'),json_extract(i.payload_json,'$.questions[0].question'),i.payload_json),1,16385) AS body,i.ordinal FROM core_task_timeline_nodes n JOIN orchestration_v2_projection_turn_items i ON i.turn_item_id=n.turn_item_id AND i.thread_id=n.thread_id WHERE n.node_id=${node.nodeId}`;
  const toolTrace =
    input.includeToolTrace === false
      ? []
      : yield* sql<{
          id: string;
          type: string;
          status: string;
          detail: string;
        }>`SELECT turn_item_id AS id,type,status,substr(payload_json,1,4097) AS detail FROM orchestration_v2_projection_turn_items WHERE thread_id=${node.threadId} AND run_id=${node.runId} AND type IN ${sql.literal(toolTypes)} ${item ? sql`AND ordinal<=${item.ordinal} AND ordinal>coalesce((SELECT max(ordinal) FROM orchestration_v2_projection_turn_items WHERE thread_id=${node.threadId} AND run_id=${node.runId} AND type='assistant_message' AND ordinal<${item.ordinal}),-1)` : sql``} ORDER BY ordinal LIMIT 30`;
  const [lifecycle] =
    node.kind === "task_lifecycle"
      ? yield* sql<{
          body: string;
          subtype: string;
        }>`SELECT substr(body,1,16385) AS body,subtype FROM core_task_lifecycle_details WHERE node_id=${node.nodeId}`
      : [];
  const body = Array.from(
    lifecycle?.body ?? message?.body ?? item?.body ?? assignment?.body ?? node.previewText,
  );
  return {
    node,
    ...(lifecycle ? { subtype: lifecycle.subtype } : {}),
    body: body.slice(0, 16_384).join(""),
    bodyTruncated: body.length > 16_384,
    toolTrace: toolTrace.map((tool) => {
      const chars = Array.from(tool.detail);
      return chars.length > 4096 ? { ...tool, detail: chars.slice(0, 4096).join("") + "…" } : tool;
    }),
  };
});
const finish = Effect.fnUntraced(function* (
  scope: Scope,
  card: CoreTaskIndexEntry,
  reopen: boolean,
  reason: string,
  mode: "manual_completed" | "auto_accepted" | "boss_delivered" = "boss_delivered",
  callerRun?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* timestamp;
  const done = card.status === "completed" || card.status === "closed";
  if (done !== reopen) return;
  if ((mode === "manual_completed" || callerRun !== undefined) && !reopen) {
    // The director must be live to call the tool. Its own turn cannot block the call.
    const state = yield* completionState(card, scope, callerRun);
    if (state.pending)
      return yield* invalid("请先处理此任务的提问、审批或待确认派单，再标记完成。");
    if (state.busy) return yield* invalid("此任务仍在运行或排队，请先暂停或等待结束，再标记完成。");
    if (callerRun !== undefined && state.unfinished)
      return yield* invalid("仍有未成功交付的派单，请先完成或由用户手动结项。");
  }
  if (reopen && !reason.trim()) return yield* invalid("请填写修订原因。");
  if (!reopen)
    yield* sql`INSERT INTO core_task_revisions VALUES(${card.cardId},${card.revisionNum},substr(${reason || card.summary},1,480),${at}) ON CONFLICT DO NOTHING`;
  yield* sql`UPDATE core_project_tasks SET status=${reopen ? "in_progress" : "completed"},completion_mode=${reopen ? "reopened" : mode},closed_at=NULL,completed_at=${reopen ? null : at},current_revision=current_revision+${reopen ? 1 : 0},updated_at=${at} WHERE card_id=${card.cardId}`;
  const lifecycleId =
    "lifecycle/" + card.cardId + "/" + card.revisionNum + "/" + (reopen ? "reopen" : "complete");
  yield* append(scope, {
    id: lifecycleId,
    card: card.cardId,
    kind: "task_lifecycle",
    text: reason || card.summary,
    at,
    title: reopen ? "已重开 · v" + (card.revisionNum + 1) + " 修订" : "已完成",
  });
  yield* sql`INSERT INTO core_task_lifecycle_details VALUES(${lifecycleId},${reopen ? "reopen_reason" : "completed"},${reason || card.summary}) ON CONFLICT(node_id) DO NOTHING`;
});
export const manage = Effect.fnUntraced(function* (input: CoreTaskManageInput) {
  const sql = yield* SqlClient.SqlClient;
  const [node] = input.nodeId
    ? yield* sql<CoreTaskTimelineNode>`SELECT ${sql.literal(nodeColumns)} FROM core_task_timeline_nodes WHERE node_id=${input.nodeId} AND root_thread_id=${input.rootThreadId}`
    : [];
  const at = yield* timestamp;
  let cardId = input.targetCardId ?? input.cardId ?? node?.cardId ?? null;
  switch (input.action) {
    case "complete_task":
    case "reopen_task": {
      yield* refreshTimeline(input);
      const card = yield* ensureCard(input, input.cardId);
      const reopen = input.action === "reopen_task";
      yield* finish(
        input,
        card,
        reopen,
        input.reason?.trim() || (reopen ? "手动重开任务" : ""),
        "manual_completed",
      );
      break;
    }
    case "set_child_default_card": {
      if (!input.childThreadId) return yield* invalid("请选择执行线程。");
      const [binding] =
        yield* sql`SELECT id FROM core_task_thread_bindings WHERE project_id=${input.projectId} AND root_thread_id=${input.rootThreadId} AND child_thread_id=${input.childThreadId} AND (${cardId} IS NULL OR card_id=${cardId}) LIMIT 1`;
      if (!binding) return yield* invalid("该执行线程没有绑定此任务。");
      yield* sql`UPDATE core_task_thread_bindings SET is_user_default=0 WHERE root_thread_id=${input.rootThreadId} AND child_thread_id=${input.childThreadId} AND is_user_default=1`;
      yield* sql`UPDATE core_task_thread_bindings SET is_user_default=1 WHERE root_thread_id=${input.rootThreadId} AND child_thread_id=${input.childThreadId} AND card_id=${cardId}`;
      break;
    }
    case "ignore_claim":
    case "sync_child_to_boss": {
      if (!node) return yield* invalid("请选择节点。");
      const sync = input.action === "sync_child_to_boss";
      if (sync && node.syncState === "synced") break;
      if (node.syncState !== (sync ? "pending_sync_to_boss" : "pending_claim"))
        return yield* invalid("节点状态已变化。");
      yield* sql`UPDATE core_task_timeline_nodes SET sync_state=${sync ? "synced" : "local_only"},updated_at=${at} WHERE node_id=${node.nodeId}`;
      break;
    }
    case "merge_tasks": {
      const source = yield* ensureCard(input, input.cardId);
      const target = yield* ensureCard(input, input.targetCardId);
      if (source.cardId === target.cardId) return yield* invalid("请选择另一个任务。");
      if (["closed", "completed"].includes(target.status))
        return yield* invalid("请先重开目标任务。");
      const [cycle] =
        yield* sql`WITH RECURSIVE ancestors(id) AS (SELECT ${source.cardId} UNION SELECT n.source_card_id FROM core_task_timeline_nodes n JOIN ancestors a ON n.card_id=a.id WHERE n.kind='task_lifecycle' AND n.node_id LIKE 'merge/%') SELECT 1 FROM ancestors WHERE id=${target.cardId}`;
      if (cycle) return yield* invalid("任务已合并，不能循环合并。");
      // Copy indexed metadata; native source messages and revision snapshots stay addressable.
      const prefix = "merged/" + target.cardId + "/";
      yield* sql`INSERT OR IGNORE INTO core_task_timeline_nodes(node_id,root_thread_id,card_id,revision_num,seq,kind,parent_node_id,source_card_id,source_node_id,assignment_id,thread_id,run_id,message_id,turn_id,turn_item_id,title,preview_text,tool_count,sync_state,status,created_at,updated_at)
 SELECT ${prefix}||node_id,root_thread_id,${target.cardId},${target.revisionNum},(SELECT coalesce(max(seq),0) FROM core_task_timeline_nodes WHERE card_id=${target.cardId})+row_number() OVER(ORDER BY seq),kind,CASE WHEN parent_node_id IS NOT NULL THEN ${prefix}||parent_node_id END,card_id,node_id,assignment_id,thread_id,run_id,message_id,turn_id,turn_item_id,title,preview_text,tool_count,sync_state,status,created_at,${at} FROM core_task_timeline_nodes WHERE card_id=${source.cardId} ORDER BY seq`;
      yield* sql`INSERT OR IGNORE INTO core_task_thread_bindings(id,project_id,root_thread_id,child_thread_id,card_id,binding_mode,latest_assignment_id,last_active_at) SELECT ${prefix}||id,project_id,root_thread_id,child_thread_id,${target.cardId},'shared_window',latest_assignment_id,${at} FROM core_task_thread_bindings WHERE card_id=${source.cardId}`;
      yield* append(input, {
        id: "merge/" + source.cardId + "/" + target.cardId,
        card: target.cardId,
        kind: "task_lifecycle",
        title: "合并任务 · " + source.title,
        text: source.summary,
        at,
        sourceCard: source.cardId,
      });
      yield* sql`UPDATE core_project_tasks SET status='closed',completion_mode='manual_closed',closed_at=${at},updated_at=${at} WHERE card_id=${source.cardId}`;
      break;
    }
    default: {
      if (!node) return yield* invalid("请选择需要调整归属的节点。");
      if (input.action === "claim_node" && node.syncState !== "pending_claim")
        return yield* invalid("该节点已认领。");
      if (input.action === "split_to_new_task") {
        if (!input.title?.trim()) return yield* invalid("请填写新任务名称。");
        cardId = "task:project-task:v2:split/" + node.nodeId;
        yield* createCard(
          input,
          cardId,
          input.title,
          node.previewText,
          at,
          node.runId,
          node.messageId,
        );
      } else {
        cardId = (yield* ensureCard(input, cardId ?? undefined)).cardId;
      }
      if (node.cardId !== cardId) {
        yield* sql`UPDATE core_task_timeline_nodes SET card_id=${cardId},revision_num=(SELECT current_revision FROM core_project_tasks WHERE card_id=${cardId}),seq=(SELECT coalesce(max(seq),0)+1 FROM core_task_timeline_nodes WHERE card_id=${cardId}),source_card_id=card_id,source_node_id=parent_node_id,parent_node_id=NULL,sync_state=CASE WHEN kind IN ('child_followup_comment','child_interim') THEN 'pending_sync_to_boss' ELSE sync_state END,updated_at=${at} WHERE node_id=${node.nodeId}`;
      }
    }
  }
  return { rootThreadId: input.rootThreadId, cardId };
});
const withDispatchKey = (card: CoreTaskIndexEntry) => {
  const projectTaskThreadId = coreTaskKeyFromCard(card.cardId);
  return projectTaskThreadId ? { ...card, projectTaskThreadId } : card;
};

export const projectAction = Effect.fnUntraced(function* (
  scope: Scope,
  input: CoreProjectTaskAction,
  run: string,
  message: string,
  config: ProjectCoordinator | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  if (input.action === "reopen")
    return yield* invalid("请通过实际派单续办，或由用户在任务板手动重开。");
  if (input.action === "continue") {
    yield* reconcileRollbacks(scope);
    const card = yield* ensureCard(scope, input.cardId);
    const [execution] = yield* sql`SELECT 1 FROM core_task_timeline_nodes n
      WHERE n.card_id=${card.cardId} AND n.kind='dispatch' AND n.assignment_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM core_task_timeline_nodes m WHERE m.root_thread_id=${scope.rootThreadId}
          AND m.kind='task_lifecycle' AND m.source_card_id=n.card_id AND m.node_id GLOB 'merge/*') LIMIT 1`;
    if (!execution) return yield* invalid("任务没有执行记录或已合并，请选择实际承接任务的卡。");
    return [withDispatchKey(card)];
  }
  yield* refreshTimeline(scope, config);
  if (input.action === "lookup_archive") {
    const query = input.query?.trim().toLowerCase() ?? "";
    if (input.cardId) {
      const card = yield* ensureCard(scope, input.cardId);
      yield* append(scope, {
        id: "recall/" + card.cardId + "/" + run,
        card: card.cardId,
        kind: "task_lifecycle",
        title: "查阅历史任务",
        text: query || card.title,
        at: yield* timestamp,
        thread: scope.rootThreadId,
        message,
        run,
      });
      return [withDispatchKey(card)];
    }
    const indexed =
      query.length >= 3
        ? yield* sql`SELECT 1 FROM sqlite_master WHERE name='core_task_search'`
        : [];
    const matches = indexed.length
      ? yield* sql<CoreTaskIndexEntry>`SELECT ${sql.literal(indexColumns)} FROM core_project_tasks WHERE project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId} AND status!='deleted' AND card_id IN (SELECT k.card_id FROM core_task_search JOIN core_task_search_keys k ON k.id=core_task_search.rowid WHERE core_task_search MATCH ${'"' + query.replaceAll('"', '""') + '"'}) ORDER BY updated_at DESC,card_id LIMIT 20 OFFSET ${input.offset ?? 0}`
      : yield* sql<CoreTaskIndexEntry>`SELECT ${sql.literal(indexColumns)} FROM core_project_tasks WHERE project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId} AND status!='deleted' AND (instr(lower(title),${query}) OR instr(coalesce(archive_keywords,''),${query}) OR instr(lower(coalesce(goal_summary,'')),${query})) ORDER BY updated_at DESC,card_id LIMIT 20 OFFSET ${input.offset ?? 0}`;
    return matches.map(withDispatchKey);
  }
  let id = input.cardId;
  if (input.action === "create" || input.action === "split") {
    const excerpt = input.excerpt?.trim();
    if (!excerpt) return yield* invalid("请提供当前用户消息中的任务片段。");
    if (!input.title?.trim()) return yield* invalid("请填写任务名称。");
    const [anchor] = yield* sql<{ text: string; todo: number }>`WITH source AS (
      SELECT json_extract(m.payload_json,'$.text') AS body FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=${scope.rootThreadId} AND m.message_id=${message} AND m.run_id=${run} AND ${sql.literal(userInput)}
    ) SELECT substr(body,1,240) AS text,(
      instr(char(10)||body||char(10),char(10)||'待办：'||${excerpt}||char(10))>0 OR
      instr(char(10)||body||char(10),char(10)||'/todo '||${excerpt}||char(10))>0
    ) AS todo FROM source WHERE instr(body,${excerpt})>0`;
    if (!anchor || isTaskReceipt(anchor.text))
      return yield* invalid("任务片段与当前用户消息不一致。");
    if (input.registerTodo && (!anchor.todo || excerpt.includes("\n")))
      return yield* invalid(
        "登记待办需要用户明确输入「待办：内容」或「/todo 内容」，excerpt 只填内容。",
      );
    const hash = NodeCrypto.createHash("sha256")
      .update([scope.rootThreadId, message, excerpt].map((s) => s.length + ":" + s).join(""))
      .digest("hex");
    id = "task:project-task:v2:" + hash;
    const [existing] = yield* sql`SELECT 1 FROM core_project_tasks WHERE card_id=${id}`;
    if (existing) return [withDispatchKey(yield* ensureCard(scope, id))];
    const at = yield* timestamp;
    if (!input.registerTodo) {
      yield* sql`INSERT INTO core_task_drafts(card_id,project_id,root_thread_id,run_id,message_id,title,goal,excerpt,created_at)
        SELECT ${id},${scope.projectId},${scope.rootThreadId},${run},${message},substr(${input.title},1,160),substr(${input.goalSummary ?? excerpt},1,480),substr(${excerpt},1,240),${at}
        WHERE EXISTS(SELECT 1 FROM orchestration_v2_projection_runs WHERE run_id=${run} AND thread_id=${scope.rootThreadId} AND status IN ('preparing','starting','running','waiting'))
        ON CONFLICT DO NOTHING`;
      const draft = yield* dispatchDraft(scope, id, run, message);
      if (!draft) return yield* invalid("草案只能用于当前活跃回合。");
      return [withDispatchKey(draft)];
    }
    yield* sql`DELETE FROM core_task_drafts WHERE card_id=${id}`;
    yield* createCard(scope, id, input.title, input.goalSummary ?? excerpt, at, run, message);
    const origin = "origin/" + id + "/" + hash;
    yield* sql`INSERT INTO core_task_root_anchors VALUES(${origin},${id},${scope.rootThreadId},${message},${run},substr(${excerpt},1,240),'origin',${at}) ON CONFLICT DO NOTHING`;
    yield* append(scope, {
      id: origin,
      card: id,
      kind: "user_request",
      text: excerpt,
      thread: scope.rootThreadId,
      run,
      message,
      title: input.title,
      at,
    });
  } else if (input.action === "merge") {
    yield* manage({
      ...scope,
      action: "merge_tasks",
      ...(id ? { cardId: id } : {}),
      ...(input.targetCardId ? { targetCardId: input.targetCardId } : {}),
    });
    id = input.targetCardId;
  } else {
    const card = yield* ensureCard(scope, id);
    yield* finish(scope, card, false, input.reason ?? "", "boss_delivered", run);
  }
  return [withDispatchKey(yield* ensureCard(scope, id))];
});
