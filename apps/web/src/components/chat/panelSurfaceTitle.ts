import type { PreviewSessionSnapshot } from "@t3tools/contracts";
import type { ResolvedAppLocale } from "@t3tools/shared/appLocale";
import { getTerminalLabel } from "@t3tools/shared/terminalLabels";
import { translateWebSource } from "~/i18n/messages";
import type { RightPanelSurface } from "~/rightPanelStore";
import { projectWorkspaceTabs } from "../sidebar/projectWorkspaceTabs";

export function panelSurfaceTitle(
  surface: RightPanelSurface,
  sessions: Readonly<Record<string, PreviewSessionSnapshot>>,
  terminalLabelsById: ReadonlyMap<string, string>,
  locale: ResolvedAppLocale,
): string {
  switch (surface.kind) {
    case "project":
      return translateWebSource(locale, projectWorkspaceTabs[surface.view].label);
    case "diff":
      return translateWebSource(locale, "Diff");
    case "files":
      return translateWebSource(locale, "Files");
    case "file":
      return surface.relativePath.slice(
        Math.max(surface.relativePath.lastIndexOf("/"), surface.relativePath.lastIndexOf("\\")) + 1,
      );
    case "terminal":
      return (
        terminalLabelsById.get(surface.activeTerminalId) ??
        getTerminalLabel(surface.activeTerminalId, locale)
      );
    case "pull-request":
      return `#${surface.number}`;
    case "pull-requests":
      return translateWebSource(locale, "Pull requests");
    case "device":
      return surface.title ?? surface.target?.name ?? translateWebSource(locale, "Device");
    case "side-chat":
      return translateWebSource(locale, "Side chat");
    case "preview": {
      const snapshot = surface.resourceId ? sessions[surface.resourceId] : null;
      if (!snapshot || snapshot.navStatus._tag === "Idle")
        return translateWebSource(locale, "Browser");
      if (snapshot.navStatus.title.trim().length > 0) return snapshot.navStatus.title;
      try {
        return new URL(snapshot.navStatus.url).host || translateWebSource(locale, "Browser");
      } catch {
        return translateWebSource(locale, "Browser");
      }
    }
  }
}
