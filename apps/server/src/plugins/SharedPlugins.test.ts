// @effect-diagnostics globalFetchInEffect:off - Exercise the real local redirect listener independently of the mocked platform transport.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  SharedPluginConfigureInput,
  SharedPluginId,
  type SharedPluginAccess,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { vi } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SharedPlugins from "./SharedPlugins.ts";
import { useMarketplaceServer } from "./marketplace.ts";
import { pluginResults } from "./results.ts";
import { outlookTools, useOutlook } from "./outlook.ts";

const decodeConfiguration = Schema.decodeSync(SharedPluginConfigureInput);
const makeLayer = () =>
  SharedPlugins.layer.pipe(
    Layer.provideMerge(
      ServerSecretStore.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "core-plugins-" })),
      ),
    ),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const mcp = { kind: "mcp" } as const;
const secret = "sample-secret-for-test";
const github = { id: "github", query: "acme/demo" } as const;
const repository = { items: [{ full_name: github.query, privateField: secret }] };
type Request = {
  id: number;
  method: string;
  params: { name: string; arguments: Record<string, unknown> };
};

function marketplace(
  tools: readonly string[],
  reply: (call: Request["params"]) => unknown,
  readOnlyHint = true,
) {
  return vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== "POST") return new Response(null, { status: 405 });
    const { id, method, params } = JSON.parse(String(init.body)) as Request;
    const result = (body: unknown) => Response.json({ jsonrpc: "2.0", id, result: body });
    switch (method) {
      case "initialize":
        return result({
          protocolVersion: "2025-06-18",
          serverInfo: { name: "test", version: "1" },
          capabilities: { tools: {} },
        });
      case "notifications/initialized":
        return new Response(null, { status: 202 });
      case "tools/list":
        return result({
          tools: tools.map((name) => ({
            name,
            inputSchema: { type: "object", properties: { query: { type: "string" } } },
            annotations: { readOnlyHint },
          })),
        });
      case "tools/call":
        return result({ content: [{ type: "text", text: JSON.stringify(await reply(params)) }] });
      default:
        throw new Error("Unexpected MCP request");
    }
  });
}

