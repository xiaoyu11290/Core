import {
  coreTaskKeyFromCard,
  isOrchestrationV2WorkActive,
  MessageId,
  ThreadId,
  type OrchestrationV2Subagent,
  type RunId,
  type CoreDispatchDetail,
  type CoreWorkerProfile,
} from "@t3tools/contracts";
import { isDirectProjectDiscussion } from "@t3tools/shared/coreProjectMemory";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { latestShellContextUsageSql } from "./shellContextUsageSql.ts";
import * as SqlClient from "effect/sql/SqlClient";

export interface CoreTaskOwner {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly projectTaskThreadId?: ThreadId;
  readonly waitingForQuotaChoice?: { readonly projectTaskThreadId: ThreadId | null };
}

export interface CoreTaskRouting {
  readonly revision: MessageId;
  readonly archiveIndex?: string;
  readonly referencedTaskIds?: readonly ThreadId[];
  readonly steering: boolean;
  readonly ownsCurrentRun?: true;
  readonly continuingDispatch?: true;
  readonly pendingTaskInput?: true;
  readonly owners: ReadonlyArray<CoreTaskOwner>;
}

export function coreTaskLabelMatcher(text: string) {
  const message = text.normalize("NFKC").toLowerCase();
  return (label: string | null | undefined) => {
    const name = label?.normalize("NFKC").trim().toLowerCase();
    if (!name || name.length < 2) return false;
    // Check each edge separately so “预算 1” matches “改预算 1” but not “预算 13”.
    for (let at = message.indexOf(name); at !== -1; at = message.indexOf(name, at + 1)) {
      if (/^\w/u.test(name) && /\w/u.test(message.charAt(at - 1))) continue;
      if (/\w$/u.test(name) && /\w/u.test(message.charAt(at + name.length))) continue;
      return true;
    }
    return false;
  };
}

export function resolveCoreChildFollowup(
  assignments: ReadonlyArray<OrchestrationV2Subagent>,
  childId: ThreadId,
  text: string,
  taskId?: ThreadId,
  stageTitle?: string,
  defaultTask?: ThreadId,
) {
  type Assignment = OrchestrationV2Subagent;
  const tasks = new Map<ThreadId, Assignment[]>();
  const mentions = coreTaskLabelMatcher(text);

  for (const assignment of assignments) {
    if (
      assignment.origin !== "app_owned" ||
      assignment.childThreadId !== childId ||
      assignment.remoteChild ||
      assignment.createdBy === "user" ||
      assignment.status === "cancelled"
    )
      continue;
    const key = assignment.projectTaskThreadId ?? childId;
    if (taskId && key !== taskId) continue;
    const rounds = tasks.get(key) ?? [];
    rounds.push(assignment);
    tasks.set(key, rounds);
  }
  let choices = [...tasks];
  if (!taskId && choices.length > 1) {
    const mentionedStages = new Set<string>();
    const matches = choices.map((entry) => {
      const titles = new Set<string>();
      for (const round of entry[1]) {
        if (round.stageTitle && mentions(round.stageTitle)) {
          const title = round.stageTitle.normalize("NFKC").trim().toLowerCase();
          titles.add(title);
          mentionedStages.add(title);
        }
      }
      const named = entry[1].some(
        (round) => mentions(round.projectTaskTitle) || mentions(round.projectTaskThreadId),
      );
      return { entry, named, titles };
    });
    const named = matches.filter((match) => match.named);
    const selected = named.length === 1 ? named[0] : undefined;
    // A named task resolves shared stage names, but not a stage belonging only to another task.
    if (selected && selected.titles.size === mentionedStages.size) choices = [selected.entry];
    else {
      const matched = matches.filter((match) => match.named || match.titles.size > 0);
      if (matched.length) choices = matched.map((match) => match.entry);
    }
  }
  if (choices.length > 1 && defaultTask) {
    const preferred = choices.find(([id]) => id === defaultTask);
    if (preferred) choices = [preferred];
  }
  if (choices.length !== 1) {
    return {
      assignment: undefined,
      taskId: undefined,
      choices: choices.map(
        ([id, rounds]) =>
          rounds.find((round) => round.projectTaskTitle)?.projectTaskTitle ??
          rounds.find((round) => round.stageTitle)?.stageTitle ??
          id,
      ),
    };
  }
  const [selectedTask, rounds] = choices[0]!;
  const stages = stageTitle
    ? rounds.filter((round) => round.stageTitle === stageTitle)
    : rounds.filter((round) => mentions(round.stageTitle));
  const active = rounds.filter((round) => isOrchestrationV2WorkActive(round.status));
  const candidates = stages.length > 0 ? stages : active.length > 0 ? active : rounds;
  const stageNames = new Set(candidates.map((round) => round.stageTitle).filter(Boolean));
  if (!stageTitle && (stages.length > 0 || active.length > 0) && stageNames.size > 1) {
    return {
      assignment: undefined,
      taskId: selectedTask,
      choices: [...stageNames].filter((stage): stage is string => stage !== undefined),
    };
  }
  return {
    assignment: candidates.toSorted(
      (a, b) =>
        (b.startedAt?.epochMilliseconds ?? b.updatedAt.epochMilliseconds) -
          (a.startedAt?.epochMilliseconds ?? a.updatedAt.epochMilliseconds) ||
        b.updatedAt.epochMilliseconds - a.updatedAt.epochMilliseconds ||
        b.id.localeCompare(a.id),
    )[0],
    taskId: selectedTask,
    choices: [],
  };
}

