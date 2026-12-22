import {
  SharedPluginAccess,
  EnabledPluginAccess,
  type SharedPluginCallInput,
  type SharedPluginOutput,
  type SharedPluginTools,
  type SharedPluginToolsInput,
  type SharedPluginError,
  isOAuthPlugin,
  isSharedMcpId,
  isGooglePlugin,
  isOutlookPlugin,
  SharedPluginId,
  SharedPluginSource,
  SharedPluginToken,
  sharedPluginIsPublic,
  type SharedPluginAuthorization,
  type SharedPluginAuthorizeInput,
  type SharedPluginCatalog,
  type SharedPluginConfigureInput,
  type SharedPluginResult,
  type SharedPluginSearch,
  type SharedPluginSearchInput,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { describeTools, makeResultPages, toolOutput } from "./toolResults.ts";
import { openMarketplace, useMarketplaceServer } from "./marketplace.ts";
import {
  Grant,
  needsExpandedGrant,
  refreshGrant,
  requestGrant,
  type BeginAuthorization,
} from "./oauth.ts";
import { outlookTools, useOutlook } from "./outlook.ts";
import { pluginError } from "./results.ts";

const Connection = Schema.Struct({
  id: SharedPluginId,
  revision: Schema.String,
  source: SharedPluginSource,
  access: SharedPluginAccess,
  token: Schema.optionalKey(SharedPluginToken),
  grant: Schema.optionalKey(Grant),
  resume: Schema.optionalKey(EnabledPluginAccess),
});
type Connection = typeof Connection.Type;
const vault = "core-shared-plugins-v1";
// A legacy reference was never a grant to Core. Drop only that entry, preserving independent connections.
const legacy = Schema.Struct({ source: Schema.Struct({ kind: Schema.Literal("codex") }) });
const decode = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.Union([Connection, legacy]))),
);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Connection)));
const encodeArguments = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const storageError = () => pluginError("storage");
type Results = Effect.Effect<readonly SharedPluginResult[], SharedPluginError>;
type Pending = {
  requestId: string;
  finished: Deferred.Deferred<void, SharedPluginError>;
  fiber: Fiber.Fiber<void>;
};
export class SharedPlugins extends Context.Service<
  SharedPlugins,
  {
    readonly list: Effect.Effect<SharedPluginCatalog, SharedPluginError>;
    readonly authorize: (
      input: SharedPluginAuthorizeInput,
    ) => Effect.Effect<SharedPluginAuthorization, SharedPluginError>;
    readonly configure: (
      input: SharedPluginConfigureInput,
    ) => Effect.Effect<SharedPluginCatalog, SharedPluginError>;
    readonly search: (input: SharedPluginSearchInput) => Results;
    readonly listForAgents: Effect.Effect<
      { plugins: readonly SharedPluginId[]; fullAccess: readonly SharedPluginId[] },
      SharedPluginError
    >;
    readonly searchForAgent: (input: SharedPluginSearch) => Results;
    readonly tools: (
      input: SharedPluginToolsInput,
      revision?: string,
    ) => Effect.Effect<SharedPluginTools, SharedPluginError>;
    readonly callForAgent: <R>(
      input: SharedPluginCallInput,
      session: string,
      check: (readOnly: boolean) => Effect.Effect<void, SharedPluginError, R>,
    ) => Effect.Effect<SharedPluginOutput, SharedPluginError, R>;
  }
>()("t3/plugins/SharedPlugins") {}

const clientFor = (saved: readonly Connection[], id: SharedPluginId) => {
  if (!isGooglePlugin(id) && !isOutlookPlugin(id) && id !== "github") return;
  return (
    saved.find((x) => x.grant && x.id === id)?.grant?.client ??
    saved.find(
      (x) =>
        x.grant &&
        ((isGooglePlugin(id) && isGooglePlugin(x.id)) ||
          (isOutlookPlugin(id) && isOutlookPlugin(x.id))),
    )?.grant?.client
  );
};

const needsFullAuthorization = (item: Connection) =>
  item.source.kind === "oauth" &&
  isOAuthPlugin(item.id) &&
  needsExpandedGrant(item.id) &&
  !item.grant?.expanded;

const describe = (saved: readonly Connection[]): SharedPluginCatalog => ({
  plugins: SharedPluginId.literals.map((id) => {
    const item = saved.find((plugin) => plugin.id === id);
    return {
      id,
      revision: item?.revision ?? null,
      access: item?.access ?? "off",
      source: item?.source ?? { kind: isOAuthPlugin(id) && id !== "github" ? "oauth" : "mcp" },
      hasToken: item?.token !== undefined,
      hasClient: Boolean(clientFor(saved, id)),
      ...(item && needsFullAuthorization(item) ? { needsFullAuthorization: true } : {}),
      ...(item?.grant?.workspaceName ? { workspaceName: item.grant.workspaceName } : {}),
      ...(item?.resume ? { resume: item.resume } : {}),
    };
  }),
});