it.effect(
  "keeps credentials encrypted, contacts the selected MCP only and requires separate agent access",
  () => {
    const calls: Request["params"][] = [];
    const upstream = marketplace(["search_repositories", "create_repository"], (params) => {
      calls.push(params);
      return repository;
    });
    return Effect.gen(function* () {
      const api = yield* SharedPlugins.SharedPlugins;
      const store = yield* ServerSecretStore.ServerSecretStore;
      expect((yield* api.list).plugins).toHaveLength(SharedPluginId.literals.length);
      expect(yield* api.listForAgents).toEqual({ plugins: [], fullAccess: [] });
      const configure = (revision: string | null, access: SharedPluginAccess, token?: string) =>
        api.configure(
          decodeConfiguration({
            id: github.id,
            action: "save",
            access,
            source: mcp,
            revision,
            ...(token ? { token } : {}),
          }),
        );
      expect(yield* api.searchForAgent(github).pipe(Effect.flip)).toMatchObject({
        code: "disabled",
      });
      expect(yield* configure(null, "agents").pipe(Effect.flip)).toMatchObject({
        code: "credentials",
      });
      expect(
        yield* api
          .configure({ action: "save", id: "gmail", source: mcp, access: "manual", revision: null })
          .pipe(Effect.flip),
      ).toMatchObject({ code: "source" });
      expect(
        yield* api
          .configure({
            action: "save",
            id: "weather",
            source: mcp,
            access: "manual",
            revision: null,
            token: Redacted.make(secret),
          })
          .pipe(Effect.flip),
      ).toMatchObject({ code: "credentials" });
      expect(upstream).not.toHaveBeenCalled();
      const catalog = yield* configure(null, "manual", secret);
      expect(JSON.stringify(catalog)).not.toContain(secret);
      const raw = Option.getOrThrow(yield* store.get("core-shared-plugins-v1"));
      expect(new TextDecoder().decode(raw)).not.toContain(secret);
      const revision = catalog.plugins.find((p) => p.id === github.id)!.revision;
      const forged = { ...github, revision };
      expect(yield* api.searchForAgent(forged).pipe(Effect.flip)).toMatchObject({
        code: "disabled",
      });
      expect(calls).toHaveLength(0);
      const rows = yield* api.search(forged);
      expect(rows).toEqual([{ title: github.query, url: "https://github.com/acme/demo" }]);
      const allowed = yield* configure(revision, "agents");
      expect(yield* api.listForAgents).toEqual({ plugins: [github.id], fullAccess: [] });
      expect(yield* api.searchForAgent(github)).toEqual(rows);
      expect(yield* configure(revision, "off").pipe(Effect.flip)).toMatchObject({
        code: "changed",
      });
      expect(yield* api.search(forged).pipe(Effect.flip)).toMatchObject({ code: "changed" });
      expect(calls).toHaveLength(2);
      expect(calls[0]).toMatchObject({
        name: "search_repositories",
        arguments: { query: "repo:acme/demo" },
      });
      for (const [url, init] of upstream.mock.calls) {
        expect(String(url)).toBe("https://api.githubcopilot.com/mcp/");
        expect(init?.redirect).toBe("error");
        const headers = new Headers(init?.headers);
        expect(headers.get("Authorization")).toBe("Bearer " + secret);
        expect(headers.get("X-MCP-Readonly")).toBe("true");
      }
      upstream.mockClear();
      const full = yield* configure(
        allowed.plugins.find((p) => p.id === github.id)!.revision,
        "full",
      );
      const current = full.plugins.find((p) => p.id === github.id)!.revision;
      const action = { plugin: github.id, tool: "create_repository", arguments: { name: "demo" } };
      yield* api.callForAgent(action, "worker", () => Effect.void);
      expect(calls.at(-1)).toEqual({ name: action.tool, arguments: action.arguments });
      for (const [, init] of upstream.mock.calls) {
        const headers = new Headers(init?.headers);
        expect(headers.get("X-MCP-Readonly")).toBeNull();
        expect(headers.get("X-MCP-Toolsets")).toBe("all");
      }
      let attempts = 0;
      const lost: typeof fetch = async (url, init) => {
        if (String(init?.body).includes("tools/call")) {
          attempts++;
          return new Response(null, { status: 502 });
        }
        return upstream(url, init);
      };
      expect(
        yield* api
          .callForAgent(action, "main", () => Effect.void)
          .pipe(Effect.provideService(FetchHttpClient.Fetch, lost), Effect.flip),
      ).toMatchObject({ code: "outcome-unknown" });
      expect(attempts).toBe(1);
      expect(
        yield* api
          .callForAgent(action, "worker", () => configure(current, "off").pipe(Effect.asVoid))
          .pipe(Effect.flip),
      ).toMatchObject({ code: "changed" });
      expect(calls).toHaveLength(3);
      const paused = (yield* api.list).plugins.find((p) => p.id === github.id)!;
      expect(paused).toMatchObject({ access: "off", resume: "full" });
      yield* api.configure({
        id: github.id,
        action: "forget",
        revision: paused.revision,
      });
      expect(yield* api.listForAgents).toEqual({ plugins: [], fullAccess: [] });
      expect(Option.isNone(yield* store.get("core-shared-plugins-v1"))).toBe(true);
    }).pipe(Effect.provide(makeLayer()), Effect.provideService(FetchHttpClient.Fetch, upstream));
  },
);

it.effect("revocation wins over a pending result and concurrent saves retain other plugins", () => {
  const received = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const upstream = marketplace(["search_repositories", "arxiv_search_papers"], async () => {
    received.resolve();
    await release.promise;
    return repository;
  });
  return Effect.gen(function* () {
    const api = yield* SharedPlugins.SharedPlugins;
    const [catalog] = yield* Effect.all(
      [
        api.configure({
          action: "save",
          id: github.id,
          access: "agents",
          source: mcp,
          revision: null,
          token: Redacted.make(secret),
        }),
        api.configure({
          action: "save",
          id: "arxiv",
          access: "agents",
          source: mcp,
          revision: null,
        }),
      ],
      { concurrency: "unbounded" },
    );
    const revision = catalog.plugins.find((p) => p.id === github.id)!.revision;
    const search = yield* api.searchForAgent(github).pipe(Effect.flip, Effect.forkChild);
    yield* Effect.promise(() => received.promise);
    yield* api.configure({ action: "save", id: github.id, access: "off", source: mcp, revision });
    release.resolve();
    expect(yield* Fiber.join(search)).toMatchObject({ code: "changed" });
    expect(yield* api.listForAgents).toEqual({ plugins: ["arxiv"], fullAccess: [] });
    expect(yield* api.searchForAgent(github).pipe(Effect.flip)).toMatchObject({ code: "disabled" });
  }).pipe(Effect.provide(makeLayer()), Effect.provideService(FetchHttpClient.Fetch, upstream));
});

