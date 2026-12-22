import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const OAuthPluginId = Schema.Literals([
  "notion",
  "feishu",
  "canva",
  "google-drive",
  "gmail",
  "google-calendar",
  "outlook-email",
  "outlook-calendar",
  "github",
]);
export type OAuthPluginId = typeof OAuthPluginId.Type;
export const isOAuthPlugin = Schema.is(OAuthPluginId);
export const isGooglePlugin = (id: SharedPluginId) =>
  id === "gmail" || id === "google-calendar" || id === "google-drive";
export const isOutlookPlugin = (id: SharedPluginId) =>
  id === "outlook-calendar" || id === "outlook-email";

export const pluginAuthorizationUrl = (id: OAuthPluginId) => {
  switch (id) {
    case "notion":
    case "canva":
      return new URL(SHARED_MCP_SERVERS[id].url).origin + "/authorize";
    case "feishu":
      return "https://accounts.feishu.cn/oauth/v2/mcp/authorize";
    case "github":
      return "https://github.com/login/oauth/authorize";
    case "google-drive":
    case "google-calendar":
    case "gmail":
      return "https://accounts.google.com/o/oauth2/v2/auth";
    case "outlook-email":
    case "outlook-calendar":
      return "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
  }
};

const RemoteId = Schema.Literals([
  "notion",
  "google-drive",
  "gmail",
  "google-calendar",
  "canva",
  "github",
  "microsoft-learn",
  "amap",
  "feishu",
  "12306",
  "weather",
  "arxiv",
  "openalex",
  "huggingface",
]);
export type SharedMcpId = typeof RemoteId.Type;
export const isSharedMcpId = Schema.is(RemoteId);

export const SharedPluginId = Schema.Literals([
  ...RemoteId.literals,
  "outlook-email",
  "outlook-calendar",
]);
export type SharedPluginId = typeof SharedPluginId.Type;

export const SHARED_PLUGIN_NAMES: Readonly<Record<SharedPluginId, string>> = {
  github: "GitHub",
  notion: "Notion",
  "google-drive": "Google Drive",
  gmail: "Gmail",
  "google-calendar": "Google Calendar",
  "outlook-email": "Outlook Email",
  "outlook-calendar": "Outlook Calendar",
  canva: "Canva",
  "microsoft-learn": "Microsoft Learn",
  amap: "高德地图",
  feishu: "飞书云文档",
  "12306": "12306 车票",
  weather: "城市天气",
  arxiv: "arXiv",
  openalex: "OpenAlex",
  huggingface: "Hugging Face",
};

const registry = (name: string) =>
  "https://registry.modelcontextprotocol.io/?q=" + encodeURIComponent(name);

const googleMcp = (service: string) =>
  ({
    publisher: "Google",
    url: "https://" + service + "mcp.googleapis.com/mcp/v1",
    listing: "https://developers.google.com/workspace/guides/configure-mcp-servers",
    credential: "OAuth",
  }) as const;

