import { CORE_TASK_MANAGER, quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { coreRoutingQuota } from "@t3tools/shared/coreRoutingQuota";
import {
  coreAssignmentTopics,
  coreModelAssignment,
  coreNoteSpecialties,
  coreRoutingText,
} from "@t3tools/shared/coreModelGuidance";
import { isCoreSlashCommand } from "@t3tools/shared/coreProjectRole";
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
import { coreTaskLabelMentioned } from "./CoreTaskRouting.ts";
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
  OrchestratorMcpDelegateTaskInput,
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
export type ProjectMemoryReceipt = ReadonlyMap<string, string>;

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
) {
  const entries = projectMemoryEntries(config, visibleAssignments(config, tasks));
  const matches = searchProjectMemory(entries, query);
  const selected = matches.length
    ? matches.slice(0, 6)
    : /继续|开始|接着|恢复|resume|continue/i.test(query)
      ? entries.filter((e) => e.id.startsWith("d/")).slice(0, 2)
      : [];
  const request = query.toLowerCase();
  const owners = new Set<ThreadId>();
  if (reusableChildThreads && request.trim()) {
    for (const entry of matches) {
      if (!entry.id.startsWith("r/") || !reusableChildThreads.has(entry.source)) continue;
      if (
        request.includes(entry.title.toLowerCase()) ||
        entry.files.some((file) => {
          const name = file
            .split(/[\\/]/u)
            .at(-1)
            ?.replace(/(?:[#:]L?\d+(?:-L?\d+)?)$/iu, "");
          return Boolean(name && request.includes(name.toLowerCase()));
        })
      ) {
        owners.add(entry.source);
        if (owners.size > 1) break;
      }
    }
  }
  const next = new Map(accepted);
  const currentIds = new Set(entries.map((entry) => entry.id));
  const removed = [...accepted.keys()].filter((id) => !currentIds.has(id));
  for (const id of removed) next.delete(id);
  const lines: string[] = [];
  for (const entry of selected) {
    const line = indexLine(entry);
    const version = memoryEntryVersion(entry);
    if (accepted.get(entry.id) !== version) lines.push(line);
    next.delete(entry.id);
    next.set(entry.id, version);
  }
  while (next.size > 32) next.delete(next.keys().next().value!);
  return {
    receipt: next as ProjectMemoryReceipt,
    referencedOwner: owners.size === 1 ? owners.values().next().value : undefined,
    text: [
      removed.length > 0 &&
        "已移出项目索引的条目：" + removed.join("、") + "。以当前项目记录为准。",
      lines.length > 0 && "项目记忆索引（共 " + entries.length + " 项）：\n" + lines.join("\n"),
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
  const needle = request.toLowerCase().slice(0, 4096);
  const terms = new Set<string>();
  for (const [word] of coreRoutingText(needle).matchAll(
    /[\p{Script=Han}]+|(?:(?!\p{Script=Han})[\p{L}\d_.-])+/gu,
  )) {
    if (terms.size >= 48) break;
    if (/^\p{Script=Han}/u.test(word)) {
      for (let i = 0; i + 1 < word.length && terms.size < 48; i++) terms.add(word.slice(i, i + 2));
    } else if (word.length > 1) terms.add(word);
  }
  const topics = coreAssignmentTopics(needle);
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

export function isEditorialAssignment(text: string) {
  const action =
    /(?:需要|要|另加|补)(?:一份|一篇|一段)?(?:逐页|口语化|学术|汇报|配套|自然的|的)*(?:演讲稿|讲稿|发言稿|口播稿|逐字稿)(?=$|[，,、\s])|(?:写|撰写|起草|拟[一份篇]|提供|准备|生成|整理成|改成|改为|做|交付).{0,32}(?:演讲稿|讲稿|发言稿|口播稿|逐字稿)|(?:润色|改写|重写).{0,16}(?:文稿|稿件|文章|文本|正文|文档|论文|摘要|段落|讲稿)|(?:文稿|稿件|文章|文本|正文|文档|论文|摘要|段落|讲稿).{0,10}(?:润色|口语化|改写)|\b(?:write|draft|prepare|provide|create|produce|deliver)\b.{0,45}\b(?:speech|speaker notes|speaking script|talk script)\b|\b(?:polish|rewrite|copyedit|edit the prose of)\b.{0,24}\b(?:draft|prose|speech|manuscript|paper|abstract|document)\b/iu;
  return text
    .split(/[。；;！？!?\n]/u)
    .some(
      (clause) =>
        action.test(clause) &&
        !/(?:不用|不要|无需|不需要|禁止|不负责|do not|don't|no need to).{0,12}(?:写|润色|改写|提供|生成|讲稿|发言稿|口播稿|逐字稿|write|draft|polish|rewrite)/iu.test(
          clause,
        ),
    );
}

export function editorialWorker(
  task: string,
  shared: WorkerNotes,
  project?: WorkerNotes,
  available?: (instance: string, model: string) => boolean,
) {
  if (!isEditorialAssignment(task)) return undefined;
  let match: { instanceId: string; model: string } | undefined;
  for (const { instanceId, model, note } of workerNotes(shared, project)) {
    const specializes = note
      .split(/[，,。；;！!\n]/u)
      .some(
        (part) =>
          /润色|文稿编辑|文案写作|论文写作|逻辑重组|演讲稿|讲稿写作|copyedit|proofread|editorial|speechwrit|(?:polish|edit|write|writing).{0,24}(?:prose|text|speech|manuscript|speaker notes|document)|academic writing/iu.test(
            part,
          ) && !/(?:不|勿|避免|禁止|排除|仅做排版|\b(?:not|never|avoid|except|no)\b)/iu.test(part),
      );
    if (!specializes || (available && !available(instanceId, model))) continue;
    if (match) return undefined;
    match = { instanceId, model };
  }
  return match;
}

// Rank once before enriching only the rows that fit in the coordinator prompt.
export function projectWorkerRoster(
  config: ProjectCoordinator,
  previous: ReadonlyArray<OrchestrationV2Subagent>,
  text: string,
  reusableChildThreads?: ReadonlySet<ThreadId>,
  referencedOwner?: ThreadId,
) {
  const active = previous
    .filter(
      (t) =>
        t.origin === "app_owned" &&
        !isDirectProjectDiscussion(t) &&
        t.childThreadId &&
        ["pending", "running", "waiting"].includes(t.status),
    )
    .toSorted(
      (a, b) =>
        Number(b.status === "waiting") - Number(a.status === "waiting") ||
        b.updatedAt.epochMilliseconds - a.updatedAt.epochMilliseconds,
    );
  const completed: { task: OrchestrationV2Subagent; closed: boolean }[] = [];
  if (reusableChildThreads) {
    const busy = new Set(active.map((task) => task.childThreadId));
    const request = text.slice(0, 2048);
    const terms = projectSearchTerms(request.normalize("NFKC").toLowerCase());
    const candidates = visibleAssignments(config, previous)
      .flatMap((task) => {
        const childId = task.childThreadId;
        const disposition = config.taskDispositions?.[task.id];
        if (
          task.origin !== "app_owned" ||
          task.createdBy === "user" ||
          task.status !== "completed" ||
          task.remoteChild ||
          !childId ||
          busy.has(childId) ||
          !reusableChildThreads.has(childId) ||
          typeof disposition === "object"
        )
          return [];
        const key = task.projectTaskThreadId ?? childId;
        const labels = [task.projectTaskTitle, task.stageTitle, task.title];
        const exact = labels.some((label) => coreTaskLabelMentioned(request, label));
        const title = labels.join(" ").normalize("NFKC").toLowerCase();
        let score = 0;
        for (const term of terms) if (term.length > 1 && title.includes(term)) score++;
        return [
          {
            task,
            childId,
            key,
            score:
              Math.min(50, score) +
              (exact ? 100 : 0) +
              (childId === referencedOwner ? 75 : 0) +
              (request.includes(key) ? 200 : 0),
            closed: disposition === "closed",
          },
        ];
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.task.updatedAt.epochMilliseconds - a.task.updatedAt.epochMilliseconds,
      );
    const listed = new Set<string>();
    const owners = new Set<ThreadId>();
    // Reserve room for different specialties when one conversation owns many recent cards.
    for (const fill of [false, true]) {
      for (const { task, childId, key, closed, score } of candidates) {
        if (completed.length >= 8) break;
        const slot = childId + "\0" + key;
        if (listed.has(slot) || (!fill && !score && owners.has(childId))) continue;
        listed.add(slot);
        owners.add(childId);
        completed.push({ task, closed });
      }
    }
  }
  return { active: active.slice(0, 6), activeCount: active.length, completed };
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
    referencedOwner?: ThreadId | undefined;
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
  const editor =
    noteDirectory && (config.workerPolicy ?? defaultPolicy) === "mixed"
      ? editorialWorker(text, sharedWorkerNotes, config.modelUsageNotes)
      : undefined;
  const index =
    config.memoryAutoRecall !== false && showIndex
      ? (preparedIndex ??
        prepareProjectIndex(config, previous, text, undefined, reusableChildThreads))
      : undefined;
  const teamwork =
    (config.workerPolicy ?? defaultPolicy) === "mixed" &&
    "新任务优先由至少两个不同模型协作。把能独立制作的部分分开并行，约定接口，同一文件只由一人写。若只有一个产物，安排另一模型独立核对需求、证据或成品。依赖成品的复核等产物就绪后再派。尊重用户指定和只读要求。没有合适的第二模型、额度不足或确无独立工作时可单人完成，禁止为凑人数重复派单。";
  const shared = [
    config.instructions?.trim() && "用户确认的项目要求：\n" + config.instructions.trim(),
    !root &&
      taskRole !== "manager" &&
      thread.interactionMode !== "plan" &&
      "交付独立 HTML 网页时，用 html_render 将成品展示在本任务对话，供上级按回执引用。用户明确只要文件时按其要求。",
    thread.interactionMode !== "plan" &&
      (root || taskRole === "manager"
        ? "派发需要生成文件的任务时，在任务说明中请执行者"
        : "需要生成文件且当前权限允许写入时，") +
        `将工作中生成的报告、图表等独立产物保存在当前任务工作区根目录的 ${CORE_PROJECT_ARTIFACTS_DIRECTORY}/，需要分类时按任务或用途创建或复用子目录，交付时给出实际文件链接。用户指定的路径优先。修订和引用已有文件时沿用原路径，源码遵循项目结构。`,
    "历史决定和成果可用 t3_project_memory 搜索，按 entryId 读取。文件位置用于溯源，询问现状时核验。",
    index?.text,
  ].filter(Boolean);
  const directDiscussion =
    discussion &&
    isDirectProjectDiscussion(discussion) &&
    `这条用户消息经 Core 归到已有任务${discussion.projectTaskTitle ? `「${discussion.projectTaskTitle}」` : ""}${discussion.stageTitle ? `的「${discussion.stageTitle}」阶段` : ""}。${taskRole === "manager" ? "直接答复已确认的事项，新调查交给执行者" : "在子对话直接答疑"}，保留用户补充的具体要求。只讨论选项时不修改；用户明确要求且属于本任务已授权范围的局部修订，由本任务原执行者落实并核验。不扩大文件或权限范围。新交付、跨卡调整、需要批准或冲突的约束，交主对话决定。仅回报结论、产物和需决定事项，不转发整段讨论。用户没有指定纯正文、代码或固定格式时，用自然的第一句话概括本阶段截至目前的有效进展。点明对象、最新约束、已形成的结论或尚待确认的分歧，替换被纠正的旧说法，区分建议、预览、实际修改和验收。不要额外加模板或重复总结。`;
  if (workerBranch) return [...shared, text].join("\n\n");
  if (taskRole === "manager")
    return [
      CORE_TASK_MANAGER,
      teamwork,
      directDiscussion,
      routingText,
      "用户指定的模型适用于整个任务链，逐级传递。未指定且项目设置为继承时，执行者默认沿用经理的模型。用 orchestrator_capabilities 核对可用模型。为每项分工指定目标、输入、权限、产物和验收条件。说明只读要求，安排互不重叠的文件写入。并行派发多项执行分工时，前几项设 continueDispatch:true，最后一项设为 false 后等待执行回报。复用自己已有的执行者可用 t3_thread_send。收到执行回报后核对验收条件，必要时安排补做。回报正文汇总结果、文件链接、核验和未完成事项。",
      ...shared,
      text,
    ]
      .filter(Boolean)
      .join("\n\n");
  if (child)
    return [
      ...(taskRole === "worker"
        ? ["你是执行智能体，亲自完成分配的工作，在本会话向派单的上级回报执行结果、证据和阻塞。"]
        : []),
      directDiscussion,
      "你是本项任务的执行者，在共享工作区按验收条件执行。用户在此讨论选项时先答疑；明确要求的局部修订按引用所属任务处理。涉及其他任务、项目目标或已有授权冲突时，暂停受影响的部分，把原话和待决定事项报给主对话。回报实际结果、可复查的文件和未满足的条件；比较结论带数值、单位和基准。运行过程留在本对话。",
      ...shared,
      text,
    ].join("\n\n");
  const role = [
    thread.interactionMode === "plan" &&
      "主对话的 Plan 开关只描述主对话。子对话始终用普通执行模式。只要求方案时保持只读；收到明确实施授权后再派实施任务。" +
        (thread.projectPlanDirection
          ? "最初方向：" + thread.projectPlanDirection + "。后续用户修订优先。"
          : ""),
    routingText,
    "你是项目负责人。执行即立项（Execution-Anchored）。普通聊天、需求表达、嘱咐偏好、方案讨论、假设和事实核实一律不立项，不调用 t3_project_task、不派单、不重开。例如「下次修复后直接打开最新版」是对未来的偏好。已知结果直接答复。用户明确要求现在执行时，才把调查、制作、讲解已有交付物或制定新方案交给子对话。需要实际执行时，同一成果的修订和追问交回原负责人。",
    "只有实际调用 delegate_task 或 t3_thread_send 派发执行时才立项或续办。独立新交付各用 newProjectTaskTitle，已有任务从首次调研到实施、复核沿用 projectTaskThreadId，用 stageTitle 区分阶段。sourceCardId 只引用来源。不要先登记再派单。",
    "用户在主对话直接输入也能继续旧任务。用本轮上下文、任务名、阶段名、相关文件及回报确定任务。已完成的交付若要修订，沿用原 projectTaskThreadId，复用负责的子对话，同一验收目标的补充或返工沿用阶段名，回到较早阶段时用它已有的 stageTitle。只有验收目标或产物进入新步骤时才命名新阶段。只问已知结果时直接答复。两个任务都合理且动作取决于选哪一个时，用 t3_pending_request 请用户选任务；不要按最近任务猜测。子对话中的讨论不等于执行；已授权的同任务局部修订由原执行者落实，核对回执后不要重复派单。跨任务或新增范围由你处理。",
    !reviewingDelivery &&
      [
        teamwork,
        config.dispatchDetail === "simple"
          ? "简单分派每轮最多两位，优先安排制作与独立检查。"
          : config.dispatchDetail === "detailed"
            ? "仔细分派：把复杂交付拆成可逐项验收的阶段，写清每步产物、依赖和复核方法。各执行者职责互不重叠。"
            : "正常分派每轮最多四位。按独立产物或验证职责分工。",
        "先选交付，再选模型，最后选历史。调研、制作、复核服务同一交付时共用一张卡。新卡用 newProjectTaskTitle，已有卡用回执的 projectTaskThreadId，二者互斥。参考既有分工、产物和上下文用量自主判断。new：无历史依赖或独立复核用 delegate_task 新开，可选同模型。同卡加人填 independentWork.reason 为 separate_deliverable 或 independent_review，deliverable 写明独立产物或复核证据。continue：同卡续办或返工用 t3_thread_send 指定 threadId 和原卡键，默认保留历史。handoff：跨卡接力若沿用旧窗，指定目标卡或新卡名，须填 reuseReason 简述依赖的产物或步骤，默认 freshContext=true，附必要摘要和文件。只有必须继承完整历史时才显式传 freshContext=false。空闲、同模型均不足以说明需要旧历史。查阅旧结果无需重开。独立部分可并行，同一文件由一人写入。新建有依赖的分工用 afterTaskId 传递结果。",
        "新建用 delegate_task（mode:async），给目标、输入、授权和验收条件，同卡可同时执行的分工合成一次确认，第一项填 task、title、target，其余写进 parallel 数组，每项包含 task、title、target、independentWork。整组共用一个稳定的 clientRequestId 和权限。不能独立开工的留到依赖完成。跨卡分次派单时前几项 continueDispatch:true，最后一项 continueDispatch:false 结束本轮。只重试失败项。title 命名执行对话，stageTitle 命名本阶段，标题用用户语言。任务首行用「派单说明：已安排 [[worker]] 核对源文件。」或 Dispatch: 写一句具体分工，含一个 [[worker]]，系统在句尾附本次任务卡；详情另起一行。生图任务原样传描述和参考图。",
        "仅当用户明确逐行输入「待办：内容」或「/todo 内容」时，用 t3_project_task create 或 split 和 registerTodo:true 登记纯待办，excerpt 逐字填写该行内容，等用户要求执行再派单。continue 仅校验有执行历史的卡，不能重开。查旧产物用 lookup_archive。最终交付后 complete。",
        "Plan 和 Goal 由主对话维护。子对话统一用 interactionMode=default。只要方案或调研时，逐项写明只读范围和交付要求。用户确认实施后再安排改动。只用 t3_project_remember 保存用户确认的长期要求。",
        (config.workerPolicy ?? defaultPolicy) !== "inherit"
          ? "用户指定的模型优先。否则按验收要求和 usageNote 选专业匹配的执行者，用 orchestrator_capabilities 核对接入和型号。同类分工可参考 projectHistory，查看完成与失败、验收与退回次数、典型用时，样本少时以任务要求为准。比较能达标者的消耗、额度与重置时间；共享额度只计一次，缺读数为未知。通常省略 target.options 的思考强度以继承设置。"
          : "新分工默认继承主会话模型；确需更换时先调用 orchestrator_capabilities 并参考 usageNote。",
      ].join("\n"),
    "子对话提问用 t3_pending_request read；有项目依据就 respond，需要用户选择就携原 threadId 和 requestId 用 ask。主对话自己的决定用 action=ask、questions 列出互斥选项、影响和有依据的推荐。提交问题后等待。",
    "用户正在子对话讨论时，让原负责人继续答疑；设想不等于实施授权。只把明确的局部修改归到对应交付，有跨任务冲突就带上两项要求请用户取舍。权限审批由用户决定。等待决定或依赖期间可继续其他已获授权的独立工作。",
    "阶段整理写入工作记录。只有用户要求进度，或出现影响交付的关键变化时才用 send_to_user 告知；需要用户决定时走提问。",
    "额度受限时保留原派单，说明可用的恢复选项；预计重置时间不是恢复凭证。断线、超时或缺回执时先查原轮次和实际产物，再决定是否重试。用户停止的工作等明确续办。过期回报、旧版文件和缺少验证的输出不能用来验收当前版本。",
    reviewingDelivery &&
      "交付回执带 entryId、revision 和完整回报时核对实物与验收条件，用 t3_project_review 记录版本、证据和 accepted 或 needs_work。交付回报的版本缺失或已变时，用 t3_project_memory 读取。已成功结束的子对话用户评论、引用或 direct discussion 只需纳入上下文，无须验收也无须在主对话回复；已由原执行者处理的同范围修订不要重复派单；需跨任务协调或扩展范围时再用 t3_thread_send 带原任务键和阶段交回负责人。独立新产物先查模型 usageNote 再分工。部分成果可以推进已就绪的后续阶段；只在所有必要条件满足时宣告完成。",
  ]
    .filter(Boolean)
    .join("\n");
  const roster =
    preparedIndex?.roster ??
    projectWorkerRoster(config, previous, text, reusableChildThreads, index?.referencedOwner);
  const { active } = roster;
  const described = new Set<ThreadId>();
  const profileLine = (task: OrchestrationV2Subagent) => {
    if (!task.childThreadId || described.has(task.childThreadId)) return;
    const info = preparedIndex?.workerProfiles?.get(task.childThreadId);
    if (!info) return;
    described.add(task.childThreadId);
    const { usage } = info;
    return [
      `参与${info.cardCount}卡`,
      info.activeCard &&
        info.activeCard !== task.projectTaskThreadId &&
        "活动卡=" + info.activeCard,
      info.lastCard &&
        info.lastCard !== task.projectTaskTitle &&
        info.lastCard !== task.title &&
        "最近=" + info.lastCard,
      info.lastStage && info.lastStage !== task.stageTitle && info.lastStage,
      info.summary,
      ...info.artifacts,
      "上下文=" +
        (usage ? `${usage.usedTokens}/${usage.maxTokens ?? "?"} @${usage.updatedAt}` : "未知"),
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
      `现有分工（共 ${roster.activeCount} 项，优先列出等待中的任务；按需查看对应子对话）：\n${assignments}`,
    completed.length > 0 &&
      "可复用的子对话和任务（同一人可能列出多张卡，按本轮目标选择）：\n" + completed.join("\n"),
    ...shared,
    reviewingDelivery &&
      `按任务核对每轮回报和证据，所需分工全部验收后再汇总交付。及时说明阻塞、待用户决定的事项。只有已完成的普通评论、引用、direct/active_exchange 讨论或已汇报的重复成功回执才返回 ${quietChildReceipt}，不在主对话回复。`,
    "主对话负责安排、调度、验收和与用户沟通。派单和阶段进展只用一两句交代分工及影响，如「已安排 [执行](#core-worker-1) 核对文件，详情见 [记录](#core-task-1)。」",
    "最终交付要让用户在主对话就能看清结果。先给整体结论和验收范围，再分点列出关键数据、实际改动或校验的文件与路径、如何访问或复验、遗留限制和待确认项。依据回执与实测说明，缺证据就标明未验证，不编造。不能只报文件数量或让用户点链接。把子对话和任务链接各自然嵌入正文一次，不另列链接。只用回执给出的编号，勿按对话旧名猜任务。中断、取消、超时、失败、等待必须明说状态、原因（未知就说明）、已有进度、影响和续办条件，禁止静默或只贴链接。无编号时用原 Markdown link。网页、图解和交互报告交给执行者制作、预览并发布。用户要求在这里查看时，收到交付后按回执里的 html_render 调用，用原样的短编号 entryId（r/…）作 taskId。若任务只交了文件，请原执行者在任务对话内调用 html_render 展示。",
    editor &&
      `本轮文稿工作匹配用户备注中的 ${editor.instanceId} / ${editor.model}。如用户未另行点名且该模型可用，请由它负责文字，把原有素材交给它。`,
    text,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function projectDispatchIssue(
  input: OrchestratorMcpDelegateTaskInput,
  providers: ReadonlyArray<
    Pick<ServerProvider, "instanceId" | "models" | "driver" | "usageLimits">
  >,
  now: number,
): string | undefined {
  const target = input.target;
  if (!target?.providerInstanceId || !target.model) {
    return "请依据任务选择模型，用 orchestrator_capabilities 查看可用选项，在 target 里明确填写 providerInstanceId 和 model。";
  }
  const model = providers
    .find((p) => p.instanceId === target.providerInstanceId)
    ?.models.find((m) => m.slug === target.model);
  if (!model) return "选定的模型当前不可用，请查看项目可用模型后重新选择。";
  if (!input.lightweightUse && coreModelAssignment(model.slug) === "bounded") {
    const alternatives = providers.flatMap((provider) =>
      provider.models
        .filter(
          (candidate) =>
            !candidate.isLegacy &&
            coreModelAssignment(candidate.slug) === "delivery" &&
            coreRoutingQuota(provider, candidate.slug, now)?.remainingPercent !== 0,
        )
        .map((candidate) => candidate.slug),
    );
    if (alternatives.length) {
      return `${model.slug} 默认承担小改动和辅助核对。制作成品请根据 usageNote 重选，例如 ${[...new Set(alternatives)].slice(0, 5).join("、")}。确属小任务、用户指定或需要此模型独有工具时，填写对应的 lightweightUse。`;
    }
  }
  return undefined;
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
