import * as DateTime from "effect/DateTime";
import { sha256 } from "@noble/hashes/sha2";
import type {
  CoreFileReview,
  CoreMemoryFilter,
  CoreMemoryBody,
  CoreMemorySearch,
  CoreMemorySummary,
  OrchestrationV2Subagent,
  ProjectCoordinator,
  ThreadId,
} from "@t3tools/contracts";

export interface MemoryEntry {
  id: string;
  decisionKey?: string;
  nextDecisionCheck?: number;
  decision?: NonNullable<CoreMemoryBody["decision"]>;
  sourceMessageId?: NonNullable<CoreMemoryBody["sourceMessageId"]>;
  manual?: boolean;
  title: string;
  source: ThreadId;
  projectTaskThreadId?: ThreadId;
  workerTitle?: string;
  date: string;
  text: string;
  files: string[];
  fileReview?: CoreFileReview;
  currentRevision?: string;
  review?: NonNullable<ProjectCoordinator["reportReviews"]>[string];
}

function digest(value: string) {
  return Array.from(sha256(new TextEncoder().encode(value)).subarray(0, 10), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function entryId(kind: "r" | "d", sourceId: string) {
  return kind + "/" + digest(sourceId);
}

export function projectReportId(taskId: string) {
  return entryId("r", taskId);
}

export function projectDeliveryRevision(
  id: string,
  source: ThreadId | null,
  text: string | null | undefined,
) {
  return source && text ? reportRevision({ id: projectReportId(id), source, text }) : null;
}

export function projectReviewStageKey(
  owner: string,
  stage: string | undefined | null,
  card?: string,
) {
  return JSON.stringify([card ?? "", owner, stage ?? ""]);
}

export function isDirectProjectDiscussion(
  assignment: Pick<OrchestrationV2Subagent, "createdBy" | "followupToAssignmentId" | "quote">,
) {
  return (
    assignment.createdBy === "user" &&
    (assignment.followupToAssignmentId !== undefined || assignment.quote !== undefined)
  );
}

export function memoryEntryVersion(entry: MemoryEntry) {
  return digest(
    JSON.stringify([
      entry.title,
      entry.source,
      entry.date,
      entry.text,
      entry.review,
      entry.projectTaskThreadId,
    ]),
  );
}

/** Stable when delivery bookkeeping changes; a new report invalidates the previous verdict. */
export function reportRevision(entry: Pick<MemoryEntry, "id" | "source" | "text">) {
  return digest(JSON.stringify([entry.id, entry.source, entry.text]));
}

function memoryStatus(entry: MemoryEntry): CoreMemorySummary["status"] {
  if (entry.fileReview?.changes.length) return "pending";
  return entry.decisionKey !== undefined ? "decision" : (entry.review?.outcome ?? "pending");
}

export const CORE_MEMORY_PAGE_SIZE = 12;
export function searchProjectMemoryPage(
  entries: MemoryEntry[],
  query: string,
  filter: CoreMemoryFilter,
  offset: number,
  decisionFilter?: CoreMemorySearch["decisionFilter"],
) {
  const filtered =
    filter === "all"
      ? entries
      : entries.filter((entry) =>
          filter === "reports"
            ? memoryStatus(entry) !== "decision"
            : memoryStatus(entry) === filter,
        );
  const found = searchProjectMemory(filtered, query);
  const attention = (entry: MemoryEntry) =>
    entry.decision?.state === "conflict" ||
    entry.decision?.state === "expired" ||
    entry.decision?.reviewDue === true;
  const paused = (entry: MemoryEntry) => entry.decision?.state === "paused";
  const matches =
    filter === "decision" && decisionFilter
      ? found.filter(decisionFilter === "attention" ? attention : paused)
      : found;
  const lastPage = Math.floor(Math.max(0, matches.length - 1) / CORE_MEMORY_PAGE_SIZE);
  const start =
    Math.min(Math.floor(offset / CORE_MEMORY_PAGE_SIZE), lastPage) * CORE_MEMORY_PAGE_SIZE;
  const next = start + CORE_MEMORY_PAGE_SIZE;
  const nextDecisionCheck =
    filter === "decision"
      ? filtered.reduce(
          (time, entry) => Math.min(time, entry.nextDecisionCheck ?? Infinity),
          Infinity,
        )
      : Infinity;
  return {
    ...(Number.isFinite(nextDecisionCheck) ? { nextDecisionCheck } : {}),
    ...(filter === "decision"
      ? {
          decisionCounts: {
            attention: found.filter(attention).length,
            paused: found.filter(paused).length,
            all: found.length,
          },
        }
      : {}),
    entries: matches.slice(start, next).map((entry) => ({
      ...(entry.decision ? { decision: decisionSummary(entry.decision) } : {}),
      id: entry.id,
      title: entry.title,
      date: entry.date,
      source: entry.source,
      status: memoryStatus(entry),
      ...(entry.fileReview ? { fileReview: entry.fileReview } : {}),
    })),
    total: matches.length,
    offset: start,
    nextOffset: next < matches.length ? next : null,
  };
}

function memoryLabel(entry: MemoryEntry) {
  if (entry.id.startsWith("d/")) return "决定";
  if (entry.fileReview?.changes.length) return "成果 · 文件变动，需重新验收";
  if (entry.review?.fileRevision && !entry.fileReview) return "成果 · 请查验当前文件版本";
  if (entry.review?.outcome === "accepted") return "成果 · 已验收";
  if (entry.review?.outcome === "needs_work") return "成果 · 待补充";
  return "成果 · 待验收";
}

function oneLine(value: string, length: number) {
  return value.replace(/\s+/gu, " ").trim().slice(0, length);
}

// Preserve the location as reported. Opening a file still goes through the worker's workspace tools.
export function reportedFiles(text: string): string[] {
  const files = new Set<string>();
  const candidates = text
    .replace(/^`{3,}[^\n]*\n[\s\S]*?^`{3,}[^\n]*/gmu, "")
    .matchAll(/\[[^\]\n]*\]\((?:<([^>\n]+)>|([^\n)]+))\)|`([^`\n]+)`/gu);
  for (const match of candidates) {
    const value = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (match[3] && /^(?:cat|less|open|python3?|node|cd|ls|rm|cp|git|sh|bash)\s/iu.test(value))
      continue;
    if (!value || value.length > 1024 || /^(?!file:|[a-z]:[\\/])[a-z][a-z\d+.-]*:/iu.test(value))
      continue;
    if (!/\.[\w-]{1,12}(?:[#:]L?\d+(?:-L?\d+)?)?$/iu.test(value)) continue;
    let path = value;
    try {
      path = decodeURI(value);
    } catch {
      /* Preserve literal percent signs. */
    }
    files.add(path);
  }
  return [...files];
}

export function isProjectReport(
  task: OrchestrationV2Subagent,
  rootThreadId: ProjectCoordinator["rootThreadId"],
  submissions?: ProjectCoordinator["taskSubmissions"],
): task is OrchestrationV2Subagent & { childThreadId: ThreadId; result: string } {
  return (
    task.threadId === rootThreadId &&
    task.origin === "app_owned" &&
    task.status === "completed" &&
    Boolean(task.childThreadId && task.result?.trim()) &&
    (!isDirectProjectDiscussion(task) ||
      (!!task.projectTaskThreadId &&
        !!submissions?.[projectReportId(task.id)] &&
        submissions[projectReportId(task.id)] ===
          projectDeliveryRevision(task.id, task.childThreadId, task.result)))
  );
}

function decisionSummary({
  state,
  reviewDue,
  expiresAt,
  reviewedAt,
}: NonNullable<MemoryEntry["decision"]>) {
  return {
    state,
    ...(reviewDue ? { reviewDue } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(reviewedAt !== undefined ? { reviewedAt } : {}),
  };
}

export function projectDecisionId(key: string) {
  return entryId("d", key);
}

// Only compare single explicit settings, or positive/negative rules with the same subject.
function comparison(text: string) {
  const rule = text
    .normalize("NFKC")
    .trim()
    .replace(/[。.!！]+$/u, "")
    .replace(/[ \t]+/gu, " ")
    .toLowerCase();
  if (!rule || /[\n\r。;；，,!?！？]|:\/\//u.test(rule)) return;
  const policy =
    /^(.{0,32}?)(禁止|不允许|不要|无需|不需要|不可以|请勿|允许|可以|必须|需要)(.{2,64})$/u.exec(
      rule,
    );
  if (policy)
    return {
      topic: "policy/" + policy[1]!.trim() + "/" + policy[3]!.trim(),
      value: /^(?:允许|可以|必须|需要)$/u.test(policy[2]!) ? "yes" : "no",
    };
  const parts =
    /^([^=:]{2,48}?)\s*(?:[:=]|(?:一律|统一|默认|都)?(?:采用|使用|选择|改用|选用|设为|定为|设置为))\s*([^=:\n]{1,60})$/u.exec(
      rule,
    );
  if (!parts) return;
  const topic = parts[1]!.trim();
  if (topic.length < 2 || /^(?:备注|说明|注意|任务|建议|要求|note|notes)$/u.test(topic)) return;
  return { topic: "setting/" + topic, value: parts[2]!.trim() };
}

function decisionEntries(config: ProjectCoordinator, now: number, includeInactive: boolean) {
  const entries: MemoryEntry[] = [];
  const groups = new Map<string, { entry: MemoryEntry; value: string }[]>();
  for (const [key, decision] of Object.entries(config.decisions ?? {})) {
    if (!decision) continue;
    const id = projectDecisionId(key);
    const review = config.decisionReviews?.[id];
    const date = key.match(/^\d{4}-\d\d-\d\dT[\d:.]+Z/u)?.[0] ?? "";
    const reviewedAt = review?.reviewedAt;
    const expiresAt = review?.expiresAt;
    const state = review?.paused
      ? "paused"
      : expiresAt != null && expiresAt <= now
        ? "expired"
        : "active";
    const nextCheck = expiresAt ?? (reviewedAt ?? Date.parse(date)) + 90 * 86400000;
    const reviewDue = state === "active" && expiresAt == null && nextCheck <= now;
    const entry: MemoryEntry = {
      id,
      decisionKey: key,
      ...(includeInactive && state === "active" && nextCheck > now
        ? { nextDecisionCheck: nextCheck }
        : {}),
      title: oneLine(decision.text, 62),
      date,
      source: decision.sourceThreadId,
      text: decision.text,
      files: reportedFiles(decision.text),
      ...(decision.sourceMessageId ? { sourceMessageId: decision.sourceMessageId } : {}),
      ...(decision.manual ? { manual: true } : {}),
      decision: {
        state,
        ...(reviewDue ? { reviewDue } : {}),
        ...(expiresAt != null ? { expiresAt } : {}),
        ...(reviewedAt !== undefined ? { reviewedAt } : {}),
      },
    };
    entries.push(entry);
    if (state !== "active") continue;
    const compared = comparison(entry.text);
    if (!compared) continue;
    const group = groups.get(compared.topic) ?? [];
    group.push({ entry, value: compared.value });
    groups.set(compared.topic, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2 || group.every((item) => item.value === group[0]!.value)) continue;
    const conflictRevision = digest(
      JSON.stringify(group.map(({ entry }) => reportRevision(entry)).sort()),
    );
    if (
      group.every(({ entry }) => config.decisionReviews?.[entry.id]?.coexist === conflictRevision)
    )
      continue;
    for (const { entry } of group)
      entry.decision = {
        ...entry.decision,
        state: "conflict",
        reviewDue: false,
        conflictRevision,
      };
  }
  return includeInactive ? entries : entries.filter((entry) => entry.decision?.state === "active");
}

export function projectDecisionDetails(entry: MemoryEntry, entries: readonly MemoryEntry[]) {
  const decision = entry.decision;
  if (!decision?.conflictRevision) return decision;
  const conflicts = entries
    .filter(
      (peer) =>
        peer.id !== entry.id && peer.decision?.conflictRevision === decision.conflictRevision,
    )
    .map(({ id, text, date }) => ({ id, text, date }));
  return { ...decision, conflicts };
}

export function projectMemoryEntries(
  config: ProjectCoordinator,
  tasks: ReadonlyArray<OrchestrationV2Subagent>,
  options: { now?: number; includeInactiveDecisions?: boolean } = {},
): MemoryEntry[] {
  const entries = decisionEntries(
    config,
    options.now ?? DateTime.toEpochMillis(DateTime.nowUnsafe()),
    options.includeInactiveDecisions === true,
  );
  for (const task of tasks) {
    if (!isProjectReport(task, config.rootThreadId, config.taskSubmissions)) continue;
    const entry: MemoryEntry = {
      id: projectReportId(task.id),
      title: oneLine(task.projectTaskTitle || task.title || task.result, 65),
      date: DateTime.formatIso(task.updatedAt),
      source: task.childThreadId,
      ...(task.projectTaskThreadId ? { projectTaskThreadId: task.projectTaskThreadId } : {}),
      ...(task.projectTaskTitle && task.title ? { workerTitle: task.title } : {}),
      text: task.result,
      files: reportedFiles(task.result),
    };
    const review = config.reportReviews?.[entry.id];
    if (review && review.revision === reportRevision(entry)) entry.review = review;
    entries.push(entry);
  }
  return entries.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export function projectSearchTerms(needle: string) {
  const terms = new Set<string>();
  for (const match of needle.matchAll(/[\p{Script=Han}]+|[\p{L}\d_.-]+/gu)) {
    const token = match[0];
    if (/^\p{Script=Han}/u.test(token) && token.length > 1) {
      for (let i = 0; i + 1 < token.length; i++) terms.add(token.slice(i, i + 2));
    } else terms.add(token);
  }
  return terms;
}

export function searchProjectMemory(entries: MemoryEntry[], query: string) {
  const needle = query.toLowerCase().trim();
  if (!needle) return entries;
  const terms = projectSearchTerms(needle);
  return entries
    .map((entry) => {
      const title = [entry.title, entry.workerTitle, ...entry.files]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      const body = (entry.text + " " + (entry.review?.note ?? "")).toLowerCase();
      let score = title.includes(needle) ? 100 : body.includes(needle) ? 50 : 0;
      for (const term of terms) score += title.includes(term) ? 4 : body.includes(term) ? 1 : 0;
      return { entry, score };
    })
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((match) => match.entry);
}

export function indexLine(entry: MemoryEntry) {
  const names = entry.files.slice(0, 2).map((path) => oneLine(path.split("/").at(-1) ?? path, 55));
  return [entry.id, memoryLabel(entry), entry.date.slice(0, 10), entry.title, ...names]
    .filter(Boolean)
    .join(" · ");
}

export interface ProjectMemoryQuery {
  query?: string;
  entryId?: string;
  offset?: number;
}
export function readProjectMemory(entries: MemoryEntry[], input: ProjectMemoryQuery) {
  const offset = Math.max(0, Math.trunc(input.offset ?? 0));
  if (input.entryId) {
    const entry = entries.find((entry) => entry.id === input.entryId);
    if (!entry) return undefined;
    const text = [
      indexLine(entry),
      ...(entry.id.startsWith("r/")
        ? ["revision " + (entry.currentRevision ?? reportRevision(entry))]
        : []),
      ...(entry.projectTaskThreadId ? ["projectTaskThreadId " + entry.projectTaskThreadId] : []),
      ...(entry.fileReview?.changes.map(
        (file) =>
          (file.state === "changed"
            ? "内容已变更 "
            : file.state === "missing"
              ? "文件已缺失 "
              : "文件无法核对 ") + file.path,
      ) ?? []),
      ...(entry.review
        ? [(entry.fileReview?.changes.length ? "上次验收说明 " : "验收说明 ") + entry.review.note]
        : []),
      "来源对话 " + entry.source,
      ...entry.files.slice(0, 8),
      entry.text,
    ].join("\n");
    return {
      text: text.slice(offset, offset + 3200),
      nextOffset: offset + 3200 < text.length ? offset + 3200 : null,
    };
  }
  const matches = searchProjectMemory(entries, input.query ?? "");
  return {
    text:
      matches
        .slice(offset, offset + 8)
        .map(indexLine)
        .join("\n") || "没有匹配的项目条目。",
    nextOffset: offset + 8 < matches.length ? offset + 8 : null,
  };
}