export const SHARED_MCP_SERVERS = {
  notion: {
    publisher: "Notion",
    url: "https://mcp.notion.com/mcp",
    listing: "https://developers.notion.com/guides/mcp/get-started-with-mcp",
    credential: "OAuth",
  },
  canva: {
    publisher: "Canva",
    url: "https://mcp.canva.com/mcp",
    listing: "https://www.canva.dev/docs/apps/mcp/",
    credential: "OAuth",
  },
  gmail: googleMcp("gmail"),
  "google-drive": googleMcp("drive"),
  "google-calendar": googleMcp("calendar"),
  "12306": {
    publisher: "boy-373",
    url: "https://mcp.pianam.cn/train-mcp/mcp",
    listing: registry("cn.pianam.mcp/12306-train-mcp"),
    credential: null,
  },
  weather: {
    publisher: "boy-373",
    url: "https://mcp.pianam.cn/weather-mcp/mcp",
    listing: registry("cn.pianam.mcp/weather-mcp-china"),
    credential: null,
  },
  amap: {
    publisher: "高德开放平台",
    url: "https://mcp.amap.com/mcp",
    listing: "https://lbs.amap.com/api/mcp-server/gettingstarted",
    credential: "Web 服务 API Key",
  },
  feishu: {
    publisher: "飞书开放平台",
    url: "https://mcp.feishu.cn/mcp",
    listing: "https://open.feishu.cn/document/mcp_open_tools/supported-tools",
    credential: "User Access Token",
  },
  arxiv: {
    publisher: "cyanheads",
    url: "https://arxiv.caseyjhand.com/mcp",
    listing: registry("io.github.cyanheads/arxiv-mcp-server"),
    credential: null,
  },
  openalex: {
    publisher: "cyanheads",
    url: "https://openalex.caseyjhand.com/mcp",
    listing: registry("io.github.cyanheads/openalex-mcp-server"),
    credential: null,
  },
  huggingface: {
    publisher: "Hugging Face",
    url: "https://huggingface.co/mcp",
    listing: registry("co.huggingface/hf-mcp-server"),
    credential: null,
  },
  github: {
    publisher: "GitHub",
    url: "https://api.githubcopilot.com/mcp/",
    listing: "https://github.com/github/github-mcp-server",
    credential: "Personal Access Token",
  },
  "microsoft-learn": {
    publisher: "Microsoft",
    url: "https://learn.microsoft.com/api/mcp",
    listing: registry("com.microsoft/microsoft-learn-mcp"),
    credential: null,
  },
} as const satisfies Record<
  SharedMcpId,
  {
    publisher: string;
    url: string;
    listing: string;
    credential: string | null;
  }
>;

export const sharedPluginIsCommunity = (id: SharedPluginId) =>
  id === "12306" || id === "weather" || id === "arxiv" || id === "openalex";

export const sharedPluginIsPublic = (id: SharedPluginId) =>
  isSharedMcpId(id) && SHARED_MCP_SERVERS[id].credential === null;

export const EnabledPluginAccess = Schema.Literals(["manual", "agents", "full"]);
export const SharedPluginAccess = Schema.Literals(["off", ...EnabledPluginAccess.literals]);
export type SharedPluginAccess = typeof SharedPluginAccess.Type;

export const SharedPluginSource = Schema.Struct({ kind: Schema.Literals(["mcp", "oauth"]) });
export type SharedPluginSource = typeof SharedPluginSource.Type;

const pluginIdentity = {
  id: SharedPluginId,
  revision: Schema.NullOr(Schema.String),
};
export const SharedPluginEntry = Schema.Struct({
  ...pluginIdentity,
  source: SharedPluginSource,
  access: SharedPluginAccess,
  hasToken: Schema.Boolean,
  hasClient: Schema.optionalKey(Schema.Boolean),
  workspaceName: Schema.optionalKey(Schema.String),
  resume: Schema.optionalKey(EnabledPluginAccess),
  needsFullAuthorization: Schema.optionalKey(Schema.Boolean),
});
export type SharedPluginEntry = typeof SharedPluginEntry.Type;

export const SharedPluginCatalog = Schema.Struct({
  plugins: Schema.Array(SharedPluginEntry),
});
export type SharedPluginCatalog = typeof SharedPluginCatalog.Type;

export const SharedPluginToken = Schema.RedactedFromValue(
  Schema.String.check(Schema.isMaxLength(8192), Schema.isPattern(/^[!-~]+$/)),
);
export const PluginOAuthClient = Schema.Struct({
  clientId: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_.-]{1,512}$/)),
  clientSecret: Schema.optionalKey(SharedPluginToken),
});
export type PluginOAuthClient = typeof PluginOAuthClient.Type;

