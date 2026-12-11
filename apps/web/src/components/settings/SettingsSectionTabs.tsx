import { useMessages } from "gt-react";
import { Link, useSearch } from "@tanstack/react-router";
import { useI18n } from "~/i18n/WebI18nContext";

import {
  localizeSettingsSection,
  relatedSettingsPages,
  SETTINGS_SECTION_LABELS,
} from "./settingsSearch";

const memoryTabs = [
  [undefined, "项目决定", "Project decisions"],
  ["reports", "任务成果", "Task reports"],
  ["documents", "Agent 文件", "Agent files"],
] as const;

export function SettingsSectionTabs({ pathname }: { pathname: string }) {
  const { locale } = useI18n();
  const m = useMessages();
  const { view: selectedView, project, machine, checkout } = useSearch({ strict: false });
  if (pathname !== "/settings/memory") {
    const related = relatedSettingsPages(pathname);
    if (related.length === 0) return null;
    return (
      <nav
        aria-label={locale === "zh-CN" ? "相关设置" : "Related settings"}
        className="flex flex-wrap gap-x-4 gap-y-1 py-1"
      >
        {related.map((to) => (
          <Link
            key={to}
            to={to}
            search={{ project, machine, checkout }}
            className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {localizeSettingsSection(locale, to, m(SETTINGS_SECTION_LABELS[to]) ?? undefined)}
          </Link>
        ))}
      </nav>
    );
  }
  return (
    <nav
      aria-label={locale === "zh-CN" ? "记忆库分类" : "Memory library sections"}
      className="mt-2 flex max-w-full gap-1 overflow-x-auto border-b border-border/70"
    >
      {memoryTabs.map(([view, zh, en]) => (
        <Link
          key={view ?? "decisions"}
          to="/settings/memory"
          search={{ project, machine, checkout, ...(view ? { view } : {}) }}
          aria-current={view === selectedView ? "page" : undefined}
          className="shrink-0 border-b-2 border-transparent px-2.5 py-2 text-sm text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:font-medium aria-[current=page]:text-foreground"
        >
          {locale === "zh-CN" ? zh : en}
        </Link>
      ))}
    </nav>
  );
}
