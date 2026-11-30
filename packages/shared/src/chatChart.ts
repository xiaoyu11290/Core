import * as Schema from "effect/Schema";

const label = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));
const definition = Schema.Struct({
  title: label,
  unit: Schema.optional(label),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(800))),
  rows: Schema.Array(
    Schema.Struct({
      label,
      value: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
      detail: Schema.optional(Schema.String.check(Schema.isMaxLength(800))),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(40)),
});
export type ChatChart = typeof definition.Type;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(definition));

export function readChatChart(code: string) {
  if (code.length > 48_000) return undefined;
  const result = decode(code);
  if (result._tag === "None") return undefined;
  const chart = result.value;
  return new Set(chart.rows.map((row) => row.label)).size === chart.rows.length ? chart : undefined;
}

export const CHAT_CHART_HINT =
  'For an interactive comparison in chat, use html_preview and html_render when available. Without page tools, return a core-chart Markdown fence containing JSON, e.g. {"title":"Latency","unit":"ms","rows":[{"label":"Baseline","value":12,"detail":"Measured locally"}],"note":"Same workload"}. Use actual nonnegative measurements and their source. For an architecture diagram use a mermaid fence.';
