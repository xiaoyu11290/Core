import {
  SHARED_PLUGIN_NAMES,
  SHARED_MCP_SERVERS,
  isGooglePlugin,
  isOutlookPlugin,
  isOAuthPlugin,
  isSharedMcpId,
  sharedPluginIsCommunity,
  SharedPluginToken,
  PluginOAuthClient,
  type EnvironmentId,
  type SharedPluginEntry,
  type SharedPluginAccess,
  type SharedPluginId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  GlobeIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { PluginSearch } from "./PluginSearch";
import {
  describePlugin,
  PluginLoadState,
  PluginMark,
  type usePluginCatalog,
} from "./pluginCatalog";
import { usePluginAuthorization } from "./usePluginAuthorization";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { PluginAccess, PluginActions } from "./PluginAccess";

const decodeToken = Schema.decodeOption(SharedPluginToken);
const decodeClient = Schema.decodeOption(PluginOAuthClient);
const readGoogleClient = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      installed: Schema.Struct({ client_id: Schema.String, client_secret: Schema.String }),
    }),
  ),
);

function registration(id: SharedPluginId, zh: boolean) {
  if (isGooglePlugin(id))
    return {
      label: "Google Cloud",
      url: "https://developers.google.com/workspace/guides/configure-mcp-servers",
      help: zh
        ? "首次连接需要为 Core 创建桌面版 OAuth 客户端，并按 Google 的说明开启对应服务。可直接选择 Google 下载的 JSON。"
        : "Create a desktop OAuth client for Core and enable the corresponding service in Google Workspace. You can select the JSON downloaded from Google.",
    };
  if (isOutlookPlugin(id))
    return {
      label: "Microsoft Entra",
      url: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
      help: zh
        ? "为 Core 注册移动和桌面应用，重定向 URI 填 http://localhost。支持个人和工作账号。"
        : "Register Core as a mobile and desktop application with http://localhost as its redirect URI. Supports personal and work accounts.",
    };
  if (id === "github")
    return {
      label: "GitHub OAuth Apps",
      url: "https://github.com/settings/applications/new",
      help: zh
        ? "为 Core 注册 OAuth App，回调地址填 http://127.0.0.1/oauth/callback。也可直接使用个人访问令牌。"
        : "Register an OAuth App for Core with http://127.0.0.1/oauth/callback or use a personal access token.",
    };
}

