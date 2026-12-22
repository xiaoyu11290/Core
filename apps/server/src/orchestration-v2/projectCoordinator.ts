import {
  CORE_TASK_MANAGER,
  isCoreSlashCommand,
  isCoreTodoOnly,
  quietChildReceipt,
} from "@t3tools/shared/coreProjectRole";
import {
  coreAssignmentTopics,
  coreNoteSpecialties,
  coreRoutingRequest,
  coreRoutingText,
} from "@t3tools/shared/coreModelGuidance";
import {
  indexLine,
  projectDeliveryRevision,
  projectReportId,
  isDirectProjectDiscussion,
  memoryEntryVersion,
  projectMemoryEntries,
  searchProjectMemory,
  projectSearchTerms,
} from "@t3tools/shared/coreProjectMemory";
import { collectCodexPluginMentions } from "@t3tools/shared/codexPluginMentions";
import { coreTaskLabelMatcher } from "./CoreTaskRouting.ts";
import * as Context from "effect/Context";
import {
  CORE_PROJECT_ARTIFACTS_DIRECTORY,
  type CoreWorkerProfile,
  coreTaskRole,
  isProjectWorker,
} from "@t3tools/contracts";
import type {
  CommandId,
  ManagedGoal,
  OrchestrationV2GoalCommand,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestratorMcpTarget,
  OrchestrationV2Subagent,
  CoreConversationRef,
  ProjectCoordinator,
  ProviderInteractionMode,
  ServerProvider,
  ServerSettings,
  ThreadId,
} from "@t3tools/contracts";

// Set only by the durable confirmation gate, including after a process restart.
export class ConfirmedProjectDispatch extends Context.Reference<CommandId | null>(
  "core/ConfirmedProjectDispatch",
  { defaultValue: () => null },
) {}

// Only directory versions are cached. The project settings and task projections own the records.
export type ProjectMemoryReceipt = ReadonlyMap<
  string,
  { readonly version: string; readonly taskId: ThreadId | null }
>;

function visibleAssignments(config: ProjectCoordinator, tasks: readonly OrchestrationV2Subagent[]) {
  if (!config.taskDispositions) return tasks;
  const deleted = new Set(
    tasks
      .filter((task) => config.taskDispositions?.[task.id] === "deleted")
      .map((task) => task.projectTaskThreadId ?? task.childThreadId),
  );
  return deleted.size
    ? tasks.filter((task) => !deleted.has(task.projectTaskThreadId ?? task.childThreadId))
    : tasks;
}

