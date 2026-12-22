import { SHARED_MCP_SERVERS, isSharedPluginError, type SharedMcpId } from "@t3tools/contracts";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { feishuToolScopes } from "./oauth.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  driveQuery,
  isRepositoryName,
  pluginError,
  pluginResults,
  resultLimit,
} from "./results.ts";

const parseBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const maxBytes = 2 * 1024 * 1024;

function target(
  id: SharedMcpId,
  token: Redacted.Redacted<string> | undefined,
  oauth: boolean,
  full: boolean,
) {
  const endpoint = SHARED_MCP_SERVERS[id];
  if (Boolean(endpoint.credential) !== Boolean(token)) throw pluginError("credentials");
  const url = new URL(endpoint.url);
  const headers: Record<string, string> = {};
  if (token) {
    const value = Redacted.value(token);
    switch (id) {
      case "amap":
        url.searchParams.set("key", value);
        break;
      case "feishu":
        if (oauth) headers.Authorization = "Bearer " + value;
        else headers["X-Lark-MCP-UAT"] = value;
        if (!full || !oauth)
          headers["X-Lark-MCP-Allowed-Tools"] = full
            ? feishuToolScopes.map((scope) => scope.split(":").at(-1)).join(",")
            : "search-doc";
        break;
      case "notion":
      case "canva":
      case "google-drive":
      case "gmail":
      case "google-calendar":
        headers.Authorization = "Bearer " + value;
        break;
      case "github":
        headers.Authorization = "Bearer " + value;
        if (!full) headers["X-MCP-Readonly"] = "true";
        headers["X-MCP-Toolsets"] = full ? "all" : "repos";
        break;
      default:
        throw pluginError("credentials");
    }
  }
  return { url, headers };
}

const allowed = {
  notion: ["notion-search", "search"],
  canva: ["search-designs"],
  "google-drive": ["search_files"],
  "google-calendar": ["list_events"],
  gmail: ["search_threads"],
  amap: ["maps_text_search"],
  feishu: ["search-doc"],
  "12306": ["train.search_station", "train.query_train_tickets"],
  weather: ["weather.query_weather"],
  github: ["search_repositories"],
  "microsoft-learn": ["microsoft_docs_search"],
  arxiv: ["arxiv_search_papers"],
  openalex: ["openalex_search_entities"],
  huggingface: ["hub_repo_details"],
} as const satisfies Record<SharedMcpId, readonly string[]>;

function toolRequest(
  id: SharedMcpId,
  query: string,
  fields: Record<string, unknown>,
  name: string,
  now: DateTime.Utc,
) {
  switch (id) {
    case "notion":
      return {
        name,
        arguments: {
          query,
          ...(Object.hasOwn(fields, "query_type") ? { query_type: "internal" } : {}),
        },
      };
    case "canva":
      return {
        name,
        arguments: {
          query,
          ...(Object.hasOwn(fields, "limit") ? { limit: resultLimit } : {}),
          ...(Object.hasOwn(fields, "user_intent")
            ? { user_intent: "Search for designs matching the requested title." }
            : {}),
        },
      };
    case "gmail":
      return { name, arguments: { query, pageSize: resultLimit, view: "THREAD_VIEW_MINIMAL" } };
    case "google-drive":
      return {
        name,
        arguments: {
          query: driveQuery(query),
          excludeContentSnippets: true,
          pageSize: resultLimit,
        },
      };
    case "google-calendar":
      return {
        name,
        arguments: {
          fullText: query,
          pageSize: resultLimit,
          startTime: DateTime.formatIso(now),
          endTime: DateTime.formatIso(DateTime.add(now, { days: 30 })),
        },
      };
    case "12306": {
      const [from, to, date, extra] = query
        .replace(/\s*(?:到|→|->)\s*/gu, " ")
        .trim()
        .split(/\s+/u);
      if (!from || extra || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)))
        throw pluginError("invalid-query");
      return to
        ? {
            name: allowed[id][1],
            arguments: { from_city: from, to_city: to, ...(date ? { date } : {}) },
          }
        : { name, arguments: { keyword: from } };
    }
    case "feishu": {
      const key = ["query", "search_key", "keyword", "keywords"].find((k) =>
        Object.hasOwn(fields, k),
      );
      if (!key) throw pluginError("source");
      return { name, arguments: { [key]: query } };
    }
    case "amap":
      return { name, arguments: { keywords: query } };
    case "weather":
      return { name, arguments: { city: query, days: 3 } };
    case "arxiv":
      return { name, arguments: { query, max_results: resultLimit } };
    case "openalex":
      return {
        name,
        arguments: {
          entity_type: "works",
          query,
          per_page: resultLimit,
          select: ["id", "display_name", "doi", "publication_year", "is_retracted"],
        },
      };
    case "huggingface":
      if (!isRepositoryName(query)) throw pluginError("invalid-query");
      return { name, arguments: { repo_ids: [query] } };
    case "github":
      return {
        name,
        arguments: {
          query: isRepositoryName(query) ? "repo:" + query : query,
          perPage: resultLimit,
        },
      };
    case "microsoft-learn":
      return { name, arguments: { query } };
  }
}

