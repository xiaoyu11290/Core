import { readCoreModelHistory } from "./CoreModelHistory.ts";
import { projectWorkerCatalog } from "./projectWorkerCatalog.ts";
import { coreReasoningDescriptor } from "@t3tools/shared/coreModelGuidance";
import {
  CoreProposalRevisionConflict,
  dispatchWorkerLimit,
  managerProposalIssue,
  newCoreTaskIssue,
  readCoreTaskRouting,
  readWorkerProfiles,
} from "./CoreTaskRouting.ts";
import * as Timeline from "./CoreTaskTimeline.ts";
import type {
  CoreTaskManageInput,
  CoreTaskNodeDetailInput,
  CoreProjectTaskAction,
} from "@t3tools/contracts";
import { readProjectTaskBoard } from "./CoreProjectTaskBoard.ts";
import * as CoreVersionsStore from "./CoreVersionsStore.ts";
import { makeCoreVersions } from "./CoreVersions.ts";
import { makeCoreWorkflows } from "./CoreWorkflows.ts";
import { makeCoreCoordination } from "./CoreCoordination.ts";
import { makeCoreProfiles } from "./CoreProfiles.ts";
import { makeCoreImpact } from "./CoreImpact.ts";
import * as CoreReviewFiles from "./CoreReviewFiles.ts";
import { ConfirmedProjectDispatch } from "./projectCoordinator.ts";
import {
  CommandId,
  MessageId,
  DEFAULT_MODEL,
  ProviderInstanceId,
  CoreProjectError,
  NodeId,
  coreConfirmationDelay,
  coreProjectMainThreadId,
  coreTaskRole,
  type ThreadId,
  ModelSelection,
  type CoreDecision,
  type CoreMemorySearch,
  type CoreMemoryLookup,
  type CoreMemoryBody,
  type CoreProjectTask,
  type CoreTaskBoard,
  type CoreTaskBoardInput,
  type CoreProposal,
  OrchestrationV2Command,
  type ProjectId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  projectMemoryEntries,
  projectDecisionDetails,
  searchProjectMemoryPage,
} from "@t3tools/shared/coreProjectMemory";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as RcMap from "effect/RcMap";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { ServerSettingsService } from "../serverSettings.ts";
import { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ThreadManagementService } from "./ThreadManagementService.ts";
import { ThreadLaunchService } from "./ThreadLaunchService.ts";

type Dispatch = Extract<OrchestrationV2Command, { type: "delegated_task.request" }>;
type CoreDispatchRouting = Omit<NonNullable<Dispatch["coreRouting"]>, "revision">;
interface DispatchRequest {
  readonly cmd: Dispatch;
  readonly routing?: CoreDispatchRouting | undefined;
}
type Row = {
  batch_id: CommandId | null;
  batch_position: number | null;
  id: CommandId;
  thread_id: ThreadId;
  project_id: ProjectId;
  command_json: string;
  choices_json: string;
  state: "pending" | "accepted" | "done" | "cancelled" | "failed";
  picked_json: string | null;
  deadline: number | null;
  error: string | null;
  task_id: string | null;
};
const encodeReceipt = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const err = (message: string) => new CoreProjectError({ message });
const isCoreProjectError = Schema.is(CoreProjectError);
const isRevisionConflict = Schema.is(CoreProposalRevisionConflict);
const errorOf = (e: unknown) =>
  isCoreProjectError(e) ? e : err(e instanceof Error ? e.message : String(e));