export function prepareProjectIndex(
  config: ProjectCoordinator,
  tasks: ReadonlyArray<OrchestrationV2Subagent>,
  query: string,
  accepted: ProjectMemoryReceipt = new Map(),
  reusableChildThreads?: ReadonlySet<ThreadId>,
  referencedTaskIds?: readonly ThreadId[],
) {
  const entries = projectMemoryEntries(config, visibleAssignments(config, tasks));
  const scoped = referencedTaskIds?.length
    ? entries.filter(
        (entry) =>
          entry.decision || referencedTaskIds.includes(entry.projectTaskThreadId ?? entry.source),
      )
    : entries;
  const request = query.normalize("NFKC").toLowerCase().replaceAll("\\", "/");
  const mentions = coreTaskLabelMatcher(request);
  // Resolve paths per file. A full path to one report must not hide a second named attachment.
  const files = new Map<string, { path: string; id: string }[]>();
  if (request.includes(".")) {
    for (const entry of scoped) {
      if (entry.decision) continue;
      for (const file of entry.files) {
        const path = file
          .normalize("NFKC")
          .toLowerCase()
          .replaceAll("\\", "/")
          .replace(/(?:[#:]l?\d+(?:-l?\d+)?)$/u, "");
        const name = path.split("/").at(-1);
        if (!name || !request.includes(name)) continue;
        const hits = files.get(name) ?? [];
        hits.push({ path, id: entry.id });
        files.set(name, hits);
      }
    }
  }
  // Consume the longest known name at each mention. “旧报告.pdf 和 报告.pdf” still names both.
  const byFile = new Set<string>();
  let remaining = request;
  for (const [name, hits] of [...files].sort(([a], [b]) => b.length - a.length)) {
    remaining = remaining.replaceAll(name, (value, at: number) => {
      const end = at + name.length;
      if (
        /[\w.-]/u.test(remaining.charAt(at - 1)) ||
        /^(?:[\w-]|\.\w)/u.test(remaining.slice(end, end + 2))
      )
        return value;
      const exact = hits.filter(({ path }) => path.includes("/") && remaining.endsWith(path, end));
      for (const { id } of exact.length ? exact : hits) byFile.add(id);
      return "\0";
    });
  }
  const matches = byFile.size
    ? [
        ...scoped.filter((entry) => byFile.has(entry.id)),
        ...searchProjectMemory(
          scoped.filter((entry) => entry.decision),
          query,
        ),
      ]
    : searchProjectMemory(scoped, query);
  const referencedReports = new Set(
    matches
      .filter(
        (entry) =>
          !entry.decision &&
          reusableChildThreads?.has(entry.source) &&
          (byFile.has(entry.id) || mentions(entry.title)),
      )
      .map((entry) => entry.id),
  );
  const selected = matches.length
    ? matches.slice(0, 6)
    : referencedTaskIds?.length
      ? scoped.filter((entry) => entry.id.startsWith("r/")).slice(0, 4)
      : /继续|开始|接着|恢复|resume|continue/i.test(query)
        ? entries.filter((e) => e.id.startsWith("d/")).slice(0, 2)
        : [];
  const next = new Map(accepted);
  const currentIds = new Set(scoped.map((entry) => entry.id));
  // An explicit card lookup says nothing about reports on other cards.
  const removed = [...accepted].flatMap(([id, { taskId }]) =>
    currentIds.has(id) ||
    (taskId && referencedTaskIds?.length && !referencedTaskIds.includes(taskId))
      ? []
      : [id],
  );
  for (const id of removed) next.delete(id);
  const lines: string[] = [];
  for (const entry of selected) {
    const line = indexLine(entry);
    const version = memoryEntryVersion(entry);
    if (accepted.get(entry.id)?.version !== version) lines.push(line);
    next.delete(entry.id);
    next.set(entry.id, {
      version,
      taskId: entry.decision ? null : (entry.projectTaskThreadId ?? entry.source),
    });
  }
  while (next.size > 32) next.delete(next.keys().next().value!);
  return {
    receipt: next,
    referencedReports,
    text: [
      removed.length > 0 &&
        "已移出项目索引的条目：" + removed.join("、") + "。以当前项目记录为准。",
      lines.length > 0 &&
        (referencedTaskIds?.length
          ? "有关任务及项目决定：\n"
          : "项目记忆索引（共 " + entries.length + " 项）：\n") + lines.join("\n"),
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/** Legacy clients sent a worker thread instead of a card. Resolve an alias only
 * inside the caller's project assignments and only when the owner has one card.
 * An exact modern card key always wins, including a first card keyed by its worker. */
export function resolveProjectCardReference<
  T extends Pick<
    OrchestrationV2Subagent,
    "origin" | "remoteChild" | "childThreadId" | "projectTaskThreadId"
  >,
>(assignments: readonly T[], requested: ThreadId): { matched: T | undefined; ambiguous: boolean } {
  const local = assignments.filter(
    (task) => task.origin === "app_owned" && !task.remoteChild && task.childThreadId != null,
  );
  const exact = local.find(
    (task) => (task.projectTaskThreadId ?? task.childThreadId) === requested,
  );
  if (exact) return { matched: exact, ambiguous: false };
  const aliases = local.filter((task) => task.childThreadId === requested);
  const cards = new Set(aliases.map((task) => task.projectTaskThreadId ?? task.childThreadId));
  return { matched: cards.size === 1 ? aliases[0] : undefined, ambiguous: cards.size > 1 };
}

export function nextManagedGoal(
  previous: ManagedGoal | null | undefined,
  command: OrchestrationV2GoalCommand,
): ManagedGoal | null {
  switch (command.type) {
    case "set":
      if (command.objective === "complete")
        return previous ? { ...previous, status: "complete" } : null;
      return {
        managed: true,
        status: "active",
        objective: command.objective.replace(/^set\s+(?=\S)/u, ""),
      };
    case "resume":
    case "pause":
      return previous
        ? { ...previous, status: command.type === "pause" ? "paused" : "active" }
        : null;
    case "clear":
      return null;
    case "show":
      return previous ?? null;
  }
}

/** Only a direct instruction from the user's composer can release a project's planning turn. */
export function requestsProjectPlanExecution(
  message: Pick<
    OrchestrationV2ConversationMessage,
    | "text"
    | "createdBy"
    | "creationSource"
    | "senderThreadId"
    | "notification"
    | "context"
    | "scheduledTaskId"
    | "delegatedCompletion"
  >,
): boolean {
  if (
    message.createdBy !== "user" ||
    (message.creationSource !== "web" && message.creationSource !== "mobile") ||
    message.senderThreadId ||
    message.notification ||
    message.delegatedCompletion ||
    message.scheduledTaskId ||
    message.context?.guest
  )
    return false;
  const [command, ...details] = message.text
    .trim()
    .replace(/[。！!.]+$/u, "")
    .split(/[,，;；]/u)
    .map((part) => part.trim());
  if (!command) return false;
  const execution =
    /^(?:请)?(?:开始(?:开发|实现|实施|执行|编码)|(?:按|按照)(?:这个|该|刚才的|上述|已确认的)?(?:计划|方案)(?:开始)?(?:开发|实现|实施|执行)|(?:implement|execute) (?:the |this )?plan|start (?:development|implementation))$/iu;
  // Accept a terse “开始” only with an actual model assignment. Keep unrecognized prose in Plan.
  const developer =
    /^(?:模型)?(?:主力)?(?:用|让|由|交给|交由)\s*[a-z0-9][a-z0-9./_ -]*\s*(?:来|负责)?(?:开发|实现|编码)$/iu;
  const effort =
    /^(?:思考|推理)?强度(?:用|选|设为|为)?\s*(?:低|中等?|高|极高|最高|持续|low|medium|high|xhigh|max|ultra|persistent)$/iu;
  const delegate =
    /^(?:美术(?:素材)?|素材|其他|其它|其余|剩下)(?:其他|其余)?的?(?:你)?(?:看着|自行|自己)?(?:派活|分配|安排|派单)$/u;
  return (
    (execution.test(command) ||
      (command === "开始" && details.some((part) => developer.test(part)))) &&
    details.every((part) => developer.test(part) || effort.test(part) || delegate.test(part))
  );
}

type WorkerNotes = ProjectCoordinator["modelUsageNotes"];

function* workerNotes(shared: WorkerNotes, project: WorkerNotes) {
  for (const instanceId of new Set([...Object.keys(project ?? {}), ...Object.keys(shared ?? {})])) {
    const local = project?.[instanceId];
    const common = shared?.[instanceId];
    for (const model of new Set([...Object.keys(local ?? {}), ...Object.keys(common ?? {})])) {
      const note = local?.[model]?.trim() || common?.[model]?.trim();
      if (note) yield { instanceId, model, note };
    }
  }
}

// Budget the serialized directory in UTF-8 bytes, not characters or estimated tokens.
// Rows are atomic: a truncated routing preference can reverse the user's constraint.
export const WORKER_DIRECTORY_BYTES = 1536;
export function workerNoteDirectory(
  shared: WorkerNotes,
  project: WorkerNotes,
  request: string,
  canSearch = false,
) {
  if (!Object.keys(project ?? {}).length && !Object.keys(shared ?? {}).length) return "";
  const { positive: needle, prose, topics, actionPattern } = coreRoutingRequest(request);
  const terms = new Set<string>();
  for (const [word] of coreRoutingText(prose).matchAll(
    /[\p{Script=Han}]+|(?:(?!\p{Script=Han})[\p{L}\d_.-])+/gu,
  )) {
    if (terms.size >= 48) break;
    if (/^\p{Script=Han}/u.test(word)) {
      for (let i = 0; i + 1 < word.length && terms.size < 48; i++) terms.add(word.slice(i, i + 2));
    } else if (word.length > 1) terms.add(word);
  }
  const candidates: { score: number; row: string }[] = [];
  let total = 0;
  const mentions = (id: string) => {
    const key = id.toLowerCase();
    if (!key) return false;
    for (let pos = needle.indexOf(key); pos >= 0; pos = needle.indexOf(key, pos + 1)) {
      const before = needle[pos - 1] ?? "";
      const after = needle[pos + key.length] ?? "";
      if (
        !/[a-z0-9_-]/.test(before) &&
        !/[a-z0-9_-]/.test(after) &&
        !(after === "." && /[0-9]/.test(needle[pos + key.length + 1] ?? ""))
      )
        return true;
    }
    return false;
  };
  const keywords = [...terms].map((term) => {
    if (/\p{Script=Han}/u.test(term)) return (text: string) => text.includes(term);
    const word = new RegExp("(?<![a-z0-9])" + RegExp.escape(term) + "(?![a-z0-9])");
    return (text: string) => word.test(text);
  });
  for (const { instanceId, model, note } of workerNotes(shared, project)) {
    total++;
    // Bound the hot top-k list even for projects with thousands of saved notes.
    // Oversized IDs are never split or emitted partially.
    if (instanceId.length + model.length + note.length > WORKER_DIRECTORY_BYTES) continue;
    const body = coreRoutingText(coreNoteSpecialties(note).toLowerCase());
    const matched = topics.length
      ? coreAssignmentTopics(body).filter((group) => topics.includes(group)).length
      : 0;
    const exact = keywords.reduce((n, matches) => n + Number(matches(body)), 0);
    const score =
      (mentions(model) ? 1000 + Math.min(90, model.length) : 0) +
      (mentions(instanceId) ? 200 : 0) +
      (actionPattern?.test(body) ? 20 : 0) +
      4 * matched +
      2 * exact +
      (matched || exact ? 3 : 1);
    const row = JSON.stringify([instanceId, model, note]);
    if (Buffer.byteLength(row, "utf8") > WORKER_DIRECTORY_BYTES - 128) continue;
    if (candidates.length === 12 && score < candidates[11]!.score) continue;
    const i = candidates.findIndex((old) => old.score < score);
    candidates.splice(i < 0 ? candidates.length : i, 0, { score, row });
    if (candidates.length > 12) candidates.pop();
  }
  const more = canSearch
    ? "更多分工备注用 orchestrator_capabilities 按专长或型号搜索。"
    : "只列部分分工备注；未列出不表示不适用。";
  const byteSize = (s: string) => Buffer.byteLength(s, "utf8");
  const rows: string[] = [];
  let bytes = 0;
  for (const { row } of candidates) {
    const n = byteSize(row) + Number(rows.length > 0);
    if (rows.length < 8 && bytes + n <= WORKER_DIRECTORY_BYTES - byteSize(more) - 1) {
      rows.push(row);
      bytes += n;
    }
  }
  if (total > rows.length) rows.push(more);
  return rows.join("\n");
}

export function projectTaskBrief(
  config: ProjectCoordinator,
  task: ThreadId | undefined | null,
  assignment?: OrchestrationV2Subagent,
  reports: readonly OrchestrationV2Subagent[] = [],
) {
  if (!task || config.memoryAutoRecall === false) return "";
  const brief = config.taskBriefs?.["task:" + task];
  const current = assignment?.projectTaskThreadId === task ? assignment : undefined;
  const goal = brief?.goal.trim() || current?.projectTaskTitle?.trim();
  const stage = brief?.stage.trim() || current?.stageTitle?.trim();
  const accepted = reports
    .flatMap((report) => {
      if (
        report.threadId !== config.rootThreadId ||
        report.projectTaskThreadId !== task ||
        report.status !== "completed" ||
        !report.childThreadId
      )
        return [];
      const key = projectReportId(report.id);
      const review = config.reportReviews?.[key];
      if (
        review?.outcome !== "accepted" ||
        !review.note.trim() ||
        review.revision !== projectDeliveryRevision(report.id, report.childThreadId, report.result)
      )
        return [];
      return [
        {
          at: report.updatedAt.epochMilliseconds,
          title: report.stageTitle || report.title,
          note: review.note.slice(0, 240),
        },
      ];
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, 3);
  return [
    goal && "任务目标：" + goal.slice(0, 600),
    stage && "当前阶段：" + stage.slice(0, 120),
    brief?.next.trim() && "下一步：" + brief.next.trim(),
    accepted.length &&
      "同一任务的历史验收摘要（仅作参考，文件状态需重新核实）" +
        JSON.stringify(accepted.map(({ title, note }) => [title?.slice(0, 80), note])),
  ]
    .filter(Boolean)
    .join("\n");
}

/** Reused worker threads are not task identities. Never silently recall another card. */
export function workerReportInScope(
  report: Pick<OrchestrationV2Subagent, "id" | "childThreadId" | "projectTaskThreadId">,
  owner: ThreadId,
  run: Pick<OrchestrationV2Run, "delegatedTaskId" | "projectTaskThreadId">,
) {
  if (report.childThreadId !== owner) return false;
  if (run.projectTaskThreadId && report.projectTaskThreadId)
    return run.projectTaskThreadId === report.projectTaskThreadId;
  return run.delegatedTaskId !== undefined && run.delegatedTaskId === report.id;
}

// Rank once before enriching only the rows that fit in the coordinator prompt.
export function projectWorkerRoster(
  config: ProjectCoordinator,
  previous: ReadonlyArray<OrchestrationV2Subagent>,
  text: string,
  reusableChildThreads?: ReadonlySet<ThreadId>,
  referencedReports?: ReadonlySet<string>,
  referencedTaskIds?: readonly ThreadId[],
) {
  const visible = visibleAssignments(config, previous);
  const request = text.length > 3072 ? text.slice(0, 2048) + "\n" + text.slice(-1024) : text;
  const mentions = coreTaskLabelMatcher(request);
  const labels = (task: OrchestrationV2Subagent) => [
    task.projectTaskTitle,
    task.stageTitle,
    task.title,
  ];
  const active = visible.filter(
    (t) =>
      t.origin === "app_owned" &&
      !isDirectProjectDiscussion(t) &&
      t.childThreadId &&
      (!referencedTaskIds?.length ||
        referencedTaskIds.includes(t.projectTaskThreadId ?? t.childThreadId)) &&
      ["pending", "running", "waiting"].includes(t.status),
  );
  const activeLimit = 6;
  const named = new Set(
    active.length > activeLimit
      ? active.filter(
          (t) => mentions(t.projectTaskThreadId ?? t.childThreadId) || labels(t).some(mentions),
        )
      : [],
  );
  active.sort(
    (a, b) =>
      Number(named.has(b)) - Number(named.has(a)) ||
      Number(b.status === "waiting") - Number(a.status === "waiting") ||
      b.updatedAt.epochMilliseconds - a.updatedAt.epochMilliseconds,
  );
  const completed: { task: OrchestrationV2Subagent; closed: boolean }[] = [];
  if (reusableChildThreads) {
    const slot = (task: OrchestrationV2Subagent) =>
      task.childThreadId + "\0" + (task.projectTaskThreadId ?? task.childThreadId);
    const listed = new Set(active.map(slot));
    const terms = projectSearchTerms(request.normalize("NFKC").toLowerCase());
    const continuation =
      /^(?:请)?(?:继续|接着|恢复|上次|刚才|再改|重做|进度|resume\b|continue\b|try again\b|status\b)/iu.test(
        request.trim(),
      );
    const candidates = visible
      .flatMap((task) => {
        const childId = task.childThreadId;
        const disposition = config.taskDispositions?.[task.id];
        if (
          task.origin !== "app_owned" ||
          task.createdBy === "user" ||
          task.status !== "completed" ||
          task.remoteChild ||
          !childId ||
          listed.has(slot(task)) ||
          !reusableChildThreads.has(childId) ||
          typeof disposition === "object"
        )
          return [];
        const key = task.projectTaskThreadId ?? childId;
        if (referencedTaskIds?.length && !referencedTaskIds.includes(key)) return [];
        const titles = labels(task);
        const exact = titles.some(mentions);
        const title = titles.join(" ").normalize("NFKC").toLowerCase();
        let score = 0;
        for (const term of terms) if (term.length > 1 && title.includes(term)) score++;
        const referenced =
          referencedReports?.size && referencedReports.has(projectReportId(task.id));
        const byKey = referencedTaskIds?.includes(key) || mentions(key);
        if (!exact && !referenced && !byKey && !score && !continuation) return [];
        return [
          {
            task,
            score:
              Math.min(50, score) + (exact ? 100 : 0) + (referenced ? 150 : 0) + (byKey ? 200 : 0),
            closed: disposition === "closed",
          },
        ];
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.task.updatedAt.epochMilliseconds - a.task.updatedAt.epochMilliseconds,
      );
    // A filename identifies a report, not every card ever handled by its author.
    const best = candidates[0]?.score ?? 0;
    const threshold = best >= 100 ? 100 : best > 0 ? 1 : 0;
    for (const { task, closed, score } of candidates) {
      if (completed.length >= (best ? 4 : 2) || score < threshold) break;
      if (listed.has(slot(task))) continue;
      listed.add(slot(task));
      completed.push({ task, closed });
    }
  }
  return { active: active.slice(0, activeLimit), activeCount: active.length, completed };
}

const dispatchGuide = [
  "需新调查、改动或制作时再派单。小任务一人做完并自查。只交代目标、必要输入、授权边界、验收标准和停止条件。不要附加报告、扩展优化或例行二审。只要方案就明确只读范围。Plan 和 Goal 留在主对话，执行者用 interactionMode=default。",
  "按可独立验收的交付物建卡，调研、制作、修改共用一张。新交付用 newProjectTaskTitle，续办用 projectTaskThreadId，二选一。阶段目标变化才改 stageTitle。先查相关记录，按文件和任务区分同一人的不同工作，不按最近一次猜。歧义影响行动才问。",
  "同卡修订用 t3_thread_send 带 threadId 和原卡键，只说变化。跨卡确有依赖才复用，给 reuseReason 和必要材料，默认 freshContext=true。查旧成果用 t3_project_memory 或 t3_project_task lookup_archive，不重开。",
  "新执行者用 delegate_task，mode:async。task 首行用「派单说明：已安排 [[worker]] 核对源文件。」这样的短句，要求另起一行。生图原样传描述和参考图。派单写明产物路径约定。",
  "确实能分头交付或需要独立复核时才加人。同卡能立即开工的放入 parallel，independentWork 写明独立成果或 independent_review 的证据。一个文件一人写。依赖就绪再用 afterTaskId 交接。仅还有下一单时传 continueDispatch:true，派完结束本轮，等待自动唤醒。",
].join("\n");

const resumedDispatchGuide = [
  "只派需要新调查或执行的工作。小事一人自查，给目标、边界、验收和停止条件，不附加二审。Plan 和 Goal 留在主对话，只要方案就只读。",
  "按交付物建卡。先查原任务和文件，修订用 t3_thread_send 带 projectTaskThreadId 给原负责人，只说变化。新交付用 newProjectTaskTitle。跨卡复用给 reuseReason。",
  "新执行者用 delegate_task 异步派单，首行写简短派单说明。仅独立工作才并行。同一文件一人写。仅还有下一单时传 continueDispatch:true，派完等待唤醒。",
].join("\n");

export function projectTodoBrief(text: string, instructions?: string) {
  return [
    instructions?.trim(),
    "仅登记待办，不执行。逐条调用 t3_project_task，action=create，registerTodo=true，title 简述事项，excerpt 逐字填写标记后的内容。确认成功后简短告知用户。",
    text,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function projectMainRequest(text: string) {
  return "本轮用户请求：\n" + text;
}

export function projectTurnText(
  config: ProjectCoordinator | undefined,
  thread: CoreConversationRef & {
    readonly interactionMode?: ProviderInteractionMode;
    readonly projectPlanDirection?: string | undefined;
  },
  text: string,
  previous: ReadonlyArray<OrchestrationV2Subagent> = [],
  defaultPolicy: NonNullable<ProjectCoordinator["workerPolicy"]> = "mixed",
  workerBranch = false,
  showIndex = true,
  preparedIndex?: {
    text: string;
    directRequest?: boolean;
    routingBrief?: string | undefined;
    referencedReports?: ReadonlySet<string> | undefined;
    roster?: ReturnType<typeof projectWorkerRoster> | undefined;
    workerProfiles?: ReadonlyMap<ThreadId, CoreWorkerProfile> | undefined;
  },
  reusableChildThreads?: ReadonlySet<ThreadId>,
  sharedWorkerNotes?: ServerSettings["coreModelUsageNotes"],
  reviewingDelivery = false,
  discussion?: OrchestrationV2Subagent,
  routingNotes?: { directory: string; accepted: boolean; replaced?: boolean },
): string {
  if (!config?.enabled || !config.rootThreadId || isCoreSlashCommand(text)) return text;
  const root = config.rootThreadId === thread.id;
  if (root && isCoreTodoOnly(text)) return projectTodoBrief(text, config.instructions);
  const taskRole = coreTaskRole(config.rootThreadId, thread);
  const child = taskRole === "worker" || isProjectWorker(config.rootThreadId, thread);
  if (!root && !child && !workerBranch) return text;
  const noteDirectory =
    (root || taskRole === "manager") && !workerBranch && !reviewingDelivery
      ? (routingNotes?.directory ??
        workerNoteDirectory(sharedWorkerNotes, config.modelUsageNotes, text))
      : "";
  const routingText = routingNotes?.accepted
    ? ""
    : [
        routingNotes?.replaced &&
          "上一次自动附加的分工备注已被本次设置或筛选取代，以当前设置为准。",
        noteDirectory && "用户设置的分工备注（接入、型号、备注）\n" + noteDirectory,
      ]
        .filter(Boolean)
        .join("\n");
  const index =
    config.memoryAutoRecall !== false && showIndex
      ? (preparedIndex ??
        prepareProjectIndex(config, previous, text, undefined, reusableChildThreads))
      : undefined;
  const shared = [
    config.instructions?.trim() && "项目要求：\n" + config.instructions.trim(),
    !reviewingDelivery &&
      thread.interactionMode !== "plan" &&
      `独立产物存入工作区 ${CORE_PROJECT_ARTIFACTS_DIRECTORY}/，交付实际链接。用户指定路径优先，修订沿用原文件，源码遵循项目结构。`,
    index?.text,
  ].filter(Boolean);
  const directDiscussion =
    discussion &&
    isDirectProjectDiscussion(discussion) &&
    `用户在此讨论${discussion.projectTaskTitle ? "「" + discussion.projectTaskTitle + "」" : "已有任务"}${discussion.stageTitle ? "的「" + discussion.stageTitle + "」阶段" : ""}。只讨论选项时不修改。明确授权的局部修订由本任务原执行者落实并核验。遵守最新约束，跨任务或超出授权的部分交主对话决定。`;
  if (workerBranch) return [...shared, text].join("\n\n");
  if (taskRole === "manager")
    return [
      CORE_TASK_MANAGER,
      directDiscussion,
      routingText,
      "一项工作由一人执行并自查。只拆能独立交付或确需独立验证的部分。同一文件一人写。用 t3_thread_send 续办，用户指定的模型和范围逐级传递。",
      ...shared,
      text,
    ]
      .filter(Boolean)
      .join("\n\n");
  if (child)
    return [
      "你是本项任务的执行者。只做本次明确分配的部分，完成最小必要检查后停止，不扩展交付、重复调查或自行派单。只读要求优先。用户可直接在这里提问。",
      directDiscussion,
      index?.text && "需要原文时用 t3_project_memory 按 entryId 读取，历史文件须核实。",
      "回报先说实际结果，再给可核验证据、文件和仍影响交付的问题。比较带基准与单位，过程留在本对话。用户指定格式优先。",
      thread.interactionMode !== "plan" &&
        "交付独立网页用 html_render 在本对话展示，用户只要文件时除外。",
      ...shared,
      text,
    ]
      .filter(Boolean)
      .join("\n\n");
  const role = [
    "你是项目负责人，直接和用户沟通。先弄清用户现在需要答案、决定还是交付。能凭现有信息解释、给建议、排优先级或回答进度，就直接答。讨论、偏好和假设不立项。",
    "先说结论。小事一两句话，交付给可用入口，说明影响使用的限制。复杂决定给建议和关键取舍。按用户要求展开细节或全文，平时不逐人转述、不贴过程清单、不重复链接。只在用户问进度或出现重要变化时用 send_to_user。",
    "需要用户决定才用 t3_pending_request ask，给简短选项和推荐。子对话提问先 read，有依据则 respond，否则保留 threadId 和 requestId 转问。权限由用户批准。",
    thread.interactionMode === "plan" &&
      "主对话保持 Plan，只派只读工作，明确授权实施后才能改动。" +
        (thread.projectPlanDirection
          ? "最初方向：" + thread.projectPlanDirection + "。以用户最新要求为准。"
          : ""),
    reviewingDelivery
      ? [
          "按派单核对验收条件和实物。完整回报有 entryId 和 revision 时用 t3_project_review 记录证据和 accepted 或 needs_work。版本缺失、已变或涉及文件，先按 entryId 读 t3_project_memory。未核验不能报完成。",
          "只把缺口交回原负责人，用 t3_thread_send 带原 projectTaskThreadId。已有局部修订勿重派。必要分工全部通过后一次汇总。展示已发布网页用 html_render，taskId 填回执 entryId。",
          `普通讨论、重复成功回执或同一交付仍在执行且无需用户处理时，仅返回 ${quietChildReceipt}。中断、失败、取消、等待需说明影响和恢复条件。额度、断线或超时先查原工作，用户停止后等明确续办。`,
        ].join("\n")
      : [
          routingNotes?.accepted ? resumedDispatchGuide : dispatchGuide,
          config.dispatchDetail === "simple"
            ? "尽量单人完成，每轮最多两位。"
            : config.dispatchDetail === "detailed"
              ? "复杂工作分阶段验收，明确依赖与检查。"
              : "每轮最多四位，人数按需要决定。",
          (config.workerPolicy ?? defaultPolicy) === "mixed"
            ? "用户指定模型优先。否则按专长、历史表现、消耗和可用额度选能胜任的模型，小改优先轻量。已知可用型号直接填 target 的 providerInstanceId 和 model。选择不明确时用 orchestrator_capabilities 按型号或专长查，强度沿用设置。"
            : "默认沿用主对话模型，用户指定优先。换模型先查 orchestrator_capabilities。",
          "派单即立项。仅「待办：内容」或「/todo 内容」用 t3_project_task create 或 split，registerTodo:true，填写标题和标记后的逐字 excerpt。长期决定经用户确认才用 t3_project_remember。",
          routingText,
          preparedIndex?.routingBrief,
        ]
          .filter(Boolean)
          .join("\n"),
  ]
    .filter(Boolean)
    .join("\n");
  const roster =
    preparedIndex?.roster ??
    projectWorkerRoster(config, previous, text, reusableChildThreads, index?.referencedReports);
  const { active } = roster;
  const described = new Set<ThreadId>();
  const profileLine = (task: OrchestrationV2Subagent) => {
    if (!task.childThreadId || described.has(task.childThreadId)) return;
    const info = index && preparedIndex?.workerProfiles?.get(task.childThreadId);
    if (!info) return;
    described.add(task.childThreadId);
    const { usage } = info;
    return [
      `参与${info.cardCount}卡`,
      info.activeCard &&
        info.activeCard !== task.projectTaskThreadId &&
        "活动卡=" + info.activeCard,
      ...(info.cardCount === 1 ? [info.summary, ...info.artifacts] : []),
      usage && `上下文=${usage.usedTokens}/${usage.maxTokens ?? "?"} @${usage.updatedAt}`,
    ]
      .filter(Boolean)
      .join(" ");
  };
  const assignmentRef = (task: OrchestrationV2Subagent) =>
    [
      (task.title || task.prompt.split("\n", 1)[0] || "").replace(/\s+/g, " ").slice(0, 100),
      task.childThreadId,
      `taskId=${task.id}`,
      (task.projectTaskThreadId ?? task.childThreadId) &&
        `projectTaskThreadId=${task.projectTaskThreadId ?? task.childThreadId}`,
      task.projectTaskTitle?.slice(0, 80),
      task.stageTitle && `阶段=${task.stageTitle.slice(0, 80)}`,
      task.modelSelection?.instanceId ?? task.providerInstanceId,
      task.executedModel ?? task.modelSelection?.model ?? task.model,
      profileLine(task),
    ]
      .filter(Boolean)
      .join(" · ");
  const assignments = active
    .map((t) => {
      const state =
        t.status === "waiting" ? "等待中" : t.status === "pending" ? "待执行" : "执行中";
      return state + " · " + assignmentRef(t);
    })
    .join("\n");
  const completed = roster.completed.map(
    ({ task, closed }) => (closed ? "已结项 · " : "") + assignmentRef(task),
  );
  return [
    role,
    collectCodexPluginMentions(text).length > 0 &&
      "用户在本条消息中点选了 Codex 插件。需要插件的工作交给支持该插件的 Codex 子对话，在给它的任务中原样保留对应的 [@名称](plugin://...) 引用。",
    assignments &&
      `现有分工（共 ${roster.activeCount} 项，优先列出点名和等待中的任务）：\n${assignments}`,
    completed.length > 0 &&
      "可复用的子对话和任务（同一人可能列出多张卡，按本轮目标选择）：\n" + completed.join("\n"),
    ...shared,
    reviewingDelivery || preparedIndex?.directRequest === false ? text : projectMainRequest(text),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function projectDispatchTarget(
  requested: OrchestratorMcpTarget | undefined,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">>,
): OrchestratorMcpTarget | undefined {
  let match: OrchestratorMcpTarget | undefined;
  for (const provider of providers) {
    if (requested?.providerInstanceId && requested.providerInstanceId !== provider.instanceId)
      continue;
    if (requested?.driverKind && requested.driverKind !== provider.driver) continue;
    for (const model of provider.models) {
      if (
        requested?.model &&
        requested.model !== model.slug &&
        !model.aliases?.some((alias) => alias.toLowerCase() === requested.model?.toLowerCase())
      )
        continue;
      if (match) return undefined;
      match = { ...requested, providerInstanceId: provider.instanceId, model: model.slug };
    }
  }
  return match;
}

export function childReportParticipation(
  messages: readonly Pick<
    OrchestrationV2ConversationMessage,
    | "role"
    | "runId"
    | "notification"
    | "senderThreadId"
    | "linkedSender"
    | "createdBy"
    | "creationSource"
    | "createdAt"
  >[],
  runs: readonly Pick<OrchestrationV2Run, "id" | "ordinal" | "startedAt" | "projectTaskThreadId">[],
  resultRun: Pick<OrchestrationV2Run, "id" | "ordinal" | "projectTaskThreadId">,
  isDirectFollowup: boolean,
  originalTask?: ThreadId,
): OrchestrationV2Subagent["childConversation"] {
  const delivered = new Set(
    runs
      .filter(
        (run) =>
          (run.projectTaskThreadId ?? (run.ordinal === 1 ? originalTask : undefined)) ===
            (resultRun.projectTaskThreadId ??
              (resultRun.ordinal === 1 ? originalTask : undefined)) &&
          run.ordinal <= resultRun.ordinal &&
          (run.id === resultRun.id || run.startedAt !== null),
      )
      .map((run) => run.id),
  );
  let count = 0;
  let last = 0;
  for (const message of messages) {
    if (
      message.role !== "user" ||
      !message.runId ||
      !delivered.has(message.runId) ||
      message.notification
    )
      continue;
    if (message.senderThreadId || message.linkedSender) {
      count = 0;
      continue;
    }
    if (
      message.createdBy !== "user" ||
      (message.creationSource !== "web" && message.creationSource !== "mobile")
    )
      continue;
    const time = message.createdAt.epochMilliseconds;
    count = time - last <= 10 * 60_000 ? count + 1 : 1;
    last = time;
  }
  return count === 0 ? undefined : count >= 3 && isDirectFollowup ? "active_exchange" : "direct";
}