it.effect(
  "never treats an old account reference as authorization and keeps unrelated connections",
  () =>
    Effect.gen(function* () {
      const api = yield* SharedPlugins.SharedPlugins;
      const store = yield* ServerSecretStore.ServerSecretStore;
      yield* store.setEncrypted!(
        "core-shared-plugins-v1",
        new TextEncoder().encode(
          JSON.stringify([
            {
              id: "notion",
              source: { kind: "codex", instanceId: "work" },
              access: "agents",
              revision: "old",
              account: "old@local.test",
            },
            { id: "arxiv", source: mcp, access: "agents", revision: "current" },
          ]),
        ),
      );
      expect((yield* api.list).plugins.find((p) => p.id === "notion")).toMatchObject({
        access: "off",
        revision: null,
      });
      expect(yield* api.listForAgents).toEqual({ plugins: ["arxiv"], fullAccess: [] });
      expect(
        yield* api.searchForAgent({ id: "notion", query: "paper" }).pipe(Effect.flip),
      ).toMatchObject({ code: "disabled" });
    }).pipe(Effect.provide(makeLayer())),
);

it.live(
  "keeps one Notion grant for searches, full page access and revocation across threads",
  () => {
    const body = "Page content 🌙".repeat(3600);
    const changes: unknown[] = [];
    const upstream = marketplace(
      ["notion-search", "notion-fetch", "notion-update-page", "notion-create-pages"],
      ({ name, arguments: args }) => {
        if (name === "notion-fetch") return { body, echo: secret };
        if (name === "notion-update-page" || name === "notion-create-pages") {
          changes.push({ name, args });
          return { ok: true };
        }
        expect(name).toBe("notion-search");
        expect(args.query).toBe("paper");
        return {
          results: [{ title: "Research", url: "https://www.notion.so/page", body: secret }],
        };
      },
    );
    let verifier = "";
    const network: typeof fetch = async (url, init) => {
      if (String(url) === "https://mcp.notion.com/register") {
        const client = JSON.parse(String(init?.body));
        expect(client.client_name).toBe("Core");
        expect(client.token_endpoint_auth_method).toBe("none");
        return Response.json({ client_id: "core-test" }, { status: 201 });
      }
      if (String(url) === "https://mcp.notion.com/token") {
        const body = new URLSearchParams(String(init?.body));
        expect(body.get("code")).toBe("sample-authorized");
        verifier = body.get("code_verifier") ?? "";
        return Response.json({
          access_token: secret,
          refresh_token: "private-refresh",
          workspace_name: " My workspace ",
          user_id: "private-id",
          expires_in: 3600,
          token_type: "Bearer",
        });
      }
      expect(String(url)).toBe("https://mcp.notion.com/mcp");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer " + secret);
      return upstream(url, init);
    };
    return Effect.gen(function* () {
      const api = yield* SharedPlugins.SharedPlugins;
      const begin = api.authorize({
        action: "begin",
        id: "notion",
        revision: null,
        access: "agents",
      });
      const denied = yield* begin;
      if (denied.status !== "pending") return yield* Effect.die("no redirect");
      const deniedLogin = new URL(denied.url);
      const deniedRedirect = new URL(deniedLogin.searchParams.get("redirect_uri")!);
      deniedRedirect.searchParams.set("state", deniedLogin.searchParams.get("state")!);
      deniedRedirect.searchParams.set("error", "access_denied");
      expect((yield* Effect.promise(() => fetch(deniedRedirect))).status).toBe(400);
      expect(
        yield* api
          .authorize({ action: "wait", id: "notion", requestId: denied.requestId })
          .pipe(Effect.flip),
      ).toMatchObject({ code: "authorization-denied" });
      expect(yield* api.listForAgents).toEqual({ plugins: [], fullAccess: [] });
      expect(upstream).not.toHaveBeenCalled();
      const start = yield* begin;
      if (start.status !== "pending") return yield* Effect.die("no redirect");
      const login = new URL(start.url);
      expect(login.origin + login.pathname).toBe("https://mcp.notion.com/authorize");
      expect(login.searchParams.get("client_id")).toBe("core-test");
      expect(login.searchParams.get("code_challenge_method")).toBe("S256");
      const callback = new URL(login.searchParams.get("redirect_uri")!);
      expect(callback.hostname).toBe("127.0.0.1");
      callback.searchParams.set("state", "untrusted");
      callback.searchParams.set("code", "sample-authorized");
      expect((yield* Effect.promise(() => fetch(callback))).status).toBe(400);
      expect(yield* api.listForAgents).toEqual({ plugins: [], fullAccess: [] });
      callback.searchParams.set("state", login.searchParams.get("state")!);
      callback.searchParams.set("iss", "https://invalid.example");
      expect((yield* Effect.promise(() => fetch(callback))).status).toBe(400);
      callback.searchParams.set("iss", "https://mcp.notion.com");
      const res = yield* Effect.promise(() => fetch(callback));
      expect(res.ok).toBe(true);
      expect(yield* Effect.promise(() => res.text())).not.toContain(secret);
      expect(
        yield* api.authorize({ action: "wait", id: "notion", requestId: start.requestId }),
      ).toMatchObject({ status: "connected" });
      expect(verifier).toMatch(/^[a-zA-Z0-9_-]{43,128}$/);
      const hash = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
      );
      expect(login.searchParams.get("code_challenge")).toEqual(
        Buffer.from(hash).toString("base64url"),
      );
      const catalog = yield* api.list;
      expect(JSON.stringify(catalog)).not.toContain(secret);
      expect(JSON.stringify(catalog)).not.toContain("private-refresh");
      const plugin = catalog.plugins.find((p) => p.id === "notion")!;
      expect(plugin.workspaceName).toBe("My workspace");
      expect(JSON.stringify(catalog)).not.toContain("private-id");
      const search = { id: "notion", query: "paper" } as const;
      const results = yield* api.search({ ...search, revision: plugin.revision });
      expect(results).toEqual([{ title: "Research", url: "https://www.notion.so/page" }]);
      expect(yield* api.searchForAgent(search)).toEqual(results);
      const id = "notion";
      const request = { plugin: id, tool: "notion-fetch" } as const;
      const call = (input: Parameters<typeof api.callForAgent>[0], session = "main") =>
        api.callForAgent(input, session, () => Effect.void);
      expect(yield* api.tools(request).pipe(Effect.flip)).toMatchObject({
        code: "full-access-required",
      });
      expect(yield* call(request).pipe(Effect.flip)).toMatchObject({
        code: "full-access-required",
      });
      const full = yield* api.configure({
        id,
        action: "save",
        access: "full",
        source: plugin.source,
        revision: plugin.revision,
      });
      const revision = full.plugins.find((p) => p.id === id)!.revision!;
      expect(yield* api.listForAgents).toEqual({ plugins: [id], fullAccess: [id] });
      expect(yield* api.searchForAgent(search)).toEqual(results);
      expect(yield* api.tools(request, plugin.revision!).pipe(Effect.flip)).toMatchObject({
        code: "changed",
      });
      expect((yield* api.tools(request, revision)).tools[0]?.inputSchema).toMatchObject({
        type: "object",
      });
      const first = yield* call({ ...request, arguments: { id: "test-page" } });
      expect(first.nextCursor).toBeDefined();
      const continuation = { ...request, cursor: first.nextCursor! };
      expect(yield* call(continuation, "worker").pipe(Effect.flip)).toMatchObject({
        code: "expired-result",
      });
      let part = first;
      let content = first.content;
      while (part.nextCursor) {
        part = yield* call({ ...request, cursor: part.nextCursor });
        content += part.content;
      }
      expect(content).not.toContain(secret);
      expect(JSON.parse(content).body === body).toBe(true);
      const create = { pages: [{ properties: { title: "Example" }, content: "Initial" }] };
      const update = {
        page_id: "example",
        command: "update_content",
        content_updates: [{ old_str: "Initial", new_str: "Final" }],
      };
      yield* call({ plugin: id, tool: "notion-create-pages", arguments: create });
      yield* call({ plugin: id, tool: "notion-update-page", arguments: update }, "worker");
      expect(yield* call({ plugin: id, tool: "unknown" }).pipe(Effect.flip)).toMatchObject({
        code: "tool-unavailable",
      });
      expect(changes).toEqual([
        { name: "notion-create-pages", args: create },
        { name: "notion-update-page", args: update },
      ]);
      const manual = yield* api.configure({
        id: "notion",
        action: "save",
        access: "manual",
        source: plugin.source,
        revision,
      });
      expect(yield* api.searchForAgent(search).pipe(Effect.flip)).toMatchObject({
        code: "disabled",
      });
      expect(yield* call(continuation).pipe(Effect.flip)).toMatchObject({ code: "disabled" });
      yield* api.configure({
        id: "notion",
        action: "forget",
        revision: manual.plugins.find((p) => p.id === "notion")!.revision,
      });
      expect(yield* api.listForAgents).toEqual({ plugins: [], fullAccess: [] });
    }).pipe(Effect.provide(makeLayer()), Effect.provideService(FetchHttpClient.Fetch, network));
  },
);

