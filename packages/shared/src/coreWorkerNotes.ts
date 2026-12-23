import { isProviderAvailable, type ServerProvider } from "@t3tools/contracts";
import {
  coreAssignmentTopics,
  coreNoteSpecialties,
  coreRoutingRequest,
  coreRoutingText,
} from "./coreModelGuidance.ts";

export function providerConstraints(
  provider: ServerProvider | undefined,
  supportsOrchestrationV2: boolean,
): ReadonlyArray<string> {
  const constraints: Array<string> = [];
  if (!supportsOrchestrationV2) {
    constraints.push("No V2 provider adapter is registered.");
  }
  if (provider === undefined) return constraints;
  if (!isProviderAvailable(provider)) {
    constraints.push(provider.unavailableReason ?? "Provider driver is unavailable.");
  }
  if (!provider.enabled) {
    constraints.push("Provider instance is disabled.");
    // Disabled snapshots contain placeholders for installation, health, and auth.
    return constraints;
  }
  if (!provider.installed) constraints.push("Provider executable is not installed.");
  if (provider.status === "error" || provider.status === "disabled") {
    constraints.push(provider.message ?? `Provider status is ${provider.status}.`);
  }
  if (provider.auth.status === "unauthenticated") {
    constraints.push("Provider is not authenticated.");
  }
  return constraints;
}

// Budget the serialized directory in UTF-8 bytes, not characters or estimated tokens.
// Rows are atomic: a truncated routing preference can reverse the user's constraint.
export const WORKER_DIRECTORY_BYTES = 1536;
const encoder = new TextEncoder();

function outsideQuotedInstructions(text: string) {
  return text.replace(/“[^”\n]*”|「[^」\n]*」|"[^"\n]*"/gu, (quote) => {
    const id = quote.slice(1, -1);
    return /^[a-z][a-z0-9._/-]*$/iu.test(id) ? id : " ";
  });
}

function namedWorkers(sample: string) {
  const names = new Map<string, "prefer" | "avoid">();
  const text = outsideQuotedInstructions(sample.toLowerCase());
  for (const [, negative, englishNegative, name] of text.matchAll(
    /(?:(不要|别|请勿|不|禁止|禁)?(?:交给|交由|派给|指定|让|使用|(?<!调)用)|\b(?:(do not |don't |never )(?:use|ask)|assign (?:this |it )?to|delegate to|use (?:the )?model|ask)\s+|(?<![\w.+-])@)\s*[`@]?([a-z][a-z0-9]*(?:[._/-][a-z0-9]+)*(?: \d+(?:\.\d+)* [a-z]+)?)(?![a-z0-9_-])/gu,
  )) {
    if (name && name.length >= 3)
      names.set(name.replaceAll(" ", "-"), negative || englishNegative ? "avoid" : "prefer");
  }
  return names;
}

export function rankCoreWorkerNotes<T extends { instanceId: string; model: string; note: string }>(
  notes: Iterable<T>,
  request: string,
  canSearch = false,
  byteSize: (text: string) => number = (text) => encoder.encode(text).byteLength,
) {
  const { sample, positive, prose, topics, actionPattern } = coreRoutingRequest(request);
  const needle = outsideQuotedInstructions(positive);
  const names = namedWorkers(sample);
  const terms = new Set<string>();
  for (const [word] of coreRoutingText(prose).matchAll(
    /[\p{Script=Han}]+|(?:(?!\p{Script=Han})[\p{L}\d_.-])+/gu,
  )) {
    if (terms.size >= 48) break;
    if (/^\p{Script=Han}/u.test(word)) {
      for (let i = 0; i + 1 < word.length && terms.size < 48; i++) terms.add(word.slice(i, i + 2));
    } else if (word.length > 1) terms.add(word);
  }
  const candidates: {
    item: T;
    score: number;
    row: string;
    reason: "model" | "provider" | "action" | "topic" | "keyword" | null;
  }[] = [];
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
    const word = new RegExp("(?<![a-z0-9])" + term.replaceAll(".", "\\.") + "(?![a-z0-9])");
    return (text: string) => word.test(text);
  });
  for (const item of notes) {
    const { instanceId, model, note } = item;
    total++;
    // Bound the hot top-k list even for projects with thousands of saved notes.
    // Oversized IDs are never split or emitted partially.
    if (instanceId.length + model.length + note.length > WORKER_DIRECTORY_BYTES) continue;
    const body = coreRoutingText(coreNoteSpecialties(note).toLowerCase());
    const matched = topics.length
      ? coreAssignmentTopics(body).filter((group) => topics.includes(group)).length
      : 0;
    const exact = keywords.reduce((n, matches) => n + Number(matches(body)), 0);
    const slug = model.toLowerCase();
    const direct = names.get(slug);
    const alias =
      names.size && !direct ? slug.split(/[./_-]/u).find((part) => names.has(part)) : undefined;
    const choice = direct ?? (alias && names.get(alias));
    const byModel = direct === "prefer" || mentions(model);
    const byProvider = mentions(instanceId);
    const byAction = actionPattern?.test(body);
    const modelScore = byModel ? 1000 + Math.min(90, model.length) : choice === "prefer" ? 350 : 0;
    const score =
      (choice === "avoid" ? -2000 : modelScore) +
      (byProvider ? 200 : 0) +
      (byAction ? 20 : 0) +
      4 * matched +
      2 * exact +
      (matched || exact ? 3 : 1);
    const row = JSON.stringify([instanceId, model, note]);
    if (byteSize(row) > WORKER_DIRECTORY_BYTES - 128) continue;
    if (candidates.length === 12 && score < candidates[11]!.score) continue;
    const i = candidates.findIndex((old) => old.score < score);
    const reason =
      choice === "avoid"
        ? null
        : byModel || choice === "prefer"
          ? "model"
          : byProvider
            ? "provider"
            : byAction
              ? "action"
              : matched
                ? "topic"
                : exact
                  ? "keyword"
                  : null;
    candidates.splice(i < 0 ? candidates.length : i, 0, { item, score, row, reason });
    if (candidates.length > 12) candidates.pop();
  }
  const more = canSearch
    ? "更多分工备注用 orchestrator_capabilities 按专长或型号搜索。"
    : "只列部分分工备注；未列出不表示不适用。";
  const limit = WORKER_DIRECTORY_BYTES - byteSize(more) - 1;
  const rows: typeof candidates = [];
  let bytes = 0;
  for (const entry of candidates) {
    const size = byteSize(entry.row) + Number(rows.length > 0);
    if (bytes + size > limit) continue;
    rows.push(entry);
    bytes += size;
    if (rows.length === 8) break;
  }
  return { rows, more: total > rows.length ? more : "" };
}
