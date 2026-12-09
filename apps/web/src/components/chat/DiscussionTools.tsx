import {
  ArrowLeft,
  CheckIcon,
  Ellipsis,
  FolderOpen,
  Globe2,
  ListPlus,
  SquareTerminal,
  XIcon,
} from "lucide-react";
import { use, useRef, type ReactNode } from "react";
import { useBrowserDefaults } from "~/browser/browserDefaults";
import { createPortal } from "react-dom";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import type { RightPanelSurface } from "~/rightPanelStore";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { DiscussionToolbarTarget } from "./WorkspacePanelNavigation";

export function DiscussionTools(props: {
  onFiles: (() => void) | undefined;
  onBrowser: (() => void) | undefined;
  onAddBrowserInProfile: (profileId: string) => void;
  onTerminal: (() => void) | undefined;
  surfaces: readonly RightPanelSurface[];
  active: RightPanelSurface | null;
  titleOf: (surface: RightPanelSurface) => string;
  onActivate: (surface: RightPanelSurface) => void;
  onClose: (surface: RightPanelSurface) => void;
  onBack: (() => void) | undefined;
  newTools: ReactNode;
  discussionActions: ReactNode;
}) {
  const target = use(DiscussionToolbarTarget);
  const profiles = useBrowserDefaults().profiles;
  const { locale } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  if (!target) return null;
  const zh = locale === "zh-CN";
  const label = zh ? "子对话工具" : "Discussion tools";
  const back = zh ? "返回子对话" : "Back to discussion";
  const active = props.active;
  const title = active ? props.titleOf(active) : label;
  const ActiveIcon =
    active?.kind === "terminal"
      ? SquareTerminal
      : active?.kind === "preview"
        ? Globe2
        : active?.kind === "file" || active?.kind === "files" || active?.kind === "project"
          ? FolderOpen
          : Ellipsis;
  return createPortal(
    <div
      data-discussion-tool-controls
      className="flex shrink-0 items-center [-webkit-app-region:no-drag]"
    >
      {active && props.onBack && (
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={back}
          title={back}
          onClick={() => {
            props.onBack?.();
            trigger.current?.focus({ preventScroll: true });
          }}
        >
          <ArrowLeft />
          <span>{back}</span>
        </Button>
      )}
      <Menu>
        <MenuTrigger
          ref={trigger}
          render={
            <Button
              size="icon-xs"
              variant={active ? "secondary" : "ghost-muted"}
              data-discussion-tools
              aria-label={label}
              title={active ? label + " · " + title : label}
            />
          }
        >
          <ActiveIcon />
        </MenuTrigger>
        <MenuPopup
          data-discussion-tools-menu
          align="end"
          className="max-h-80 max-w-80 overflow-y-auto"
        >
          {props.onFiles &&
            !props.surfaces.some(
              (s) => s.kind === "files" || (s.kind === "project" && s.view === "context"),
            ) && (
              <MenuItem onClick={props.onFiles}>
                <FolderOpen />
                {translateWebSource(locale, "Files")}
              </MenuItem>
            )}
          {props.onBrowser && !props.surfaces.some((s) => s.kind === "preview") && (
            <MenuItem onClick={props.onBrowser}>
              <Globe2 />
              {translateWebSource(locale, "Browser")}
            </MenuItem>
          )}
          {props.onBrowser && profiles.length > 1 && (
            <MenuSub>
              <MenuSubTrigger>
                {translateWebSource(locale, "Open browser in a profile")}
              </MenuSubTrigger>
              <MenuSubPopup>
                {profiles.map((profile) => (
                  <MenuItem
                    key={profile.id}
                    onClick={() => props.onAddBrowserInProfile(profile.id)}
                  >
                    {profile.name}
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          )}
          {props.onTerminal && !props.surfaces.some((s) => s.kind === "terminal") && (
            <MenuItem onClick={props.onTerminal}>
              <SquareTerminal />
              {translateWebSource(locale, "Terminal")}
            </MenuItem>
          )}
          {props.surfaces.length > 0 && (
            <>
              <MenuSeparator />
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
            </>
          )}
          <MenuSub>
            <MenuSubTrigger>
              <ListPlus />
              {zh ? "更多工具" : "More tools"}
            </MenuSubTrigger>
            <MenuSubPopup>{props.newTools}</MenuSubPopup>
          </MenuSub>
          {active && (
            <MenuItem onClick={() => props.onClose(active)}>
              <XIcon />
              {translateWebSource(locale, "Close tab")}
            </MenuItem>
          )}
          {props.discussionActions}
        </MenuPopup>
      </Menu>
    </div>,
    target,
  );
}