it.effect(
  "shares one rotating grant across concurrent searches and recovers once from a refused access token",
  () => {
    const query = { id: "notion", query: "paper" } as const;
    const upstream = marketplace(["notion-search"], () => ({ results: [{ title: "Paper" }] }));
    const refreshes: (string | null)[] = [];
    let refused = false;
    const network: typeof fetch = async (url, init) => {
      if (String(url) === "https://mcp.notion.com/token") {
        const form = new URLSearchParams(String(init?.body));
        expect(form.get("grant_type")).toBe("refresh_token");
        expect(form.get("client_id")).toBe("core-test");
        refreshes.push(form.get("refresh_token"));
        return Response.json({
          access_token: "access-" + refreshes.length,
          refresh_token: "rotated-" + refreshes.length,
          expires_in: 3600,
          token_type: "Bearer",
        });
      }
      const auth = new Headers(init?.headers).get("Authorization");
      if (auth === "Bearer access-1" && refused) return new Response(null, { status: 401 });
      expect(auth).toBe("Bearer access-" + refreshes.length);
      return upstream(url, init);
    };
    return Effect.gen(function* () {
      const api = yield* SharedPlugins.SharedPlugins;
      const store = yield* ServerSecretStore.ServerSecretStore;
      yield* store.setEncrypted!(
        "core-shared-plugins-v1",
        new TextEncoder().encode(
          JSON.stringify([
            {
              id: "notion",
              source: { kind: "oauth" },
              revision: "stable",
              access: "agents",
              token: "expired",
              grant: { client: { clientId: "core-test" }, refreshToken: "initial", expiresAt: 0 },
            },
          ]),
        ),
      );
      const manual = api.search({ ...query, revision: "stable" });
      const automatic = api.searchForAgent(query);
      const rows = [{ title: "Paper" }];
      expect(
        yield* Effect.all([automatic, automatic, manual], { concurrency: "unbounded" }),
      ).toEqual([rows, rows, rows]);
      expect(refreshes).toEqual(["initial"]);
      refused = true;
      expect(yield* automatic).toEqual(rows);
      expect(yield* manual).toEqual(rows);
      expect(refreshes).toEqual(["initial", "rotated-1"]);
      const snapshot = JSON.stringify(yield* api.list);
      expect(snapshot).not.toContain("access-2");
      expect(snapshot).not.toContain("rotated-2");
      yield* api.configure({ id: "notion", action: "forget", revision: "stable" });
      expect(yield* automatic.pipe(Effect.flip)).toMatchObject({ code: "disabled" });
      expect(Option.isNone(yield* store.get("core-shared-plugins-v1"))).toBe(true);
    }).pipe(Effect.provide(makeLayer()), Effect.provideService(FetchHttpClient.Fetch, network));
  },
);