function project(id: SharedMcpId, structured: unknown, text: string) {
  if (id === "huggingface") {
    const model = text.match(/^#\s+([\w.-]+\/[\w.-]+)\s*$/m)?.[1];
    if (!model || !isRepositoryName(model)) throw pluginError("unavailable");
    const overview = text
      .split("\n")
      .filter((line) => /^- \*\*(?:Author|Task|Library|Downloads):/.test(line))
      .join(" · ")
      .replaceAll("**", "")
      .replaceAll("- ", "");
    return { rows: [{ model, overview, url: "https://huggingface.co/" + model }] };
  }
  const value = structured ?? Option.getOrUndefined(parseBody(text));
  if (!Predicate.isObject(value)) throw pluginError("unavailable");
  if (value.error || value.isError || value.status === "0") throw pluginError("unavailable");
  if (id === "gmail" && Array.isArray(value.threads)) {
    return {
      emails: value.threads.filter(Predicate.isObject).map((thread) => {
        const message = Array.isArray(thread.messages)
          ? thread.messages.filter(Predicate.isObject).at(-1)
          : undefined;
        return {
          subject: message?.subject,
          email_ts: message?.date,
          display_url: thread.viewUrl ?? message?.viewUrl,
        };
      }),
    };
  }
  if (id === "12306") {
    if (Array.isArray(value.匹配车站))
      return { rows: value.匹配车站.map((station) => ({ station })) };
    if (Array.isArray(value.车次)) {
      return {
        rows: value.车次
          .filter(Predicate.isObject)
          .slice(0, resultLimit)
          .map((trip) => ({ ...trip, 日期: value.日期 })),
      };
    }
    throw pluginError("unavailable");
  }
  if (id === "weather") {
    if (!Predicate.isObject(value.当前)) throw pluginError("unavailable");
    const now = { ...value.当前, 城市: value.城市, 时区: value.时区 };
    const forecast = Array.isArray(value.预报)
      ? value.预报
          .filter(Predicate.isObject)
          .slice(0, 3)
          .map((day) => ({
            城市: day.日期,
            天气: day.天气,
            温度: [day.最低, day.最高].join(" – "),
            风: day.降水概率 && "降水 " + String(day.降水概率),
          }))
      : [];
    return { rows: [now, ...forecast] };
  }
  if (id === "feishu" || id === "amap") {
    const data = Predicate.isObject(value.data) ? value.data : value;
    return Array.isArray(data) ? { items: data } : data;
  }
  return value;
}

const limitResponse = (response: Response) => {
  if (!response.body) return response;
  let size = 0;
  const stream = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > maxBytes) throw pluginError("unavailable");
        controller.enqueue(chunk);
      },
    }),
  );
  return new Response(stream, { status: response.status, headers: response.headers });
};

const mapTransportError = (e: unknown) =>
  isSharedPluginError(e)
    ? e
    : pluginError(Predicate.isObject(e) && e.code === -32001 ? "network" : "unavailable");