const make = Effect.gen(function* () {
  const store = yield* ServerSecretStore;
  const scope = yield* Effect.scope;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const writes = yield* Semaphore.make(1);
  const refreshes = yield* Semaphore.make(1);
  const requests = yield* Semaphore.make(3);
  const pages = yield* makeResultPages;
  const pending = new Map<SharedPluginId, Pending>();
  const uuid = random.uuidV4().pipe(Effect.mapError(storageError));

  const load = Effect.gen(function* () {
    if (!store.getEncrypted) return yield* storageError();
    const bytes = yield* store.getEncrypted(vault).pipe(Effect.mapError(storageError));
    if (Option.isNone(bytes)) return [];
    const saved = yield* decode(new TextDecoder().decode(bytes.value)).pipe(
      Effect.mapError(storageError),
    );
    return saved.filter((entry): entry is Connection => "id" in entry);
  });
  const list = load.pipe(Effect.map(describe));

  const commit = Effect.fn("SharedPlugins.commit")(function* (
    input: { id: SharedPluginId; revision: string | null },
    item?: Connection,
    keepGrant = false,
  ) {
    const saved = yield* load;
    const current = saved.find((c) => c.id === input.id);
    if (input.revision !== (current?.revision ?? null)) return yield* pluginError("changed");
    const next = saved.filter((c) => c.id !== input.id);
    if (item)
      next.push(
        keepGrant && current?.grant
          ? { ...item, grant: current.grant, token: current.token! }
          : item,
      );
    if (next.length === 0) {
      if (saved.length) yield* store.remove(vault).pipe(Effect.mapError(storageError));
    } else {
      if (!store.setEncrypted) return yield* storageError();
      const json = yield* encode(next).pipe(Effect.mapError(storageError));
      yield* store
        .setEncrypted(vault, new TextEncoder().encode(json))
        .pipe(Effect.mapError(storageError));
    }
    return describe(next);
  }, writes.withPermits(1));

  const withinDeadline = Effect.timeoutOrElse({
    duration: "45 seconds",
    orElse: () => Effect.fail(pluginError("network")),
  });

  const run = Effect.fn("SharedPlugins.run")(function* (item: Connection, query?: string) {
    if (isSharedMcpId(item.id) && item.access === "full" && !query) {
      yield* openMarketplace(item.id, item.token, item.source.kind === "oauth", true).pipe(
        Effect.scoped,
      );
      return [];
    }
    if (isSharedMcpId(item.id))
      return yield* useMarketplaceServer(item.id, item.token, query, item.source.kind === "oauth");
    if (!item.token || !item.grant) return yield* pluginError("reauth");
    return yield* useOutlook(item.id, item.token, query);
  });

  const refresh = Effect.fn("SharedPlugins.refresh")(function* (item: Connection, forced = false) {
    const instant = yield* Clock.currentTimeMillis;
    if (
      !item.grant ||
      (!forced && (item.grant.expiresAt === undefined || item.grant.expiresAt > instant + 60_000))
    )
      return item;
    const latest = (yield* load).find((row) => row.id === item.id);
    if (!latest || latest.revision !== item.revision) return yield* pluginError("changed");
    if (!isOAuthPlugin(latest.id) || !latest.grant || !latest.token || !item.token)
      return yield* pluginError("reauth");
    if (Redacted.value(latest.token) !== Redacted.value(item.token)) return latest;
    const updated = { ...latest, ...(yield* refreshGrant(latest.id, latest.grant)) };
    yield* commit(latest, updated);
    return updated;
  }, refreshes.withPermits(1));

  const verifiedRun = Effect.fn("SharedPlugins.verifiedRun")(function* (
    item: Connection,
    query?: string,
  ) {
    const current = yield* refresh(item);
    return yield* run(current, query).pipe(
      Effect.catchIf(
        (error) =>
          error.code === "reauth" && Boolean(current.grant?.refreshToken) && current === item,
        () => refresh(current, true).pipe(Effect.flatMap((updated) => run(updated, query))),
      ),
    );
  });

  const configure = Effect.fn("SharedPlugins.configure")(function* (
    input: SharedPluginConfigureInput,
  ) {
    if (input.action === "forget") return yield* commit(input);
    const { id, access, source } = input;
    const previous = (yield* load).find((c) => c.id === id);
    if (input.revision !== (previous?.revision ?? null)) return yield* pluginError("changed");
    const revision = yield* uuid;
    if (access === "off") {
      if (!previous || input.token) return yield* pluginError("disabled");
      return yield* commit(
        input,
        {
          ...previous,
          revision,
          access,
          resume: previous.access === "off" ? (previous.resume ?? "manual") : previous.access,
        },
        true,
      );
    }
    if (previous && previous.source.kind === source.kind && !input.token) {
      if (access === "full" && needsFullAuthorization(previous))
        return yield* pluginError("reauth");
      if (previous.access === "off" || (access === "full" && previous.access !== "full"))
        yield* verifiedRun({ ...previous, access }).pipe(withinDeadline);
      return yield* commit(input, { ...previous, access, revision, resume: access }, true);
    }
    if (
      source.kind !== "mcp" ||
      !isSharedMcpId(id) ||
      (!sharedPluginIsPublic(id) && id !== "amap" && id !== "github" && id !== "feishu")
    )
      return yield* pluginError("source");
    if (sharedPluginIsPublic(id) === Boolean(input.token)) return yield* pluginError("credentials");
    const item = { id, access, revision, source, ...(input.token ? { token: input.token } : {}) };
    yield* run(item).pipe(withinDeadline);
    return yield* commit(input, item);
  });

  const authorizeConnection = Effect.fn("SharedPlugins.authorizeConnection")(function* (
    input: BeginAuthorization,
    ready: Deferred.Deferred<string, SharedPluginError>,
  ) {
    const credentials = yield* requestGrant(input, ready);
    const item: Connection = {
      id: input.id,
      source: { kind: "oauth" },
      access: input.access,
      revision: yield* uuid,
      ...credentials,
    };
    yield* run(item).pipe(withinDeadline);
    yield* commit(input, item);
  });

  const authorize = Effect.fn("SharedPlugins.authorize")(function* (
    input: SharedPluginAuthorizeInput,
  ): Effect.fn.Return<SharedPluginAuthorization, SharedPluginError> {
    const { id } = input;
    if (input.action !== "begin") {
      const current = pending.get(id);
      if (current?.requestId !== input.requestId)
        return yield* pluginError("authorization-expired");
      if (input.action === "cancel") {
        pending.delete(id);
        yield* Fiber.interrupt(current.fiber);
        return { status: "cancelled" };
      }
      yield* Deferred.await(current.finished);
      if (pending.get(id) === current) pending.delete(id);
      return { status: "connected" };
    }
    const saved = yield* load;
    if ((saved.find((c) => c.id === id)?.revision ?? null) !== input.revision)
      return yield* pluginError("changed");
    const client = input.client ?? clientFor(saved, id);
    const requestId = yield* uuid;
    const ready = yield* Deferred.make<string, SharedPluginError>();
    const finished = yield* Deferred.make<void, SharedPluginError>();
    const expired = pluginError("authorization-expired");
    const fail = (error: SharedPluginError) =>
      Deferred.fail(ready, error).pipe(
        Effect.andThen(Deferred.fail(finished, error)),
        Effect.asVoid,
      );
    const fiber = yield* authorizeConnection(
      { ...input, ...(client ? { client } : {}) },
      ready,
    ).pipe(
      Effect.timeoutOrElse({ duration: "10 minutes", orElse: () => Effect.fail(expired) }),
      Effect.provideService(SecureRandom.SecureRandom, random),
      Effect.provideService(Digest.Digest, digest),
      Effect.scoped,
      Effect.matchEffect({
        onFailure: fail,
        onSuccess: () => Deferred.succeed(finished, undefined).pipe(Effect.asVoid),
      }),
      Effect.onInterrupt(() => fail(expired)),
      Effect.catchCause(() => fail(pluginError("unavailable"))),
      Effect.forkIn(scope),
    );
    const previous = pending.get(id);
    pending.set(id, { requestId, finished, fiber });
    if (previous) yield* Fiber.interrupt(previous.fiber);
    const url = yield* Deferred.await(ready);
    return { status: "pending", requestId, url };
  });

  const search = Effect.fn("SharedPlugins.searchWithAccess")(
    function* (
      input: SharedPluginSearch,
      caller: { kind: "agent" } | { kind: "manual"; revision: string | null },
    ) {
      const current = load.pipe(Effect.map((all) => all.find((row) => row.id === input.id)));
      const item = yield* current;
      if (!item || item.access === "off") return yield* pluginError("disabled");
      if (caller.kind === "manual") {
        if (item.revision !== caller.revision) return yield* pluginError("changed");
      } else if (item.access !== "agents" && item.access !== "full")
        return yield* pluginError("disabled");
      const results = yield* verifiedRun(item, input.query);
      if ((yield* current)?.revision !== item.revision) return yield* pluginError("changed");
      return results;
    },
    requests.withPermits(1),
    withinDeadline,
  );

  const active = Effect.fn("SharedPlugins.fullConnection")(function* (
    id: SharedPluginId,
    revision?: string,
  ) {
    const item = (yield* load).find((x) => x.id === id);
    if (revision !== undefined && item?.revision !== revision) return yield* pluginError("changed");
    if (!item || item.access === "off" || item.access === "manual")
      return yield* pluginError("disabled");
    if (item.access !== "full") return yield* pluginError("full-access-required");
    if (needsFullAuthorization(item)) return yield* pluginError("reauth");
    return item;
  });

  const connect = Effect.fn("SharedPlugins.connect")(function* (item: Connection) {
    const { id, token } = item;
    if (isSharedMcpId(id))
      return yield* openMarketplace(id, token, item.source.kind === "oauth", true);
    if (!token || !item.grant) return yield* pluginError("reauth");
    return outlookTools(id, token);
  });

  const discover = Effect.fn("SharedPlugins.discover")(function* (item: Connection) {
    let current = yield* refresh(item);
    const transport = yield* connect(current).pipe(
      Effect.catchIf(
        (error) =>
          error.code === "reauth" && Boolean(current.grant?.refreshToken) && current === item,
        () =>
          refresh(current, true).pipe(
            Effect.flatMap((updated) => {
              current = updated;
              return connect(updated);
            }),
          ),
      ),
    );
    return { ...transport, token: current.token };
  });

  const tools = Effect.fn("SharedPlugins.tools")(
    function* (input: SharedPluginToolsInput, revision?: string) {
      const item = yield* active(input.plugin, revision);
      const remote = yield* discover(item);
      yield* active(item.id, item.revision);
      const result = describeTools(input, remote.tools, remote.token);
      if (input.tool && result.total === 0) return yield* pluginError("tool-unavailable");
      return result;
    },
    Effect.scoped,
    requests.withPermits(1),
    withinDeadline,
  );

  const callForAgent = Effect.fn("SharedPlugins.callForAgent")(
    function* <R>(
      input: SharedPluginCallInput,
      session: string,
      check: (readOnly: boolean) => Effect.Effect<void, SharedPluginError, R>,
    ) {
      const { plugin, tool } = input;
      const item = yield* active(plugin);
      const { revision } = item;
      if (input.cursor) return yield* pages.next(input, session, revision);
      const args = input.arguments ?? {};
      const encoded = yield* encodeArguments(args).pipe(
        Effect.mapError(() => pluginError("invalid-query")),
      );
      if (encoded.length > 1024 * 1024) return yield* pluginError("invalid-query");
      const remote = yield* discover(item).pipe(withinDeadline);
      const action = remote.tools.find((t) => t.name === tool);
      if (!action) return yield* pluginError("tool-unavailable");
      yield* check(
        action.annotations?.readOnlyHint === true && action.annotations.destructiveHint !== true,
      );
      yield* active(plugin, revision);
      // Refresh only while discovering tools. An interrupted call may already have committed.
      const submitted: Effect.Effect<Record<string, unknown>, SharedPluginError> = remote.call(
        tool,
        args,
      );
      const response = yield* submitted.pipe(
        Effect.timeoutOrElse({
          duration: "65 seconds",
          orElse: () => Effect.fail(pluginError("outcome-unknown")),
        }),
        Effect.mapError((error) =>
          error.code === "network" || error.code === "unavailable"
            ? pluginError("outcome-unknown")
            : error,
        ),
      );
      yield* active(plugin, revision);
      const output = toolOutput(response, remote.token);
      return yield* pages.first({ session, plugin, revision, tool, output });
    },
    Effect.scoped,
    requests.withPermits(1),
  );

  return SharedPlugins.of({
    list,
    tools,
    callForAgent,
    configure,
    authorize,
    search: Effect.fn("SharedPlugins.search")((input: SharedPluginSearchInput) =>
      search(input, { kind: "manual", revision: input.revision }),
    ),
    listForAgents: list.pipe(
      Effect.map(({ plugins }) => ({
        plugins: plugins
          .filter((p) => p.access === "agents" || p.access === "full")
          .map((p) => p.id),
        fullAccess: plugins.filter((p) => p.access === "full").map((p) => p.id),
      })),
    ),
    searchForAgent: Effect.fn("SharedPlugins.searchForAgent")((input: SharedPluginSearch) =>
      search(input, { kind: "agent" }),
    ),
  });
});
export const layer = Layer.effect(SharedPlugins, make);