// A restart-style steer replaces the run's userMessageId. The first input still identifies
// the report being reviewed even when another assignment has since run on the router.
export const readCoreTaskRouting = Effect.fn("CoreTaskRouting.read")(function* (
  threadId: ThreadId,
  runId: RunId,
  request = "",
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    readonly steering: number;
    readonly revision: string;
    readonly quota_choice: string | null;
    readonly owns_current_run: number | null;
    readonly continuing_dispatch: number | null;
    readonly pending_task_input: number;
    readonly child_thread_id: string | null;
    readonly card_key: string | null;
    readonly title: string | null;
  }>`
    WITH current_request AS (
      SELECT r.ordinal, json_extract(r.payload_json, '$.userMessageId') AS initial_message_id,
        nullif(json_extract(r.payload_json, '$.projectTaskThreadId'), '') AS task_id
      FROM orchestration_v2_projection_runs r
      WHERE r.thread_id = ${threadId} AND r.run_id = ${runId}
    ), direct_inputs AS (
      SELECT m.message_id, m.created_at, m.rowid AS ordinal
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id = ${threadId} AND m.run_id = ${runId} AND m.role = 'user'
        AND json_extract(m.payload_json, '$.createdBy') = 'user'
        AND json_type(m.payload_json, '$.notification') IS NULL
        AND json_type(m.payload_json, '$.delegatedCompletion') IS NULL
    ), first_input AS (
      SELECT m.payload_json FROM orchestration_v2_projection_messages m
      WHERE m.thread_id = ${threadId} AND m.run_id = ${runId} AND m.role = 'user'
      ORDER BY m.created_at, m.rowid LIMIT 1
    ), reported_tasks AS (
      SELECT task.value AS task_id
      FROM first_input, json_each(first_input.payload_json, '$.delegatedCompletion.taskIds') task
      WHERE json_extract(first_input.payload_json, '$.createdBy') = 'agent'
        AND json_extract(first_input.payload_json, '$.creationSource') = 'server'
    ), latest_input AS (
      SELECT COALESCE(
        (SELECT message_id FROM direct_inputs ORDER BY created_at DESC, ordinal DESC LIMIT 1),
        (SELECT initial_message_id FROM current_request)
      ) AS message_id
    ), previous_user_request AS (
      SELECT r.run_id
      FROM orchestration_v2_projection_runs r
      JOIN orchestration_v2_projection_messages m
        ON m.message_id = json_extract(r.payload_json, '$.userMessageId')
      WHERE r.thread_id = ${threadId} AND r.ordinal < (SELECT ordinal FROM current_request)
        AND m.role = 'user'
        AND json_extract(m.payload_json, '$.createdBy') = 'user'
        AND json_type(m.payload_json, '$.notification') IS NULL
        AND json_type(m.payload_json, '$.delegatedCompletion') IS NULL
      ORDER BY r.ordinal DESC
      LIMIT 1
    ), assignments AS NOT MATERIALIZED (
      SELECT subagent_id, run_id, child_thread_id, updated_at,
        coalesce(json_extract(payload_json, '$.projectTaskThreadId'), child_thread_id) AS card_key
      FROM orchestration_v2_projection_subagents
      WHERE thread_id = ${threadId} AND origin = 'app_owned' AND status != 'cancelled'
    ), candidates AS (
      -- Drive the child lookups from assignments and report IDs even in a large project.
      SELECT child_thread_id, updated_at, card_key, 2 AS priority FROM assignments WHERE run_id = ${runId}
      UNION ALL
      SELECT child_thread_id, updated_at, card_key, 1 FROM reported_tasks
      CROSS JOIN assignments ON subagent_id = task_id
      UNION ALL
      SELECT child_thread_id, updated_at, card_key, 0 FROM assignments
      WHERE run_id = (SELECT run_id FROM previous_user_request)
        AND NOT EXISTS (SELECT 1 FROM reported_tasks) AND EXISTS (SELECT 1 FROM direct_inputs)
    ), owners AS (
      SELECT child.thread_id, child.title, task.priority, MAX(task.updated_at) AS updated_at,
        CASE WHEN min(task.card_key) = max(task.card_key) THEN min(task.card_key) END AS card_key
      FROM candidates task
      CROSS JOIN orchestration_v2_projection_threads child ON child.thread_id = task.child_thread_id
      JOIN orchestration_v2_projection_threads parent ON parent.thread_id = ${threadId}
      WHERE child.project_id = parent.project_id AND child.archived_at IS NULL AND child.deleted_at IS NULL
        AND json_extract(child.payload_json, '$.lineage.relationshipToParent') = 'subagent'
        AND json_extract(child.payload_json, '$.lineage.parentThreadId') = ${threadId}
      GROUP BY child.thread_id, child.title, task.priority
    )
    SELECT (SELECT COUNT(*) FROM direct_inputs) + EXISTS (SELECT 1 FROM reported_tasks) > 1 AS steering,
      latest_input.message_id AS revision, owners.thread_id AS child_thread_id, owners.title, owners.card_key,
      CASE WHEN current_request.task_id IS NULL THEN 0 ELSE EXISTS (
        SELECT 1 FROM orchestration_v2_projection_runs q
        JOIN orchestration_v2_projection_messages m ON m.message_id = json_extract(q.payload_json, '$.userMessageId')
        WHERE q.thread_id = ${threadId} AND q.status = 'queued' AND q.ordinal > current_request.ordinal
          AND json_extract(q.payload_json, '$.projectTaskThreadId') = current_request.task_id
          AND coalesce(json_extract(q.payload_json, '$.queueHeld'), 0) = 0
          AND m.thread_id = q.thread_id AND m.run_id = q.run_id AND m.role = 'user'
          AND json_extract(m.payload_json, '$.createdBy') = 'user'
          AND json_type(m.payload_json, '$.notification') IS NULL
          AND json_type(m.payload_json, '$.delegatedCompletion') IS NULL
          AND json_type(m.payload_json, '$.scheduledTaskId') IS NULL
          AND json_type(q.payload_json, '$.manualContinuationOfRunId') IS NULL
          AND json_type(q.payload_json, '$.restartContinuationOfRunId') IS NULL
          AND json_type(q.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
      ) END AS pending_task_input,
      owners.priority = 2 AS owns_current_run,
      owners.priority = 2 AND (
        SELECT s.status <> 'cancelled' AND json_extract(s.payload_json, '$.continueDispatch')
        FROM orchestration_v2_projection_subagents s
        WHERE s.thread_id = ${threadId} AND s.run_id = ${runId} AND s.origin = 'app_owned'
        ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1
      ) AS continuing_dispatch,
      -- A reused worker may be waiting on a different card. An unscoped failure still blocks.
      CASE WHEN owners.priority > 0 THEN (
        SELECT coalesce(json_extract(r.payload_json, '$.projectTaskThreadId'), '')
        FROM orchestration_v2_projection_runs r
        WHERE r.run_id = (
          SELECT latest.run_id FROM orchestration_v2_projection_runs latest
          WHERE latest.thread_id = owners.thread_id AND latest.status <> 'queued'
            AND NOT (latest.status = 'cancelled' AND json_extract(latest.payload_json, '$.startedAt') IS NULL)
          ORDER BY latest.completed_at IS NULL DESC, latest.completed_at DESC, latest.ordinal DESC, latest.run_id DESC LIMIT 1
        ) AND r.status = 'failed' AND (
          SELECT json_extract(error.payload_json, '$.failure.class') FROM orchestration_v2_projection_turn_items error
          WHERE error.thread_id = owners.thread_id AND error.run_id = r.run_id AND error.type = 'error' AND error.status = 'failed'
            AND error.node_id IS json_extract(r.payload_json, '$.rootNodeId')
          ORDER BY error.updated_at DESC, error.ordinal DESC, error.turn_item_id DESC LIMIT 1
        ) = 'usage_limit'
      ) END AS quota_choice
    FROM current_request CROSS JOIN latest_input
    LEFT JOIN owners ON owners.priority = (SELECT MAX(priority) FROM owners)
    ORDER BY owners.updated_at DESC, owners.thread_id
  `;
  const current = rows[0];
  if (!current) return null;
  const numbers = new Set<number>();
  for (const match of request.matchAll(
    /(?:[#＃]|任务\s*第?\s*)(\d{1,9})(?!\w)|第\s*(\d{1,9})\s*(?:号|个)任务/gu,
  )) {
    if (
      /^[#＃]/u.test(match[0]) &&
      /(?:[\w/]|\b(?:issue|pr|pull request)\s*)$/iu.test(
        request.slice(Math.max(0, match.index - 32), match.index),
      )
    )
      continue;
    numbers.add(Number(match[1] ?? match[2]));
    if (numbers.size === 8) break;
  }
  const index = numbers.size
    ? yield* sql<{ line: string; card: string }>`
        SELECT card_id AS card, '#'||seq_num||' '||substr(title,1,60)||' ['||status||'] '||card_id AS line
        FROM core_project_tasks WHERE project_id=(SELECT project_id FROM orchestration_v2_projection_threads WHERE thread_id=${threadId})
          AND root_thread_id=${threadId} AND status!='deleted' AND ${sql.in("seq_num", [...numbers])}
        ORDER BY seq_num LIMIT 8`
    : [];
  return {
    ...(index.length
      ? {
          archiveIndex: index.map((row) => row.line).join("\n"),
          referencedTaskIds: index.flatMap((row) => coreTaskKeyFromCard(row.card) ?? []),
        }
      : {}),
    revision: MessageId.make(current.revision),
    steering: current.steering === 1,
    ...(current.owns_current_run === 1 ? { ownsCurrentRun: true as const } : {}),
    ...(current.pending_task_input === 1 ? { pendingTaskInput: true as const } : {}),
    ...(current.continuing_dispatch === 1 ? { continuingDispatch: true as const } : {}),
    owners: rows.flatMap((row) =>
      row.child_thread_id && row.title
        ? [
            {
              threadId: ThreadId.make(row.child_thread_id),
              title: row.title,
              ...(row.card_key ? { projectTaskThreadId: ThreadId.make(row.card_key) } : {}),
              ...(row.quota_choice !== null
                ? {
                    waitingForQuotaChoice: {
                      projectTaskThreadId: row.quota_choice
                        ? ThreadId.make(row.quota_choice)
                        : null,
                    },
                  }
                : {}),
            },
          ]
        : [],
    ),
  } satisfies CoreTaskRouting;
});

function describeOwners(owners: ReadonlyArray<CoreTaskOwner>): string {
  return owners
    .slice(0, 5)
    .map(
      ({ title, threadId, projectTaskThreadId }) =>
        `${title.replace(/\s+/g, " ").slice(0, 100)} (threadId=${threadId}${projectTaskThreadId ? " projectTaskThreadId=" + projectTaskThreadId : ""})`,
    )
    .join("、");
}

export function coreTaskRoutingBrief(context: CoreTaskRouting | null): string {
  if (!context?.owners.length) return context?.archiveIndex ?? "";
  const targets = context.referencedTaskIds;
  const owners = describeOwners(
    targets?.length && !context.steering
      ? context.owners.filter(
          (owner) => owner.projectTaskThreadId && targets.includes(owner.projectTaskThreadId),
        )
      : context.owners,
  );
  if (!owners) return context.archiveIndex ?? "";
  return [
    context.archiveIndex,
    context.steering
      ? `这是用户对当前工作的引导。把更新交回 ${owners}，用 t3_thread_send 保留原上下文。`
      : `本轮或上轮的负责人：${owners}。只在续办同一成果时沿用。`,
  ]
    .filter(Boolean)
    .join("\n");
}

export class CoreProposalRevisionConflict extends Schema.TaggedError<CoreProposalRevisionConflict>()(
  "CoreProposalRevisionConflict",
  { pending: Schema.Boolean },
) {
  override get message() {
    return this.pending
      ? "这个任务有新的用户消息正在排队，旧派单未执行。请先处理新消息，再重新分派。"
      : "派单等待期间收到更新的要求，旧派单未执行。请依据最新消息重新分派。";
  }
}

function coreProposalRevisionIssue(
  context: CoreTaskRouting | null,
  revision: MessageId | undefined,
) {
  if (revision !== undefined && revision !== context?.revision)
    return new CoreProposalRevisionConflict({ pending: false });
}

export function managerProposalIssue(context: CoreTaskRouting | null, revision?: MessageId) {
  if (context?.pendingTaskInput) return new CoreProposalRevisionConflict({ pending: true });
  return coreProposalRevisionIssue(context, revision);
}

export function dispatchWorkerLimit(detail?: CoreDispatchDetail | null) {
  return detail === "simple" ? 2 : detail === "detailed" ? Infinity : 4;
}

export function dispatchLimitIssue(
  context: CoreTaskRouting | null,
  detail: CoreDispatchDetail | null | undefined,
  target?: ThreadId,
) {
  const limit = dispatchWorkerLimit(detail);
  if (
    context?.ownsCurrentRun &&
    context.owners.length >= limit &&
    !context.owners.some((owner) => owner.threadId === target)
  )
    return `本轮已分给 ${limit} 位负责人。请把其余工作合并给现有负责人。`;
}

export function newCoreTaskIssue(
  context: CoreTaskRouting | null,
  options: {
    readonly independent: boolean;
    readonly detail?: CoreDispatchDetail | null | undefined;
    readonly specialistHandoff?: boolean | undefined;
    readonly projectTaskThreadId?: ThreadId | undefined;
    readonly title?: string | undefined;
    readonly revision?: MessageId;
  },
): string | undefined {
  const stale = coreProposalRevisionIssue(context, options.revision);
  if (stale) return stale.message;
  const limit = dispatchLimitIssue(context, options.detail);
  if (limit) return limit;
  if (!context?.owners.length) return;
  if (
    context.owners.some(
      ({ waitingForQuotaChoice: choice }) =>
        choice &&
        (!choice.projectTaskThreadId ||
          !options.projectTaskThreadId ||
          choice.projectTaskThreadId === options.projectTaskThreadId),
    )
  )
    return "子任务已达到额度上限，正在等待用户选择恢复方式。";
  if (context.steering && !(options.independent && options.specialistHandoff))
    return `这是当前工作的引导更新。请把新要求用 t3_thread_send 发给对应负责人：${describeOwners(context.owners)}。需要另起一项工作时，请让用户从主会话发送新任务。`;
  if (
    options.projectTaskThreadId &&
    !context.steering &&
    !context.ownsCurrentRun &&
    context.owners.every(
      (owner) =>
        owner.projectTaskThreadId && owner.projectTaskThreadId !== options.projectTaskThreadId,
    )
  )
    return;
  const title = options.title?.trim();
  if (context.continuingDispatch && title && context.owners.every((owner) => owner.title !== title))
    return;
  if (!options.independent)
    return `本轮或上一条用户请求已有分工：${describeOwners(context.owners)}。同一交付物用 t3_thread_send 续办。确有独立交付或复核时，在 delegate_task 的 independentWork 中说明新产物和原因。`;
}

export function coreTaskSendIssue(context: CoreTaskRouting | null, target: ThreadId) {
  if (
    !context?.steering ||
    context.owners.length === 0 ||
    context.owners.some(({ threadId }) => threadId === target)
  )
    return;
  return `当前引导的负责人是 ${describeOwners(context.owners)}。请将新增要求发给对应负责人。`;
}

export function latestCoreTaskForOwner(
  tasks: ReadonlyArray<OrchestrationV2Subagent>,
  owner: ThreadId,
): OrchestrationV2Subagent | undefined {
  const assignedAt = (task: OrchestrationV2Subagent) =>
    (task.startedAt ?? task.updatedAt).epochMilliseconds;
  return tasks
    .filter(
      (task) =>
        task.origin === "app_owned" &&
        task.childThreadId === owner &&
        task.status !== "cancelled" &&
        !isDirectProjectDiscussion(task),
    )
    .toSorted(
      (left, right) =>
        assignedAt(right) - assignedAt(left) ||
        right.updatedAt.epochMilliseconds - left.updatedAt.epochMilliseconds,
    )[0];
}

function shortLabel(text: string | null) {
  if (!text) return undefined;
  const label = text
    .split(/[\n。！？]|[.!?]\s/u, 1)[0]
    ?.replace(/\s+/gu, " ")
    .trim();
  // Omit path-bearing lines altogether. Paths may contain spaces and Markdown escapes.
  return label &&
    !/[/\\@]|(?:https?|file):|(?:password|api[_-]?key|token|密码|密钥)\s*[:=：]/iu.test(label)
    ? label.slice(0, 72)
    : undefined;
}

export const readWorkerProfiles = Effect.fn("CoreTaskRouting.workerProfiles")(function* (
  root: ThreadId,
  children: readonly ThreadId[],
) {
  const profiles = new Map<ThreadId, CoreWorkerProfile>();
  if (!children.length) return profiles;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    child: string;
    cardCount: number;
    card: string | null;
    stage: string | null;
    summary: string | null;
    files: string | null;
    active: string | null;
    used: number | null;
    capacity: number | null;
    at: string | null;
  }>`
    WITH history AS (
      SELECT child_thread_id AS child, subagent_id AS id,
        coalesce(json_extract(payload_json,'$.projectTaskThreadId'),child_thread_id) AS card,
        row_number() OVER (PARTITION BY child_thread_id
          ORDER BY status='pending', coalesce(started_at,updated_at) DESC, rowid DESC) AS position
      FROM orchestration_v2_projection_subagents
      WHERE thread_id=${root} AND origin='app_owned' AND status!='cancelled'
        AND ${sql.in("child_thread_id", children)}
        AND coalesce(json_extract(payload_json,'$.createdBy'),'agent')!='user'
    ), latest AS (
      SELECT child, count(DISTINCT card) AS cardCount, max(CASE WHEN position=1 THEN id END) AS id
      FROM history GROUP BY child
    ), details AS MATERIALIZED (
      SELECT l.child,l.cardCount,coalesce(json_extract(s.payload_json,'$.projectTaskTitle'),json_extract(s.payload_json,'$.title')) AS card,
        json_extract(s.payload_json,'$.stageTitle') AS stage,substr(json_extract(s.payload_json,'$.result'),1,180) AS summary,
        s.task_artifact_paths AS files,
        (SELECT json_extract(r.payload_json,'$.projectTaskThreadId') FROM orchestration_v2_projection_runs r
          WHERE r.thread_id=l.child AND r.status IN ('running','starting','preparing','waiting')
          ORDER BY r.ordinal DESC LIMIT 1) AS active,
        (${sql.literal(latestShellContextUsageSql)}) AS usage
      FROM latest l JOIN orchestration_v2_projection_subagents s ON s.subagent_id=l.id
      JOIN orchestration_v2_projection_threads t ON t.thread_id=l.child
    )
    SELECT child,cardCount,card,stage,summary,files,active,
      json_extract(usage,'$.usedTokens') AS used,json_extract(usage,'$.maxTokens') AS capacity,
      json_extract(usage,'$.updatedAt') AS at FROM details`;
  for (const row of rows) {
    const artifacts = new Set<string>();
    for (const path of row.files?.split("\n") ?? []) {
      const name = path.split(/[\\/]/u).at(-1)?.trim();
      if (name && !name.includes("@")) artifacts.add(name.slice(-64));
      if (artifacts.size === 2) break;
    }
    profiles.set(ThreadId.make(row.child), {
      cardCount: row.cardCount,
      lastCard: shortLabel(row.card),
      lastStage: shortLabel(row.stage),
      summary: shortLabel(row.summary),
      artifacts: [...artifacts],
      activeCard: row.active ?? undefined,
      usage:
        row.used !== null && row.at
          ? { usedTokens: row.used, maxTokens: row.capacity, updatedAt: row.at }
          : null,
    });
  }
  return profiles;
});
