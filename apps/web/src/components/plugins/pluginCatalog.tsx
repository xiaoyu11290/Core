import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  SHARED_PLUGIN_NAMES,
  isSharedPluginError,
  type SharedPluginError,
  type EnvironmentId,
  type SharedPluginCatalog,
  type SharedPluginConfigureInput,
  type SharedPluginEntry,
  type SharedPluginId,
} from "@t3tools/contracts";
import { CloudSunIcon, TrainFrontIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useI18n } from "../../i18n/WebI18nContext";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { PluginIcon } from "../chat/PluginChip";
import amapIcon from "../../assets/core-plugin-icons/amap.ico";
import feishuIcon from "../../assets/core-plugin-icons/feishu.ico";
import canvaIcon from "../../assets/core-plugin-icons/canva-wordmark.png";
import { Button } from "../ui/button";

const descriptions: Record<SharedPluginId, readonly [string, string]> = {
  "12306": [
    "查询车站、车次和各席别余票",
    "Look up train stations, schedules and seat availability",
  ],
  weather: ["查询城市天气实况和三天预报", "Check current conditions and a three-day forecast"],
  feishu: ["搜索、阅读和编辑飞书云文档", "Search, read and edit Feishu documents"],
  amap: ["搜索地点、查询路线和周边设施", "Find places, routes and nearby services in China"],
  arxiv: ["搜索预印本，查看作者和论文链接", "Find preprints, authors and paper links"],
  openalex: ["按主题检索学术论文和 DOI", "Find scholarly works and DOIs by topic"],
  huggingface: [
    "按模型 ID 查看任务、框架和下载量",
    "Look up models, libraries and downloads by model ID",
  ],
  github: ["管理仓库、议题和拉取请求", "Work with repositories, issues and pull requests"],
  notion: ["阅读和编辑页面，管理数据库与评论", "Read and edit pages, databases and comments"],
  "google-drive": ["查找、阅读和管理云端文件", "Find, read and manage Drive files"],
  gmail: ["搜索、阅读和发送邮件", "Search, read and send Gmail messages"],
  "google-calendar": ["查看、创建和调整日程", "Find, create and update calendar events"],
  "outlook-email": ["阅读、整理和发送邮件", "Read, organize and send Outlook messages"],
  "outlook-calendar": ["查看、创建和调整日程", "Find, create and update calendar events"],
  canva: ["查找、创建和编辑设计作品", "Find, create and edit designs"],
  "microsoft-learn": [
    "搜索微软技术文档和代码示例",
    "Search Microsoft documentation and code examples",
  ],
};

export const describePlugin = (id: SharedPluginId, zh: boolean) => descriptions[id][zh ? 0 : 1];

export function PlatformIcon({ id }: { id: SharedPluginId }) {
  if (id === "12306")
    return <TrainFrontIcon aria-hidden="true" className="size-[1em] text-primary" />;
  if (id === "weather")
    return <CloudSunIcon aria-hidden="true" className="size-[1em] text-primary" />;
  if (id === "amap" || id === "feishu" || id === "canva")
    return (
      <img
        alt=""
        src={id === "amap" ? amapIcon : id === "feishu" ? feishuIcon : canvaIcon}
        className="size-[1em]"
      />
    );
  return <PluginIcon id={id} label={SHARED_PLUGIN_NAMES[id]} />;
}

export function PluginMark({ id }: { id: SharedPluginId }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-xl border border-black/10 bg-white text-2xl"
    >
      {id === "canva" ? (
        <img alt="" src={canvaIcon} className="size-full" />
      ) : (
        <span
          className={
            id === "notion" || id === "gmail" || id.startsWith("outlook-")
              ? "flex text-3xl"
              : "flex"
          }
        >
          <PlatformIcon id={id} />
        </span>
      )}
    </span>
  );
}

