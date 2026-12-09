import { Link, useSearch } from "@tanstack/react-router";
import { useI18n } from "~/i18n/WebI18nContext";

const projectTabs = [
  ["/settings/projects", "项目管理", "Manage projects"],
  ["/settings/core", "协作", "Coordination"],
  ["/settings/workspace-index", "发现项目", "Find projects"],
] as const;
const agentTabs = [
  ["/settings/providers", "接入", "Connections"],
  ["/settings/models", "模型", "Models"],
  ["/settings/core", "默认分工", "Default assignments", "defaults"],
] as const;

const memoryTabs = [
  ["/settings/memory", "项目记录", "Project records"],
  ["/settings/memory", "Agent 文件", "Agent files", "documents"],
] as const;
type SectionTab = readonly [
  to: (typeof projectTabs | typeof agentTabs | typeof memoryTabs)[number][0],
  zh: string,
  en: string,
  view?: "documents" | "defaults",
];

export function SettingsSectionTabs({ pathname }: { pathname: string }) {
  const { locale } = useI18n();
  const { view: selectedView, project, machine, checkout } = useSearch({ strict: false });
  const tabs: readonly SectionTab[] | null =
    pathname === "/settings/memory"
      ? memoryTabs
      : agentTabs.some(([path, , , view]) => path === pathname && view === selectedView)
        ? agentTabs
        : projectTabs.some(([path]) => path === pathname)
          ? projectTabs
          : null;
  if (!tabs) return null;
  return (
    <nav
      aria-label={locale === "zh-CN" ? "设置分类" : "Settings categories"}
      className="mt-2 inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted/75 p-1"
    >
      {tabs.map(([to, zh, en, view]) => (
        <Link
          key={view ?? to}
          to={to}
          search={{ project, machine, checkout, view }}
          activeOptions={{ exact: true, includeSearch: true, explicitUndefined: true }}
          aria-current={to === pathname && view === selectedView ? "page" : undefined}
          data-section-selected={(to === pathname && view === selectedView) || undefined}
          className="shrink-0 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground data-section-selected:bg-card data-section-selected:font-medium data-section-selected:text-foreground data-section-selected:shadow-xs"
        >
          {locale === "zh-CN" ? zh : en}
        </Link>
      ))}
    </nav>
  );
}