export const SharedPluginAuthorizeInput = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("begin"),
    id: OAuthPluginId,
    revision: Schema.NullOr(Schema.String),
    access: EnabledPluginAccess,
    client: Schema.optionalKey(PluginOAuthClient),
  }),
  Schema.Struct({
    action: Schema.Literals(["wait", "cancel"]),
    id: OAuthPluginId,
    requestId: Schema.String,
  }),
]);
export type SharedPluginAuthorizeInput = typeof SharedPluginAuthorizeInput.Type;
export const SharedPluginAuthorization = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("pending"),
    requestId: Schema.String,
    url: Schema.String,
  }),
  Schema.Struct({ status: Schema.Literals(["connected", "cancelled"]) }),
]);
export type SharedPluginAuthorization = typeof SharedPluginAuthorization.Type;

export const SharedPluginConfigureInput = Schema.Union([
  Schema.Struct({
    ...pluginIdentity,
    action: Schema.Literal("save"),
    source: SharedPluginSource,
    access: SharedPluginAccess,
    token: Schema.optionalKey(SharedPluginToken),
  }),
  Schema.Struct({ ...pluginIdentity, action: Schema.Literal("forget") }),
]);
export type SharedPluginConfigureInput = typeof SharedPluginConfigureInput.Type;

export const SharedPluginQuery = TrimmedNonEmptyString.check(Schema.isMaxLength(250));
export const SharedPluginSearch = Schema.Struct({ id: SharedPluginId, query: SharedPluginQuery });
export type SharedPluginSearch = typeof SharedPluginSearch.Type;
export const SharedPluginSearchInput = Schema.Struct({
  ...pluginIdentity,
  query: SharedPluginQuery,
});
export type SharedPluginSearchInput = typeof SharedPluginSearchInput.Type;

export const SharedPluginResult = Schema.Struct({
  title: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
});
export type SharedPluginResult = typeof SharedPluginResult.Type;

const toolName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256));
const toolOffset = Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));
export const SharedPluginInspect = Schema.Struct({
  id: SharedPluginId,
  revision: Schema.String,
  offset: toolOffset,
});
export const SharedPluginToolsInput = Schema.Struct({
  plugin: SharedPluginId,
  tool: Schema.optionalKey(toolName),
  query: Schema.optionalKey(SharedPluginQuery),
  offset: toolOffset,
});
export type SharedPluginToolsInput = typeof SharedPluginToolsInput.Type;
export const SharedPluginTools = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: toolName,
      description: Schema.String,
      readOnly: Schema.optionalKey(Schema.Boolean),
      destructive: Schema.optionalKey(Schema.Boolean),
      inputSchema: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
  total: Schema.Int,
  nextOffset: Schema.optionalKey(Schema.Int),
});
export type SharedPluginTools = typeof SharedPluginTools.Type;

export const SharedPluginCallInput = Schema.Struct({
  plugin: SharedPluginId,
  tool: toolName,
  arguments: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  cursor: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
});
export type SharedPluginCallInput = typeof SharedPluginCallInput.Type;
export const SharedPluginOutput = Schema.Struct({
  content: Schema.String,
  isError: Schema.optionalKey(Schema.Boolean),
  nextCursor: Schema.optionalKey(Schema.String),
});
export type SharedPluginOutput = typeof SharedPluginOutput.Type;

export class SharedPluginError extends Schema.TaggedError<SharedPluginError>()(
  "SharedPluginError",
  {
    code: Schema.Literals([
      "disabled",
      "authorization-denied",
      "authorization-expired",
      "client-setup",
      "callback",
      "credentials",
      "source",
      "reauth",
      "forbidden",
      "rate-limit",
      "unavailable",
      "network",
      "storage",
      "changed",
      "invalid-query",
      "tool-unavailable",
      "expired-result",
      "full-access-required",
      "thread-read-only",
      "outcome-unknown",
    ]),
  },
) {}

export const isSharedPluginError = Schema.is(SharedPluginError);
