import { useAtomValue } from "@effect/atom-react";
import {
  SHARED_PLUGIN_NAMES,
  sharedPluginIsPublic,
  type EnvironmentId,
  type SharedPluginEntry,
  type SharedPluginId,
} from "@t3tools/contracts";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { serverEnvironment } from "../../state/server";

import { PluginDirectory, PluginFilter, matchesPlugin } from "../plugins/PluginDirectory";
import { accessLabel } from "../plugins/PluginAccess";
import { PluginEditor } from "../plugins/PluginEditor";
import {
  describePlugin,
  PluginLoadState,
  PluginMark,
  PlatformIcon,
  usePluginCatalog,
} from "../plugins/pluginCatalog";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { SettingsPageContainer } from "./settingsLayout";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeSentence } from "./SettingsScopeSentence";

function availablePlugin({ id, revision, hasClient }: SharedPluginEntry) {
  return (
    revision !== null ||
    hasClient ||
    sharedPluginIsPublic(id) ||
    id === "notion" ||
    id === "feishu" ||
    id === "canva"
  );
}

function PluginList({ environmentId }: { environmentId: EnvironmentId }) {
  const zh = useI18n().locale === "zh-CN";
  const { connectedEnvironments } = useSettingsScope();
  const state = usePluginCatalog(environmentId);
  const editable = useAtomValue(
    serverEnvironment.configureSharedPlugin.permissionAtom(environmentId),
  );
  const { catalog, busy } = state;
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<SharedPluginId>();
  const [browse, setBrowse] = useState<"all" | "advanced" | "matches">();
  const all = [...(catalog?.plugins ?? [])].sort((a, b) =>
    SHARED_PLUGIN_NAMES[a.id].localeCompare(SHARED_PLUGIN_NAMES[b.id], zh ? "zh-CN" : "en"),
  );
  const plugins = all.filter(availablePlugin);
  const advanced = all.filter((plugin) => !availablePlugin(plugin));
  const current = all.find((plugin) => plugin.id === editor);
  const enabledCount = plugins.filter((plugin) => plugin.access !== "off").length;
  const query = search.trim().toLowerCase();
  const filtered = plugins.filter(({ id }) => matchesPlugin(id, query));
  const advancedMatches = query ? advanced.filter(({ id }) => matchesPlugin(id, query)).length : 0;
  const toggle = (plugin: SharedPluginEntry) => {
    if (!plugin.revision && !sharedPluginIsPublic(plugin.id)) {
      setEditor(plugin.id);
      return;
    }
    void state.refresh({
      id: plugin.id,
      revision: plugin.revision,
      action: "save",
      source: plugin.source,
      access:
        plugin.access === "off" ? (plugin.resume ?? (plugin.revision ? "manual" : "full")) : "off",
    });
  };
  return (
    <div id="section-plugins" className="@container [--control-radius:--spacing(2.5)]">
      <header className="flex flex-wrap items-start justify-between gap-3 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]">
        <div className="space-y-2">
          <h1 className="text-2xl leading-7 font-normal">{zh ? "插件" : "Plugins"}</h1>
          <p role="status" className="text-sm text-muted-foreground">
            {!current && catalog && busy
              ? zh
                ? "正在检查插件连接…"
                : "Checking the connection…"
              : catalog
                ? zh
                  ? "已启用 " + enabledCount + " 个插件"
                  : enabledCount + (enabledCount === 1 ? " plugin enabled" : " plugins enabled")
                : zh
                  ? "管理插件连接"
                  : "Manage plugin connections"}
          </p>
        </div>
        <div className="flex items-center gap-2 [--input:var(--border)]">
          <Button
            variant="outline"
            size="sm"
            disabled={!catalog || busy || !editable}
            onClick={() => setBrowse("all")}
          >
            {zh ? "浏览目录" : "Browse directory"}
          </Button>
          <Menu>
            <MenuTrigger
              render={
                <Button variant="contrast" size="sm" disabled={!catalog || busy || !editable} />
              }
            >
              {zh ? "添加" : "Add"}
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {plugins
                .filter((p) => p.access === "off")
                .map(({ id }) => (
                  <MenuItem key={id} onClick={() => setEditor(id)}>
                    <PlatformIcon id={id} />
                    {SHARED_PLUGIN_NAMES[id]}
                  </MenuItem>
                ))}
              {plugins.some((p) => p.access === "off") && <MenuSeparator />}
              {advanced.length > 0 && (
                <MenuItem onClick={() => setBrowse("advanced")}>
                  <SlidersHorizontalIcon />
                  {zh ? "高级选项" : "Advanced"}
                  <span className="ms-auto ps-2 text-xs text-muted-foreground">
                    {advanced.length}
                  </span>
                </MenuItem>
              )}
              <MenuItem onClick={() => void state.refresh()}>
                <RefreshCwIcon />
                {zh ? "刷新列表" : "Refresh list"}
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </header>
      {connectedEnvironments.length > 1 && <SettingsScopeSentence />}
      <div className="mt-6 space-y-3 [--input:var(--border)]">
        {catalog && (
          <PluginFilter
            value={search}
            change={setSearch}
            placeholder={zh ? "搜索插件" : "Search plugins"}
          />
        )}
        {!current && <PluginLoadState state={state} />}
      </div>
      {catalog && (
        <>
          <ul className="mt-4 divide-y divide-border/75">
            {filtered.map((plugin) => {
              const { id, access } = plugin;
              const name = SHARED_PLUGIN_NAMES[id];
              const status =
                access === "off" ? (zh ? "已停用" : "Disabled") : accessLabel(access, zh);
              return (
                <li
                  key={id}
                  className="group relative flex min-h-17 items-center gap-2 py-3.25 before:absolute before:-inset-x-2 before:inset-y-1 before:rounded-xl before:-z-10 hover:before:bg-muted/60 isolate"
                >
                  <button
                    type="button"
                    aria-label={name}
                    disabled={busy || !editable}
                    onClick={() => setEditor(id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-start after:absolute after:-inset-x-2 after:inset-y-1 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
                  >
                    <PluginMark id={id} />
                    <span className="relative min-w-0 space-y-0.5 text-sm leading-5">
                      <span className="flex flex-wrap items-center gap-x-2 font-medium">
                        {name}
                        {access !== "off" && (
                          <span className="rounded-md bg-muted px-1.5 py-0.5 text-2xs leading-4 font-normal text-muted-foreground">
                            {status}
                          </span>
                        )}
                      </span>
                      <span className="block text-muted-foreground">{describePlugin(id, zh)}</span>
                    </span>
                  </button>
                  <div className="relative flex items-center">
                    <Switch
                      variant="success"
                      aria-label={(zh ? "启用 " : "Enable ") + name}
                      aria-description={status}
                      checked={access !== "off"}
                      disabled={busy || !editable}
                      onCheckedChange={() => toggle(plugin)}
                    />
                  </div>
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="pointer-events-none size-4 shrink-0 text-muted-foreground/75 group-hover:text-foreground"
                  />
                </li>
              );
            })}
          </ul>
          {advancedMatches > 0 ? (
            <div className="mt-4 flex justify-center">
              <Button
                variant="ghost-muted"
                size="sm"
                disabled={busy || !editable}
                onClick={() => setBrowse("matches")}
              >
                <SlidersHorizontalIcon />
                {zh
                  ? "查看高级选项中的 " + advancedMatches + " 个匹配插件"
                  : "View matches in Advanced (" + advancedMatches + ")"}
                <ChevronRightIcon />
              </Button>
            </div>
          ) : (
            !filtered.length && (
              <p role="status" className="py-8 text-center text-sm text-muted-foreground">
                {zh ? "没有找到匹配的插件。" : "No matching plugins."}
              </p>
            )
          )}
          {browse && (
            <PluginDirectory
              plugins={plugins}
              advanced={advanced}
              initialAdvanced={browse !== "all"}
              initialSearch={browse === "matches" ? search : ""}
              select={(id) => {
                setBrowse(undefined);
                setEditor(id);
              }}
              close={() => setBrowse(undefined)}
            />
          )}
          {current && (
            <PluginEditor
              key={current.id + current.revision}
              plugin={current}
              environmentId={environmentId}
              state={state}
              close={() => setEditor(undefined)}
            />
          )}
        </>
      )}
    </div>
  );
}

export function SharedPluginSettings() {
  const { environment, scope } = useSettingsScope();
  const zh = useI18n().locale === "zh-CN";
  return (
    <SettingsPageContainer className="mx-auto max-w-3xl pt-5 max-md:mt-(--settings-native-inset) sm:pt-5">
      {scope.kind === "environment" && environment ? (
        <PluginList key={environment.environmentId} environmentId={environment.environmentId} />
      ) : (
        <SettingsScopeNotice target="environment">
          {zh ? "请选择一个环境来管理插件。" : "Choose an environment to manage plugins."}
        </SettingsScopeNotice>
      )}
    </SettingsPageContainer>
  );
}
