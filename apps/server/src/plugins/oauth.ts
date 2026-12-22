import {
  isGooglePlugin,
  pluginAuthorizationUrl,
  isOutlookPlugin,
  OAuthPluginId,
  type SharedPluginAuthorizeInput,
  PluginOAuthClient,
  SharedPluginToken,
  SHARED_MCP_SERVERS,
  isSharedPluginError,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { FetchHttpClient } from "effect/http";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { openCallback } from "./oauthLoopback.ts";
import { pluginError } from "./results.ts";

export const Grant = Schema.Struct({
  client: PluginOAuthClient,
  refreshToken: Schema.optionalKey(SharedPluginToken),
  expiresAt: Schema.optionalKey(Schema.Number),
  workspaceName: Schema.optionalKey(Schema.String),
  expanded: Schema.optionalKey(Schema.Boolean),
});
export type Grant = typeof Grant.Type;
export type BeginAuthorization = Extract<SharedPluginAuthorizeInput, { action: "begin" }>;

interface Authority {
  issuer: string;
  token: string;
  registration?: string;
  scope?: string;
  resource?: string;
}

export const feishuToolScopes = [
  "mcp-tool:common:fetch-file-v2",
  "mcp-tool:common:get-user",
  "mcp-tool:common:search-user",
  "mcp-tool:docs:search-doc",
  "mcp-tool:docs:create-doc",
  "mcp-tool:docs:fetch-doc",
  "mcp-tool:docs:update-doc",
  "mcp-tool:docs:get-comments",
  "mcp-tool:docs:add-comments",
  "mcp-tool:docs:list-docs-v2",
  "mcp-tool:im:search-groups",
  "mcp-tool:im:get-group-members",
  "mcp-tool:im:get-messages",
  "mcp-tool:im:get-thread-messages",
  "mcp-tool:im:search-messages",
  "mcp-tool:im:get-read-status",
] as const;

export function needsExpandedGrant(id: OAuthPluginId) {
  return id === "github" || id === "feishu" || isGooglePlugin(id) || isOutlookPlugin(id);
}

function authority(id: OAuthPluginId, full = false): Authority {
  switch (id) {
    case "notion":
    case "canva": {
      const base = new URL(SHARED_MCP_SERVERS[id].url).origin;
      return {
        issuer: base,
        token: base + "/token",
        registration: base + "/register",
        ...(id === "notion" ? { scope: "default" } : {}),
        resource: SHARED_MCP_SERVERS[id].url,
      };
    }
    case "feishu":
      return {
        issuer: "https://accounts.feishu.cn/mcp",
        registration: "https://open.feishu.cn/open-apis/app/v1/dcr",
        token: "https://accounts.feishu.cn/oauth/v3/token",
        scope: full
          ? [...feishuToolScopes, "offline_access"].join(" ")
          : "mcp-tool:docs:search-doc offline_access",
        resource: SHARED_MCP_SERVERS.feishu.url,
      };
    case "github":
      return {
        issuer: "https://github.com/login/oauth",
        token: "https://github.com/login/oauth/access_token",
        ...(full
          ? {
              scope: "repo read:org workflow gist notifications read:user project write:discussion",
            }
          : {}),
      };
    case "google-drive":
    case "google-calendar":
    case "gmail":
      return {
        issuer: "https://accounts.google.com",
        token: "https://oauth2.googleapis.com/token",
        scope: full
          ? id === "gmail"
            ? "https://mail.google.com/ https://www.googleapis.com/auth/gmail.settings.basic"
            : "https://www.googleapis.com/auth/" + (id === "google-calendar" ? "calendar" : "drive")
          : "https://www.googleapis.com/auth/" +
            (id === "google-calendar" ? "calendar.events" : id === "gmail" ? "gmail" : "drive") +
            ".readonly",
      };
    case "outlook-email":
    case "outlook-calendar":
      return {
        issuer: "https://login.microsoftonline.com/common/v2.0",
        token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        scope: full
          ? "offline_access " +
            (id === "outlook-email"
              ? "https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send"
              : "https://graph.microsoft.com/Calendars.ReadWrite")
          : "offline_access https://graph.microsoft.com/" +
            (id === "outlook-email" ? "Mail.ReadBasic" : "Calendars.ReadBasic"),
      };
  }
}

const registration = Schema.Struct({
  client_id: PluginOAuthClient.fields.clientId,
  token_endpoint_auth_method: Schema.optionalKey(Schema.Literal("none")),
  redirect_uris: Schema.optionalKey(Schema.Array(Schema.String)),
});
const tokens = Schema.Struct({
  access_token: SharedPluginToken,
  token_type: Schema.optionalKey(Schema.String),
  refresh_token: Schema.optionalKey(SharedPluginToken),
  expires_in: Schema.optionalKey(Schema.Number),
  workspace_name: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const encodeRegistration = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const post = Effect.fn("PluginOAuth.post")(function* (
  url: string,
  body: URLSearchParams | Record<string, unknown>,
  registrationRequest = false,
) {
  const send = yield* FetchHttpClient.Fetch;
  const payload =
    body instanceof URLSearchParams
      ? body.toString()
      : yield* encodeRegistration(body).pipe(Effect.mapError(() => pluginError("client-setup")));
  return yield* Effect.tryPromise({
    try: async (signal) => {
      const form = body instanceof URLSearchParams;
      const response = await send(url, {
        method: "POST",
        redirect: "error",
        headers: {
          Accept: "application/json",
          "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json",
        },
        body: payload,
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      });
      if (response.status === 429) throw pluginError("rate-limit");
      if (response.status >= 500) throw pluginError("network");
      const data: unknown = await response.json().catch(() => undefined);
      const error = Predicate.isObject(data) ? data.error : undefined;
      if (!response.ok || error) {
        if (registrationRequest || error === "invalid_client" || error === "unauthorized_client")
          throw pluginError("client-setup");
        if (error === "access_denied") throw pluginError("authorization-denied");
        throw pluginError("reauth");
      }
      return data;
    },
    catch: (e) => (isSharedPluginError(e) ? e : pluginError("network")),
  });
});

const clientFor = Effect.fn("PluginOAuth.clientFor")(function* (
  id: OAuthPluginId,
  endpoint: Authority,
  redirectUri: string,
  supplied: PluginOAuthClient | undefined,
) {
  if (!endpoint.registration) {
    if (
      !supplied ||
      (isGooglePlugin(id) &&
        (!supplied.clientId.endsWith(".apps.googleusercontent.com") || !supplied.clientSecret)) ||
      (isOutlookPlugin(id) && supplied.clientSecret) ||
      (id === "github" && !supplied.clientSecret)
    )
      return yield* pluginError("client-setup");
    return supplied;
  }
  if (supplied) return yield* pluginError("client-setup");
  const res = yield* post(
    endpoint.registration,
    {
      client_name: "Core",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      ...(endpoint.scope ? { scope: endpoint.scope } : {}),
    },
    true,
  );
  const client = yield* Schema.decodeUnknownEffect(registration)(res).pipe(
    Effect.mapError(() => pluginError("client-setup")),
  );
  if (client.redirect_uris && !client.redirect_uris.includes(redirectUri))
    return yield* pluginError("client-setup");
  return { clientId: client.client_id };
});

const exchange = Effect.fn("PluginOAuth.exchange")(function* (
  id: OAuthPluginId,
  client: PluginOAuthClient,
  grant: Record<string, string>,
  previous?: Grant,
  expanded = previous?.expanded ?? false,
) {
  const endpoint = authority(id);
  const raw = yield* post(
    endpoint.token,
    new URLSearchParams({
      client_id: client.clientId,
      ...(client.clientSecret ? { client_secret: Redacted.value(client.clientSecret) } : {}),
      ...(endpoint.resource ? { resource: endpoint.resource } : {}),
      ...grant,
    }),
  );
  const result = yield* Schema.decodeUnknownEffect(tokens)(raw).pipe(
    Effect.mapError(() => pluginError("reauth")),
  );
  if (result.token_type && result.token_type.toLowerCase() !== "bearer")
    return yield* pluginError("reauth");
  const refreshToken = result.refresh_token ?? previous?.refreshToken;
  const workspaceName =
    id === "notion"
      ? result.workspace_name
          ?.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
          .trim()
          .slice(0, 120)
          .toWellFormed() || previous?.workspaceName
      : undefined;
  const now = yield* Clock.currentTimeMillis;
  return {
    token: result.access_token,
    grant: {
      client,
      ...(expanded ? { expanded: true } : {}),
      ...(refreshToken ? { refreshToken } : {}),
      ...(workspaceName ? { workspaceName } : {}),
      ...(result.expires_in !== undefined ? { expiresAt: now + result.expires_in * 1000 } : {}),
    } satisfies Grant,
  };
});

export const refreshGrant = Effect.fn("PluginOAuth.refresh")(function* (
  id: OAuthPluginId,
  current: Grant,
) {
  if (!current.refreshToken) return yield* pluginError("reauth");
  return yield* exchange(
    id,
    current.client,
    {
      grant_type: "refresh_token",
      refresh_token: Redacted.value(current.refreshToken),
    },
    current,
  );
});

export const requestGrant = Effect.fn("PluginOAuth.requestGrant")(function* (
  input: BeginAuthorization,
  ready: Deferred.Deferred<string, ReturnType<typeof pluginError>>,
) {
  const { id } = input;
  const expanded = input.access === "full" && needsExpandedGrant(id);
  const endpoint = authority(id, expanded);
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const state = Base64Url.encode(
    yield* random.randomBytes(32).pipe(Effect.mapError(() => pluginError("storage"))),
  );
  const verifier = Base64Url.encode(
    yield* random.randomBytes(64).pipe(Effect.mapError(() => pluginError("storage"))),
  );
  const challenge = Base64Url.encode(
    yield* digest
      .digest(Digest.sha256, new TextEncoder().encode(verifier))
      .pipe(Effect.mapError(() => pluginError("storage"))),
  );
  const callback = yield* openCallback(state, endpoint.issuer, isOutlookPlugin(id));
  const client = yield* clientFor(id, endpoint, callback.redirectUri, input.client);
  const url = new URL(pluginAuthorizationUrl(id));
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: callback.redirectUri,
    response_type: "code",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(endpoint.scope ? { scope: endpoint.scope } : {}),
    ...(endpoint.resource ? { resource: endpoint.resource } : {}),
    ...(isGooglePlugin(id) ? { access_type: "offline", prompt: "consent" } : {}),
    ...(isOutlookPlugin(id) ? { prompt: "select_account" } : {}),
  }).toString();
  yield* Deferred.succeed(ready, url.href);
  return yield* exchange(
    id,
    client,
    {
      grant_type: "authorization_code",
      code: yield* callback.receive,
      redirect_uri: callback.redirectUri,
      code_verifier: verifier,
    },
    undefined,
    expanded,
  );
});
