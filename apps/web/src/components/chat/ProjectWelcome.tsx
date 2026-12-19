import { SakugaEmblem } from "./SakugaEmblem";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId, ProjectId, UsageSummaryInput } from "@t3tools/contracts";
import {
  enumerateDays,
  formatCount,
  formatDayShort,
  formatTokens,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  MoonStarIcon,
  SunIcon,
  SunriseIcon,
} from "lucide-react";
import { useState } from "react";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useI18n } from "~/i18n/WebI18nContext";
import { cn } from "~/lib/utils";
import { useUsage } from "~/state/usage";
import { Button } from "../ui/button";
import { ProjectUsageSummary } from "./ProjectUsageSummary";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export type WelcomeProject = {
  readonly id: ProjectId;
  readonly title: string;
  readonly environmentId: EnvironmentId;
};

function ProjectGreeting({ title }: { title: string }) {
  const { locale, t } = useI18n();
  const now = new Date(useNowMinute() + "Z");
  const hour = now.getHours();
  const evening = hour < 5 || hour >= 18;
  const [greeting, Icon] = evening
    ? [t("coreWelcome.evening"), MoonStarIcon]
    : hour < 12
      ? [t("coreWelcome.morning"), SunriseIcon]
      : [t("coreWelcome.afternoon"), SunIcon];
  return (
    <header
      data-project-greeting=""
      className="mb-6 flex flex-col items-center gap-2.5 text-center @min-[32rem]/welcome:mb-9"
    >
      <div className="flex max-w-full items-center justify-center gap-3">
        <SakugaEmblem>
          <Icon
            aria-hidden
            strokeWidth={1.65}
            className={cn(
              "size-7 shrink-0 @min-[32rem]/welcome:size-8",
              evening ? "text-primary" : "text-warning",
            )}
          />
        </SakugaEmblem>
        <h2 className="text-2xl leading-tight font-semibold tracking-tight text-balance @min-[32rem]/welcome:text-3xl">
          {greeting}
        </h2>
      </div>
      <p className="flex max-w-full flex-wrap items-baseline justify-center gap-x-2 text-sm text-muted-foreground">
        <span className="min-w-0 truncate font-medium text-foreground">{title}</span>
        <span aria-hidden>·</span>
        <time dateTime={now.toISOString()}>
          {now.toLocaleDateString(locale, { month: "long", day: "numeric", weekday: "long" })}
        </time>
      </p>
    </header>
  );
}

function TokenCount({ value }: { value: number }) {
  if (value < 1000) return <>{formatCount(value)}</>;
  const exact = formatCount(value) + " tokens";
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} aria-label={exact} />}>
        {formatTokens(value)}
      </TooltipTrigger>
      <TooltipPopup>{exact}</TooltipPopup>
    </Tooltip>
  );
}

