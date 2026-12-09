import { CORE_TASK_MANAGER, quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { coreRoutingQuota } from "@t3tools/shared/coreRoutingQuota";
import { coreModelAssignment } from "@t3tools/shared/coreModelGuidance";
import { isCoreSlashCommand } from "@t3tools/shared/coreProjectRole";
import {
  indexLine,
  isQuotedProjectDiscussion,
  memoryEntryVersion,
  projectMemoryEntries,
  searchProjectMemory,
} from "@t3tools/shared/coreProjectMemory";
import { collectCodexPluginMentions } from "@t3tools/shared/codexPluginMentions";
import * as Context from "effect/Context";
import {
  CORE_PROJECT_ARTIFACTS_DIRECTORY,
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

export function prepareProjectIndex(
  config: ProjectCoordinator,
  tasks: ReadonlyArray<OrchestrationV2Subagent>,
  query: string,
  accepted: ProjectMemoryReceipt = new Map(),
  reusableChildThreads?: ReadonlySet<ThreadId>,
) {
  const entries = projectMemoryEntries(config, tasks);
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
    /^(?:思考|推理)?强度(?:用|选|设为|为)?\s*(?:低|中等?|高|极高|最高|low|medium|high|xhigh|ultra)$/iu;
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
  for (const [word] of needle.matchAll(/[\p{Script=Han}]+|[\p{L}\d_.-]+/gu)) {
    if (terms.size >= 48) break;
    if (/^\p{Script=Han}/u.test(word)) {
      for (let i = 0; i + 1 < word.length && terms.size < 48; i++) terms.add(word.slice(i, i + 2));
    } else if (word.length > 1) terms.add(word);
  }
  const candidates: { score: number; row: string }[] = [];
  let total = 0;
  for (const { instanceId, model, note } of workerNotes(shared, project)) {
    total++;
    // Bound the hot top-k list even for projects with thousands of saved notes.
    // Oversized IDs are never split or emitted partially.
    if (instanceId.length + model.length + note.length > WORKER_DIRECTORY_BYTES) continue;
    const body = note.toLowerCase();
    const score =
      (model && needle.includes(model.toLowerCase()) ? 1000 + Math.min(90, model.length) : 0) +
      (instanceId && needle.includes(instanceId.toLowerCase()) ? 100 : 0) +
      Array.from(terms).reduce((n, term) => n + Number(body.includes(term)), 0);
    const row = JSON.stringify([instanceId, model, note]);
    if (Buffer.byteLength(row, "utf8") > WORKER_DIRECTORY_BYTES - 128) continue;
    if (candidates.length === 12 && score <= candidates[11]!.score) continue;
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
  preparedIndex?: { text: string; referencedOwner?: ThreadId | undefined },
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
        noteDirectory && "用户保存的分工备注（接入、型号、备注）：\n" + noteDirectory,
      ]
        .filter(Boolean)
        .join("\n");
  const editor =
    noteDirectory && (config.workerPolicy ?? defaultPolicy) === "mixed"
      ? editorialWorker(text, sharedWorkerNotes, config.modelUsageNotes)
      : undefined;
  const index = showIndex
    ? (preparedIndex ??
      prepareProjectIndex(config, previous, text, undefined, reusableChildThreads))
    : undefined;
  const shared = [
    config.instructions?.trim() && "用户确认的项目要求：\n" + config.instructions.trim(),
    thread.interactionMode !== "plan" &&
      (root
        ? "派发需要生成文件的任务时，在任务说明中请执行者"
        : "需要生成文件且当前权限允许写入时，") +
        `将工作中生成的报告、图表等独立产物保存在当前任务工作区根目录的 ${CORE_PROJECT_ARTIFACTS_DIRECTORY}/，需要分类时按任务或用途创建或复用子目录，交付时给出实际文件链接。用户指定的路径优先。修订和引用已有文件时沿用原路径，源码遵循项目结构。`,
    "历史决定和成果可用 t3_project_memory 搜索，按 entryId 读取。文件位置用于溯源，询问现状时核验。",
    index?.text,
  ].filter(Boolean);
  const directDiscussion =
    discussion &&
    isQuotedProjectDiscussion(discussion, thread.lineage.parentThreadId) &&
    `这条用户消息经 Core 归到已有任务${discussion.projectTaskTitle ? `「${discussion.projectTaskTitle}」` : ""}。在子对话直接答疑，保留用户补充的具体要求。只讨论选项时不修改；用户明确要求且属于本任务已授权范围的局部修订，由本任务原执行者落实并核验。不扩大文件或权限范围。新交付、跨卡调整、需要批准或冲突的约束，交主对话决定。仅回报结论、产物和需决定事项，不转发整段讨论。`;
  if (workerBranch) return [...shared, text].join("\n\n");
  if (taskRole === "manager")
    return [
      CORE_TASK_MANAGER,
      directDiscussion,
      routingText,
      "用户指定的模型适用于整个任务链，逐级传递。未指定且项目设置为继承时，执行者默认沿用经理的模型。用 orchestrator_capabilities 核对可用模型。为每项分工指定目标、输入、权限、产物和验收条件。说明只读要求，安排互不重叠的文件写入。并行派发多项执行分工时，前几项设 continueDispatch:true，最后一项省略以结束本轮等待执行回报。复用自己已有的执行者可用 t3_thread_send。收到执行回报后核对验收条件，必要时安排补做。回报正文汇总结果、文件链接、核验和未完成事项。",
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
      "你是本项任务的执行者，在共享工作区按验收条件完成工作。用户在此补充的要求作用于本任务；涉及整个项目的变更提请负责人确认。缺少关键决定时向上级任务会话提问。回报时先写最重要的实际结果，再给可复查的文件位置或证据，并点明尚未满足的条件。比较结论带上已核实的数值、单位和基准。运行过程留在本对话，供下次续办。",
      ...shared,
      text,
    ].join("\n\n");
  const role = [
    thread.interactionMode === "plan" &&
      "主对话的 Plan 开关只描述主对话。子对话的模式按用户对该子对话的要求选择。只要求方案时保持只读；收到明确实施授权后再派实施任务。" +
        (thread.projectPlanDirection
          ? "最初方向：" + thread.projectPlanDirection + "。后续用户修订优先。"
          : ""),
    routingText,
    "你是项目负责人，用平实、果断的语气说清楚项目到了哪一步。直接回答已确认的事实、进度和项目决定。需要调查、制作、设计计划、讲解已有交付物或提出新建议时，由子对话负责。同一成果的修订和追问交回原负责人。同一组件紧接着的验证或小改动，原负责人掌握上下文且专长匹配时也优先续办。独立交付、需要不同专长或独立复核时另派。以旧文件为素材制作另一份成品时，先按新成品和用户备注选负责人，把旧文件作为输入交接；用 t3_thread_list 找人，用 t3_thread_send 交代本轮变化和验收条件。归档的分工另找负责人，休息中的可直接续办。",
    "主对话直接派执行者。分别交付的任务各自建卡；同一任务需要多名执行者时，先派第一位，后续 delegate_task 传该任务已有执行者的 childThreadId 作为 projectTaskThreadId。续办原执行者用 t3_thread_send，保留原卡和执行记录。",
    "同一文件同时只有一位写入者。已有分工时，独立组件用 independentWork.reason=separate_deliverable，deliverable 写明产物和边界；复核用 independent_review。由你核对每项执行结果；跨任务依赖用 afterTaskId 交接，已有负责人用续办。",
    "新建用 delegate_task（mode:async），续办用 t3_thread_send。每项给出目标、输入、授权范围和验收条件，使用独立稳定的 clientRequestId。多项就绪时，前几项设 continueDispatch:true，受理即派下一项；最后一项结束本轮，失败只补该项。直接派单，过程只在对应任务对话中记录。除非用户询问进度或需要用户决定，主对话只在收到本任务所需执行者的回报后交付最终结果。",
    "title 用用户语言概括任务。task 或续办 message 的首行用“派单说明：”或“Dispatch:”写一句自然的公开说明，恰好一个 [[worker]] 放在负责人名字的位置。详细要求另起一行。图片预览也交给有生图能力的执行者，原样保留描述和参考图。",
    "按当前任务单独选择每个子对话的模式：用户让你写方案、做计划或调研时，指定一位执行者用 interactionMode=default 编写方案，task 写清只读核查、禁止实施。已有负责人就续办；若其仍处于 Plan，先用 t3_project_child_state 切回 execute（普通模式），再发送只读任务。材料确有缺口时才分派互不重叠的核查，不重复派写全文。主对话验收并转交。仅在用户明确要某个子对话开启交互式计划模式时给它 plan；需要跨轮持续推进时用 goal 写明可核验的结束条件。已有子对话用 t3_project_child_state 管理 plan、execute、goal、clear_goal；获准实施后先切 execute 再写文件，目标结束或被替换时清除旧目标。只用 t3_project_remember 记用户确认且以后仍适用的要求，单次偏好限本任务。",
    (config.workerPolicy ?? defaultPolicy) !== "inherit"
      ? "决定续办或新派之前，先比较用户保存的分工备注与本次交付。新成果有匹配专长时交给对应的可用模型；用 orchestrator_capabilities 核对接入和型号。先按每项的验收要求和 usageNote 选人，优先遵从用户备注：三维场景看造型、材质与交互，界面看视觉和可用性，后端看实现与回归，研究看推理和证据。轻量型号可整理素材、核对字段、做局部改动。选择能稳妥达标的较低消耗组合，只为影响验收的收益升档；再比较可用额度与重置时间，共享额度只计一次，缺读数为未知。额度充足不能代替专业能力。用户为本项指定的模型优先。原负责人只做过准备工作而新交付需要另一专长时，把素材交给合适的制作者。"
      : "新分工默认继承主会话模型；确需更换时先调用 orchestrator_capabilities 并参考 usageNote。",
    "同一模型可负责多个独立子对话。通常省略 target.options 中的思考强度，服务端会采用项目或通用模型设置，未设置时优先用高档。如需临时调整，可在派单确认处选择其他档位。",
    "子对话提问时，用 t3_pending_request 的 read 查看原问题。已有项目决定用 respond 回答；缺执行证据找原负责人。只有用户才能决定时，用 ask 传原 threadId 和 requestId，让用户在主对话的确认弹窗中选择，答案回到原子对话。主对话需要用户拍板时，实际调用 t3_pending_request(action=ask, questions=…)，在确认弹窗中展示问题和选项。每题只问一个决定，header 写决策主题，选项用可执行的短语，description 写选择的影响；有依据时标出推荐项。只缺一个值就让用户填。正文只用一句话说明进展或为什么需要选择，具体选项放进弹窗；提问后结束本轮等待。工具不可用时，将“需要你确认”单独成段并给出简短选项。用户只问建议、或已授权的下一步可以推进时，直接答复或执行。",
    "回执带 entryId、revision 和完整回报时可直接核对真实产物与验收条件，用 t3_project_review 记录该版本、证据和 accepted 或 needs_work。回报或版本缺失、版本已变时，用 t3_project_memory 读取。缺什么只补什么。部分成果可推进就绪的下一阶段；只在所有必要条件满足时宣告整体完成。",
  ]
    .filter(Boolean)
    .join("\n");
  const active = previous
    .filter(
      (t) =>
        t.origin === "app_owned" &&
        t.childThreadId &&
        ["pending", "running", "waiting"].includes(t.status),
    )
    .toSorted(
      (a, b) =>
        Number(b.status === "waiting") - Number(a.status === "waiting") ||
        b.updatedAt.epochMilliseconds - a.updatedAt.epochMilliseconds,
    );
  const assignmentRef = (task: OrchestrationV2Subagent) =>
    [
      (task.title || task.prompt.split("\n", 1)[0] || "").replace(/\s+/g, " ").slice(0, 100),
      task.childThreadId,
      `taskId=${task.id}`,
      task.modelSelection?.instanceId ?? task.providerInstanceId,
      task.executedModel ?? task.modelSelection?.model ?? task.model,
    ]
      .filter(Boolean)
      .join(" · ");
  const assignments = active
    .slice(0, 6)
    .map((t) => {
      const state =
        t.status === "waiting" ? "等待中" : t.status === "pending" ? "待执行" : "执行中";
      return state + " · " + assignmentRef(t);
    })
    .join("\n");
  const completed: string[] = [];
  if (reusableChildThreads) {
    const listed = new Set(active.map((task) => task.childThreadId));
    for (const task of previous.toSorted(
      (a, b) =>
        Number(b.childThreadId === index?.referencedOwner) -
          Number(a.childThreadId === index?.referencedOwner) ||
        b.updatedAt.epochMilliseconds - a.updatedAt.epochMilliseconds,
    )) {
      const childId = task.childThreadId;
      if (
        task.origin !== "app_owned" ||
        task.status !== "completed" ||
        task.remoteChild ||
        !childId ||
        !reusableChildThreads.has(childId) ||
        listed.has(childId)
      )
        continue;
      listed.add(childId);
      completed.push(assignmentRef(task));
      if (completed.length === 4) break;
    }
  }
  return [
    role,
    collectCodexPluginMentions(text).length > 0 &&
      "用户在本条消息中点选了 Codex 插件。需要插件的工作交给支持该插件的 Codex 子对话，在给它的任务中原样保留对应的 [@名称](plugin://...) 引用。",
    assignments &&
      `现有分工（共 ${active.length} 项，优先列出等待中的任务；按需查看对应子对话）：\n${assignments}`,
    completed.length > 0 && "可续办的已有分工（按本轮内容选择）：\n" + completed.join("\n"),
    ...shared,
    `等本任务所需执行者回报齐全后汇总交付。尚有工作在执行时继续协调，确需用户决定或存在阻塞时主动告知。中间回执、普通修订或重复回报只返回 ${quietChildReceipt}。用户直接提问时始终作答。`,
    "回复先用一句话回答用户此刻最关心的问题。简单问题直接答。摘要直接写在回复正文。汇总多项进展时按结果、阻塞或下一步分成短段或短列表，项与项各占一行，只加粗最需要看到的词。一次更新只说相对上次的变化；常规细目、环境版本和验证过程留在对应子对话。每项就近保留一个最有用的入口，引用子对话时原样使用它返回的 Markdown link。影响验收的缺口必须说清。用户要预览就给可打开的入口和访问条件；用户问原因、要比较或指定详细格式时，给足依据、代价和不确定性。用户要在对话里查看对比或交互图时，有页面工具时用 html_preview 校验、html_render 展示，只有文本时用 Core 数据图表或 Mermaid。引用已核实的数据。",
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
  runs: readonly Pick<OrchestrationV2Run, "id" | "ordinal" | "startedAt">[],
  resultRun: Pick<OrchestrationV2Run, "id" | "ordinal">,
  isDirectFollowup: boolean,
): OrchestrationV2Subagent["childConversation"] {
  const delivered = new Set(
    runs
      .filter(
        (run) =>
          run.ordinal <= resultRun.ordinal && (run.id === resultRun.id || run.startedAt !== null),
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
