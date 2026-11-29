import type { ServerProviderPlugin } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";
import {
  PlusIcon,
  PaperclipIcon,
  MonitorIcon,
  GoalIcon,
  LightbulbIcon,
  CircleDotIcon,
  SplineIcon,
  SearchIcon,
  CheckIcon,
} from "lucide-react";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuTrigger,
  MenuPopup,
  MenuGroup,
  MenuGroupLabel,
  MenuSearchInput,
} from "../ui/menu";
import { useI18n } from "~/i18n/WebI18nContext";
import { useComposerMenuProps } from "./composerEventScope";
import { PluginIcon } from "./PluginChip";
import {
  captureDraftWindow,
  CoreDraftTools,
  showCaptureError,
  type AppshotTarget,
} from "./CoreDraftTools";
export type DraftActions = {
  goal: () => void;
  composingGoal: boolean;
  plan: () => void;
  planning: boolean;
  pickItems?: (() => void) | undefined;
  insert: (text: string) => void;
};
const order = ["figma", "canva", "zotero", "github", "outlook-calendar", "outlook-email", "gmail"];
function priority(id: string) {
  const n = order.indexOf(id.split("@")[0]!);
  return n < 0 ? order.length : n;
}
const row =
  "min-h-[29px] gap-2 rounded-[13px] px-2.5 py-1 text-[14px] sm:min-h-[29px] sm:text-[14px] font-normal text-foreground/85 data-highlighted:bg-foreground/[.055] dark:data-highlighted:bg-white/10";
const detail = "min-w-0 truncate text-foreground/45";
export function CoreAddMenu({
  plugins,
  scanning,
  refresh,
  choose,
  files,
  allowFiles,
  actions,
  attach,
}: {
  plugins: readonly ServerProviderPlugin[] | undefined;
  scanning: boolean;
  refresh: () => void;
  choose: (p: ServerProviderPlugin) => void;
  files: () => void;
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
    [tool, setTool] = useState<"record" | "sketch" | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      seq.current++;
    };
  }, []);
  const refreshTarget = (generation: number) => {
    void window.desktopBridge
      ?.coreAppshotTarget?.()
      .then((val) => {
        if (seq.current === generation) setTarget(val);
      })
      .catch(() => {});
  };
  const [openMenu, setOpenMenu] = useState(false);
  useEffect(() => {
    if (!openMenu) return;
    const onFocus = () => {
      refresh();
      refreshTarget(++seq.current);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [openMenu, refresh]);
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
  const label = "px-2.5 pt-1.5 pb-1 text-[13px] font-medium text-muted-foreground";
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
        <MenuTrigger
          ref={trigger}
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full hover:bg-foreground/[.06] data-popup-open:bg-foreground/[.06]"
              aria-label={t("corePlugins.add")}
            />
          }
        >
          <PlusIcon className="size-5" />
        </MenuTrigger>
        <MenuPopup
          data-core-add-menu=""
          anchor={() =>
            trigger.current?.closest<HTMLElement>("[data-chat-composer-surface]") ?? trigger.current
          }
          side="top"
          sideOffset={4}
          align="start"
          className="w-(--anchor-width) rounded-[19px] border border-border/75 bg-background bg-none shadow-[0_4px_18px_-15px_rgba(0,0,0,.14)] [&>div]:max-h-[min(320px,var(--available-height))] [&>div]:overscroll-contain [&>div]:p-1 [&>div]:[scrollbar-width:thin]"
          {...popup}
        >
          {!search && (
            <div className="flex items-center justify-between">
              <span className={label}>添加</span>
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
          {!search && (
            <MenuGroup>
              <MenuItem className={row} disabled={!allowFiles} onClick={actions.pickItems ?? files}>
                <PaperclipIcon />
                文件和文件夹
              </MenuItem>
              <MenuItem
                className={row}
                disabled={!target || !allowFiles}
                onClick={() => void capture()}
              >
                {target?.icon ? (
                  <img alt="" src={target.icon} className="size-4 object-contain" />
                ) : (
                  <MonitorIcon />
                )}
                附加 {target?.name ?? "应用窗口"}
              </MenuItem>
              <MenuItem className={row} onClick={actions.goal}>
                <GoalIcon />
                目标 <span className={detail}>设置要持续追求的目标</span>
                {actions.composingGoal && <CheckIcon />}
              </MenuItem>
              <MenuItem className={row} onClick={actions.plan}>
                <LightbulbIcon />
                计划模式{" "}
                <span className={detail}>{actions.planning ? "关闭计划模式" : "开启计划模式"}</span>
                {actions.planning && <CheckIcon />}
              </MenuItem>
              <MenuItem
                className={row}
                disabled={!allowFiles || !window.desktopBridge?.coreAppshotTarget}
                onClick={() => setTool("record")}
              >
                <CircleDotIcon />
                录制技能
              </MenuItem>
              <MenuItem className={row} disabled={!allowFiles} onClick={() => setTool("sketch")}>
                <SplineIcon className="text-teal-500" />
                绘图 <span className={detail}>绘制草图</span>
              </MenuItem>
            </MenuGroup>
          )}
          <MenuGroup>
            <MenuGroupLabel className={label}>{t("corePlugins.heading")}</MenuGroupLabel>
            {choices.map((p) => (
              <MenuItem className={row} key={p.id} onClick={() => choose(p)}>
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
        </MenuPopup>
      </Menu>
      {actions.planning && (
        <Button variant="ghost" size="xs" aria-label="关闭计划模式" onClick={actions.plan}>
          <LightbulbIcon />
          计划模式 ×
        </Button>
      )}
      {tool && (
        <CoreDraftTools
          key={tool}
          mode={tool}
          close={() => setTool(null)}
          attach={attach}
          insert={actions.insert}
        />
      )}
    </>
  );
}