export function ProjectWelcome({
  project,
  onReturnToConversation,
}: {
  project: WelcomeProject;
  onReturnToConversation?: () => void;
}) {
  const { locale, t } = useI18n();
  const [window, setWindow] = useState(() => makeWindow(30));
  const [period, setPeriod] = useState<7 | 30>(30);
  const projectScope = JSON.stringify([project.environmentId, project.id]);
  const [expandedScope, setExpandedScope] = useState<string | null>(null);
  const showProject = expandedScope === projectScope;
  const input = {
    ...window,
    attributedProjectsOnly: true,
    pricingMode: "cached",
  } satisfies UsageSummaryInput;
  const usage = useUsage(input, null, undefined, project.environmentId);
  const status = usage.selectedEnvironments[0];
  useLiveRefresh(
    () => {
      const next = makeWindow(30);
      if (next.untilDay !== window.untilDay || next.timeZone !== window.timeZone) {
        setWindow(next);
      } else if (!status?.isPending) {
        void usage.refresh(input, false);
      }
    },
    {
      enabled: status?.canReadDiagnostics === true && status.isConnected,
      key: "welcome-usage:" + project.environmentId,
    },
  );

  const summary = status?.summary;
  const awaitingSources =
    summary?.buckets.length === 0 && summary.sources.some((source) => source.refreshing);
  const available =
    summary != null && !awaitingSources && usage.merged.contractMismatches.length === 0;
  const pending = status?.isPending || awaitingSources || (!status && usage.isPending);
  const dates = enumerateDays(window.sinceDay, window.untilDay).slice(-period);
  const daily = new Map(usage.merged.daily.map((day) => [day.day, day.totalTokens]));
  const values = dates.map((date) => daily.get(date) ?? 0);
  const total = values.reduce((sum, value) => sum + value, 0);
  const peak = Math.max(...values);
  return (
    <section className="@container/welcome mx-auto w-full max-w-xl shrink-0 px-3 py-5 text-start sm:px-5">
      {onReturnToConversation && (
        <Button size="sm" variant="ghost-muted" className="mb-6" onClick={onReturnToConversation}>
          <ArrowLeftIcon aria-hidden />
          {t("coreWelcome.backToChat")}
        </Button>
      )}
      <ProjectGreeting title={project.title} />
      <section
        data-project-usage=""
        aria-label={t("coreWelcome.usageRegion")}
        className="rounded-2xl bg-foreground/[0.035] px-4 pt-4 pb-2 @min-[32rem]/welcome:px-5 dark:bg-foreground/[0.055]"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">{t("coreWelcome.recentUsage")}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("coreWelcome.usageScope")}</p>
          </div>
          <div
            role="group"
            aria-label={t("coreWelcome.usagePeriod")}
            className="flex gap-0.5 rounded-lg bg-foreground/[0.04] p-0.5"
          >
            {([7, 30] as const).map((days) => (
              <Button
                key={days}
                size="xs"
                variant={period === days ? "outline" : "ghost-muted"}
                aria-pressed={period === days}
                onClick={() => setPeriod(days)}
              >
                {t("coreWelcome.days", { days })}
              </Button>
            ))}
          </div>
        </div>
        {available ? (
          <div className="my-4 flex min-h-10 min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <strong className="text-2xl leading-none font-semibold tracking-tight tabular-nums @min-[32rem]/welcome:text-3xl">
                <TokenCount value={total} />
              </strong>
              <span className="text-sm text-muted-foreground">tokens</span>
            </p>
            <div
              data-usage-bars={period}
              className="flex h-9 min-w-0 flex-1 basis-28 items-end justify-end gap-0.75"
              aria-hidden
            >
              {values.map((value, i) => (
                <span
                  key={dates[i]}
                  data-usage-level={!value ? "empty" : value === peak ? "peak" : "used"}
                  className={cn(
                    "min-w-0 max-w-3 flex-1 rounded-xs",
                    !value ? "bg-foreground/15" : value === peak ? "bg-primary" : "bg-primary/45",
                  )}
                  style={{ height: value ? "max(3px, " + (value / peak) * 100 + "%)" : "2px" }}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="my-4 flex min-h-10 flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span role="status">
              {t(pending ? "coreWelcome.usageLoading" : "coreWelcome.usageUnavailable")}
            </span>
            {!pending && status?.isConnected && status.canReadDiagnostics && (
              <Button size="xs" variant="outline" onClick={() => void usage.refresh(input, false)}>
                {t("coreWelcome.retryUsage")}
              </Button>
            )}
          </div>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border/60 pt-2 text-xs text-muted-foreground">
          <span>
            {formatDayShort(dates[0]!, locale)} – {formatDayShort(window.untilDay, locale)}
          </span>
          {status?.canReadDiagnostics && (
            <Button size="xs" variant="ghost-muted" render={<Link to="/usage" />}>
              {t("coreWelcome.usageDetails")}
              <ArrowUpRightIcon aria-hidden />
            </Button>
          )}
        </footer>
      </section>
      <div className="mt-3">
        <div className="flex justify-center">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={showProject}
            onClick={() => setExpandedScope(showProject ? null : projectScope)}
          >
            {locale === "zh-CN" ? "当前项目用量" : "Usage for this project only"}
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3.5 motion-safe:in-data-[panel-animations=true]:transition-transform",
                showProject && "rotate-180",
              )}
            />
          </Button>
        </div>
        {showProject && (
          <div className="mt-3">
            <ProjectUsageSummary key={projectScope} project={project} />
          </div>
        )}
      </div>
    </section>
  );
}
