import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { modelVendorAvatar } from "@t3tools/client-runtime/model-vendor-avatars";
import type { EnvironmentId } from "@t3tools/contracts";
import { CheckIcon, ChevronDown, XIcon } from "lucide-react";
import { createContext, type MouseEvent, useState } from "react";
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

export const DiscussionToolbarTarget = createContext<HTMLDivElement | null>(null);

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

function WorkspaceViewItem(props: {
  surface: RightPanelSurface;
  environmentId: EnvironmentId | null;
  fallbackTitle: string;
  active: boolean;
  onActivate: (surface: RightPanelSurface) => void;
  onContextMenu: (event: MouseEvent, surface: RightPanelSurface) => void;
}) {
  const { locale } = useI18n();
  const { title, avatar, state } = useWorkspaceView(props.surface, props.environmentId);
  return (
    <MenuItem
      onClick={() => props.onActivate(props.surface)}
      aria-current={props.active || undefined}
      onContextMenu={(event) => props.onContextMenu(event, props.surface)}
    >
      {avatar && <VendorAvatar avatar={avatar} size={20} decorative />}
      <span className="min-w-0 flex-1 break-words">{title ?? props.fallbackTitle}</span>
      {state && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {translateWebSource(locale, state)}
        </span>
      )}
      {props.active && <CheckIcon aria-hidden />}
    </MenuItem>
  );
}

export function WorkspacePanelNavigation(props: {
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
  const currentView = useWorkspaceView(current, props.environmentId);
  const title =
    currentView.title ??
    (current ? props.titleOf(current) : translateWebSource(locale, "Workspace panel"));
  const switchLabel = locale === "zh-CN" ? "切换视图" : "Switch view";
  const [open, setOpen] = useState(false);
  const pinnedTabs = props.surfaces.filter(isPinnedProjectTab);
  const views = props.surfaces.filter((surface) => !isPinnedProjectTab(surface));
  const closableCurrent = current && !isPinnedProjectTab(current) ? current : null;
  const closeCurrentLabel =
    closableCurrent?.kind === "side-chat"
      ? locale === "zh-CN"
        ? "收起子对话"
        : "Close discussion"
      : translateWebSource(locale, "Close tab");
  return (
    <div
      data-workspace-view-navigation
      data-testid="workspace-navigation"
      className="flex min-w-0 flex-1 items-center gap-1 [-webkit-app-region:no-drag]"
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
      {pinnedTabs.length > 0 && (
        <span aria-hidden className="mx-0.5 h-3.5 w-px shrink-0 bg-border/80" />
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
          <Menu open={open} onOpenChange={setOpen}>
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
                <VendorAvatar avatar={currentView.avatar} size={22} decorative />
              )}
              <span className="min-w-0 truncate">{title}</span>
              <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
            </MenuTrigger>
            <MenuPopup
              align="start"
              className="max-h-80 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto"
            >
              {open &&
                views.map((surface) => (
                  <WorkspaceViewItem
                    key={surface.id}
                    surface={surface}
                    environmentId={props.environmentId}
                    fallbackTitle={props.titleOf(surface)}
                    active={current?.id === surface.id}
                    onActivate={props.onActivate}
                    onContextMenu={props.onContextMenu}
                  />
                ))}
              {closableCurrent && (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={() => props.onClose(closableCurrent)}>
                    <XIcon />
                    {closeCurrentLabel}
                  </MenuItem>
                </>
              )}
            </MenuPopup>
          </Menu>
          {closableCurrent && (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              data-workspace-view-close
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
