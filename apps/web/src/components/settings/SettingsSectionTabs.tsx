import { useLinkProps, useSearch } from "@tanstack/react-router";
import { useI18n } from "~/i18n/WebI18nContext";

const memoryTabs = [
  [undefined, "项目决定", "Project decisions"],
  ["reports", "任务成果", "Task reports"],
  ["documents", "Agent 文件", "Agent files"],
] as const;

function MemoryLink({ tab, zh }: { tab: (typeof memoryTabs)[number]; zh: boolean }) {
  const { view: selected, project, machine, checkout } = useSearch({ strict: false });
  const [view, chinese, english] = tab;
  const link = useLinkProps({
    to: "/settings/memory",
    search: { project, machine, checkout, ...(view && { view }) },
  });
  return (
    <a
      {...link}
      aria-current={selected === view ? "page" : undefined}
      className="shrink-0 border-b-2 border-transparent px-2.5 py-2 text-sm text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:font-medium aria-[current=page]:text-foreground"
    >
      {zh ? chinese : english}
    </a>
  );
}

export function SettingsSectionTabs({ pathname }: { pathname: string }) {
  const { locale } = useI18n();
  if (pathname !== "/settings/memory") return null;
  return (
    <nav
      aria-label={locale === "zh-CN" ? "记忆库分类" : "Memory library sections"}
      className="mt-2 flex max-w-full gap-1 overflow-x-auto border-b border-border/70"
    >
      {memoryTabs.map((tab) => (
        <MemoryLink key={tab[0] ?? "decisions"} tab={tab} zh={locale === "zh-CN"} />
      ))}
    </nav>
  );
}
