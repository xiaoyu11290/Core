import type {
  ProviderUsageReader,
  TranscriptUsageFormat,
  UsageRecord,
} from "@t3tools/provider-core/server/usage";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { AcpRegistrySettings } from "../settings.ts";
import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";

const State = Schema.Struct({
  sessionId: Schema.mutableKey(Schema.String),
  cwd: Schema.mutableKey(Schema.String),
  model: Schema.mutableKey(Schema.String),
  provider: Schema.mutableKey(Schema.String),
});
type State = typeof State.Type;
function fields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function parse(event: unknown, state: State): readonly UsageRecord[] {
  const row = fields(event),
    data = fields(row.data);
  if (row.type === "session") {
    state.sessionId = typeof row.id === "string" ? row.id : "";
    state.cwd = typeof row.cwd === "string" ? row.cwd : "";
  } else if (row.type === "request/context" || row.type === "model/selection") {
    state.model = typeof data.model === "string" ? data.model : "";
    state.provider = typeof data.provider === "string" ? data.provider : "";
  } else if (
    row.type === "assistant/message" &&
    state.sessionId &&
    state.model &&
    (state.provider === "deepseek-account" || state.provider === "deepseek-official")
  ) {
    const u = fields(data.usage);
    const counter = (v: unknown): v is number =>
      typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
    const messageId = fields(data.message).id;
    if (
      !counter(row.time) ||
      !counter(row.seq) ||
      !counter(u.inputTokens) ||
      !counter(u.outputTokens)
    )
      return [];
    const read = u.cacheReadTokens ?? 0,
      write = u.cacheWriteTokens ?? 0;
    if (!counter(read) || !counter(write)) return [];
    return [
      {
        provider: "deepseek",
        model: state.model,
        sessionId: state.sessionId,
        timestampMs: row.time,
        ...(state.cwd ? { workspaceRoot: state.cwd } : {}),
        totals: {
          uncachedInputTokens: u.inputTokens,
          cachedInputTokens: read,
          cacheCreationTokens: write,
          outputTokens: u.outputTokens,
          reasoningTokens: counter(u.reasoningTokens) ? u.reasoningTokens : 0,
        },
        reportedCostUsd: null,
        speed: "standard",
        dedupeKey: JSON.stringify(
          typeof messageId === "string" && messageId
            ? ["message", messageId]
            : [state.sessionId, row.seq],
        ),
      },
    ];
  }
  return [];
}
export const deepSeekUsageFormat: TranscriptUsageFormat<State> = {
  selectFields: {
    type: true,
    id: true,
    cwd: true,
    time: true,
    seq: true,
    data: { provider: true, model: true, usage: true, message: { id: true } },
  },
  usageMarkers: ['"session"', '"model/selection"', '"request/context"', '"assistant/message"'],
  state: { initial: () => ({ sessionId: "", cwd: "", model: "", provider: "" }), schema: State },
  parseProjected: parse,
  parseLine: (line, state) => {
    try {
      return parse(JSON.parse(line), state);
    } catch {
      return [];
    }
  },
};
export const deepSeekUsageReader: ProviderUsageReader<AcpRegistrySettings, Path.Path> = {
  kind: "transcripts",
  provider: "deepseek",
  format: deepSeekUsageFormat,
  directories: Effect.fn("deepSeekUsageReader.directories")(function* ({ config, environment }) {
    if (!isHarnessConfig(config)) return [];
    const path = yield* Path.Path;
    const home = yield* HostProcess.HomeDirectory;
    const root = environment.DSH_HOME
      ? expandHomePath(environment.DSH_HOME, home)
      : path.join(home, ".dsh");
    return [{ dir: path.resolve(root, "sessions"), fileName: "session.v4.jsonl.zstd" }];
  }),
};
