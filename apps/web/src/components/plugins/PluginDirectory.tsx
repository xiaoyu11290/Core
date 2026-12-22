import {
  SHARED_PLUGIN_NAMES,
  SHARED_MCP_SERVERS,
  isOAuthPlugin,
  isSharedMcpId,
  sharedPluginIsCommunity,
  sharedPluginIsPublic,
  type SharedPluginEntry,
  type SharedPluginId,
} from "@t3tools/contracts";
import { CheckIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { useI18n } from "../../i18n/WebI18nContext";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { describePlugin, PluginMark } from "./pluginCatalog";

export function PluginFilter({
  value,
  change,
  placeholder,
}: {
  value: string;
  change: (value: string) => void;
  placeholder: string;
}) {
  return (
    <InputGroup>
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        value={value}
        onChange={(event) => change(event.target.value)}
        aria-label={placeholder}
        placeholder={placeholder}
      />
    </InputGroup>
  );
}

type PluginCategory = {
  label: readonly [string, string];
  ids: readonly SharedPluginId[];
};
const advancedCategory: PluginCategory = { label: ["高级选项", "Advanced"], ids: [] };
const categories: readonly PluginCategory[] = [
  { label: ["可直接使用", "Ready to use"], ids: [] },
  { label: ["国内常用", "China"], ids: ["amap", "feishu", "12306", "weather"] },
  {
    label: ["科研学习", "Research"],
    ids: ["arxiv", "openalex", "huggingface", "microsoft-learn", "github"],
  },
  {
    label: ["日常生活", "Everyday"],
    ids: [
      "weather",
      "12306",
      "amap",
      "google-calendar",
      "outlook-calendar",
      "gmail",
      "outlook-email",
    ],
  },
  {
    label: ["办公协作", "Work"],
    ids: [
      "feishu",
      "notion",
      "google-drive",
      "github",
      "canva",
      "gmail",
      "google-calendar",
      "outlook-email",
      "outlook-calendar",
    ],
  },
];

export function matchesPlugin(id: SharedPluginId, query: string) {
  return [
    SHARED_PLUGIN_NAMES[id],
    describePlugin(id, true),
    describePlugin(id, false),
    id,
    isSharedMcpId(id) ? SHARED_MCP_SERVERS[id].publisher : "",
    isOAuthPlugin(id) ? "OAuth 授权" : "",
  ].some((s) => s.toLowerCase().includes(query));
}

function setupLabel(id: SharedPluginId, zh: boolean) {
  if (id === "amap") return "API Key";
  if (id === "github") return zh ? "令牌或 OAuth" : "Token or OAuth";
  return zh ? "应用配置" : "App credentials";
}

export function PluginDirectory({
  plugins,
  advanced,
  initialAdvanced,
  initialSearch,
  select,
  close,
}: {
  plugins: readonly SharedPluginEntry[];
  advanced: readonly SharedPluginEntry[];
  initialAdvanced: boolean;
  initialSearch: string;
  select: (id: SharedPluginId) => void;
  close: () => void;
}) {
  const zh = useI18n().locale === "zh-CN";
  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState(initialAdvanced ? advancedCategory : categories[0]!);
  const isAdvanced = category === advancedCategory;
  const query = search.trim().toLowerCase();
  const choices = advanced.length ? [...categories, advancedCategory] : categories;
  const results = (isAdvanced ? advanced : plugins).filter(
    ({ id }) => (!category.ids.length || category.ids.includes(id)) && matchesPlugin(id, query),
  );
  const hasAdvancedMatch =
    !isAdvanced && query && advanced.some(({ id }) => matchesPlugin(id, query));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{zh ? "插件目录" : "Plugin directory"}</DialogTitle>
          <DialogDescription>
            {isAdvanced
              ? zh
                ? "这些插件需要平台密钥或开发者应用配置。连接后会出现在插件列表中。"
                : "These plugins need a key or app credentials. Once connected, they appear in your plugin list."
              : zh
                ? "在 Core 连接一次，即可在各个 AI 的对话中使用。"
                : "Connect a service once in Core and use it in any chat."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <PluginFilter
            value={search}
            change={setSearch}
            placeholder={zh ? "搜索目录" : "Search directory"}
          />
          <div
            role="group"
            aria-label={zh ? "目录分类" : "Categories"}
            className="flex flex-wrap gap-1"
          >
            {choices.map((c) => (
              <button
                key={c.label[1]}
                type="button"
                aria-pressed={c === category}
                className={cn(
                  "cursor-pointer rounded-lg px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  c === category &&
                    "bg-foreground/5 font-medium text-foreground dark:bg-foreground/10",
                )}
                onClick={() => {
                  setCategory(c);
                  if (c !== advancedCategory || !hasAdvancedMatch) setSearch("");
                }}
              >
                {c.label[zh ? 0 : 1]}
                {c === advancedCategory && (
                  <span className="ms-1 text-xs text-muted-foreground">{advanced.length}</span>
                )}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
            {results.map(({ id, access }) => (
              <button
                type="button"
                key={id}
                onClick={() => select(id)}
                className="flex cursor-pointer flex-col items-start gap-3 rounded-2xl border border-border/80 p-4 text-start hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <PluginMark id={id} />
                  {access !== "off" ? (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <CheckIcon className="size-3.5 text-success" />
                      {zh ? "已启用" : "Enabled"}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      {isAdvanced
                        ? setupLabel(id, zh)
                        : sharedPluginIsPublic(id)
                          ? zh
                            ? "免登录"
                            : "Public"
                          : zh
                            ? "连接"
                            : "Connect"}
                      <PlusIcon className="size-3.5" />
                    </span>
                  )}
                </span>
                <span className="space-y-1">
                  <span className="block text-sm font-medium">{SHARED_PLUGIN_NAMES[id]}</span>
                  <span className="block text-xs leading-5 text-muted-foreground">
                    {describePlugin(id, zh)}
                  </span>
                </span>
                <span className="mt-auto text-xs text-muted-foreground/85">
                  {isSharedMcpId(id) ? SHARED_MCP_SERVERS[id].publisher : "Microsoft"}
                  {sharedPluginIsCommunity(id) && (zh ? " · 社区提供" : " · Community")}
                </span>
              </button>
            ))}
          </div>
          {!results.length && (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">
              {hasAdvancedMatch
                ? zh
                  ? "在「高级选项」中找到了匹配的插件。"
                  : "Matching plugins are available in Advanced."
                : zh
                  ? "没有找到匹配的插件。"
                  : "No matching plugins."}
            </p>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
