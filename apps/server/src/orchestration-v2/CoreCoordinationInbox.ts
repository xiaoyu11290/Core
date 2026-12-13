import type {
  CoreCoordinationQuery,
  CoreCoordinationView,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { projectMemoryEntries } from "@t3tools/shared/coreProjectMemory";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { CoreReviewFiles } from "./CoreReviewFiles.ts";
import { readProjectTaskBoard } from "./CoreProjectTaskBoard.ts";
import {
  digest,
  emptyView,
  entry,
  invalid,
  label,
  millis,
  outdated,
  pageOf,
  scopeRows,
  type Item,
  type Operation,
  type Scope,
} from "./CoreCoordinationModel.ts";

type Edit = Extract<Operation, { projectId: ProjectId }>;
interface Saved {
  id: string;
  projectId: ProjectId;
  version: number;
  title: string | null;
  note: string | null;
  updatedAt: number;
  dueAt: number | null;
  completedAt: number | null;
  snoozedUntil: number | null;
  sourceState: string | null;
}
type Source = {
  projectId: ProjectId;
  threadId: ThreadId;
  id: string;
  title: string | null;
  at: string;
};
function sourceState(item: Item) {
  return digest([item.kind, item.detail, item.title, item.taskId].join("\n"));
}
function classify(item: Item, now: number) {
  if (item.completedAt !== null) return "completed";
  if (item.snoozedUntil !== null && item.snoozedUntil > now) return "later";
  if (item.dueAt !== null && item.dueAt <= now) return "overdue";
  return item.kind === "running" ? "running" : "attention";
}
const rank = {
  question: 0,
  approval: 1,
  blocked: 2,
  exchange: 3,
  workflow: 4,
  review: 5,
  todo: 6,
  memory: 7,
  running: 8,
};

export const makeInbox = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const review = yield* CoreReviewFiles;
  const fields = sql.literal(
    "project_id AS projectId,item_id AS id,title,note,version,updated_at AS updatedAt,completed_at AS completedAt,due_at AS dueAt,snoozed_until AS snoozedUntil,source_state AS sourceState",
  );
  const collect = Effect.fn("CoreInbox.collect")(function* (
    scope: Scope,
    selected: ProjectId | undefined,
    now: number,
    exchanges: readonly Item[],
  ) {
    const roots = scopeRows(scope, selected);
    const items: Item[] = [...exchanges];
    const unavailable: ProjectId[] = [];
    let nextWakeAt: number | null = null;
    function wake(at: number | null | undefined) {
      if (at != null && at > now) nextWakeAt = Math.min(nextWakeAt ?? Infinity, at);
    }
    const pending = yield* sql<Source & { kind: string; prompt: string | null }>`
      SELECT t.project_id AS projectId,t.thread_id AS threadId,t.title,r.created_at AS at,
        r.runtime_request_id AS id,r.kind,
        CASE WHEN r.kind='user_input' THEN (SELECT substr(coalesce(json_extract(i.payload_json,'$.questions[0].question'),json_extract(i.payload_json,'$.questions[0].header')),1,140)
          FROM orchestration_v2_projection_turn_items i WHERE i.thread_id=t.thread_id AND i.node_id=r.node_id
            AND i.type='user_input_request' AND json_extract(i.payload_json,'$.requestId')=r.runtime_request_id LIMIT 1) END AS prompt
      FROM orchestration_v2_projection_runtime_requests r
      JOIN orchestration_v2_projection_threads t ON r.thread_id=t.thread_id AND t.deleted_at IS NULL AND t.archived_at IS NULL
      WHERE t.project_id IN (SELECT json_extract(value,'$[0]') FROM json_each(${roots}))
        AND r.status='pending' AND r.kind IN ('user_input','command','file-read','file-change','mcp-elicitation','permission')
        AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runtime_requests proxy
          JOIN orchestration_v2_projection_threads host ON host.thread_id=proxy.thread_id
          WHERE proxy.status='pending' AND proxy.kind='user_input' AND host.project_id=t.project_id
            AND host.archived_at IS NULL AND host.deleted_at IS NULL
            AND json_extract(proxy.payload_json,'$.delegatedQuestion.requestId')=r.runtime_request_id
            AND json_extract(proxy.payload_json,'$.delegatedQuestion.threadId')=r.thread_id
        )`;
    for (const row of pending)
      items.push(
        entry({
          id: "pending:" + digest(row.id),
          projectId: row.projectId,
          threadId: row.threadId,
          kind: row.kind === "user_input" ? "question" : "approval",
          title: label(
            row.prompt ||
              row.title ||
              (row.kind === "user_input" ? "等待你的答复" : "等待权限审批"),
          ),
          detail:
            row.kind === "user_input"
              ? row.prompt
                ? label(row.title ?? "")
                : "对话等待答复"
              : ((
                  {
                    command: "执行命令",
                    "file-read": "读取文件",
                    "file-change": "修改文件",
                    "mcp-elicitation": "工具请求确认",
                    permission: "权限申请",
                  } as Record<string, string>
                )[row.kind] ?? "权限申请"),
          updatedAt: millis(row.at),
        }),
      );
    const proposals = yield* sql<{
      id: string;
      projectId: ProjectId;
      threadId: ThreadId;
      title: string | null;
      created: number;
      deadline: number | null;
    }>`
      SELECT d.id,d.project_id AS projectId,d.thread_id AS threadId,
        substr(json_extract(d.command_json,'$.title'),1,140) AS title,d.created,d.deadline
      FROM json_each(${roots}) b JOIN core_dispatch d ON d.project_id=json_extract(b.value,'$[0]') AND d.thread_id=json_extract(b.value,'$[1]')
      WHERE d.state='pending' AND coalesce(d.batch_position,0)=0`;
    for (const d of proposals)
      items.push({
        ...entry({
          id: "dispatch:" + digest(d.id),
          projectId: d.projectId,
          threadId: d.threadId,
          kind: "approval",
          title: label(d.title || "等待确认派单"),
          detail: "派单确认 · 到时自动开始",
          updatedAt: d.created,
        }),
        dueAt: d.deadline,
      });
    const flows = yield* sql<{
      id: string;
      projectId: ProjectId;
      threadId: ThreadId;
      title: string | null;
      state: string;
      updatedAt: number;
    }>`
      SELECT f.id,f.project_id AS projectId,f.root_thread_id AS threadId,json_extract(f.summary_json,'$.title') AS title,
        f.state,f.updated_at AS updatedAt
      FROM json_each(${roots}) b JOIN core_workflow_runs f ON f.project_id=json_extract(b.value,'$[0]') AND f.root_thread_id=json_extract(b.value,'$[1]')
      WHERE f.state IN ('review','failed','running','paused')`;
    for (const flow of flows)
      items.push(
        entry({
          id: "workflow:" + digest(flow.id),
          workflowId: flow.id,
          projectId: flow.projectId,
          threadId: flow.threadId,
          kind: flow.state === "running" ? "running" : "workflow",
          title: label(flow.title || "协作流程"),
          detail:
            flow.state === "review"
              ? "流程待验收"
              : flow.state === "failed"
                ? "流程执行失败"
                : flow.state === "paused"
                  ? "流程已暂停"
                  : "流程执行中",
          updatedAt: flow.updatedAt,
        }),
      );
    const rootsWithWork = yield* sql<{ id: ProjectId }>`
      SELECT DISTINCT t.project_id AS id FROM orchestration_v2_projection_threads t
      WHERE t.project_id IN (SELECT json_extract(value,'$[0]') FROM json_each(${roots}))
        AND t.deleted_at IS NULL AND EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.thread_id=t.thread_id AND s.origin='app_owned')`;
    const withWork = new Set(rootsWithWork.map((r) => r.id));
    for (const [projectId, threadId] of scope.bindings) {
      if (selected && selected !== projectId) continue;
      const config = scope.coordinators[projectId]!;
      const duplicates = new Set<string>();
      for (const memory of projectMemoryEntries(config, [], {
        includeInactiveDecisions: true,
        now,
      })) {
        wake(memory.nextDecisionCheck);
        const decision = memory.decision;
        if (
          !decision ||
          (!decision.reviewDue && decision.state !== "expired" && decision.state !== "conflict")
        )
          continue;
        const key = decision.conflictRevision ?? memory.id;
        if (duplicates.has(key)) continue;
        duplicates.add(key);
        items.push(
          entry({
            id: "memory:" + key,
            kind: "memory",
            projectId,
            threadId,
            decisionId: memory.id,
            title: memory.title,
            detail:
              decision.state === "conflict"
                ? "项目决定可能冲突"
                : decision.state === "expired"
                  ? "项目决定已到期"
                  : "已超过 90 天未核对",
            updatedAt: decision.expiresAt ?? decision.reviewedAt ?? millis(memory.date),
          }),
        );
      }
      if (!withWork.has(projectId)) continue;
      const result = yield* Effect.result(
        Effect.gen(function* () {
          const checks = yield* review.check(projectId, threadId, config.reportReviews);
          return yield* sql
            .withTransaction(
              readProjectTaskBoard(
                { projectId, rootThreadId: threadId, closedOffset: 0, includeDiscussions: true },
                config,
                checks,
                true,
              ),
            )
            .pipe(Effect.provideService(SqlClient.SqlClient, sql));
        }),
      );
      if (result._tag === "Failure") {
        unavailable.push(projectId);
        continue;
      }
      wake(result.success.nextWakeAt);
      for (const task of result.success.open) {
        if (
          task.state === "snoozed" ||
          (task.state === "open" &&
            task.reviewStatus !== "pending" &&
            !task.fileReview?.changes.length)
        )
          continue;
        const changed = task.fileReview?.changes[0];
        const failed = task.state === "attention";
        const running = task.executing;
        items.push(
          entry({
            id: "task:" + digest(task.id),
            taskId: task.id,
            projectId,
            threadId: task.rootThreadId ?? threadId,
            kind: running ? "running" : changed ? "review" : failed ? "blocked" : "review",
            title: label(task.title || "项目任务"),
            detail: running
              ? "任务执行中"
              : changed
                ? "文件需重新验收 · " + label(changed.path, 96)
                : task.reviewStatus === "needs_work"
                  ? "验收待补充"
                  : failed
                    ? "执行受阻，请查看任务详情"
                    : task.reviewStatus === "pending"
                      ? "已交付，等待验收"
                      : "待跟进任务",
            updatedAt: millis(task.updatedAt),
          }),
        );
      }
    }
    const failures = yield* sql<Source>`
      SELECT t.project_id AS projectId,t.thread_id AS threadId,t.title,r.run_id AS id,
         coalesce(r.completed_at,r.requested_at) AS at
      FROM json_each(${roots}) b JOIN orchestration_v2_projection_threads t ON t.thread_id=json_extract(b.value,'$[1]')
      JOIN orchestration_v2_projection_runs r ON r.run_id=(
        SELECT latest.run_id FROM orchestration_v2_projection_runs latest WHERE latest.thread_id=t.thread_id AND latest.status!='rolled_back'
        ORDER BY latest.ordinal DESC LIMIT 1)
      WHERE r.status='failed'`;
    for (const row of failures) {
      if (
        items.some(
          (i) =>
            i.threadId === row.threadId &&
            (i.kind === "blocked" || i.kind === "question" || i.kind === "approval"),
        )
      )
        continue;
      items.push(
        entry({
          id: "run:" + digest(row.id),
          kind: "blocked",
          projectId: row.projectId,
          threadId: row.threadId,
          title: label(row.title || "项目主对话"),
          detail: "上一次执行失败",
          updatedAt: millis(row.at),
        }),
      );
    }
    return { items, unavailable, nextWakeAt: nextWakeAt as number | null };
  });
  const view = Effect.fn("CoreInbox.view")(function* (
    scope: Scope,
    input: CoreCoordinationQuery,
    exchanges: readonly Item[],
  ) {
    const now = yield* Clock.currentTimeMillis;
    const { items, unavailable, nextWakeAt } = yield* collect(
      scope,
      input.projectId,
      now,
      exchanges,
    );
    const saved = yield* sql<Saved>`SELECT ${fields} FROM core_inbox_items
       WHERE project_id IN (SELECT json_extract(value,'$[0]') FROM json_each(${scopeRows(scope)}))
       AND (${input.projectId ?? null} IS NULL OR project_id=${input.projectId ?? null} OR item_id LIKE 'exchange:%')`;
    const overrides = new Map<string, Saved>();
    for (const row of saved) {
      if (row.title === null) {
        overrides.set(row.projectId + "\0" + row.id, row);
        continue;
      }
      items.push({
        id: row.id,
        projectId: row.projectId,
        threadId: scope.bindings.get(row.projectId) ?? null,
        title: row.title,
        detail: row.note ?? "",
        kind: "todo",
        version: row.version,
        dueAt: row.dueAt,
        snoozedUntil: row.snoozedUntil,
        completedAt: row.completedAt,
        updatedAt: row.updatedAt,
      });
    }
    const tab = input.tab ?? "attention";
    const query = input.query?.normalize("NFKC").trim().toLowerCase();
    const names = new Map(scope.projects.map((p) => [p.id, p.title]));
    const counts = { ...emptyView.counts };
    let wake = nextWakeAt ?? Infinity;
    const visible: Item[] = [];
    for (const raw of items) {
      const override = overrides.get(raw.projectId + "\0" + raw.id);
      const item = override
        ? {
            ...raw,
            version: override.version,
            dueAt: override.dueAt,
            snoozedUntil: override.sourceState === sourceState(raw) ? override.snoozedUntil : null,
          }
        : raw;
      if (
        input.kind &&
        input.kind !== item.kind &&
        !(input.kind === "exchange" && item.exchangeId) &&
        !(input.kind === "workflow" && item.workflowId)
      )
        continue;
      if (
        query &&
        ![
          names.get(item.projectId),
          item.partnerProjectId && names.get(item.partnerProjectId),
          item.title,
          item.detail,
        ]
          .join("\n")
          .normalize("NFKC")
          .toLowerCase()
          .includes(query)
      )
        continue;
      if (item.completedAt === null)
        for (const at of [item.dueAt, item.snoozedUntil])
          if (at !== null && at > now) wake = Math.min(wake, at);
      const state = classify(item, now);
      counts[state]++;
      if (state === "overdue") counts.attention++;
      if (state === tab || (state === "overdue" && tab === "attention"))
        visible.push({ ...item, snoozedUntil: state === "later" ? item.snoozedUntil : null });
    }
    visible.sort((a, b) => {
      if (tab === "completed")
        return (b.completedAt ?? 0) - (a.completedAt ?? 0) || a.id.localeCompare(b.id);
      if (tab === "later")
        return (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0) || a.id.localeCompare(b.id);
      return (
        (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) ||
        rank[a.kind] - rank[b.kind] ||
        b.updatedAt - a.updatedAt ||
        a.id.localeCompare(b.id)
      );
    });
    const { rows, ...page } = pageOf(visible, input.offset);
    return {
      ...emptyView,
      projects: scope.projects,
      counts,
      items: rows,
      unavailable,
      nextWakeAt: Number.isFinite(wake) ? wake : null,
      ...page,
    } satisfies CoreCoordinationView;
  });
  const action = Effect.fn("CoreInbox.action")(function* (
    scope: Scope,
    op: Edit,
    exchanges: readonly Item[],
  ) {
    const now = yield* Clock.currentTimeMillis;
    const id = op.kind === "create" ? "todo:" + op.id : op.id;
    const project = op.projectId;
    const manual = id.startsWith("todo:");
    const automatic = manual
      ? undefined
      : (yield* collect(scope, project, now, exchanges)).items.find(
          (i) => i.id === id && i.projectId === project,
        );
    if (!manual && (!automatic || op.kind !== "remind" || id.startsWith("dispatch:")))
      return yield* invalid("此事项已变化，请查看当前状态。");
    if (op.kind === "remind" && op.snoozedUntil !== null && op.snoozedUntil <= now)
      return yield* invalid("提醒时间须晚于现在。");
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [before] =
          yield* sql<Saved>`SELECT ${fields} FROM core_inbox_items WHERE project_id=${project} AND item_id=${id}`;
        if (op.kind === "create") {
          if (before) {
            if (before.title !== op.title || before.note !== op.note || before.dueAt !== op.dueAt)
              return yield* outdated();
            return { id, version: before.version };
          }
          yield* sql`INSERT INTO core_inbox_items(project_id,item_id,title,note,version,created_at,updated_at,due_at)
          VALUES(${project},${id},${op.title},${op.note},1,${now},${now},${op.dueAt})`;
          return { id, version: 1 };
        }
        if ((before?.version ?? 0) !== op.version || (manual && !before)) return yield* outdated();
        if (op.kind === "remind") {
          if (before?.completedAt != null) return yield* invalid("已完成的待办请先重新打开。");
          yield* sql`INSERT INTO core_inbox_items(project_id,item_id,version,created_at,updated_at,due_at,snoozed_until,source_state)
          VALUES(${project},${id},1,${now},${now},${op.dueAt},${op.snoozedUntil},${automatic ? sourceState(automatic) : null})
          ON CONFLICT(project_id,item_id) DO UPDATE SET version=version+1,updated_at=excluded.updated_at,
          due_at=excluded.due_at,snoozed_until=excluded.snoozed_until,source_state=excluded.source_state`;
        } else if (op.kind === "edit") {
          yield* sql`UPDATE core_inbox_items SET title=${op.title},note=${op.note},due_at=${op.dueAt},version=version+1,updated_at=${now}
          WHERE project_id=${project} AND item_id=${id} AND title IS NOT NULL`;
        } else {
          yield* sql`UPDATE core_inbox_items SET completed_at=${op.completed ? now : null},snoozed_until=NULL,version=version+1,updated_at=${now}
          WHERE project_id=${project} AND item_id=${id} AND title IS NOT NULL`;
        }
        return { id, version: op.version + 1 };
      }),
    );
  });
  return { view, action };
});
