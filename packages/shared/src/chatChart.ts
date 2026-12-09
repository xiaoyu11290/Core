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

export function requestsInlineVisual(text: string): boolean {
  return /图表|画图|柱状图|架构图|流程图|交互.{0,4}(图|界面|UI)|数据.{0,4}(对比|可视化)|速度对比|(?:展示|讲解|汇报).{0,18}配图|配图.{0,18}(?:讲解|展示|汇报|HTML也行)|(?:[一二三四五六七八九十\d]+页)(?:切换)?(?:讲解|展示)|\b(chart|diagram|visuali[sz]e|interactive comparison)\b/iu.test(
    text,
  );
}

export const CHAT_CHART_HINT =
  'For visual explanations in chat, create one inline report from verified data. Use sections for topics, controls for switching views and details for evidence. Check with html_preview and publish with html_render; do not repeat its data in the final reply. Without page tools, return a core-chart Markdown fence containing JSON, e.g. {"title":"Latency","unit":"ms","rows":[{"label":"Baseline","value":12,"detail":"Measured locally"}],"note":"Same workload"}. Use actual nonnegative measurements and their source. For an architecture diagram use a mermaid fence.';