it.effect("rejects changed tool permissions and keeps upstream failures private", () =>
  Effect.gen(function* () {
    const request = useMarketplaceServer("github", Redacted.make(secret), github.query);
    const call = vi.fn(() => repository);
    const dangerous = marketplace(["search_repositories"], call, false);
    expect(
      yield* request.pipe(Effect.provideService(FetchHttpClient.Fetch, dangerous), Effect.flip),
    ).toMatchObject({ code: "source" });
    expect(call).not.toHaveBeenCalled();
    const denied = vi.fn<typeof fetch>(async () => new Response(secret, { status: 401 }));
    const error = yield* request.pipe(
      Effect.provideService(FetchHttpClient.Fetch, denied),
      Effect.flip,
    );
    expect(error.code).toBe("reauth");
    expect(denied).toHaveBeenCalledOnce();
    expect(JSON.stringify(error)).not.toContain(secret);
  }),
);

it.effect("retries public discovery once and never replays a query or retries a rate limit", () =>
  Effect.gen(function* () {
    const run = (upstream: typeof fetch) =>
      useMarketplaceServer("arxiv", undefined, "detection").pipe(
        Effect.provideService(FetchHttpClient.Fetch, upstream),
      );
    const publicServer = marketplace(["arxiv_search_papers"], () => ({
      papers: [{ title: "Example", id: "2401.00001" }],
    }));
    publicServer.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(yield* run(publicServer)).toEqual([
      { title: "Example", detail: "arXiv 2401.00001", url: "https://arxiv.org/abs/2401.00001" },
    ]);
    const limited = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }));
    expect(yield* run(limited).pipe(Effect.flip)).toMatchObject({ code: "rate-limit" });
    expect(limited).toHaveBeenCalledOnce();
    let calls = 0;
    const lost: typeof fetch = async (url, init) => {
      if (String(init?.body).includes("tools/call")) {
        calls++;
        return new Response(null, { status: 502 });
      }
      return publicServer(url, init);
    };
    expect(yield* run(lost).pipe(Effect.flip)).toMatchObject({ code: "network" });
    expect(calls).toBe(1);
  }),
);

