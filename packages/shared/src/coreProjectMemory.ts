import * as DateTime from "effect/DateTime";
import { sha256 } from "@noble/hashes/sha2";
import type {
  CoreMemoryFilter,
  CoreMemorySummary,
  OrchestrationV2Subagent,
  ProjectCoordinator,
  ThreadId,
} from "@t3tools/contracts";

export interface MemoryEntry {
  id: string;
  decisionKey?: string;
  title: string;
  source: ThreadId;
  projectTaskThreadId?: ThreadId;
  workerTitle?: string;
  date: string;
  text: string;
  files: string[];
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
  return entry.decisionKey !== undefined ? "decision" : (entry.review?.outcome ?? "pending");
}

export const CORE_MEMORY_PAGE_SIZE = 12;
export function searchProjectMemoryPage(
  entries: MemoryEntry[],
  query: string,
  filter: CoreMemoryFilter,
  offset: number,
) {
  const filtered =
    filter === "all"
      ? entries
      : entries.filter((entry) =>
          filter === "reports"
            ? memoryStatus(entry) !== "decision"
            : memoryStatus(entry) === filter,
        );
  const matches = searchProjectMemory(filtered, query);
  const lastPage = Math.floor(Math.max(0, matches.length - 1) / CORE_MEMORY_PAGE_SIZE);
  const start =
    Math.min(Math.floor(offset / CORE_MEMORY_PAGE_SIZE), lastPage) * CORE_MEMORY_PAGE_SIZE;
  const next = start + CORE_MEMORY_PAGE_SIZE;
  return {
    entries: matches.slice(start, next).map((entry) => ({
      id: entry.id,
      title: entry.title,
      date: entry.date,
      source: entry.source,
      status: memoryStatus(entry),
    })),
    total: matches.length,
    offset: start,
    nextOffset: next < matches.length ? next : null,
  };
}

function memoryLabel(entry: MemoryEntry) {
  if (entry.id.startsWith("d/")) return "决定";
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
): task is OrchestrationV2Subagent & { childThreadId: ThreadId; result: string } {
  return (
    task.threadId === rootThreadId &&
    task.origin === "app_owned" &&
    task.status === "completed" &&
    !isDirectProjectDiscussion(task) &&
    Boolean(task.childThreadId && task.result?.trim())
  );
}

export function projectMemoryEntries(
  config: ProjectCoordinator,
  tasks: ReadonlyArray<OrchestrationV2Subagent>,
): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  for (const [key, decision] of Object.entries(config.decisions ?? {})) {
    if (!decision) continue;
    entries.push({
      id: entryId("d", key),
      decisionKey: key,
      title: oneLine(decision.text, 62),
      date: key.match(/^\d{4}-\d\d-\d\dT[\d:.]+Z/u)?.[0] ?? "",
      source: decision.sourceThreadId,
      text: decision.text,
      files: reportedFiles(decision.text),
    });
  }
  for (const task of tasks) {
    if (!isProjectReport(task, config.rootThreadId)) continue;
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

export function searchProjectMemory(entries: MemoryEntry[], query: string) {
  const needle = query.toLowerCase().trim();
  if (!needle) return entries;
  const terms = new Set<string>();
  for (const match of needle.matchAll(/[\p{Script=Han}]+|[\p{L}\d_.-]+/gu)) {
    const token = match[0];
    if (/^\p{Script=Han}/u.test(token) && token.length > 1) {
      for (let i = 0; i + 1 < token.length; i++) terms.add(token.slice(i, i + 2));
    } else terms.add(token);
  }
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
      ...(entry.id.startsWith("r/") ? ["revision " + reportRevision(entry)] : []),
      ...(entry.projectTaskThreadId ? ["projectTaskThreadId " + entry.projectTaskThreadId] : []),
      ...(entry.review ? ["验收说明 " + entry.review.note] : []),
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