export function PluginEditor({
  plugin,
  environmentId,
  state,
  close,
}: {
  plugin: SharedPluginEntry;
  environmentId: EnvironmentId;
  state: ReturnType<typeof usePluginCatalog>;
  close: () => void;
}) {
  const zh = useI18n().locale === "zh-CN";
  const { id, revision } = plugin;
  const name = SHARED_PLUGIN_NAMES[id];
  const [access, setAccess] = useState<Exclude<SharedPluginAccess, "off">>(
    plugin.access === "off" ? (plugin.resume ?? (revision ? "manual" : "full")) : plugin.access,
  );
  const [token, setToken] = useState("");
  const [forget, setForget] = useState(false);
  const [replace, setReplace] = useState(false);
  const [mode, setMode] = useState(plugin.source.kind);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [editClient, setEditClient] = useState(!plugin.hasClient);
  const [fileError, setFileError] = useState(false);
  const auth = usePluginAuthorization(environmentId, zh, state.refresh);
  const oauth = isOAuthPlugin(id) && mode === "oauth";
  const mcp = isSharedMcpId(id) ? SHARED_MCP_SERVERS[id] : undefined;
  const setup = oauth ? registration(id, zh) : undefined;
  const active = plugin.access !== "off";
  const entering = replace || !revision || mode !== plugin.source.kind;
  const upgrade = oauth && !entering && access === "full" && plugin.needsFullAuthorization;
  const begin = oauth && (entering || upgrade);
  const needsClient = begin && setup && editClient;
  const client = decodeClient({
    clientId: clientId.trim(),
    ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
  });
  const validClient =
    Option.isSome(client) &&
    (isOutlookPlugin(id) || Boolean(clientSecret.trim())) &&
    (!isGooglePlugin(id) || clientId.trim().endsWith(".apps.googleusercontent.com"));
  const showToken = !oauth && Boolean(mcp?.credential);
  const credential = token.trim() ? decodeToken(token.trim()) : Option.none();
  const validToken =
    !showToken || (!entering && plugin.hasToken && !token.trim()) || Option.isSome(credential);
  const dirty = entering || Boolean(token.trim()) || access !== plugin.access;
  const busy = state.busy || Boolean(auth.pending);
  const canSave = forget || (begin ? auth.allowed && (!needsClient || validClient) : validToken);
  const save = async () => {
    if (!canSave || busy) return;
    if (!forget && begin && isOAuthPlugin(id)) {
      await auth.begin({
        action: "begin",
        id,
        revision,
        access,
        ...(needsClient && Option.isSome(client) ? { client: client.value } : {}),
      });
      return;
    }
    if (!forget && !dirty) {
      close();
      return;
    }
    const saved = await state.refresh(
      forget
        ? { action: "forget", id, revision }
        : {
            action: "save",
            id,
            revision,
            source: { kind: mode },
            access,
            ...(showToken && Option.isSome(credential) ? { token: credential.value } : {}),
          },
    );
    if (saved) close();
  };
  const dismiss = () => {
    if (state.busy) return;
    auth.cancel();
    close();
  };
  const chooseClient = async (file: File | undefined) => {
    if (!file) return;
    const parsed =
      file.size <= 64 * 1024 ? readGoogleClient(await file.text().catch(() => "")) : Option.none();
    setFileError(Option.isNone(parsed));
    setClientId(Option.isSome(parsed) ? parsed.value.installed.client_id : "");
    setClientSecret(Option.isSome(parsed) ? parsed.value.installed.client_secret : "");
  };
  const action = forget
    ? zh
      ? "确认移除"
      : "Remove"
    : upgrade
      ? zh
        ? "重新授权"
        : "Reauthorize"
      : begin
        ? zh
          ? "连接 " + name
          : "Connect " + name
        : !active
          ? zh
            ? "启用"
            : "Enable"
          : dirty
            ? zh
              ? "保存"
              : "Save"
            : zh
              ? "完成"
              : "Done";
  const listing = mcp?.listing ?? "https://learn.microsoft.com/graph/overview";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <div className="flex items-center gap-3">
            <PluginMark id={id} />
            <div className="min-w-0">
              <DialogTitle>{name}</DialogTitle>
              <DialogDescription>{describePlugin(id, zh)}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogPanel>
          {forget ? (
            <p className="text-sm">
              {zh
                ? "移除后，当前环境中的所有 AI 都将失去此插件的访问权限。Core 会删除保存的连接。如需在平台撤销授权，请前往平台的账号设置。"
                : "All agents here will lose access. Core deletes the saved connection. To revoke authorization at the platform, use its account settings."}
            </p>
          ) : auth.pending ? (
            <div role="status" className="space-y-2 py-2 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <GlobeIcon className="size-4" />
                {auth.pending.url
                  ? zh
                    ? "等待浏览器授权"
                    : "Waiting for authorization"
                  : zh
                    ? "正在连接平台…"
                    : "Connecting…"}
              </p>
              {auth.pending.url && (
                <>
                  <p className="leading-5 text-muted-foreground">
                    {zh
                      ? "请在运行 Core 服务的电脑上完成授权。授权后会自动检查连接，无需粘贴验证码。"
                      : "Finish sign-in on the computer running Core. The connection is verified automatically."}
                  </p>
                  <a
                    href={auth.pending.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 underline underline-offset-4"
                  >
                    {zh ? "重新打开授权页" : "Reopen sign-in page"}
                    <ArrowUpRightIcon className="size-3.5" />
                  </a>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex items-center gap-1.5 font-medium">
                    {active && !entering ? (
                      <>
                        <CheckCircle2Icon className="size-4 text-success" />
                        {zh ? "已连接" : "Connected"}
                        {plugin.workspaceName && (
                          <span className="max-w-48 wrap-anywhere text-muted-foreground">
                            {plugin.workspaceName}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <ShieldCheckIcon className="size-4 text-muted-foreground" />
                        {oauth
                          ? zh
                            ? "直接授权给 Core"
                            : "Authorize Core directly"
                          : sharedPluginIsCommunity(id)
                            ? zh
                              ? "社区插件"
                              : "Community plugin"
                            : mcp?.publisher}
                      </>
                    )}
                  </span>
                  <a
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                    href={listing}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {zh ? "查看来源" : "View source"}
                    <ExternalLinkIcon className="size-3.5" />
                  </a>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  {oauth
                    ? upgrade
                      ? zh
                        ? "原授权仅支持搜索。请在平台确认新增权限，取消后原连接仍然可用。"
                        : "Authorize the additional permissions on the platform. Cancelling leaves your current connection intact."
                      : begin
                        ? zh
                          ? "将在浏览器打开平台授权页。" +
                            (id === "notion"
                              ? "选择要连接的 Notion 工作区，允许后返回 Core。"
                              : "授权后即可在 Core 使用，切换 AI 无需重新登录。")
                          : "Sign in on the platform’s website. Switch AI models in Core without signing in again."
                        : zh
                          ? "Core 保存此授权，切换 AI 无需重新登录。"
                          : "Core keeps this connection when you switch models."
                    : (zh ? "请求会发送至 " : "Requests go to ") +
                      (mcp?.publisher ?? "") +
                      (mcp?.credential ? "" : zh ? "，无需登录。" : ". No sign-in required.")}
                </p>
                {oauth && !begin && (
                  <Button size="sm" variant="outline" onClick={() => setReplace(true)}>
                    {zh ? "重新授权" : "Reconnect"}
                  </Button>
                )}
                {setup && begin && (
                  <div className="space-y-2 pt-1">
                    {editClient ? (
                      <>
                        <p className="text-xs leading-5 text-muted-foreground">
                          {setup.help}{" "}
                          <a
                            target="_blank"
                            href={setup.url}
                            rel="noopener noreferrer"
                            className="underline underline-offset-2"
                          >
                            {setup.label} ↗
                          </a>
                        </p>
                        {isGooglePlugin(id) && (
                          <label className="block text-xs">
                            <input
                              type="file"
                              accept=".json,application/json"
                              className="max-w-full text-muted-foreground file:me-2 file:cursor-pointer file:rounded-md file:bg-muted file:px-2 file:py-1.5 file:font-medium file:text-foreground"
                              onChange={(e) => void chooseClient(e.target.files?.[0])}
                            />
                            {fileError && (
                              <span role="alert" className="block text-destructive">
                                {zh
                                  ? "请选择 Google 桌面应用的客户端 JSON。"
                                  : "Choose a Google desktop client JSON file."}
                              </span>
                            )}
                          </label>
                        )}
                        <Input
                          placeholder="Client ID"
                          autoComplete="off"
                          aria-label="Client ID"
                          value={clientId}
                          onChange={(e) => setClientId(e.target.value)}
                        />
                        {!isOutlookPlugin(id) && (
                          <Input
                            type="password"
                            placeholder="Client Secret"
                            autoComplete="new-password"
                            aria-label="Client Secret"
                            value={clientSecret}
                            onChange={(e) => setClientSecret(e.target.value)}
                          />
                        )}
                      </>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => setEditClient(true)}>
                        {zh ? "更换应用配置" : "Change app credentials"}
                      </Button>
                    )}
                  </div>
                )}
                {showToken && mcp && (
                  <>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={token}
                      maxLength={8192}
                      aria-label={zh ? "访问令牌" : "Access token"}
                      aria-invalid={!validToken && Boolean(token)}
                      placeholder={
                        plugin.hasToken && !entering
                          ? zh
                            ? "已加密保存，留空保持不变"
                            : "Saved securely. Leave blank to keep."
                          : (mcp.credential ?? "")
                      }
                      onChange={(event) => {
                        setToken(event.target.value);
                        if (revision && !token && event.target.value) setAccess("manual");
                      }}
                    />
                    {token && !validToken && (
                      <p className="text-xs text-destructive">
                        {zh
                          ? "请直接填写令牌，不带空格或 Bearer 前缀。"
                          : "Enter just the token, without spaces or Bearer."}
                      </p>
                    )}
                    {id === "github" && (
                      <a
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-2"
                        href="https://github.com/settings/personal-access-tokens/new"
                      >
                        {zh ? "在 GitHub 创建访问令牌" : "Create an access token on GitHub"} ↗
                      </a>
                    )}
                  </>
                )}
                {(id === "github" ||
                  (id === "feishu" && plugin.source.kind === "mcp" && revision)) &&
                  (entering || !oauth) && (
                    <div>
                      <button
                        type="button"
                        className="cursor-pointer text-xs text-muted-foreground hover:text-foreground hover:underline"
                        onClick={() => {
                          setMode(oauth ? "mcp" : "oauth");
                          setToken("");
                          setReplace(true);
                        }}
                      >
                        {oauth
                          ? zh
                            ? "改用平台令牌"
                            : "Use a platform token"
                          : zh
                            ? "使用浏览器授权"
                            : "Sign in with browser"}
                      </button>
                    </div>
                  )}
              </div>
              <PluginAccess access={access} change={setAccess} id={id} />
              {!dirty && revision && plugin.access === "full" && (
                <PluginActions environmentId={environmentId} id={id} revision={revision} />
              )}
              {auth.error && (
                <p role="alert" className="text-sm text-destructive">
                  {auth.error}
                </p>
              )}
              {active && !dirty && (
                <section className="space-y-2 border-t pt-4">
                  <h3 className="text-sm font-medium">{zh ? "试用插件" : "Try a search"}</h3>
                  <PluginSearch key={revision} plugin={plugin} environmentId={environmentId} />
                </section>
              )}
            </>
          )}
          {state.error && <PluginLoadState state={state} />}
        </DialogPanel>
        <DialogFooter>
          {revision && !forget && !auth.pending && (
            <div className="me-auto">
              <Button variant="ghost-destructive" disabled={busy} onClick={() => setForget(true)}>
                {zh ? "移除连接" : "Remove connection"}
              </Button>
            </div>
          )}
          <Button
            variant="outline"
            disabled={state.busy}
            onClick={() => (forget ? setForget(false) : dismiss())}
          >
            {auth.pending ? (zh ? "取消授权" : "Cancel sign-in") : zh ? "取消" : "Cancel"}
          </Button>
          {!auth.pending && (
            <Button
              variant={forget ? "destructive" : "contrast"}
              disabled={busy || !canSave}
              onClick={() => void save()}
            >
              {state.busy ? (zh ? "处理中…" : "Working…") : action}
              {begin && !forget && <ArrowUpRightIcon className="size-3.5" />}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