it.effect(
  "sends only the selected platform credential and projects document and place metadata",
  () =>
    Effect.gen(function* () {
      const token = Redacted.make(secret);
      const amap = marketplace(["maps_text_search"], ({ name, arguments: args }) =>
        name === "maps_text_search" && args.keywords === "大学"
          ? { data: { pois: [{ name: "大学", address: "学院路" }] } }
          : { error: secret },
      );
      expect(
        yield* useMarketplaceServer("amap", token, "大学").pipe(
          Effect.provideService(FetchHttpClient.Fetch, amap),
        ),
      ).toEqual([{ title: "大学", detail: "学院路" }]);
      for (const [url, init] of amap.mock.calls) {
        expect(String(url)).toBe("https://mcp.amap.com/mcp?key=" + secret);
        expect(new Headers(init?.headers).get("X-Lark-MCP-UAT")).toBeNull();
      }
      const feishu = marketplace(["search-doc", "create-doc"], ({ name, arguments: args }) =>
        name === "search-doc" && args.query === "周报"
          ? {
              data: {
                docs_entities: [
                  {
                    title_highlighted: "<em>周报</em>",
                    url: "https://example.feishu.cn/docx/demo",
                    content: secret,
                  },
                ],
              },
            }
          : { error: secret },
      );
      expect(
        yield* useMarketplaceServer("feishu", token, "周报").pipe(
          Effect.provideService(FetchHttpClient.Fetch, feishu),
        ),
      ).toEqual([{ title: "周报", url: "https://example.feishu.cn/docx/demo" }]);
      for (const [url, init] of feishu.mock.calls) {
        expect(String(url)).toBe("https://mcp.feishu.cn/mcp");
        const headers = new Headers(init?.headers);
        expect(headers.get("X-Lark-MCP-UAT")).toBe(secret);
        expect(headers.get("X-Lark-MCP-Allowed-Tools")).toBe("search-doc");
        expect(headers.get("Authorization")).toBeNull();
      }
      feishu.mockClear();
      yield* useMarketplaceServer("feishu", token, "周报", true).pipe(
        Effect.provideService(FetchHttpClient.Fetch, feishu),
      );
      for (const [, init] of feishu.mock.calls) {
        const headers = new Headers(init?.headers);
        expect(headers.get("Authorization")).toBe("Bearer " + secret);
        expect(headers.get("X-Lark-MCP-UAT")).toBeNull();
        expect(headers.get("X-Lark-MCP-Allowed-Tools")).toBe("search-doc");
      }
    }),
);

it.effect(
  "restricts Google and Outlook searches to the selected service and omits message bodies",
  () =>
    Effect.gen(function* () {
      const token = Redacted.make(secret);
      const gmail = marketplace(["search_threads", "send_message"], ({ name, arguments: args }) => {
        expect(name).toBe("search_threads");
        expect(args).toEqual({ query: "proposal", view: "THREAD_VIEW_MINIMAL", pageSize: 5 });
        return {
          threads: [
            {
              messages: [{ subject: "Proposal", snippet: secret }],
              viewUrl: "https://mail.google.com/mail/u/0/#all/1",
            },
          ],
        };
      });
      expect(
        yield* useMarketplaceServer("gmail", token, "proposal", true).pipe(
          Effect.provideService(FetchHttpClient.Fetch, gmail),
        ),
      ).toEqual([{ title: "Proposal", url: "https://mail.google.com/mail/u/0/#all/1" }]);
      for (const [url, init] of gmail.mock.calls) {
        expect(String(url)).toBe("https://gmailmcp.googleapis.com/mcp/v1");
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer " + secret);
      }
      const drive = marketplace(["search_files"], ({ arguments: args }) => {
        expect(args.query).toBe("title contains 'Bob\\'s report'");
        expect(args.excludeContentSnippets).toBe(true);
        return {
          files: [
            { title: "Report", viewUrl: "https://drive.google.com/file/d/demo", snippet: secret },
          ],
        };
      });
      expect(
        yield* useMarketplaceServer("google-drive", token, "Bob's report", true).pipe(
          Effect.provideService(FetchHttpClient.Fetch, drive),
        ),
      ).toEqual([{ title: "Report", url: "https://drive.google.com/file/d/demo" }]);
      const calendar = marketplace(["list_events"], ({ arguments: args }) => {
        expect(args.fullText).toBe("Review");
        expect(args.startTime).toBeDefined();
        expect(args.endTime).toBeDefined();
        return {
          events: [{ summary: "Review", start: { dateTime: "2026-12-22" }, description: secret }],
        };
      });
      expect(
        yield* useMarketplaceServer("google-calendar", token, "Review", true).pipe(
          Effect.provideService(FetchHttpClient.Fetch, calendar),
        ),
      ).toEqual([{ title: "Review", detail: "2026-12-22" }]);
      const graph = vi.fn<typeof fetch>(async (url, init) => {
        const target = new URL(String(url));
        expect(target.origin).toBe("https://graph.microsoft.com");
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer " + secret);
        if (target.pathname.endsWith("calendarView")) {
          expect(target.searchParams.get("$filter")).toBe("contains(subject,'Bob''s report')");
        } else {
          expect(target.searchParams.get("$search")).toBe('"subject:review"');
        }
        return Response.json({
          value: [{ subject: "Review", body: secret, webLink: "https://outlook.live.com/view" }],
        });
      });
      for (const id of ["outlook-calendar", "outlook-email"] as const) {
        expect(
          yield* useOutlook(id, token, id === "outlook-email" ? "review" : "Bob's report").pipe(
            Effect.provideService(FetchHttpClient.Fetch, graph),
          ),
        ).toEqual([{ title: "Review", url: "https://outlook.live.com/view" }]);
      }
    }),
);

