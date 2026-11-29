import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { createTranscriptJsonSelector } from "./AgentSessionJson.ts";

const Blocks = Schema.Array(
  Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) }),
);
const NativeRecord = Schema.Struct({
  type: Schema.String,
  id: Schema.optional(Schema.String),
  cwd: Schema.optional(Schema.String),
  sessionId: Schema.optional(Schema.String),
  aiTitle: Schema.optional(Schema.String),
  role: Schema.optional(Schema.String),
  time: Schema.optional(Schema.Number),
  timestamp: Schema.optional(Schema.Union([Schema.Number, Schema.String])),
  created_at: Schema.optional(Schema.String),
  content: Schema.optional(Schema.Union([Blocks, Schema.String])),
  providerData: Schema.optional(Schema.Struct({ model: Schema.optional(Schema.String) })),
  data: Schema.optional(
    Schema.Struct({
      content: Schema.optional(Blocks),
      title: Schema.optional(Schema.String),
      model: Schema.optional(Schema.String),
      provider: Schema.optional(Schema.String),
      message: Schema.optional(Schema.Struct({ content: Schema.optional(Blocks) })),
    }),
  ),
});

export const selectNativeHistoryPath = createTranscriptJsonSelector(NativeRecord);
const decode = Schema.decodeUnknownOption(NativeRecord);

export function normalizeNativeHistory(source: string, value: unknown) {
  const row = Option.getOrUndefined(decode(value));
  if (!row) return undefined;
  const stamp = row.time ?? row.timestamp ?? row.created_at;
  const timestamp =
    typeof stamp === "string"
      ? stamp
      : typeof stamp === "number"
        ? Option.getOrUndefined(Option.map(DateTime.make(stamp), DateTime.formatIso))
        : undefined;
  if (source === "deepseek-harness") {
    if (row.type === "session") return { sessionId: row.id, cwd: row.cwd };
    if (row.type === "session/title") return { aiTitle: row.data?.title };
    if (row.type === "model/selection" || row.type === "request/context")
      return {
        message: {
          model:
            row.data?.model && row.data.provider
              ? JSON.stringify([row.data.provider, row.data.model])
              : row.data?.model,
        },
      };
    if (row.type === "user/message")
      return { type: "user", timestamp, message: { content: row.data?.content } };
    if (row.type === "assistant/message")
      return { type: "assistant", timestamp, message: { content: row.data?.message?.content } };
    return undefined;
  }
  if (source === "antigravity") {
    const type =
      row.type === "USER_INPUT"
        ? "user"
        : row.type === "PLANNER_RESPONSE"
          ? "assistant"
          : undefined;
    if (!type || typeof row.content !== "string") return undefined;
    const request =
      type === "user"
        ? /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(row.content)?.[1]
        : undefined;
    return { type, timestamp, message: { content: request ?? row.content } };
  }
  if (row.type === "ai-title") return { aiTitle: row.aiTitle };
  if (row.type !== "message" || (row.role !== "user" && row.role !== "assistant")) return undefined;
  const request =
    row.role === "user" && Array.isArray(row.content)
      ? row.content
          .flatMap((block) => {
            const match = /<(user_query|user_request)>([\s\S]*?)<\/\1>/i.exec(block.text ?? "");
            return match ? [match[2]] : [];
          })
          .join("\n")
      : undefined;
  return {
    type: row.role,
    cwd: row.cwd,
    sessionId: row.sessionId,
    timestamp,
    message: { model: row.providerData?.model, content: request || row.content },
  };
}
