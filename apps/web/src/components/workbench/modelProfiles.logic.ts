import type { CoreModelSample, CoreProfilesView, CoreSkillArea } from "@t3tools/contracts";

const midpoint = (values: number[]) => {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return (
    (values[Math.floor((values.length - 1) / 2)]! + values[Math.floor(values.length / 2)]!) / 2
  );
};
const modelKey = (m: Pick<CoreModelSample, "instanceId" | "model">) =>
  JSON.stringify([m.instanceId, m.model]);
export function modelRecords(view: CoreProfilesView, area: CoreSkillArea | "all") {
  const byModel = new Map<string, CoreModelSample[]>();
  for (const s of view.samples) {
    if (area !== "all" && area !== s.area) continue;
    const key = modelKey(s);
    const records = byModel.get(key) ?? [];
    records.push(s);
    byModel.set(key, records);
  }
  return view.models
    .map((model) => {
      const key = modelKey(model),
        rows = byModel.get(key) ?? [];
      const done = rows.filter((s) => s.status === "completed");
      const failed = rows.filter((s) => s.status === "failed");
      const reviewed = done.filter((s) => s.review !== null);
      const first = reviewed.filter((s) => s.first);
      const accepted = reviewed.filter((s) => s.review === "accepted").length;
      const passed = first.filter((s) => s.review === "accepted").length;
      const rated = done.filter((s) => s.verdict !== null);
      const liked = rated.filter((s) => s.verdict?.choice === "adopted").length;
      const durations = done.flatMap((s) => (s.durationMs === null ? [] : [s.durationMs]));
      const problems = new Map<string, number>();
      for (const s of failed)
        problems.set(s.failure ?? "unknown", (problems.get(s.failure ?? "unknown") ?? 0) + 1);
      return {
        model,
        key,
        rows,
        count: done.length + failed.length,
        done: done.length,
        failed: failed.length,
        interrupted: rows.length - done.length - failed.length,
        first: first.length,
        passed,
        accepted,
        returned: reviewed.length - accepted,
        rated: rated.length,
        liked,
        problems: Array.from(problems).sort((a, b) => b[1] - a[1]),
        seconds: durations.length >= 3 ? Math.round(midpoint(durations)! / 1000) : null,
        tokens: rows.some((s) => s.tokens !== null)
          ? rows.reduce((sum, s) => sum + (s.tokens ?? 0), 0)
          : null,
        partial: rows.some((s) => s.partial || s.tokens === null),
      };
    })
    .sort(
      (a, b) =>
        b.rows.length - a.rows.length || Number(b.model.available) - Number(a.model.available),
    );
}
export type ModelRecord = ReturnType<typeof modelRecords>[number];
export function modelSuggestion(models: ModelRecord[]) {
  const candidates = models.filter((m) => m.model.available && m.count >= 3 && m.done > 0);
  if (candidates.length === 0) return null;
  const basis = candidates.some((s) => s.rated >= 3)
    ? "rated"
    : candidates.some((s) => s.first >= 3)
      ? "first"
      : "count";
  const successes = basis === "rated" ? "liked" : basis === "first" ? "passed" : "done";
  const best = candidates
    .filter((m) => m[basis] >= 3 && m[successes] > 0)
    .sort(
      (a, b) =>
        b[successes] / b[basis] - a[successes] / a[basis] ||
        b[basis] - a[basis] ||
        (a.seconds ?? Infinity) - (b.seconds ?? Infinity),
    )[0];
  return best ? { best, basis, denominator: best[basis], numerator: best[successes] } : null;
}