it.live(
  "requires new consent for restricted OAuth connections and keeps existing access on cancellation",
  () => {
    const registration = vi.fn<typeof fetch>(async (url) => {
      expect(String(url)).toBe("https://open.feishu.cn/open-apis/app/v1/dcr");
      return Response.json({ client_id: "test-feishu" });
    });
    return Effect.gen(function* () {
      const api = yield* SharedPlugins.SharedPlugins;
      const store = yield* ServerSecretStore.ServerSecretStore;
      const existing = {
        id: "gmail",
        source: { kind: "oauth" },
        access: "agents",
        token: secret,
        revision: "old",
        grant: {
          client: { clientId: "one.apps.googleusercontent.com", clientSecret: "client-secret" },
        },
      } as const;
      yield* store.setEncrypted!(
        "core-shared-plugins-v1",
        new TextEncoder().encode(JSON.stringify([existing])),
      );
      expect((yield* api.list).plugins.find((p) => p.id === "gmail")).toMatchObject({
        needsFullAuthorization: true,
      });
      expect(
        yield* api
          .configure({
            action: "save",
            id: existing.id,
            source: existing.source,
            revision: existing.revision,
            access: "full",
          })
          .pipe(Effect.flip),
      ).toMatchObject({ code: "reauth" });
      for (const [id, scope] of [
        ["gmail", "https://mail.google.com/"],
        ["google-drive", "https://www.googleapis.com/auth/drive"],
        ["google-calendar", "https://www.googleapis.com/auth/calendar"],
        ["github", "repo"],
        ["outlook-email", "https://graph.microsoft.com/Mail.Send"],
        ["outlook-calendar", "https://graph.microsoft.com/Calendars.ReadWrite"],
        ["feishu", "mcp-tool:docs:update-doc"],
      ] as const) {
        const grant = yield* api.authorize({
          action: "begin",
          id,
          revision: id === "gmail" ? "old" : null,
          access: "full",
          ...(id === "github"
            ? { client: { clientId: "gh-test", clientSecret: Redacted.make("client-secret") } }
            : id.startsWith("outlook")
              ? { client: { clientId: "ms-test" } }
              : {}),
        });
        if (grant.status !== "pending") return yield* Effect.die("Missing sign-in");
        const url = new URL(grant.url);
        expect(url.searchParams.get("scope")?.split(" ")).toContain(scope);
        expect(url.href).not.toContain("client-secret");
        yield* api.authorize({ action: "cancel", id, requestId: grant.requestId });
      }
      expect((yield* api.list).plugins.find((p) => p.id === "gmail")).toMatchObject({
        access: "agents",
        revision: "old",
      });
      expect(registration).toHaveBeenCalledOnce();
    }).pipe(
      Effect.provide(makeLayer()),
      Effect.provideService(FetchHttpClient.Fetch, registration),
    );
  },
);