function dispatchChoices(providers: ReadonlyArray<ServerProvider>, recommended: ModelSelection) {
  const choices: ModelSelection[] = [recommended];
  for (const provider of providers)
    for (const model of provider.models) {
      const effort = coreReasoningDescriptor(model);
      const variants =
        effort?.type === "select" && effort.options.length
          ? effort.options.map((o) => [{ id: effort.id, value: o.id }])
          : [undefined];
      for (const options of variants) {
        if (
          provider.instanceId === recommended.instanceId &&
          model.slug === recommended.model &&
          (options === undefined ||
            recommended.options?.some(
              (o) => o.id === options[0]?.id && o.value === options[0]?.value,
            ))
        )
          continue;
        choices.push({
          instanceId: provider.instanceId,
          model: model.slug,
          ...(options ? { options } : {}),
        });
      }
    }
  return choices;
}
const commandJson = Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2Command));
const selectionJson = Schema.fromJsonString(ModelSelection);
const choicesJson = Schema.fromJsonString(Schema.Array(ModelSelection));
const readCommand = Effect.fnUntraced(function* (r: Row) {
  const cmd = yield* Schema.decodeEffect(commandJson)(r.command_json);
  if (cmd.type !== "delegated_task.request") return yield* err("派单记录无效。");
  return cmd;
});
const card = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, r: Row) {
  const cmd = yield* readCommand(r);
  const choices = yield* Schema.decodeEffect(choicesJson)(r.choices_json);
  const isManagerDispatch = cmd.parentThreadId !== r.thread_id;
  let dispatcherTitle: string | null = null;
  if (isManagerDispatch) {
    const rows = yield* sql<{ title: string | null }>`
      SELECT title FROM orchestration_v2_projection_threads WHERE thread_id=${cmd.parentThreadId} LIMIT 1`;
    dispatcherTitle = rows[0]?.title ?? null;
  }
  return {
    id: r.id,
    threadId: r.thread_id,
    title: cmd.title ?? "执行项目任务",
    ...(r.batch_id ? { batchId: r.batch_id, brief: cmd.task.slice(0, 640) } : {}),
    recommendation: cmd.modelSelection,
    choices,
    deadline: r.deadline,
    dispatcherRole: isManagerDispatch ? "manager" : "boss",
    dispatcherThreadId: cmd.parentThreadId,
    ...(dispatcherTitle ? { dispatcherTitle } : {}),
  } satisfies CoreProposal;
});
// These are snapshot invalidations, not an event log. One signal is enough; subscribe
// before reading SQLite so a concurrent completion is never lost. The last caller
// releasing its scope removes the key, including on disconnect.
const keyedInvalidations = Effect.fnUntraced(function* <K>() {
  const topics = yield* RcMap.make({ lookup: (_key: K) => PubSub.sliding<void>(1) });
  return {
    subscribe: (key: K) => RcMap.get(topics, key).pipe(Effect.flatMap(PubSub.subscribe)),
    publish: (key: K) =>
      Effect.scoped(
        Effect.gen(function* () {
          const topic = yield* RcMap.getOption(topics, key);
          if (Option.isSome(topic)) yield* PubSub.publish(topic.value, undefined);
        }),
      ),
  };
});
const make = Effect.gen(function* () {
  const reviewFiles = yield* CoreReviewFiles.CoreReviewFiles;
  const sql = yield* SqlClient.SqlClient,
    settings = yield* ServerSettingsService,
    threads = yield* ThreadManagementService;
  const providers = yield* ProviderRegistry,
    projects = yield* ProjectService,
    launch = yield* ThreadLaunchService;
  const taskChanges = yield* keyedInvalidations<ThreadId>();
  const cardChanges = yield* keyedInvalidations<ThreadId>(),
    completions = yield* keyedInvalidations<CommandId>(),
    scope = yield* Effect.scope;
  const lock = yield* KeyedLock.make<string>();
  const row = (id: CommandId) =>
    sql<Row>`SELECT * FROM core_dispatch WHERE id=${id}`.pipe(
      Effect.map((xs) => xs[0]),
      Effect.mapError(errorOf),
    );
  const complete = (r: Pick<Row, "id" | "thread_id">) =>
    completions.publish(r.id).pipe(Effect.andThen(cardChanges.publish(r.thread_id)));
  const failDispatch = (r: Row, message: string) =>
    sql`UPDATE core_dispatch SET state='failed', error=${message}, command_json='{}', choices_json='[]' WHERE id=${r.id} AND state=${r.state}`;
  const execute = Effect.fn("core.execute")(function* (id: CommandId) {
    const r = yield* row(id);
    if (!r || r.state !== "accepted") return;
    const outcome = yield* Effect.result(
      Effect.gen(function* () {
        const cmd = yield* readCommand(r).pipe(Effect.mapError(() => err("派单记录无效。")));
        const choice = yield* Schema.decodeUnknownEffect(selectionJson)(r.picked_json).pipe(
          Effect.mapError(() => err("无法读取已确认的模型，请重新派单。")),
        );
        if (!(yield* threads.hasReceipt(id))) {
          const conf = yield* settings.getSettings;
          const c = conf.projectCoordinators[r.project_id];
          if (!c?.enabled || c.rootThreadId !== r.thread_id)
            return yield* err("项目已关闭协作，请重新派单。");
          const isRootDispatch = c.rootThreadId === cmd.parentThreadId;
          if (isRootDispatch) {
            const context = yield* taskRouting(cmd.parentThreadId, cmd.parentRunId);
            const issue = newCoreTaskIssue(context, {
              detail: c.dispatchDetail ?? conf.coreDispatchDetail,
              independent: cmd.coreRouting?.independent ?? false,
              specialistHandoff: cmd.coreRouting?.specialistHandoff,
              projectTaskThreadId: cmd.projectTaskThreadId,
              title: cmd.title,
              ...(cmd.coreRouting ? { revision: cmd.coreRouting.revision } : {}),
            });
            if (issue) return yield* err(issue);
          } else {
            const parent = yield* threads.getThreadShell(cmd.parentThreadId);
            if (
              !parent ||
              parent.projectId !== r.project_id ||
              parent.deletedAt != null ||
              parent.archivedAt != null ||
              coreTaskRole(c.rootThreadId, parent) !== "manager"
            )
              return yield* err("当前任务经理不可用，请重新派单。");
            if (cmd.coreRouting) {
              const context = yield* taskRouting(cmd.parentThreadId, cmd.parentRunId);
              const issue = managerProposalIssue(context, cmd.coreRouting.revision);
              if (issue) return yield* issue;
            }
          }
          const provider = (yield* providers.getProviders).find(
            (p) => p.instanceId === choice.instanceId,
          );
          const model =
            provider &&
            projectWorkerCatalog(conf, r.project_id, [provider])[0]?.models.find(
              (m) => m.slug === choice.model,
            );
          if (!provider || !model) return yield* err("所选模型当前不可用，请在主会话重新选择。");
          for (const opt of choice.options ?? []) {
            const ds = model.capabilities?.optionDescriptors;
            const d = ds?.find((i) => i.id === opt.id);
            if (
              !d ||
              (d.type === "select"
                ? !d.options.some((v) => v.id === opt.value)
                : typeof opt.value !== "boolean")
            )
              return yield* err("模型已更改支持的选项，请重新选择。");
          }
          if (
            provider.supportedRuntimeModes?.length &&
            !provider.supportedRuntimeModes.includes(cmd.runtimeMode)
          )
            return yield* err("该模型不支持当前权限模式。");
        }
        // A source-only lead can claim a registered card at confirmation. Follow its committed key even after restart.
        let projectTaskThreadId = cmd.projectTaskThreadId;
        if (r.batch_id && r.id !== r.batch_id && cmd.sourceCardId && !projectTaskThreadId) {
          const [lead] = yield* sql<{ key: ThreadId | null }>`
            SELECT json_extract(s.payload_json,'$.projectTaskThreadId') AS key
            FROM core_dispatch d JOIN orchestration_v2_projection_subagents s ON s.subagent_id=d.task_id
            WHERE d.id=${r.batch_id} AND d.state='done' AND d.project_id=${r.project_id}
              AND s.thread_id=${cmd.parentThreadId} AND s.run_id=${cmd.parentRunId}`;
          if (!lead?.key) return yield* err("未找到本组首单的任务卡，请核对已派分工。");
          projectTaskThreadId = lead.key;
        }
        const result = yield* threads
          .dispatch({
            ...cmd,
            ...(projectTaskThreadId ? { projectTaskThreadId } : {}),
            modelSelection: choice,
          })
          .pipe(Effect.provideService(ConfirmedProjectDispatch, id));
        const task = result.storedEvents.find(
          (s) => s.event.type === "subagent.updated" && s.event.payload.origin === "app_owned",
        )?.event;
        if (task?.type !== "subagent.updated") return yield* err("无法恢复子任务记录。");
        const run = result.storedEvents.find(
          (s) => s.event.type === "run.created" && s.event.threadId === task.payload.childThreadId,
        )?.event;
        if (
          run?.type === "run.created" &&
          run.payload.workspacePreparation &&
          task.payload.childThreadId
        )
          yield* launch.prepareRun({
            commandId: id,
            threadId: task.payload.childThreadId,
            runId: run.payload.id,
          });
        return task.payload.id;
      }),
    );
    if (outcome._tag === "Failure") {
      const failure = outcome.failure;
      // A correction can land after the service check but before the orchestrator's last gate.
      const cause = failure instanceof Error ? failure.cause : undefined;
      const stale = isRevisionConflict(failure)
        ? failure
        : isRevisionConflict(cause)
          ? cause
          : undefined;
      yield* failDispatch(r, stale?.message ?? errorOf(failure).message);
      yield* complete(r);
      return stale;
    }
    yield* sql`UPDATE core_dispatch SET state='done', task_id=${outcome.success}, command_json='{}', choices_json='[]' WHERE id=${id}`;
    yield* complete(r);
  });
  const group = (id: CommandId) =>
    sql<Row>`SELECT * FROM core_dispatch WHERE batch_id=${id} ORDER BY batch_position`;
  const runBatch = Effect.fn("core.runBatch")(function* (items: readonly Row[]) {
    const first = items[0]!;
    let failed = false;
    for (const item of items) {
      if (failed) {
        yield* failDispatch({ ...item, state: "accepted" }, "任务卡未能创建，本组其余分工未执行。");
        yield* complete(item);
      } else {
        yield* execute(item.id);
        if (item.id === first.id) failed = (yield* row(item.id))?.state !== "done";
      }
    }
  });
  const pickModel = (proposal: CoreProposal, selection?: ModelSelection) =>
    selection
      ? proposal.choices.find(
          (c) =>
            c.instanceId === selection.instanceId &&
            c.model === selection.model &&
            (c.options?.length ?? 0) === (selection.options?.length ?? 0) &&
            (c.options ?? []).every((o) =>
              selection.options?.some((v) => v.id === o.id && v.value === o.value),
            ),
        )
      : proposal.recommendation;
  const decide = Effect.fn("core.decide")(function* (
    input: CoreDecision,
    source: "manual" | "timer" = "manual",
  ) {
    yield* lock
      .withLock(
        input.id,
        Effect.gen(function* () {
          const r = yield* row(input.id);
          if (!r || r.thread_id !== input.threadId) return yield* err("找不到这个派单。");
          if (r.batch_id) {
            if (r.batch_id !== input.id) return yield* err("请确认整组分工。");
            if (input.action === "shown") return;
            if (r.state !== "pending") {
              if (input.action === "cancel" && r.state !== "cancelled")
                return yield* err("这张派单已确认，取消未生效。");
              return;
            }
            const items = yield* group(r.batch_id);
            if (
              items.some(
                (item) =>
                  item.thread_id !== r.thread_id ||
                  item.project_id !== r.project_id ||
                  item.state !== "pending",
              ) ||
              (source === "manual" &&
                (input.batch?.length !== items.length ||
                  items.some((item, index) => input.batch?.[index]?.id !== item.id)))
            )
              return yield* err("分工列表已变化，请重新确认。");
            if (input.action === "cancel") {
              yield* sql`UPDATE core_dispatch SET state='cancelled', command_json='{}', choices_json='[]' WHERE batch_id=${r.batch_id} AND state='pending'`;
              for (const item of items) yield* complete(item);
              return;
            }
            const now = yield* Clock.currentTimeMillis;
            const override = input.action === "choose" && (r.deadline === null || now < r.deadline);
            yield* sql.withTransaction(
              Effect.forEach(items, (item, index) =>
                Effect.gen(function* () {
                  const picked = pickModel(
                    yield* card(sql, item),
                    override ? input.batch?.[index]?.selection : undefined,
                  );
                  if (!picked) return yield* err("请选择这次任务可用的模型和思考强度。");
                  yield* sql`UPDATE core_dispatch SET state='accepted', picked_json=${yield* Schema.encodeEffect(selectionJson)(picked)} WHERE id=${item.id} AND state='pending'`;
                }),
              ),
            );
            yield* runBatch(items);
            if (source === "manual") {
              const unsuccessful = (yield* group(r.batch_id)).filter(
                (item) => item.state === "failed",
              );
              if (unsuccessful.length)
                return yield* err(
                  `${unsuccessful.length} 项分工未启动。${unsuccessful[0]?.error ?? "请查看任务详情。"}`,
                );
            }
            return;
          }
          if (input.batch) return yield* err("找不到该组分工。");
          if (input.action === "cancel") {
            // The deadline makes the timer eligible. Only the decision holding this lock can win.
            if (r.state === "accepted" || r.state === "done")
              return yield* err("这张派单已确认，取消未生效。");
            if (r.state === "failed") return yield* err("这张派单已标记为失败，无需取消。");
            if (r.state === "pending") {
              yield* sql`UPDATE core_dispatch SET state='cancelled', command_json='{}', choices_json='[]' WHERE id=${r.id}`;
              yield* complete(r);
            }
            return;
          }
          if (r.state !== "pending") return;
          const now = yield* Clock.currentTimeMillis;
          if (input.action === "shown" && r.deadline === null) {
            const conf = yield* settings.getSettings;
            const seconds = coreConfirmationDelay(conf, conf.projectCoordinators[r.project_id]);
            const deadline = now + seconds * 1000;
            yield* sql`UPDATE core_dispatch SET deadline=${deadline} WHERE id=${r.id}`;
            yield* cardChanges.publish(r.thread_id);
            yield* schedule(r, deadline);
            return;
          }
          const expired = r.deadline !== null && now >= r.deadline;
          if (!expired && input.action === "shown") return;
          const proposal = yield* card(sql, r);
          const pick =
            !expired && input.action === "choose"
              ? input.selection && pickModel(proposal, input.selection)
              : proposal.recommendation;
          if (!pick) return yield* err("请选择这次任务可用的模型和思考强度。");
          yield* sql`UPDATE core_dispatch SET state='accepted', picked_json=${yield* Schema.encodeEffect(selectionJson)(pick)} WHERE id=${r.id}`;
          const stale = yield* execute(r.id);
          if (
            stale &&
            source === "manual" &&
            (input.action === "accept" || input.action === "choose")
          )
            return yield* err(stale.message);
        }).pipe(Effect.uninterruptible),
      )
      .pipe(Effect.mapError(errorOf));
  });
  const schedule = Effect.fn("core.schedule")(function* (
    r: Pick<Row, "id" | "thread_id">,
    deadline: number,
  ): Effect.fn.Return<void> {
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.sleep(Math.max(0, deadline - now)).pipe(
      Effect.andThen(() => decide({ id: r.id, threadId: r.thread_id, action: "accept" }, "timer")),
      Effect.catchCause(Effect.logError),
      Effect.forkIn(scope),
    );
  });
  const restore = Effect.gen(function* () {
    const pending =
      yield* sql<Row>`SELECT * FROM core_dispatch WHERE state IN ('accepted','pending')`;
    const restored = new Set<CommandId>();
    for (const r of pending) {
      if (r.batch_id) {
        if (restored.has(r.batch_id)) continue;
        restored.add(r.batch_id);
        const items = yield* group(r.batch_id);
        const first = items[0]!;
        if (r.state === "accepted") yield* lock.withLock(r.batch_id, runBatch(items));
        else if (yield* Effect.isFailure(Effect.forEach(items, (item) => card(sql, item)))) {
          for (const item of items) {
            yield* failDispatch(item, "无法读取待确认的分工，请重新派单。");
            yield* complete(item);
          }
        } else if (first.deadline !== null) yield* schedule(first, first.deadline);
        continue;
      }
      if (r.state === "accepted") {
        yield* lock.withLock(r.id, execute(r.id));
      } else if (yield* Effect.isFailure(card(sql, r))) {
        yield* failDispatch(r, "无法读取待确认的派单，请重新派单。");
        yield* complete(r);
      } else if (r.deadline !== null) {
        yield* schedule(r, r.deadline);
      }
    }
  });
  const awaitDecision = Effect.fn("core.awaitDecision")(function* (id: CommandId) {
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const sub = yield* completions.subscribe(id);
        for (;;) {
          const r = yield* row(id);
          if (!r || r.state === "cancelled") return yield* err("用户已取消这次派单。");
          if (r.state === "failed") return yield* err(r.error ?? "派单失败。");
          if (r.state === "done") return NodeId.make(r.task_id!);
          yield* PubSub.take(sub);
        }
      }),
    );
  });
  const requestBatch = Effect.fn("core.requestBatch")(function* (
    projectId: ProjectId,
    items: readonly DispatchRequest[],
    catalog: ReadonlyArray<ServerProvider>,
  ) {
    if (!items.length || items.length > 6) return yield* err("一次最多确认 6 项分工。");
    const cmd = items[0]!.cmd;
    const batchId = items.length > 1 ? cmd.commandId : null;
    yield* lock.withLock(
      cmd.commandId,
      Effect.gen(function* () {
        const existing = yield* row(cmd.commandId);
        if (existing) {
          if (existing.project_id !== projectId || existing.batch_id !== batchId)
            return yield* err("派单编号已用于其他请求。");
          if (batchId) {
            const records = yield* group(batchId);
            if (
              records.length !== items.length ||
              records.some((r, i) => r.id !== items[i]?.cmd.commandId)
            )
              return yield* err("重试的分工与原请求不一致。");
          }
          return;
        }
        const config = yield* settings.getSettings;
        const coordinator = config.projectCoordinators[projectId];
        if (!coordinator?.enabled || !coordinator.rootThreadId)
          return yield* err("项目已关闭协作，请重新派单。");
        const isRootDispatch = coordinator.rootThreadId === cmd.parentThreadId;
        if (!isRootDispatch) {
          const parent = yield* threads.getThreadShell(cmd.parentThreadId);
          if (
            !parent ||
            parent.projectId !== projectId ||
            parent.deletedAt != null ||
            parent.archivedAt != null ||
            coreTaskRole(coordinator.rootThreadId, parent) !== "manager"
          )
            return yield* err("当前任务经理不可用，请重新派单。");
        }
        const context = yield* taskRouting(cmd.parentThreadId, cmd.parentRunId);

        const channelThreadId = coordinator.rootThreadId;
        const detail = coordinator.dispatchDetail ?? config.coreDispatchDetail;
        const current = context?.ownsCurrentRun ? context.owners.length : 0;
        if (batchId && (!isRootDispatch || current + items.length > dispatchWorkerLimit(detail)))
          return yield* err("请从项目主对话按当前分工人数上限派单。");
        const now = yield* Clock.currentTimeMillis;
        const delay = coreConfirmationDelay(config, coordinator);
        const deadline = now + delay * 1000;
        const lead = cmd;
        const save = Effect.forEach(items, ({ cmd, routing }, position) =>
          Effect.gen(function* () {
            if (cmd.parentThreadId !== lead.parentThreadId || cmd.parentRunId !== lead.parentRunId)
              return yield* err("同组分工须来自同一轮项目主对话。");
            const independent = routing?.independent ?? false;
            if (isRootDispatch) {
              const issue = newCoreTaskIssue(context, {
                detail,
                independent,
                specialistHandoff: routing?.specialistHandoff,
                projectTaskThreadId: cmd.projectTaskThreadId,
                title: cmd.title,
              });
              if (issue) return yield* err(issue);
            } else {
              const issue = managerProposalIssue(context);
              if (issue) return yield* err(issue.message);
            }
            const checkedCommand = context
              ? {
                  ...cmd,
                  coreRouting: {
                    revision: context.revision,
                    independent,
                    ...(routing?.specialistHandoff ? { specialistHandoff: true as const } : {}),
                    ...(routing?.contractVersion === undefined
                      ? {}
                      : { contractVersion: routing.contractVersion }),
                    ...(routing?.contractFrozen === undefined
                      ? {}
                      : { contractFrozen: routing.contractFrozen }),
                    ...(routing?.freeze === undefined ? {} : { freeze: routing.freeze }),
                    ...(routing?.responsibility === undefined
                      ? {}
                      : { responsibility: routing.responsibility }),
                    ...(routing?.worktreePolicy === undefined
                      ? {}
                      : { worktreePolicy: routing.worktreePolicy }),
                    ...(routing?.worktreeReason === undefined
                      ? {}
                      : { worktreeReason: routing.worktreeReason }),
                    ...(routing?.proposalApproval === undefined
                      ? {}
                      : { proposalApproval: routing.proposalApproval }),
                    ...(routing?.integrationReadiness === undefined
                      ? {}
                      : { integrationReadiness: routing.integrationReadiness }),
                    ...(routing?.reviewGate === undefined
                      ? {}
                      : { reviewGate: routing.reviewGate }),
                    ...(routing?.artifacts === undefined ? {} : { artifacts: routing.artifacts }),
                  },
                }
              : cmd;

            const picked =
              delay === 0 ? yield* Schema.encodeEffect(selectionJson)(cmd.modelSelection) : null;
            const alternatives = picked
              ? "[]"
              : yield* Schema.encodeEffect(choicesJson)(
                  dispatchChoices(catalog, cmd.modelSelection),
                );
            yield* sql`INSERT INTO core_dispatch(id,thread_id,project_id,command_json,choices_json,state,created,deadline,batch_id,batch_position,picked_json)
          VALUES(${cmd.commandId},${channelThreadId},${projectId},${yield* Schema.encodeEffect(commandJson)(checkedCommand)},${alternatives},${picked ? "accepted" : "pending"},${now},${deadline},${batchId},${batchId ? position : null},${picked})`;
          }),
        );
        yield* batchId ? sql.withTransaction(save) : save;
        if (delay === 0) {
          if (batchId) yield* runBatch(yield* group(batchId));
          else yield* execute(cmd.commandId);
          return;
        }
        yield* schedule({ id: cmd.commandId, thread_id: channelThreadId }, deadline);
        yield* cardChanges.publish(channelThreadId);
      }).pipe(Effect.uninterruptible, Effect.mapError(errorOf)),
    );
    const taskId = yield* awaitDecision(cmd.commandId);
    const parallel = yield* Effect.forEach(items.slice(1), ({ cmd: partner }) =>
      awaitDecision(partner.commandId).pipe(Effect.result),
    );
    return { taskId, parallel };
  });
  const request = Effect.fn("core.request")(function* (
    projectId: ProjectId,
    cmd: Dispatch,
    catalog: ReadonlyArray<ServerProvider>,
    routing?: DispatchRequest["routing"],
  ) {
    return (yield* requestBatch(projectId, [{ cmd, routing }], catalog)).taskId;
  });
  const modelHistory = Effect.fn("core.modelHistory")(function* (projectId: ProjectId) {
    const config = (yield* settings.getSettings).projectCoordinators[projectId];
    if (!config?.enabled || !config.rootThreadId) return [];
    return yield* readCoreModelHistory(projectId, config.rootThreadId, config).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  }, Effect.mapError(errorOf));
  const list = (id: ThreadId) =>
    sql<Row>`SELECT * FROM core_dispatch WHERE thread_id=${id} AND state='pending' ORDER BY created,coalesce(batch_id,id),batch_position`.pipe(
      Effect.flatMap((xs) =>
        Effect.gen(function* () {
          if (!xs.length) return [];
          const history = yield* modelHistory(xs[0]!.project_id);
          return yield* Effect.forEach(xs, (r) =>
            Effect.gen(function* () {
              const proposal = yield* card(sql, r);
              const available = history.filter(
                (h) =>
                  r.project_id === xs[0]?.project_id &&
                  proposal.choices.some(
                    (c) => c.instanceId === h.instanceId && c.model === h.model,
                  ),
              );
              return {
                ...proposal,
                ...(available.length ? { history: available } : {}),
              } satisfies CoreProposal;
            }),
          );
        }),
      ),
      Effect.mapError(errorOf),
    );
  const watch = (id: ThreadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const sub = yield* cardChanges.subscribe(id);
        return Stream.concat(
          Stream.fromEffect(list(id)),
          Stream.fromSubscription(sub).pipe(Stream.mapEffect(() => list(id))),
        );
      }),
    );
  const open = Effect.fn("core.open")(function* (
    id: ProjectId,
    fallback?: ModelSelection,
    initializing = false,
  ) {
    return yield* projects
      .withMainThreadLock(
        id,
        Effect.gen(function* () {
          const s = yield* settings.getSettings;
          const project = Option.getOrUndefined(yield* projects.getById(id));
          if (!project)
            return yield* new CoreProjectError({
              message: "找不到项目。",
              reason: "project-not-found",
            });
          if (project.archivedAt != null) return yield* err("请先从已归档项目中恢复此项目。");
          const existing = s.projectCoordinators[id];
          if (initializing && (existing?.rootThreadId || existing?.enabled === false)) {
            return existing.rootThreadId ?? coreProjectMainThreadId(id);
          }
          if (existing?.rootThreadId) {
            const root = yield* threads.getThreadShell(existing.rootThreadId);
            if (!root || root.projectId !== id || root.deletedAt != null)
              return yield* err("找不到此项目绑定的主会话。请检查项目历史或恢复备份。");
            if (root.archivedAt != null) {
              yield* threads.dispatch({
                type: "thread.unarchive",
                threadId: root.id,
                commandId: CommandId.make(
                  "core:restore-main:" + root.id + ":" + root.archivedAt.epochMilliseconds,
                ),
              });
            }
            if (!existing.enabled) {
              yield* settings.updateSettings({ projectCoordinators: { [id]: { enabled: true } } });
            }
            return existing.rootThreadId;
          }
          const pref = resolveProjectSettings(s, id, project).settings;
          const rootId = coreProjectMainThreadId(id);
          const commandId = CommandId.make("core:create-main:" + id);
          if (!(yield* threads.hasReceipt(commandId))) {
            const availableModels = (snapshot: ReadonlyArray<ServerProvider>) =>
              projectWorkerCatalog(s, id, snapshot).filter((p) => p.models.length > 0);
            const cached = availableModels(yield* providers.getProviders);
            // First launch can open a project before the local agent finishes its discovery.
            const available =
              initializing || cached.some((p) => p.auth.status === "authenticated")
                ? cached
                : availableModels(yield* providers.refresh());
            const ready = available.filter((p) => p.auth.status === "authenticated");
            const preferred = ready.length ? ready : available;
            const supports = (list: typeof available, choice?: ModelSelection | null) =>
              choice &&
              list.some(
                (p) =>
                  p.instanceId === choice.instanceId &&
                  p.models.some((m) => m.slug === choice.model),
              )
                ? choice
                : undefined;
            const first = preferred.find((p) => p.driver === "codex") ?? preferred[0];
            const firstModel = first?.models.find((m) => m.slug !== "default") ?? first?.models[0];
            const selection =
              supports(available, pref.defaultModelSelection) ??
              supports(preferred, fallback?.model === "default" ? undefined : fallback) ??
              (first && firstModel
                ? { instanceId: first.instanceId, model: firstModel.slug }
                : (pref.defaultModelSelection ??
                  fallback ?? {
                    instanceId: ProviderInstanceId.make("codex"),
                    model: DEFAULT_MODEL,
                  }));
            yield* threads.dispatch({
              type: "thread.create",
              createdBy: "user",
              creationSource: "web",
              commandId,
              threadId: rootId,
              projectId: id,
              title: "项目主会话",
              modelSelection: selection,
              runtimeMode: pref.defaultRuntimeMode,
              interactionMode: "default",
              branch: null,
              worktreePath: null,
            });
          }
          // Seed the editable setting once, including when startup binds a project after a restart.
          const [creation] = yield* sql<{ instructions: string | null }>`
            SELECT json_extract(payload_json,'$.initialInstructions') AS instructions FROM orchestration_events
            WHERE aggregate_kind='project' AND stream_id=${id} AND event_type='project.created'
            ORDER BY sequence LIMIT 1`;
          yield* settings.updateSettings({
            projectCoordinators: {
              [id]: {
                ...(creation?.instructions && existing?.instructions === undefined
                  ? { instructions: creation.instructions }
                  : {}),
                enabled: true,
                rootThreadId: rootId,
              },
            },
          });
          return rootId;
        }),
      )
      .pipe(Effect.mapError(errorOf));
  });
  const initializeMissing = Effect.gen(function* () {
    const folders = yield* ManagedProjectFolders;
    const configs = (yield* settings.getSettings).projectCoordinators;
    for (const project of yield* projects.listShells()) {
      const config = configs[project.id];
      if (project.archivedAt || config?.rootThreadId || config?.enabled === false) continue;
      if (yield* folders.isScratchProject(project.id)) continue;
      yield* open(project.id, undefined, true).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not initialize project main conversation", {
            projectId: project.id,
            cause,
          }),
        ),
      );
    }
  });
  const remember = Effect.fn("core.remember")(function* (
    projectId: ProjectId,
    rootThreadId: ThreadId,
    quote: string,
  ) {
    const config = (yield* settings.getSettings).projectCoordinators[projectId];
    if (
      !config?.enabled ||
      config.rootThreadId !== rootThreadId ||
      !quote.trim() ||
      quote.length > 240
    )
      return yield* err("此决定只能由当前项目主会话记录。");
    const [row] = yield* sql<{ id: string; at: string; position: number }>`
      SELECT m.message_id AS id, m.created_at AS at, instr(json_extract(m.payload_json,'$.text'), ${quote}) AS position
      FROM orchestration_v2_projection_messages m
      JOIN orchestration_v2_projection_threads t ON t.thread_id = m.thread_id
      WHERE m.thread_id = ${rootThreadId} AND t.project_id = ${projectId} AND t.deleted_at IS NULL
        AND m.role = 'user' AND json_extract(m.payload_json,'$.createdBy') = 'user'
        AND json_extract(m.payload_json,'$.creationSource') IN ('web','mobile','server')
        AND json_type(m.payload_json,'$.notification') IS NULL
        AND json_type(m.payload_json,'$.delegatedCompletion') IS NULL
        AND json_type(m.payload_json,'$.scheduledTaskId') IS NULL
        AND json_type(m.payload_json,'$.senderThreadId') IS NULL
        AND json_type(m.payload_json,'$.linkedSender') IS NULL
      ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`;
    if (!row?.position) return yield* err("请使用最近一条用户消息中已确认的项目要求原文。");
    const key = row.at + "-" + row.id + "-" + row.position;
    if (Object.values(config.decisions ?? {}).some((d) => d?.text === quote)) {
      const active = projectMemoryEntries(config, [], { now: yield* Clock.currentTimeMillis });
      if (active.some((entry) => entry.text === quote)) return;
      return yield* err("此决定已停用、到期或有冲突，请先到记忆库核对。");
    }
    if (Object.hasOwn(config.decisions ?? {}, key))
      return yield* err("此处的原文已记录或移除，请在记忆库核对后再添加。");
    yield* settings.updateSettings({
      projectCoordinators: {
        [projectId]: {
          decisions: {
            [key]: {
              text: quote,
              sourceThreadId: rootThreadId,
              sourceMessageId: MessageId.make(row.id),
            },
          },
        },
      },
    });
  }, Effect.mapError(errorOf));
  const memoryEntries = Effect.fn("core.memoryEntries")(function* (
    projectId: ProjectId,
    rootThreadId: ThreadId,
    source?: ThreadId,
    decisionsOnly = false,
  ) {
    const config = (yield* settings.getSettings).projectCoordinators[projectId];
    if (!config?.enabled || config.rootThreadId !== rootThreadId)
      return yield* err("项目主会话已变更，请重新打开项目记忆。");
    const options = { includeInactiveDecisions: true, now: yield* Clock.currentTimeMillis };
    if (decisionsOnly) {
      const root = yield* threads.getThreadShell(rootThreadId);
      if (root?.projectId !== projectId || root.deletedAt !== null)
        return yield* err("项目主会话已变更，请重新打开项目记忆。");
      return projectMemoryEntries(config, [], options);
    }
    const records = yield* threads.getProjectThreadRecords(
      { projectId, threadId: rootThreadId },
      ["subagents"],
      {
        completedAppOwnedReportsOnly: true,
        ...(source ? { subagentChildThreadIds: [source] } : {}),
      },
    );
    const entries = projectMemoryEntries(config, records.subagents, options);
    return yield* reviewFiles.memory(projectId, rootThreadId, entries);
  }, Effect.mapError(errorOf));
  const searchMemory = Effect.fn("core.memorySearch")(function* (input: CoreMemorySearch) {
    const entries = yield* memoryEntries(
      input.projectId,
      input.rootThreadId,
      undefined,
      input.filter === "decision",
    );
    return searchProjectMemoryPage(
      entries,
      input.query,
      input.filter,
      input.offset,
      input.decisionFilter,
    );
  });
  const lookupMemory = Effect.fn("core.memoryLookup")(function* (input: CoreMemoryLookup) {
    const entries = yield* memoryEntries(
      input.projectId,
      input.rootThreadId,
      input.source,
      input.id.startsWith("d/"),
    );
    const entry = entries.find((e) => e.id === input.id && e.source === input.source);
    if (!entry) return null;
    const source = yield* threads.getThreadShell(entry.source).pipe(Effect.mapError(errorOf));
    const quotedId =
      entry.sourceMessageId ??
      (!entry.manual && entry.decisionKey?.match(/^\d{4}-\d\d-\d\dT[\d:.]+Z-(.+)-\d+$/u)?.[1]);
    let verifiedId: MessageId | undefined;
    if (quotedId && source?.projectId === input.projectId && source.deletedAt === null) {
      const [message] = yield* sql<{
        message_id: string;
      }>`SELECT message_id FROM orchestration_v2_projection_messages
        WHERE message_id=${quotedId} AND thread_id=${entry.source} AND role='user'
        AND json_extract(payload_json,'$.createdBy')='user'
        AND instr(json_extract(payload_json,'$.text'),${entry.text})>0`.pipe(
        Effect.mapError(errorOf),
      );
      if (message) verifiedId = MessageId.make(message.message_id);
    }
    const body: CoreMemoryBody = {
      text: entry.text,
      files: entry.files,
      ...(entry.fileReview ? { fileReview: entry.fileReview } : {}),
      ...(entry.review ? { reviewNote: entry.review.note } : {}),
      ...(entry.decisionKey !== undefined ? { decisionKey: entry.decisionKey } : {}),
      ...(entry.decision ? { decision: projectDecisionDetails(entry, entries)! } : {}),
      ...(verifiedId
        ? { sourceKind: "quote" as const, sourceMessageId: verifiedId }
        : entry.manual
          ? { sourceKind: "manual" as const }
          : entry.sourceMessageId
            ? { sourceKind: "missing" as const }
            : {}),
      worktreePath: source?.projectId === input.projectId ? source.worktreePath : null,
      sourceAvailable:
        source?.projectId === input.projectId &&
        source.archivedAt === null &&
        source.deletedAt === null,
    };
    return body;
  });
  const taskRouting = (threadId: ThreadId, runId: Dispatch["parentRunId"]) =>
    readCoreTaskRouting(threadId, runId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(errorOf),
    );

  const validateTimeline = Effect.fnUntraced(function* (
    input: {
      projectId: ProjectId;
      rootThreadId: ThreadId;
    },
    historical = false,
  ) {
    const config = (yield* settings.getSettings).projectCoordinators[input.projectId];
    if (!config?.enabled) return yield* err("项目协调尚未启用。");
    if (config.rootThreadId !== input.rootThreadId) {
      const [root] = historical
        ? yield* sql`SELECT 1 FROM orchestration_v2_projection_threads t WHERE thread_id=${input.rootThreadId} AND project_id=${input.projectId} AND deleted_at IS NULL AND json_extract(payload_json,'$.lineage.parentThreadId') IS NULL AND coalesce(json_extract(payload_json,'$.lineage.sideChat'),0)!=1 AND json_extract(payload_json,'$.forkedFrom') IS NULL AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.child_thread_id=t.thread_id) AND EXISTS(SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.thread_id=t.thread_id AND s.origin='app_owned')`
        : [];
      if (!root) return yield* err("项目主会话已变更。");
    }
    const mismatch =
      yield* sql`SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id=${input.rootThreadId} AND project_id!=${input.projectId}`;
    if (mismatch.length) return yield* err("主会话不属于当前项目。");
  });
  const taskBoardChanges = (scope: { projectId: ProjectId; rootThreadId: ThreadId }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        yield* validateTimeline(scope, true);
        const sub = yield* taskChanges.subscribe(scope.rootThreadId);
        const proposals = yield* cardChanges.subscribe(scope.rootThreadId);
        const rows = yield* sql<{
          id: string;
        }>`SELECT child_thread_id AS id FROM orchestration_v2_projection_subagents WHERE thread_id=${scope.rootThreadId} AND origin='app_owned' AND child_thread_id IS NOT NULL UNION SELECT child_thread_id FROM core_task_thread_bindings WHERE root_thread_id=${scope.rootThreadId}`;
        const relevant = new Set<string>([scope.rootThreadId, ...rows.map((r) => r.id)]);
        const native = threads.streamDomainEvents.pipe(
          Stream.filter((e) => {
            if (!relevant.has(e.threadId)) return false;
            switch (e.type) {
              case "subagent.updated":
                if (e.payload.childThreadId) relevant.add(e.payload.childThreadId);
                return true;
              case "message.updated":
                return !e.payload.streaming;
              case "run.updated":
                return (
                  e.payload.status === "completed" ||
                  e.payload.status === "failed" ||
                  e.payload.status === "interrupted" ||
                  e.payload.status === "cancelled" ||
                  e.payload.status === "rolled_back"
                );
              case "runtime-request.updated":
                return true;
              case "turn-item.updated":
                return (
                  e.payload.type === "user_input_request" ||
                  (e.payload.type === "assistant_message" && e.payload.status === "completed")
                );
              default:
                return false;
            }
          }),
          Stream.map(() => undefined),
        );
        return Stream.merge(native, Stream.fromSubscription(proposals)).pipe(
          Stream.mapError(errorOf),
          Stream.debounce("220 millis"),
          Stream.merge(Stream.fromSubscription(sub)),
          Stream.scan(
            () => 0,
            (n) => n + 1,
          ),
        );
      }).pipe(Effect.mapError(errorOf)),
    );
  const timelineReference = Effect.fn("core.timelineReference")(function* (
    scope: { projectId: ProjectId; rootThreadId: ThreadId },
    cardId: string | undefined,
    nodeId?: string,
    origin?: { runId: string; messageId: string },
  ) {
    yield* validateTimeline(scope);
    if (origin && cardId && !nodeId) {
      const draft = yield* Timeline.dispatchDraft(
        scope,
        cardId,
        origin.runId,
        origin.messageId,
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      if (draft) return { ...draft, nodeId: null };
    }
    const [entry] = yield* sql<{
      cardId: string;
      nodeId: string | null;
      summary: string;
      title: string;
    }>`SELECT t.card_id AS cardId,n.node_id AS nodeId,coalesce(n.preview_text,t.archive_summary,t.goal_summary,'') AS summary,t.title FROM core_project_tasks t LEFT JOIN core_task_timeline_nodes n ON n.node_id=${nodeId ?? null} AND n.card_id=t.card_id WHERE t.project_id=${scope.projectId} AND t.root_thread_id=${scope.rootThreadId} AND t.status!='deleted' AND t.card_id=coalesce(${cardId ?? null},(SELECT card_id FROM core_task_timeline_nodes WHERE node_id=${nodeId ?? null})) AND (${nodeId ?? null} IS NULL OR n.node_id IS NOT NULL)`;
    return entry ?? null;
  }, Effect.mapError(errorOf));
  const taskNodeDetail = Effect.fn("core.taskNodeDetail")(function* (
    input: CoreTaskNodeDetailInput,
  ) {
    yield* validateTimeline(input, true);
    return yield* Timeline.detail(input).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  }, Effect.mapError(errorOf));
  const taskManage = Effect.fn("core.taskManage")(function* (input: CoreTaskManageInput) {
    yield* validateTimeline(input);
    if (input.action === "sync_child_to_boss") {
      if (!input.nodeId) return yield* err("请选择需要同步的节点。");
      const [node] = yield* sql<{
        card: string;
        preview: string;
        child: string;
        state: string;
      }>`SELECT card_id AS card,preview_text AS preview,thread_id AS child,sync_state AS state FROM core_task_timeline_nodes WHERE root_thread_id=${input.rootThreadId} AND node_id=${input.nodeId}`;
      if (node?.state === "pending_sync_to_boss")
        yield* threads.dispatch({
          type: "message.dispatch",
          threadId: input.rootThreadId,
          commandId: CommandId.make("core:sync:" + input.nodeId),
          messageId: MessageId.make("core:sync:" + input.nodeId),
          text: yield* encodeReceipt({
            kind: "child_result",
            cardId: node.card,
            nodeId: input.nodeId,
            childThreadId: node.child,
            preview: node.preview,
          }),
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "server",
        });
    }
    return yield* sql.withTransaction(Timeline.manage(input)).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.tap(() => taskChanges.publish(input.rootThreadId)),
    );
  }, Effect.mapError(errorOf));
  const projectTask = Effect.fn("core.projectTask")(function* (
    scope: { projectId: ProjectId; rootThreadId: ThreadId },
    input: CoreProjectTaskAction,
    run: string,
    message: string,
  ) {
    yield* validateTimeline(scope);
    const config = (yield* settings.getSettings).projectCoordinators[scope.projectId];
    return yield* sql
      .withTransaction(Timeline.projectAction(scope, input, run, message, config))
      .pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.tap((cards) =>
          cards[0]?.status === "draft" ||
          input.action === "continue" ||
          (input.action === "lookup_archive" && !input.cardId)
            ? Effect.void
            : taskChanges.publish(scope.rootThreadId),
        ),
      );
  }, Effect.mapError(errorOf));
  const taskBoard = Effect.fn("core.taskBoard")(
    function* (input: CoreTaskBoardInput) {
      const config = (yield* settings.getSettings).projectCoordinators[input.projectId];
      if (
        !config?.enabled ||
        (!input.timeline && !input.activityTaskId && config.rootThreadId !== input.rootThreadId)
      )
        return yield* err("项目主会话已变更，请重新打开任务列表。");
      if (config.rootThreadId !== input.rootThreadId) yield* validateTimeline(input, true);
      const mismatched = yield* sql`SELECT 1 FROM orchestration_v2_projection_threads
      WHERE thread_id=${input.rootThreadId} AND project_id!=${input.projectId}`;
      if (mismatched.length) return yield* err("项目主会话不属于当前项目。");
      const checks =
        input.attributionOnly && input.childThreadId && input.timeline
          ? new Map()
          : yield* reviewFiles.check(input.projectId, input.rootThreadId, config.reportReviews);
      if (input.timeline)
        return yield* sql
          .withTransaction(Timeline.readTimeline(input, config, checks))
          .pipe(Effect.provideService(SqlClient.SqlClient, sql));
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const legacy = yield* readProjectTaskBoard(input, config, checks);
            const timeline = yield* Timeline.readTimeline(input, config, checks);
            const standalone = yield* sql<{
              id: string;
            }>`SELECT t.card_id AS id FROM core_project_tasks t WHERE t.project_id=${input.projectId} AND t.root_thread_id=${input.rootThreadId} AND t.status!='deleted' AND EXISTS(SELECT 1 FROM core_task_root_anchors a WHERE a.card_id=t.card_id) AND NOT EXISTS(SELECT 1 FROM core_task_timeline_nodes n WHERE n.card_id=t.card_id AND n.kind='dispatch') ORDER BY updated_at DESC,card_id LIMIT 20 OFFSET ${input.taskOffset ?? 0}`;
            const standaloneIds = new Set(standalone.map((row) => row.id));
            const extra = timeline.tasks
              .filter((t) => standaloneIds.has(t.cardId))
              .map((t): CoreProjectTask => ({
                id: t.cardId,
                title: t.title,
                number: t.number,
                updatedAt: t.updatedAt,
                revision: t.cardId + "/v" + t.revisionNum,
                rootThreadId: input.rootThreadId,
                reply: null,
                members: [],
                state:
                  t.status === "completed"
                    ? "completed"
                    : t.status === "closed"
                      ? "closed"
                      : "open",
                executing: false,
              }));
            const closed = extra.filter((t) => t.state === "completed" || t.state === "closed");
            const counts: Record<string, number> = { ...legacy.counts };
            for (const t of extra) counts[t.state] = (counts[t.state] ?? 0) + 1;
            const selected = extra.find((t) => t.id === input.activityTaskId);
            return {
              ...timeline,
              ...legacy,
              counts,
              open: [...extra.filter((t) => t.state === "open"), ...legacy.open],
              closed: [...closed, ...legacy.closed],
              closedTotal: legacy.closedTotal + closed.length,
              ...(selected ? { activityTask: selected } : {}),
              ...(legacy.activity
                ? { activity: { ...legacy.activity, nodes: timeline.nodes } }
                : {}),
            };
          }),
        )
        .pipe(Effect.provideService(SqlClient.SqlClient, sql));
    },
    Effect.map((board): CoreTaskBoard => board),
    Effect.mapError(errorOf),
  );

  const workflows = yield* makeCoreWorkflows;
  return {
    ...(yield* makeCoreVersions),
    ...(yield* makeCoreCoordination),
    ...(yield* makeCoreProfiles),
    ...(yield* makeCoreImpact),
    workflowsAction: workflows.workflowsAction,
    workflowsQuery: workflows.workflowsQuery,
    restoreWorkflows: () => workflows.restoreWorkflows,
    open,
    watch,
    decide,
    request,
    requestBatch,
    modelHistory,
    restore,
    initializeMissing,
    searchMemory,
    inspectReviewFiles: reviewFiles.inspect,
    verifyReviewFiles: reviewFiles.check,
    checkReviewMemory: reviewFiles.memory,
    lookupMemory,
    remember,
    taskRouting,
    workerProfiles: (root: ThreadId, children: readonly ThreadId[]) =>
      readWorkerProfiles(root, children).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(errorOf),
      ),
    taskBoardChanges,
    timelineReference,
    taskBoard,
    taskManage,
    taskNodeDetail,
    projectTask,
  };
});
export class CoreProjects extends Context.Service<CoreProjects, Effect.Success<typeof make>>()(
  "t3/orchestration-v2/CoreProjects",
) {}
export const layer = Layer.effect(CoreProjects, make).pipe(
  Layer.provide(CoreReviewFiles.layer),
  Layer.provide(CoreVersionsStore.layer),
);
