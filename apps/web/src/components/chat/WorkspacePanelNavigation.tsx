import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { modelVendorAvatar } from "@t3tools/client-runtime/model-vendor-avatars";
import type { EnvironmentId } from "@t3tools/contracts";
import { CheckIcon, ChevronDown, FileTextIcon, XIcon } from "lucide-react";
import { createContext, type MouseEvent, type ReactNode, use, useRef, useState } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { isPinnedProjectTab } from "~/rightPanelProjectView";
import type { RightPanelSurface } from "~/rightPanelStore";
import { useEnvironmentProviders } from "~/state/environments";
import { projectWorkspaceTabs } from "../sidebar/projectWorkspaceTabs";
import { projectTaskState } from "../sidebar/projectTaskState";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { VendorAvatar } from "./VendorAvatar";
import { useSideChatThreadShell } from "./useSideChatThreadShell";

import { FileWorkspaceContext } from "./fileWorkspaceLayout";

/** Two visible discussions must not portal controls into the same toolbar. */
type DiscussionTarget = { element: HTMLDivElement; threadKey: string };
export const DiscussionToolbarTarget = createContext<DiscussionTarget | null>(null);
export const DiscussionAddTarget = createContext<
  | (DiscussionTarget & {
      sharedActions: ReactNode;
      onShortcut: (event: KeyboardEvent) => (() => void) | undefined;
    })
  | null
>(null);

function useWorkspaceView(
  surface: RightPanelSurface | undefined,
  environmentId: EnvironmentId | null,
) {
  const ref =
    surface?.kind === "side-chat" && environmentId
      ? scopeThreadRef(surface.environmentId ?? environmentId, surface.threadId)
      : null;
  const shell = useSideChatThreadShell(ref);
  const providers = useEnvironmentProviders();
  return {
    title: shell?.title,
    avatar: ref ? modelVendorAvatar(shell?.modelSelection, providers.get(ref.environmentId)) : null,
    state: shell ? projectTaskState(shell).label : null,
  };
}

function closeViewLabel(
  surface: RightPanelSurface | null,
  locale: ReturnType<typeof useI18n>["locale"],
) {
  return surface?.kind === "side-chat"
    ? locale === "zh-CN"
      ? "收起子对话"
      : "Close discussion"
    : surface?.kind === "file"
      ? locale === "zh-CN"
        ? "关闭文件"
        : "Close file"
      : translateWebSource(locale, "Close tab");
}

function WorkspaceViewItem(props: {
  surface: RightPanelSurface;
  environmentId: EnvironmentId | null;
  fallbackTitle: string;
  active: boolean;
  onClose: (surface: RightPanelSurface) => void;
  onActivate: (surface: RightPanelSurface) => void;
  onContextMenu: (event: MouseEvent, surface: RightPanelSurface) => void;
}) {
  const { locale } = useI18n();
  const { title, avatar, state } = useWorkspaceView(props.surface, props.environmentId);
  const name = title || props.fallbackTitle;
  const closeLabel = closeViewLabel(props.surface, locale);
  return (
    <div className="flex items-center gap-0.5">
      <MenuItem
        className="min-w-0 flex-1"
        title={name}
        onClick={() => props.onActivate(props.surface)}
        aria-current={props.active || undefined}
        onContextMenu={(event) => props.onContextMenu(event, props.surface)}
      >
        {avatar && <VendorAvatar avatar={avatar} size={20} decorative />}
        {!avatar && props.surface.kind === "file" && <FileTextIcon aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {state && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {translateWebSource(locale, state)}
          </span>
        )}
        {props.active && <CheckIcon aria-hidden />}
      </MenuItem>
      <MenuItem
        aria-label={closeLabel + " · " + name}
        title={closeLabel}
        closeOnClick={false}
        onClick={() => props.onClose(props.surface)}
      >
        <XIcon aria-hidden />
      </MenuItem>
    </div>
  );
}