it.effect("keeps Outlook mail and calendar actions on their delegated Graph routes", () => {
  const graph = vi.fn<typeof fetch>(async (_url, init) => {
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer " + secret);
    expect(init?.redirect).toBe("error");
    return new Response(null, { status: init?.method === "POST" ? 202 : 204 });
  });
  return Effect.gen(function* () {
    const mail = outlookTools("outlook-email", Redacted.make(secret));
    const calendar = outlookTools("outlook-calendar", Redacted.make(secret));
    expect(
      yield* mail.call("delete_message", { messageId: "../events" }).pipe(Effect.flip),
    ).toMatchObject({ code: "invalid-query" });
    expect(
      yield* mail.call("send_mail", { url: "https://example.org", body: {} }).pipe(Effect.flip),
    ).toMatchObject({ code: "invalid-query" });
    expect(yield* calendar.call("send_mail", { body: {} }).pipe(Effect.flip)).toMatchObject({
      code: "tool-unavailable",
    });
    expect(
      yield* calendar.call("update_event", { eventId: "example" }).pipe(Effect.flip),
    ).toMatchObject({ code: "invalid-query" });
    expect(graph).not.toHaveBeenCalled();
    const message = { message: { subject: "Example" } };
    expect(yield* mail.call("send_mail", { body: message })).toMatchObject({
      content: [{ text: "HTTP 202" }],
    });
    yield* calendar.call("update_event", { eventId: "test=", body: { subject: "Moved" } });
    yield* mail.call("delete_message", { messageId: "test" });
    expect(graph.mock.calls.map(([url, init]) => [String(url), init?.method, init?.body])).toEqual([
      ["https://graph.microsoft.com/v1.0/me/sendMail", "POST", JSON.stringify(message)],
      [
        "https://graph.microsoft.com/v1.0/me/events/test%3D",
        "PATCH",
        JSON.stringify({ subject: "Moved" }),
      ],
      ["https://graph.microsoft.com/v1.0/me/messages/test", "DELETE", undefined],
    ]);
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, graph));
});

it.effect(
  "routes station and ticket queries to different tools and preserves the travel date",
  () => {
    const calls: Request["params"][] = [];
    const upstream = marketplace(
      ["train.search_station", "train.query_train_tickets"],
      (params) => {
        calls.push(params);
        if (params.name === "train.search_station") return { 匹配车站: ["南京南"] };
        if (params.arguments.to_city === "无效") return { error: secret };
        return {
          日期: "2026-12-23",
          车次: [
            {
              车次: "G1",
              出发站: "南京南",
              出发时间: "08:58",
              到达站: "上海虹桥",
              到达时间: "10:00",
              余票: { 一等座: "有", 二等座: 2 },
            },
          ],
        };
      },
    );
    return Effect.gen(function* () {
      const search = (query: string) => useMarketplaceServer("12306", undefined, query);
      expect(yield* search("南京")).toEqual([{ title: "南京南" }]);
      expect(yield* search("南京到上海 2026-12-23")).toEqual([
        {
          title: "G1",
          detail: "2026-12-23 · 南京南 08:58 → 上海虹桥 10:00 · 一等座 有 · 二等座 2",
        },
      ]);
      expect(calls[1]?.arguments).toEqual({
        from_city: "南京",
        to_city: "上海",
        date: "2026-12-23",
      });
      expect(yield* search("南京 上海 12/23").pipe(Effect.flip)).toMatchObject({
        code: "invalid-query",
      });
      expect(calls).toHaveLength(2);
      expect(yield* search("南京 无效").pipe(Effect.flip)).toMatchObject({ code: "unavailable" });
    }).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
  },
);

it.effect("projects only bounded metadata and validated service links from private responses", () =>
  Effect.gen(function* () {
    expect(
      yield* pluginResults("gmail", {
        emails: [
          {
            id: "001",
            payload: { headers: [{ name: "Subject", value: "Subject\nline" }], body: secret },
          },
          {
            subject: "Bad link",
            display_url: "https://mail.google.com.example.org/",
            snippet: secret,
          },
          { subject: "Bad protocol", display_url: "javascript:alert()" },
        ],
      }),
    ).toEqual([
      { title: "Subject line", url: "https://mail.google.com/mail/u/0/#all/001" },
      { title: "Bad link" },
      { title: "Bad protocol" },
    ]);
    const rows = yield* pluginResults("microsoft-learn", {
      results: Array.from({ length: 9 }, () => ({ title: "title", content: "a".repeat(500) })),
    });
    expect(rows).toHaveLength(5);
    expect(rows[0]?.detail).toHaveLength(320);
    expect(yield* pluginResults("notion", { unexpected: secret }).pipe(Effect.flip)).toMatchObject({
      code: "unavailable",
    });
  }),
);
