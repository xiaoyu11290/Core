import {
  SHARED_PLUGIN_NAMES,
  type EnvironmentId,
  type ServerProviderSlashCommand,
  type ServerProviderPlugin,
} from "@t3tools/contracts";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  PlusIcon,
  PuzzleIcon,
  MonitorIcon,
  GoalIcon,
  LightbulbIcon,
  CircleDotIcon,
  SplineIcon,
  SearchIcon,
  CheckIcon,
  TerminalIcon,
  ShieldCheckIcon,
  BoxesIcon,
  DownloadIcon,
  Minimize2Icon,
  MessageSquareIcon,
} from "lucide-react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuTrigger,
  MenuPopup,
  MenuGroup,
  MenuGroupLabel,
  MenuSearchInput,
  MenuSub,
  MenuSubTrigger,
  MenuSubPopup,
} from "../ui/menu";
import { useI18n } from "~/i18n/WebI18nContext";
import { useComposerMenuProps } from "./composerEventScope";
import { PluginIcon } from "./PluginChip";
import {
  captureDraftWindow,
  SkillRecorder,
  showCaptureError,
  type AppshotTarget,
} from "./CoreDraftTools";
const sharedPluginKeywords = [
  ...Object.keys(SHARED_PLUGIN_NAMES),
  ...Object.values(SHARED_PLUGIN_NAMES),
  "MCP 插件 文件 邮件 文档 日历 论文 地图 余票 模型",
]
  .join(" ")
  .toLowerCase();
const SharedPluginPicker = lazy(() => import("../plugins/SharedPluginPicker"));
const DesignCanvas = lazy(() => import("./DesignCanvas"));

