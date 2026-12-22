import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type {
  SharedPluginError,
  SharedPluginCallInput,
  SharedPluginId,
  SharedPluginOutput,
  SharedPluginTools,
  SharedPluginToolsInput,
} from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { pluginError } from "./results.ts";

type Token = Redacted.Redacted<string> | undefined;
const clean = (text: string, token: Token) => {
  if (!token) return text;
  const raw = Redacted.value(token);
  return text
    .replaceAll(JSON.stringify(raw).slice(1, -1), "[redacted]")
    .replaceAll(raw, "[redacted]")
    .replaceAll(encodeURIComponent(raw), "[redacted]");
};
const safeSchema = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

export function describeTools(
  input: SharedPluginToolsInput,
  tools: readonly Tool[],
  token: Token,
): SharedPluginTools {
  const query = input.query?.toLowerCase();
  const matches = tools.filter((t) =>
    input.tool
      ? input.tool === t.name
      : !query || (t.name + " " + (t.description ?? "")).toLowerCase().includes(query),
  );
  const offset = input.tool ? 0 : (input.offset ?? 0);
  const page = matches.slice(offset, offset + 50);
  const nextOffset = offset + page.length;
  return {
    tools: page.map((t) => {
      const schema = input.tool
        ? Option.getOrUndefined(safeSchema(clean(JSON.stringify(t.inputSchema), token)))
        : undefined;
      return {
        name: clean(t.name, token),
        description: clean(t.description ?? t.title ?? "", token)
          .slice(0, input.tool ? 16000 : 155)
          .toWellFormed(),
        ...(t.annotations?.readOnlyHint !== undefined
          ? { readOnly: t.annotations.readOnlyHint }
          : {}),
        ...(t.annotations?.destructiveHint !== undefined
          ? { destructive: t.annotations.destructiveHint }
          : {}),
        ...(schema ? { inputSchema: schema } : {}),
      };
    }),
    total: matches.length,
    ...(nextOffset < matches.length ? { nextOffset } : {}),
  };
}

export function toolOutput(result: Record<string, unknown>, token: Token): SharedPluginOutput {
  const blocks = result.content ?? result.toolResult;
  const first: unknown = Array.isArray(blocks) ? blocks[0] : undefined;
  const single =
    Array.isArray(blocks) &&
    blocks.length === 1 &&
    Predicate.isObject(first) &&
    first.type === "text" &&
    typeof first.text === "string"
      ? first.text
      : undefined;
  const raw =
    result.structuredContent === undefined
      ? (single ?? JSON.stringify(blocks ?? []))
      : JSON.stringify({ structuredContent: result.structuredContent, content: blocks });
  return { content: clean(raw, token), ...(result.isError ? { isError: true } : {}) };
}

type StoredResult = {
  session: string;
  plugin: SharedPluginId;
  revision: string;
  tool: string;
  output: SharedPluginOutput;
};

// A continuation must never resend a platform request, particularly one that changed data.
const pageSize = 12000;
export const makeResultPages = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const cache = yield* Cache.make<string, StoredResult, SharedPluginError>({
    capacity: 12,
    timeToLive: "10 minutes",
    lookup: () => Effect.fail(pluginError("expired-result")),
  });
  function page(key: string, output: SharedPluginOutput, offset: number): SharedPluginOutput {
    const { content } = output;
    let end = Math.min(offset + pageSize, content.length);
    if (end < content.length && /[\uD800-\uDBFF]/u.test(content.charAt(end - 1))) end--;
    return {
      ...output,
      content: content.slice(offset, end),
      ...(end < content.length ? { nextCursor: key + "." + end } : {}),
    };
  }
  const first = Effect.fn("SharedPlugins.pageResult")(function* (entry: StoredResult) {
    if (entry.output.content.length <= pageSize) return entry.output;
    const key = yield* random.uuidV4().pipe(Effect.mapError(() => pluginError("storage")));
    yield* Cache.set(cache, key, entry);
    return page(key, entry.output, 0);
  });
  const next = Effect.fn("SharedPlugins.continueResult")(function* (
    input: SharedPluginCallInput,
    session: string,
    revision: string,
  ) {
    const [key, position, extra] = input.cursor?.split(".") ?? [];
    const offset = Number(position);
    if (
      !key ||
      extra !== undefined ||
      !Number.isSafeInteger(offset) ||
      offset < 1 ||
      input.arguments !== undefined
    )
      return yield* pluginError("expired-result");
    const stored = yield* Cache.getOption(cache, key);
    if (Option.isNone(stored)) return yield* pluginError("expired-result");
    const entry = stored.value;
    if (
      entry.session !== session ||
      entry.revision !== revision ||
      entry.plugin !== input.plugin ||
      entry.tool !== input.tool ||
      offset >= entry.output.content.length
    )
      return yield* pluginError("expired-result");
    return page(key, entry.output, offset);
  });
  return { first, next };
});