export function WorkspacePanelNavigation(props: {
  mainChatTitle?: string | undefined;
  surfaces: readonly RightPanelSurface[];
  current: RightPanelSurface | undefined;
  environmentId: EnvironmentId | null;
  titleOf: (surface: RightPanelSurface) => string;
  onActivate: (surface: RightPanelSurface) => void;
  onClose: (surface: RightPanelSurface) => void;
  onContextMenu: (event: MouseEvent, surface: RightPanelSurface) => void;
  renamingDevice: string | null;
  onFinishRename: (id: string, title: string) => void;
}) {
  const { locale } = useI18n();
  const { current } = props;
  const layout = use(FileWorkspaceContext);
  const reading = layout?.panes.file && layout.child ? layout : null;
  const currentView = useWorkspaceView(current, props.environmentId);
  const title =
    currentView.title ??
    (current ? props.titleOf(current) : translateWebSource(locale, "Workspace panel"));
  const switchLabel = locale === "zh-CN" ? "切换视图" : "Switch view";
  const [open, setOpen] = useState(false);
  const shortcuts = useRef<HTMLDivElement>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const pinnedTabs = props.surfaces.filter(isPinnedProjectTab);
  const views = props.surfaces.filter((surface) => !isPinnedProjectTab(surface));
  const closableCurrent = current && !isPinnedProjectTab(current) ? current : null;
  const closeCurrentLabel = closeViewLabel(closableCurrent, locale);
  return (
    <div
      data-workspace-view-navigation
      data-testid="workspace-navigation"
      className="flex min-w-0 flex-1 items-center gap-1 [-webkit-app-region:no-drag]"
    >
      {pinnedTabs.length > 0 && (
        <div
          ref={shortcuts}
          className={
            views.length
              ? "flex shrink-0 items-center gap-1 @max-[24rem]/panelbar:hidden"
              : "flex shrink-0 items-center gap-1"
          }
        >
          {pinnedTabs.map((surface) => {
            if (surface.kind !== "project") return null;
            const { Icon } = projectWorkspaceTabs[surface.view];
            const label = props.titleOf(surface);
            return (
              <Button
                key={surface.id}
                size="icon-sm"
                variant={current?.id === surface.id ? "secondary" : "ghost-muted"}
                aria-current={current?.id === surface.id ? "page" : undefined}
                title={label}
                aria-label={label}
                onClick={() => props.onActivate(surface)}
              >
                <Icon />
              </Button>
            );
          })}
          <span aria-hidden className="mx-0.5 h-3.5 w-px shrink-0 bg-border/80" />
        </div>
      )}
      {current?.kind === "device" && props.renamingDevice === current.id ? (
        <input
          autoFocus
          aria-label={translateWebSource(locale, "Device tab name")}
          className="min-w-0 flex-1 rounded bg-muted px-1.5 text-sm"
          defaultValue={title}
          onBlur={(e) => props.onFinishRename(current.id, e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") e.currentTarget.value = title;
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
        />
      ) : views.length ? (
        <div className="flex min-w-0 items-center gap-0.5">
          <Menu
            open={open}
            onOpenChange={(next) => {
              if (next) setShowShortcuts(shortcuts.current?.offsetWidth === 0);
              setOpen(next);
            }}
          >
            <MenuTrigger
              render={
                <button
                  type="button"
                  data-workspace-view-switcher
                  aria-label={switchLabel + " · " + title}
                  onContextMenu={(event) => current && props.onContextMenu(event, current)}
                  className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
            >
              {currentView.avatar && (
                <span className="shrink-0 @max-[14rem]/panelbar:hidden">
                  <VendorAvatar avatar={currentView.avatar} size={22} decorative />
                </span>
              )}
              <span className="min-w-0 truncate">{title}</span>
              <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
            </MenuTrigger>
            <MenuPopup
              align="start"
              className="max-h-80 w-96 max-w-[calc(100vw-2rem)] overflow-y-auto"
            >
              {open && reading && props.mainChatTitle && (
                <MenuItem
                  onClick={() => reading.restorePane("main")}
                  aria-current={reading.panes.main || undefined}
                >
                  <span className="min-w-0 flex-1 truncate">{props.mainChatTitle}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {locale === "zh-CN" ? "主对话" : "Main chat"}
                  </span>
                  {reading.panes.main && <CheckIcon aria-hidden />}
                </MenuItem>
              )}
              {open &&
                views.map((surface) => (
                  <WorkspaceViewItem
                    key={surface.id}
                    surface={surface}
                    environmentId={props.environmentId}
                    fallbackTitle={props.titleOf(surface)}
                    active={
                      reading?.discussionId === surface.id
                        ? reading.panes.discussion
                        : current?.id === surface.id
                    }
                    onActivate={
                      reading?.discussionId === surface.id
                        ? () => reading.restorePane("discussion")
                        : props.onActivate
                    }
                    onClose={props.onClose}
                    onContextMenu={props.onContextMenu}
                  />
                ))}
              {open && showShortcuts && pinnedTabs.length > 0 && (
                <>
                  <MenuSeparator />
                  {pinnedTabs.map((surface) => {
                    if (surface.kind !== "project") return null;
                    const { Icon } = projectWorkspaceTabs[surface.view];
                    return (
                      <MenuItem key={surface.id} onClick={() => props.onActivate(surface)}>
                        <Icon />
                        {props.titleOf(surface)}
                      </MenuItem>
                    );
                  })}
                </>
              )}
            </MenuPopup>
          </Menu>
          {closableCurrent && (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              data-workspace-view-close
              className={
                reading && closableCurrent.kind === "side-chat"
                  ? "@max-[24rem]/panelbar:hidden"
                  : undefined
              }
              aria-label={closeCurrentLabel}
              title={closeCurrentLabel}
              onClick={() => props.onClose(closableCurrent)}
            >
              <XIcon />
            </Button>
          )}
        </div>
      ) : (
        <span className="truncate px-1 text-xs text-muted-foreground">{title}</span>
      )}
    </div>
  );
}
