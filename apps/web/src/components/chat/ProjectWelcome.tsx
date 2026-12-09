import { Link } from "@tanstack/react-router";
import type { EnvironmentId, ProjectId, UsageSummaryInput } from "@t3tools/contracts";
import {
  enumerateDays,
  formatCount,
  formatDayShort,
  formatTokens,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { ArrowLeftIcon, ArrowUpRightIcon, MoonStarIcon, SunIcon, SunriseIcon } from "lucide-react";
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
  const [greeting, Icon] =
    hour < 5 || hour >= 18
      ? [t("coreWelcome.evening"), MoonStarIcon]
      : hour < 12
        ? [t("coreWelcome.morning"), SunriseIcon]
        : [t("coreWelcome.afternoon"), SunIcon];
  return (
    <header className="flex items-center gap-3.5 py-5 @min-[32rem]/welcome:gap-4 @min-[32rem]/welcome:py-7">
      <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/[0.07] text-primary @min-[32rem]/welcome:size-13">
        <Icon className="size-6" strokeWidth={1.6} aria-hidden />
      </div>
      <div className="min-w-0">
        <h2 className="text-2xl leading-tight font-semibold tracking-tight @min-[32rem]/welcome:text-3xl">
          {greeting}
        </h2>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          <span className="min-w-0 break-words">{title}</span>
          <span aria-hidden>·</span>
          <time dateTime={now.toISOString()}>
            {now.toLocaleDateString(locale, { month: "long", day: "numeric", weekday: "long" })}
          </time>
        </p>
      </div>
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
    <section className="@container/welcome mx-auto w-full max-w-3xl shrink-0 px-3 pt-2 pb-5 text-start sm:px-6">
      {onReturnToConversation && (
        <Button size="sm" variant="ghost-muted" onClick={onReturnToConversation}>
          <ArrowLeftIcon aria-hidden />
          {t("coreWelcome.backToChat")}
        </Button>
      )}
      <ProjectGreeting title={project.title} />
      <section
        aria-label={t("coreWelcome.usageRegion")}
        className="rounded-2xl border border-border/80 bg-linear-to-br from-primary/[0.045] via-background to-background px-4 py-4 @min-[32rem]/welcome:px-5 @min-[32rem]/welcome:py-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">{t("coreWelcome.recentUsage")}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("coreWelcome.usageScope")}</p>
          </div>
          <div
            role="group"
            aria-label={t("coreWelcome.usagePeriod")}
            className="flex gap-0.5 rounded-lg border border-border/65 bg-background p-0.5"
          >
            {([7, 30] as const).map((days) => (
              <Button
                key={days}
                size="xs"
                variant={period === days ? "secondary" : "ghost-muted"}
                aria-pressed={period === days}
                onClick={() => setPeriod(days)}
              >
                {t("coreWelcome.days", { days })}
              </Button>
            ))}
          </div>
        </div>
        {available ? (
          <div className="my-4 grid min-w-0 items-end gap-3 @min-[29rem]/welcome:grid-cols-[minmax(0,1fr)_minmax(8rem,0.85fr)] @min-[29rem]/welcome:gap-6">
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <strong className="text-4xl leading-none font-semibold tracking-tight tabular-nums @min-[32rem]/welcome:text-5xl">
                <TokenCount value={total} />
              </strong>
              <span className="text-sm text-muted-foreground">tokens</span>
            </p>
            <div
              className="flex h-8 min-w-0 items-end gap-0.75 border-b border-primary/15 @min-[29rem]/welcome:h-11"
              aria-hidden
            >
              {values.map((value, i) => (
                <span
                  key={dates[i]}
                  className={cn(
                    "min-w-0 flex-1 rounded-t-xs",
                    !value ? "bg-primary/15" : value === peak ? "bg-primary" : "bg-primary/45",
                  )}
                  style={{ height: value ? "max(3px, " + (value / peak) * 100 + "%)" : "2px" }}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="my-4 flex min-h-11 flex-wrap items-center gap-2 text-sm text-muted-foreground">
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
        <footer className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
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
        <Button
          size="sm"
          variant="outline"
          aria-expanded={showProject}
          onClick={() => setExpandedScope(showProject ? null : projectScope)}
        >
          {locale === "zh-CN" ? "仅看当前项目用量" : "Usage for this project only"}
        </Button>
        {showProject && (
          <div className="mt-3">
            <ProjectUsageSummary key={projectScope} project={project} />
          </div>
        )}
      </div>
    </section>
  );
}