export const openMarketplace = Effect.fn("SharedPlugins.openMarketplace")(
  function* (
    id: SharedMcpId,
    token: Redacted.Redacted<string> | undefined,
    oauth: boolean,
    full: boolean,
  ) {
    const send = yield* FetchHttpClient.Fetch;
    const { client, transport } = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: async () => {
          const controller = new AbortController();
          const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
            import("@modelcontextprotocol/sdk/client/index.js"),
            import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
          ]);
          const { url, headers } = target(id, token, oauth, full);
          const client = new Client({ name: "Core", version: "1.0" });
          const transport = new StreamableHTTPClientTransport(url, {
            requestInit: { headers, redirect: "error" },
            fetch: async (address, init) => {
              if (new URL(address).href !== url.href) throw pluginError("source");
              const response = await send(address, {
                ...init,
                redirect: "error",
                signal: AbortSignal.any([
                  controller.signal,
                  AbortSignal.timeout(init?.method === "DELETE" ? 2_000 : full ? 60_000 : 25_000),
                  ...(init?.signal ? [init.signal] : []),
                ]),
              }).catch(() => {
                throw pluginError("network");
              });
              if ([408, 502, 503, 504].includes(response.status)) {
                await response.body?.cancel();
                throw pluginError("network");
              }
              if (response.status === 401 || response.status === 403 || response.status === 429) {
                await response.body?.cancel();
                throw pluginError(
                  response.status === 429
                    ? "rate-limit"
                    : response.status === 401
                      ? "reauth"
                      : "forbidden",
                );
              }
              return limitResponse(response);
            },
          });
          return { client, transport, controller };
        },
        catch: mapTransportError,
      }),
      ({ client, transport, controller }) =>
        Effect.promise(async () => {
          if (transport.sessionId) await transport.terminateSession().catch(() => undefined);
          controller.abort();
          await client.close().catch(() => undefined);
        }),
    );
    const tools = yield* Effect.tryPromise({
      try: async (signal) => {
        await client.connect(transport, { timeout: 15_000, signal });
        const tools: Tool[] = [];
        const seen = new Set<string>();
        let cursor: string | undefined;
        do {
          const page = await client.listTools(cursor ? { cursor } : {}, {
            timeout: 15_000,
            signal,
          });
          tools.push(...page.tools);
          cursor = page.nextCursor;
          if (cursor) {
            if (seen.has(cursor) || seen.size >= 64) throw pluginError("source");
            seen.add(cursor);
          }
        } while (cursor);
        if (!tools.length) throw pluginError("source");
        return tools;
      },
      catch: mapTransportError,
    });
    const call = Effect.fn("SharedPlugins.callMarketplace")(function* (
      name: string,
      args: Record<string, unknown>,
    ) {
      if (!tools.some((tool) => tool.name === name)) return yield* pluginError("tool-unavailable");
      return yield* Effect.tryPromise({
        try: (signal) =>
          client.callTool({ name, arguments: args }, undefined, {
            signal,
            timeout: full ? 60_000 : 25_000,
          }),
        catch: mapTransportError,
      });
    });
    return { tools, call };
  },
  (effect, _id, token) =>
    effect.pipe(Effect.retry({ times: 1, while: (error) => !token && error.code === "network" })),
);

export const useMarketplaceServer = Effect.fn("SharedPlugins.useMarketplaceServer")(function* (
  id: SharedMcpId,
  token: Redacted.Redacted<string> | undefined,
  query?: string,
  oauth = false,
) {
  const now = yield* DateTime.now;
  const { tools, call } = yield* openMarketplace(id, token, oauth, false);
  const data = yield* Effect.try({
    try: () => {
      // Older MCPs may omit tool hints. Quick search only calls reviewed read operations.
      const offered = tools.filter(
        (t) => t.annotations?.destructiveHint !== true && t.annotations?.readOnlyHint !== false,
      );
      const primary =
        offered.find((t) => t.name === allowed[id][0]) ??
        (id === "notion" ? offered.find((t) => t.name === "search") : undefined);
      if (!primary) throw pluginError("source");
      if (!query) return;
      const request = toolRequest(
        id,
        query,
        primary.inputSchema.properties ?? {},
        primary.name,
        now,
      );
      if (!offered.some((t) => t.name === request.name)) throw pluginError("source");
      return request;
    },
    catch: mapTransportError,
  });
  if (!data) return [];
  const result = yield* call(data.name, data.arguments);
  if (result.isError || !Array.isArray(result.content)) return yield* pluginError("unavailable");
  const first: unknown = result.content.find(
    (part: unknown) => Predicate.isObject(part) && part.type === "text",
  );
  const rows = yield* Effect.try({
    try: () =>
      project(
        id,
        result.structuredContent,
        Predicate.isObject(first) && typeof first.text === "string" ? first.text : "",
      ),
    catch: mapTransportError,
  });
  return yield* pluginResults(id, rows);
}, Effect.scoped);
