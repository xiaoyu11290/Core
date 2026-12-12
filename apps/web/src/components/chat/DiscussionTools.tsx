import {
  ArrowLeft,
  CheckIcon,
  Ellipsis,
  FileDiff,
  FolderOpen,
  Globe2,
  Plus,
  Smartphone,
  SquareTerminal,
  XIcon,
} from "lucide-react";
import { use, useRef, useState, type ReactNode } from "react";
import { useBrowserDefaults } from "~/browser/browserDefaults";
import { createPortal } from "react-dom";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import type { RightPanelSurface } from "~/rightPanelStore";
import { surfaceShortcutActionForKey } from "../RightPanelTabs";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { ExplicitWorkspaceLeaf } from "./RightWorkspace";
import { DiscussionAddTarget, DiscussionToolbarTarget } from "./WorkspacePanelNavigation";

export function DiscussionTools(props: {
  threadKey: string;
  onFiles: (() => void) | undefined;
  onBrowser: (() => void) | undefined;
  onAddBrowserInProfile: (profileId: string) => void;
  onTerminal: (() => void) | undefined;
  onDiff: (() => void) | undefined;
  onPullRequest: (() => void) | undefined;
  onPullRequests: (() => void) | undefined;
  onDevice: (() => void) | undefined;
  surfaces: readonly RightPanelSurface[];
  active: RightPanelSurface | null;
  titleOf: (surface: RightPanelSurface) => string;
  onActivate: (surface: RightPanelSurface) => void;
  onClose: (surface: RightPanelSurface) => void;
  onBack: (() => void) | undefined;
  docked?: boolean;
  discussionActions: ReactNode;
}) {
  const pane = use(ExplicitWorkspaceLeaf);
  const local = pane && !props.docked;
  const toolbarSlot = use(DiscussionToolbarTarget);
  const addSlot = use(DiscussionAddTarget);
  const target = toolbarSlot?.threadKey === props.threadKey ? toolbarSlot.element : null;
  const addTarget = addSlot?.threadKey === props.threadKey ? addSlot : null;
  const profiles = useBrowserDefaults().profiles;
  const { locale } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const [addOpen, setAddOpen] = useState(false);
  if (!addTarget && addOpen) setAddOpen(false);
  if (!target && !addTarget && !(local && props.active && props.onBack)) return null;
  const zh = locale === "zh-CN";
  const label = zh ? "子对话工具" : "Discussion tools";
  const back = zh ? "返回子对话" : "Back to discussion";
  const active = props.active;
  const returnButton = active && props.onBack && (
    <Button
      size="xs"
      variant={local ? "secondary" : "ghost-muted"}
      aria-label={back}
      title={back}
      onClick={() => {
        props.onBack?.();
        if (!local) trigger.current?.focus({ preventScroll: true });
      }}
    >
      <ArrowLeft />
      <span className={local ? "@max-[19rem]/pane:hidden" : undefined}>{back}</span>
      {local && <span className="@min-[19rem]/pane:hidden">{zh ? "返回" : "Back"}</span>}
    </Button>
  );

  const title = active ? props.titleOf(active) : label;
  const document = active?.kind === "file" || active?.kind === "preview" ? active : null;
  const closeDocumentLabel =
    document?.kind === "preview"
      ? zh
        ? "关闭预览"
        : "Close preview"
      : zh
        ? "关闭文件"
        : "Close file";
  const ActiveIcon =
    active?.kind === "terminal"
      ? SquareTerminal
      : active?.kind === "preview"
        ? Globe2
        : active?.kind === "file" || active?.kind === "files" || active?.kind === "project"
          ? FolderOpen
          : Ellipsis;
  const addLabel = zh ? "添加子对话工具" : "Add discussion tool";
  const actions = [
    { label: "Browser", icon: Globe2, shortcut: "B", onClick: props.onBrowser },
    { label: "Terminal", icon: SquareTerminal, shortcut: "T", onClick: props.onTerminal },
    { label: "Files", icon: FolderOpen, shortcut: "F", onClick: props.onFiles },
    { label: "Diff", icon: FileDiff, shortcut: "D", onClick: props.onDiff },
    {
      label: "Pull request",
      icon: PullRequestGlyph.pullRequest,
      shortcut: "P",
      onClick: props.onPullRequest,
    },
    {
      label: "Linked pull requests",
      icon: PullRequestGlyph.link,
      shortcut: "L",
      onClick: props.onPullRequests,
    },
    { label: "Device", icon: Smartphone, shortcut: "", onClick: props.onDevice },
  ].flatMap(({ onClick, ...action }) => (onClick ? [{ ...action, available: true, onClick }] : []));
  const addMenu =
    addTarget &&
    createPortal(
      <Menu open={addOpen} onOpenChange={setAddOpen}>
        <MenuTrigger
          render={
            <Button
              data-discussion-add
              aria-label={addLabel}
              title={addLabel}
              size="icon-xs"
              variant="ghost-muted"
              className="shrink-0 [-webkit-app-region:no-drag]"
            />
          }
        >
          <Plus className="size-3.5" />
        </MenuTrigger>
        <MenuPopup
          align="start"
          sideOffset={6}
          onKeyDownCapture={(event) => {
            const onClick =
              surfaceShortcutActionForKey(actions, event.nativeEvent)?.onClick ??
              addTarget.onShortcut(event.nativeEvent);
            if (!onClick) return;
            event.preventDefault();
            event.stopPropagation();
            setAddOpen(false);
            onClick();
          }}
        >
          {actions.map(({ label, icon: Icon, shortcut, onClick }) =>
            label === "Browser" && profiles.length > 1 ? (
              <MenuSub key={label}>
                <MenuSubTrigger aria-keyshortcuts={shortcut}>
                  <Icon />
                  {translateWebSource(locale, label)}
                  <MenuShortcut>{shortcut}</MenuShortcut>
                </MenuSubTrigger>
                <MenuSubPopup className="max-w-56">
                  <MenuItem onClick={() => onClick()}>
                    {zh ? "新建浏览器标签" : "New browser tab"}
                  </MenuItem>
                  {profiles.map((profile) => (
                    <MenuItem
                      key={profile.id}
                      onClick={() => props.onAddBrowserInProfile(profile.id)}
                    >
                      <span className="min-w-0 truncate">{profile.name}</span>
                    </MenuItem>
                  ))}
                </MenuSubPopup>
              </MenuSub>
            ) : (
              <MenuItem
                key={label}
                onClick={() => onClick()}
                aria-keyshortcuts={shortcut || undefined}
              >
                <Icon />
                {translateWebSource(locale, label)}
                {shortcut && <MenuShortcut>{shortcut}</MenuShortcut>}
              </MenuItem>
            ),
          )}
          {addTarget.sharedActions}
        </MenuPopup>
      </Menu>,
      addTarget.element,
    );
  return (
    <>
      {local && pane.backTarget && returnButton && createPortal(returnButton, pane.backTarget)}
      {addMenu}
      {target &&
        createPortal(
          <div
            data-discussion-tool-controls
            className="flex shrink-0 items-center [-webkit-app-region:no-drag]"
          >
            {!local && returnButton}
            <Menu>
              <MenuTrigger
                ref={trigger}
                disabled={!active && props.surfaces.length === 0 && !props.discussionActions}
                render={
                  <Button
                    size={document ? "xs" : "icon-xs"}
                    variant={active ? "secondary" : "ghost-muted"}
                    data-discussion-tools
                    aria-label={label}
                    title={active ? label + " · " + title : label}
                  />
                }
              >
                <ActiveIcon />
                {document && (
                  <span className="hidden max-w-28 truncate @2xl/panelbar:block">{title}</span>
                )}
              </MenuTrigger>
              <MenuPopup
                data-discussion-tools-menu
                align="end"
                className="max-h-80 max-w-80 overflow-y-auto"
              >
                {props.surfaces.map((surface) => (
                  <MenuItem
                    key={surface.id}
                    onClick={() => props.onActivate(surface)}
                    aria-current={active?.id === surface.id || undefined}
                  >
                    <span className="min-w-0 flex-1 truncate">{props.titleOf(surface)}</span>
                    {active?.id === surface.id && <CheckIcon />}
                  </MenuItem>
                ))}
                {active && (
                  <MenuItem onClick={() => props.onClose(active)}>
                    <XIcon />
                    {translateWebSource(locale, "Close tab")}
                  </MenuItem>
                )}
                {props.discussionActions}
              </MenuPopup>
            </Menu>
            {document && (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={closeDocumentLabel}
                title={closeDocumentLabel}
                onClick={() => props.onClose(document)}
              >
                <XIcon aria-hidden />
              </Button>
            )}
          </div>,
          target,
        )}
    </>
  );
}
