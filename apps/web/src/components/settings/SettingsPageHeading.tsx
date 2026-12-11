import { msg, useMessages } from "gt-react";

import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import {
  localizeSettingsSection,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
} from "./settingsSearch";

import { SettingsSectionIcon } from "./SettingsSidebarNav";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_PAGE_LABELS: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

function settingsPageLabel(pathname: string): string | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_PAGE_LABELS[normalizedPathname] ?? null;
}

export function SettingsPageHeading({ pathname }: { pathname: string }) {
  const { locale } = useI18n();
  const upstreamMessages = useMessages();
  const m = (message: Parameters<typeof upstreamMessages>[0]) => {
    const text = upstreamMessages(message);
    return text == null ? text : translateWebSource(locale, text);
  };
  const sectionLabel = settingsPageLabel(pathname);

  return (
    <h1
      tabIndex={-1}
      className="flex min-h-9 items-center gap-2.5 text-xl font-semibold tracking-tight text-foreground outline-none"
    >
      <span
        aria-hidden
        className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/65 bg-card"
      >
        <SettingsSectionIcon to={pathname} />
      </span>
      {Object.hasOwn(SETTINGS_SECTION_LABELS, pathname)
        ? localizeSettingsSection(
            locale,
            pathname as SettingsPath,
            sectionLabel ? (upstreamMessages(sectionLabel) ?? undefined) : undefined,
          )
        : m(sectionLabel ?? SETTINGS_LABEL)}
    </h1>
  );
}
