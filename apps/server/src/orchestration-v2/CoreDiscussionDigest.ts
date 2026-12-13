import type { CoreTaskDiscussion } from "@t3tools/contracts";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";

type Context = { source: string | null; stage: string | null };

function clean(text: string) {
  return assistantCitationsToPlainText(text)
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/gu, "$1")
    .replaceAll("~~", "")
    .replace(/^(?:#+|>|[-*])\s+|\*\*|`/gmu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function line(text: string, limit: number) {
  const value = clean(text);
  return value.length > limit ? value.slice(0, limit - 1).trimEnd() + "…" : value;
}

function takeaway(text: string) {
  const first = clean(text.split(/\n\s*\n/u, 1)[0] ?? "")
    .replace(/^(?:好的?|明白了?|可以|当然|收到|没问题|sure|okay)[，。,!！\s]+/iu, "")
    .replace(/[，,。]?(?:您|你)(?:直接)?发下一段.*$/u, "");
  return line(first.split(/(?<=[。！？])|(?<=[.!?])\s+/u, 1)[0] ?? "", 135);
}

function section(text: string) {
  const heading = text.match(
    /(?:^|\n)\s*>?\s*#{1,5}\s+(?:§\s*)?(\d+(?:\.\d+)+)[ \t]+([^\n]{1,66})(?:\n|$)/u,
  );
  if (heading) return { number: heading[1]!, title: line(heading[1] + " " + heading[2], 65) };
  const quoted = text.match(
    /(?:第[一二三四五六七八九十]+小节\s*\**[「“]|^§\s*)(\d+(?:\.\d+)+)[ \t]+([^」”\n]{1,52})/u,
  );
  const reference = text.match(/(?:^|\n)\s*`(\d+(?:\.\d+)+)`\s+([^。\n:：]{2,36})[:：]/u);
  if (!quoted && reference)
    return { number: reference[1]!, title: line(reference[1] + " " + reference[2], 56) };
  return quoted ? { number: quoted[1]!, title: line(quoted[1] + " " + quoted[2], 65) } : undefined;
}

const direction =
  /(?:不要|不用|不必|没必要|仅限|只[做写读需能用]|必须|保留|不[提改写]|改[成为]|按.{0,10}顺序|约?\d+\s*(?:字|页|行|项)|\b(?:only|avoid|keep|must|instead|without|limit)\b)/iu;
const decision =
  /(?:后续|以后|后面|固定|选择|采用|最终|确定|未修改|未改动|已更新|保留|需确认|改为|decided|confirmed|going forward|agreed)/iu;
const filler = /^(?:好的?|没问题|收到|明白|谢谢|继续|ok|yes|thanks)[！!。，,\s]*$/iu;

function digest(
  rows: CoreTaskDiscussion[],
  heading: ReturnType<typeof section>,
  stage: string | null,
) {
  const topic = heading?.title ?? stage ?? "";
  let outcome = "";
  let constraint = "";
  let decisionPoint = "";
  let lengthLimit = "";
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    const question = clean(row.question);
    if (question.length <= 95 && !question.startsWith("[User attached")) {
      const length = question.match(/\d+\s*(?:字|页|行|项)(?:左右|以内)?/u)?.[0];
      if (length && !lengthLimit) lengthLimit = length;
      if (!constraint && direction.test(question)) {
        const point = question
          .split(/[，,。]/u)
          .filter((part) => direction.test(part))
          .join("，");
        constraint = point || question;
      }
    }
    const reply = takeaway(row.reply);
    if (
      !reply ||
      filler.test(reply) ||
      section(row.reply.split("\n", 1)[0] ?? "") ||
      reply === topic
    )
      continue;
    if (!decisionPoint && decision.test(reply)) decisionPoint = reply;
    if (
      !outcome &&
      !/^(?:整体|这段|这一版).{0,28}(?:很扎实|很顺|很清楚|非常|很不错|很准)/u.test(reply)
    )
      outcome = reply;
  }
  if (!outcome) outcome = decisionPoint;
  if (decisionPoint === outcome && /(?:后面|后续|以后)/u.test(outcome)) {
    const related = rows
      .toReversed()
      .map((row) => takeaway(row.reply))
      .find(
        (value) =>
          value !== outcome &&
          decision.test(value) &&
          /(?:以后|后续|后面|保持|原文|原句|不修改)/u.test(value),
      );
    if (related) constraint = related;
  }
  if (!outcome && heading) {
    const body = rows
      .at(-1)
      ?.reply.split(/\n+/u)
      .slice(1)
      .find((s) => s.trim().length > 6);
    if (body) outcome = takeaway(body);
  }
  const points = [];
  if (lengthLimit && !constraint.includes(lengthLimit) && !outcome.includes(lengthLimit))
    points.push(lengthLimit);
  if (constraint && !outcome.includes(constraint)) points.push(constraint);
  else if (decisionPoint && decisionPoint !== outcome) points.push(decisionPoint);
  return { rounds: rows.length, topic, outcome, constraint: points.join(" · ") };
}

// Compact before the SQL window is numbered. A review addresses one immutable assignment, never a combined revision.
export function discussionMilestones(
  entries: ReadonlyMap<string, CoreTaskDiscussion>,
  context: ReadonlyMap<string, Context>,
) {
  const visible = new Map<string, CoreTaskDiscussion>();
  const ancestry = new Map<string, string>();
  const current = new Map<
    string,
    {
      stage: string | null;
      source: string;
      rows: CoreTaskDiscussion[];
      heading?: ReturnType<typeof section>;
    }
  >();
  const finish = (key: string) => {
    const batch = current.get(key);
    if (!batch) return;
    const last = batch.rows.at(-1)!;
    visible.set(last.memberId, { ...last, digest: digest(batch.rows, batch.heading, batch.stage) });
    current.delete(key);
  };
  for (const item of entries.values()) {
    const ref = context.get(item.memberId);
    const source = ref?.source ? (ancestry.get(ref.source) ?? ref.source) : "";
    ancestry.set(item.memberId, source);
    const key = JSON.stringify([item.environmentId, item.threadId]);
    if (item.review || item.status !== "completed") {
      finish(key);
      visible.set(item.memberId, item);
      continue;
    }
    const stage = ref?.stage ?? null;
    const prev = current.get(key);
    const heading = section(item.reply);
    if (
      !prev ||
      prev.stage !== stage ||
      prev.source !== source ||
      (heading && prev.heading && heading.number !== prev.heading.number)
    ) {
      finish(key);
      current.set(key, { source, stage, rows: [item], heading });
    } else {
      if (heading) prev.heading = heading;
      prev.rows.push(item);
    }
  }
  for (const key of current.keys()) finish(key);
  return visible;
}