const failures: Record<SharedPluginError["code"], readonly [string, string]> = {
  "thread-read-only": ["当前对话只允许只读操作。", "This thread only allows read-only actions."],
  "tool-unavailable": [
    "平台未提供此操作，请刷新可用操作。",
    "Refresh the actions provided by the platform.",
  ],
  "expired-result": [
    "结果已过期，请先核对平台记录。",
    "This result has expired. Check the platform first.",
  ],
  "full-access-required": [
    "请在此插件中选择「全部权限」并保存。",
    "Choose Full access for this plugin and save.",
  ],
  "outcome-unknown": [
    "操作结果未知，请先在平台核对，避免重复执行。",
    "Check the platform before repeating this operation.",
  ],
  "authorization-denied": [
    "授权已取消或被平台拒绝。可以重新连接。",
    "Authorization was cancelled or declined. You can try again.",
  ],
  "authorization-expired": [
    "这次授权已失效，请重新连接。",
    "This sign-in expired. Start a new connection.",
  ],
  "client-setup": [
    "平台没有接受应用注册信息。请检查客户端配置，或稍后再试。",
    "The platform did not accept the client registration. Check the app configuration or try again.",
  ],
  callback: [
    "无法打开本机授权回调，请重试。",
    "Could not open the local sign-in callback. Try again.",
  ],
  disabled: ["插件已关闭，请在设置中启用。", "Enable this plugin in Settings."],
  credentials: ["请提供有效的访问令牌。", "Provide a valid access token."],
  source: [
    "平台未提供所需操作，请检查账号权限。",
    "The platform did not offer the requested action. Check access permissions.",
  ],
  reauth: [
    "授权已过期。请重新连接平台或更新访问令牌。",
    "Reconnect the app or update the access token.",
  ],
  forbidden: ["当前账号没有此操作的权限。", "This account cannot perform this action."],
  "rate-limit": ["平台请求次数已达上限，请稍后重试。", "Rate limit reached. Try again later."],
  network: [
    "连接超时或服务暂时不可用，请重试。",
    "The connection timed out or the service is temporarily unavailable. Try again.",
  ],
  unavailable: ["检查失败，请确认网络和平台连接。", "Check the network and platform connection."],
  storage: [
    "无法访问加密存储，请检查当前环境。",
    "Encrypted storage is unavailable in this environment.",
  ],
  changed: ["连接已经变更，请刷新后重试。", "Connection changed. Refresh and try again."],
  "invalid-query": ["平台无法识别这次查询，请换个关键词。", "Try different search terms."],
};

export function pluginFailure(cause: unknown, zh: boolean) {
  return isSharedPluginError(cause)
    ? failures[cause.code][zh ? 0 : 1]
    : zh
      ? "无法连接插件服务，请检查 Core 服务版本和权限。"
      : "Check the Core server version and your permissions.";
}

export function usePluginCatalog(environmentId: EnvironmentId) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const allowed = useAtomValue(serverEnvironment.listSharedPlugins.permissionAtom(environmentId));
  const list = useAtomCommand(serverEnvironment.listSharedPlugins, { reportFailure: false });
  const configure = useAtomCommand(serverEnvironment.configureSharedPlugin, {
    reportFailure: false,
  });
  const [catalog, setCatalog] = useState<SharedPluginCatalog>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const refresh = useStableCallback(async (change?: SharedPluginConfigureInput) => {
    if (!allowed) return false;
    const seq = ++request.current;
    setError(undefined);
    setBusy(true);
    const res = change
      ? await configure({ environmentId, input: change })
      : await list({ environmentId, input: {} });
    if (seq !== request.current) return false;
    setBusy(false);
    if (res._tag === "Failure") {
      setError(pluginFailure(squashAtomCommandFailure(res), zh));
      return false;
    }
    setCatalog(res.value);
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch the selected server's catalog only while its settings or picker is open.
  useEffect(() => {
    if (allowed) void refresh();
    return () => {
      request.current++;
    };
  }, [allowed, refresh]);
  return { catalog: allowed ? catalog : undefined, busy, refresh, error, allowed };
}

export function PluginLoadState({ state }: { state: ReturnType<typeof usePluginCatalog> }) {
  const zh = useI18n().locale === "zh-CN";
  if (!state.allowed)
    return (
      <p className="text-sm text-muted-foreground">
        {zh
          ? "需要当前环境的 Agent 管理权限。"
          : "You need permission to manage providers in this environment."}
      </p>
    );
  if (state.error)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        {state.error}
        <Button variant="outline" size="sm" onClick={() => void state.refresh()}>
          {zh ? "刷新" : "Refresh"}
        </Button>
      </div>
    );
  if (!state.catalog)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {zh ? "正在读取插件…" : "Loading plugins…"}
      </p>
    );
  return null;
}

export function connectionLabel(plugin: SharedPluginEntry, zh: boolean) {
  if (plugin.source.kind === "oauth") return zh ? "Core 直接授权" : "Authorized in Core";
  return plugin.hasToken
    ? zh
      ? "平台密钥"
      : "Platform token"
    : zh
      ? "免登录"
      : "No sign-in required";
}
