import { msg, useMessages } from "gt-react";
import { useSearch } from "@tanstack/react-router";

import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import { SETTINGS_SECTION_LABELS } from "./settingsSearch";

import { SettingsSectionIcon } from "./SettingsSidebarNav";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_PAGE_LABELS: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/models": SETTINGS_SECTION_LABELS["/settings/providers"],
  "/settings/core": SETTINGS_SECTION_LABELS["/settings/projects"],
  "/settings/workspace-index": SETTINGS_SECTION_LABELS["/settings/projects"],
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

function settingsPageLabel(pathname: string): string | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_PAGE_LABELS[normalizedPathname] ?? null;
}

export function SettingsPageHeading({ pathname }: { pathname: string }) {
  const { locale } = useI18n();
  const { view } = useSearch({ strict: false });
  const upstreamMessages = useMessages();
  const m = (message: Parameters<typeof upstreamMessages>[0]) => {
    const text = upstreamMessages(message);
    return text == null ? text : translateWebSource(locale, text);
  };
  const sectionPath =
    pathname === "/settings/core" && view === "defaults" ? "/settings/providers" : pathname;
  const sectionLabel = settingsPageLabel(sectionPath);

  return (
    <h1
      tabIndex={-1}
      className="flex min-h-9 items-center gap-2.5 text-xl font-semibold tracking-tight text-foreground outline-none"
    >
      <span
        aria-hidden
        className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/65 bg-card"
      >
        <SettingsSectionIcon
          to={
            sectionPath === "/settings/core" || sectionPath === "/settings/workspace-index"
              ? "/settings/projects"
              : sectionPath
          }
        />
      </span>
      {m(sectionLabel ?? SETTINGS_LABEL)}
    </h1>
  );
}