export type DraftActions = {
  environmentId: EnvironmentId;
  canvasKey?: string;
  commands: readonly ServerProviderSlashCommand[];
  skills: readonly { name: string; description?: string | undefined }[];
  skill: (name: string) => void;
  command: (name: string) => void;
  model: () => void;
  permissions: React.ReactNode;
  compactWithExcerpt: boolean;
  compact: (() => void) | undefined;
  exportLog: (() => void) | undefined;
  feedback: () => void;
  canEnterCommand: boolean;
  goal: (() => void) | undefined;
  composingGoal: boolean;
  plan: (() => void) | undefined;
  planning: boolean;
  executePlan?: (() => void) | undefined;
  pickItems: (pickFiles: () => void) => void;
  insert: (text: string) => void;
};
const order = ["figma", "canva", "zotero", "github", "outlook-calendar", "outlook-email", "gmail"];
function priority(id: string) {
  const n = order.indexOf(id.split("@")[0]!);
  return n < 0 ? order.length : n;
}
const detail = "min-w-0 truncate text-foreground/45";
export function CoreAddMenu({
  plugins,
  scanning,
  refresh,
  choose,
  allowFiles,
  actions,
  attach,
}: {
  plugins: readonly ServerProviderPlugin[] | undefined;
  scanning: boolean;
  refresh: () => void;
  choose: ((p: ServerProviderPlugin) => void) | undefined;
  allowFiles: boolean;
  actions: DraftActions;
  attach: (files: File[]) => Promise<boolean>;
}) {
  const { t } = useI18n(),
    popup = useComposerMenuProps();
  const trigger = useRef<HTMLButtonElement>(null),
    seq = useRef(0),
    live = useRef(true);
  const [target, setTarget] = useState<AppshotTarget | null>(null),
    [search, setSearch] = useState(false),
    [q, setQ] = useState(""),
    [tool, setTool] = useState<"record" | "sketch" | "plugins" | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel native capture results when this composer unmounts.
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      seq.current++;
    };
  }, []);
  const refreshTarget = useStableCallback((generation: number) => {
    void window.desktopBridge
      ?.coreAppshotTarget?.()
      .then((val) => {
        if (seq.current === generation) setTarget(val);
      })
      .catch(() => {});
  });
  const [openMenu, setOpenMenu] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh the active native window when focus returns to the open menu.
  useEffect(() => {
    if (!openMenu) return;
    const onFocus = () => {
      refresh();
      refreshTarget(++seq.current);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [openMenu, refresh, refreshTarget]);
  const filter = q.trim().toLowerCase(),
    choices = (plugins ?? [])
      .filter((p) => (p.name + " " + (p.description ?? "")).toLowerCase().includes(filter))
      .sort((a, b) => priority(a.id) - priority(b.id));
  const capture = async () => {
    if (!target) return;
    try {
      const file = await captureDraftWindow(target);
      if (live.current) await attach([file]);
    } catch (e) {
      showCaptureError(e);
    }
  };
  return (
    <>
      <Menu
        onOpenChange={(open) => {
          setOpenMenu(open);
          const generation = ++seq.current;
          if (!open) return;
          setTarget(null);
          setSearch(false);
          setQ("");
          refresh();
          refreshTarget(generation);
        }}
      >
        <Tooltip disabled={openMenu}>
          <TooltipTrigger
            render={
              <MenuTrigger
                ref={trigger}
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("corePlugins.add")}
                  />
                }
              />
            }
          >
            <PlusIcon className="size-5" />
          </TooltipTrigger>
          <TooltipPopup>{t("corePlugins.add")}</TooltipPopup>
        </Tooltip>
        <MenuPopup
          data-core-add-menu=""
          anchor={() =>
            trigger.current?.closest<HTMLElement>("[data-chat-composer-surface]") ?? trigger.current
          }
          side="top"
          sideOffset={4}
          align="start"
          appearance="panel"
          className="w-(--anchor-width) [&>div]:max-h-[min(320px,var(--available-height))] [&>div]:overscroll-contain [&>div]:[scrollbar-width:thin]"
          {...popup}
        >
          {!search && (
            <div className="flex items-center justify-between">
              <span className="px-2 py-1 text-xs font-medium text-muted-foreground">
                {t("coreMenu.add")}
              </span>
              <button
                type="button"
                className="me-1.5 rounded-md p-1 text-muted-foreground/60 hover:bg-accent"
                aria-label={t("corePlugins.search")}
                onClick={() => setSearch(true)}
              >
                <SearchIcon className="size-3.5" />
              </button>
            </div>
          )}
          {search && (
            <MenuSearchInput
              autoFocus
              value={q}
              aria-label={t("corePlugins.search")}
              placeholder={t("corePlugins.search")}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
          {(!filter ||
            t("corePlugins.shared").toLowerCase().includes(filter) ||
            sharedPluginKeywords.includes(filter)) && (
            <MenuItem onClick={() => setTool("plugins")}>
              <PuzzleIcon />
              {t("corePlugins.shared")}
              <span className={detail}>{t("corePlugins.anyModel")}</span>
            </MenuItem>
          )}
          {!search && (
            <MenuGroup>
              <MenuItem disabled={!target || !allowFiles} onClick={() => void capture()}>
                {target?.icon ? (
                  <img alt="" src={target.icon} className="size-4 object-contain" />
                ) : (
                  <MonitorIcon />
                )}
                {target?.name ?? t("coreMenu.window")}
              </MenuItem>
              {actions.goal && (
                <MenuItem onClick={actions.goal}>
                  <GoalIcon />
                  {t("coreMenu.goal")} <span className={detail}>goal</span>
                  {actions.composingGoal && <CheckIcon />}
                </MenuItem>
              )}
              {actions.plan && (
                <MenuItem onClick={actions.plan}>
                  <LightbulbIcon />
                  {t("coreMenu.plan")} <span className={detail}>plan</span>
                  {actions.planning && <CheckIcon />}
                </MenuItem>
              )}
              <MenuItem
                disabled={!allowFiles || !window.desktopBridge?.coreAppshotTarget}
                onClick={() => setTool("record")}
              >
                <CircleDotIcon />
                {t("coreMenu.record")}
              </MenuItem>
              <MenuItem disabled={!allowFiles} onClick={() => setTool("sketch")}>
                <SplineIcon />
                {t("coreMenu.sketch")}
              </MenuItem>
            </MenuGroup>
          )}
          {!search && (
            <MenuGroup>
              <MenuGroupLabel>{t("coreMenu.commands")}</MenuGroupLabel>
              <MenuItem onClick={actions.feedback} disabled={!actions.canEnterCommand}>
                <MessageSquareIcon />
                {t("coreMenu.feedback")}
                <span className={detail}>feedback</span>
              </MenuItem>
              <MenuItem onClick={actions.compact} disabled={!actions.compact}>
                <Minimize2Icon />
                {t(actions.compactWithExcerpt ? "coreMenu.compactFallback" : "coreMenu.compact")}
                <span className={detail}>compact</span>
              </MenuItem>
              <MenuSub>
                <MenuSubTrigger>
                  <ShieldCheckIcon />
                  {t("coreMenu.permission")}
                  <span className={detail}>permission</span>
                </MenuSubTrigger>
                <MenuSubPopup {...popup}>{actions.permissions}</MenuSubPopup>
              </MenuSub>
              <MenuItem onClick={actions.model}>
                <BoxesIcon />
                {t("coreMenu.model")}
                <span className={detail}>model</span>
              </MenuItem>
              <MenuItem onClick={actions.exportLog} disabled={!actions.exportLog}>
                <DownloadIcon />
                {t("coreMenu.export")}
                <span className={detail}>ZIP</span>
              </MenuItem>
            </MenuGroup>
          )}
          {(actions.commands.length > 0 || actions.skills.length > 0) && (
            <MenuGroup>
              <MenuGroupLabel>{t("coreMenu.agent")}</MenuGroupLabel>
              {actions.commands
                .filter((c) =>
                  (c.name + " " + (c.description ?? "")).toLowerCase().includes(filter),
                )
                .map((c) => (
                  <MenuItem
                    key={c.name}
                    disabled={!actions.canEnterCommand}
                    onClick={() => actions.command(c.name)}
                  >
                    <TerminalIcon />/{c.name}
                    <span className={detail}>{c.description}</span>
                  </MenuItem>
                ))}
              {actions.skills
                .filter((skill) =>
                  (skill.name + " " + (skill.description ?? "")).toLowerCase().includes(filter),
                )
                .map((skill) => (
                  <MenuItem key={"skill:" + skill.name} onClick={() => actions.skill(skill.name)}>
                    <LightbulbIcon />${skill.name}
                    <span className={detail}>{skill.description}</span>
                  </MenuItem>
                ))}
            </MenuGroup>
          )}
          {choose && (
            <MenuGroup>
              <MenuGroupLabel>{t("corePlugins.heading")}</MenuGroupLabel>
              {choices.map((p) => (
                <MenuItem key={p.id} onClick={() => choose(p)}>
                  <PluginIcon id={p.id} label={p.name} iconUrl={p.iconUrl} />
                  <span className="shrink-0">{p.name}</span>
                  <span className={detail}>{p.description}</span>
                </MenuItem>
              ))}
              {!choices.length && (
                <p role="status" className="px-2.5 py-1.5 text-sm text-muted-foreground">
                  {t(
                    scanning
                      ? "corePlugins.loading"
                      : filter
                        ? "corePlugins.noMatch"
                        : plugins
                          ? "corePlugins.empty"
                          : "corePlugins.unavailable",
                  )}
                </p>
              )}
            </MenuGroup>
          )}
        </MenuPopup>
      </Menu>
      {actions.planning && (
        <Button
          variant="ghost"
          size="xs"
          aria-label={t("coreMenu.exitPlan")}
          onClick={actions.plan}
        >
          <LightbulbIcon />
          {t("coreMenu.plan")} ×
        </Button>
      )}
      {actions.executePlan && (
        <Button type="button" size="xs" variant="outline" onClick={actions.executePlan}>
          {t("coreMenu.executePlan")}
        </Button>
      )}
      {tool === "plugins" && (
        <Suspense fallback={null}>
          <SharedPluginPicker
            key={actions.environmentId}
            environmentId={actions.environmentId}
            close={() => setTool(null)}
            insert={actions.insert}
          />
        </Suspense>
      )}
      {tool === "sketch" && (
        <Suspense fallback={null}>
          <DesignCanvas
            key={actions.canvasKey}
            draftKey={actions.canvasKey}
            close={() => setTool(null)}
            attach={attach}
            insert={actions.insert}
          />
        </Suspense>
      )}
      {tool === "record" && (
        <SkillRecorder close={() => setTool(null)} attach={attach} insert={actions.insert} />
      )}
    </>
  );
}
