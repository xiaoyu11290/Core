import { UsageDay, type EnvironmentId, type ProjectId } from "@t3tools/contracts";
import {
  enumerateDays,
  formatCount,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { ChartNoAxesCombinedIcon, RefreshCwIcon } from "lucide-react";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { useRef, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { cn } from "../../lib/utils";
import { mergeAnsweredUsage, useUsage } from "../../state/usage";
import { projectModelName } from "../../deepSeekHarness";
import { sortModelsByTokens } from "../usage/usageBreakdown";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

interface UsageProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly environmentId: EnvironmentId;
}

const ranges = [7, 30, "all"] as const;
type UsageRange = (typeof ranges)[number];
const historyStart = UsageDay.make("1970-01-01");

function projectUsageWindow(range: UsageRange) {
  const window = makeWindow(range === "all" ? 182 : range);
  return {
    window: range === "all" ? { ...window, sinceDay: historyStart } : window,
    chartStart: window.sinceDay,
  };
}
const heat = ["bg-foreground/10", "bg-info/20", "bg-info/40", "bg-info/65", "bg-info"] as const;
const copy = {
  en: {
    title: "Project usage",
    scope: "Main and child conversations",
    retained: "All readable records",
    tokens: "Total tokens",
    cost: "Estimated cost",
    sessions: "Metered sessions",
    records: "Usage records",
    days: "Active days",
    model: "Top model by tokens",
    models: "Models",
    reading: "Reading project usage…",
    unpriced: "Some records have no price.",
    missing: "Pricing unavailable",
    empty: "No usage recorded in this period.",
    failed: "Project usage is unavailable in this environment.",
    activity: "Daily token usage",
    date: "Usage date",
    daily: "Day detail",
    input: "Input tokens",
    output: "Output tokens",
    refresh: "Refresh project usage",
    dayCount: "d",
    all: "All",
    recentActivity: "Heatmap covers the last 182 days.",
    noModel: "None",
  },
  "zh-CN": {
    title: "项目用量",
    scope: "主会话和所有子对话",
    retained: "全部可读取记录",
    tokens: "Token 总量",
    cost: "估算费用",
    sessions: "计量会话",
    records: "用量记录",
    days: "活跃天数",
    model: "用量最高的模型",
    models: "模型明细",
    reading: "正在读取项目用量…",
    unpriced: "部分记录暂无定价。",
    missing: "暂无定价",
    empty: "这段时间没有记录到用量。",
    failed: "当前环境无法读取项目用量。",
    activity: "每日 Token 用量",
    date: "用量日期",
    daily: "单日明细",
    input: "输入 Token",
    output: "输出 Token",
    refresh: "刷新项目用量",
    dayCount: " 天",
    all: "全部",
    recentActivity: "热力图显示最近 182 天。",
    noModel: "无",
  },
} as const;

export function ProjectUsageSummary({ project }: { project: UsageProject }) {
  const { locale } = useI18n();
  const t = copy[locale];
  const [{ range, window, chartStart }, setPeriod] = useState(() => ({
    range: 30 as UsageRange,
    ...projectUsageWindow(30),
  }));
  const [day, setDay] = useState<string | null>(null);
  const [showModels, setShowModels] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const input = { ...window, projectId: project.id };
  const usage = useUsage(input, null, undefined, project.environmentId);
  const { merged, selectedEnvironments } = usage;
  const selectedDay = day ?? window.untilDay;
  const dayUsage = mergeAnsweredUsage(selectedEnvironments, (bucket) => bucket.day === selectedDay);
  const dailyStats = [
    [t.tokens, formatCount(dayUsage.totalTokens)],
    [
      t.input,
      formatCount(
        dayUsage.uncachedInputTokens + dayUsage.cachedInputTokens + dayUsage.cacheCreationTokens,
      ),
    ],
    [t.output, formatCount(dayUsage.outputTokens)],
    [t.cost, dayUsage.costQuality.unpricedShare >= 1 ? t.missing : formatUsd(dayUsage.costUsd)],
  ];
  const status = selectedEnvironments[0];
  const available = status?.summary != null && merged.contractMismatches.length === 0;
  const pending =
    refreshing || status?.isPending || status?.summary?.sources.some((source) => source.refreshing);
  const timeframe = enumerateDays(chartStart, window.untilDay);
  const paddingDays = 182 - timeframe.length;
  const activity = new Map(merged.daily.map((bucket) => [bucket.day, bucket.totalTokens]));
  const peak = Math.max(1, ...activity.values());
  const activeDays = [...activity.values()].filter((tokens) => tokens > 0).length;
  const models = sortModelsByTokens(merged.models);
  const topModel = models[0];
  const stats = [
    [t.tokens, formatTokens(merged.totalTokens)],
    [t.cost, merged.costQuality.unpricedShare >= 1 ? t.missing : formatUsd(merged.costUsd)],
    [t.sessions, formatCount(merged.sessions)],
    [t.records, formatCount(merged.records)],
    [t.days, formatCount(activeDays)],
    [t.model, topModel ? projectModelName(topModel.model) : t.noModel],
  ];

  const reading = useRef(false);
  useLiveRefresh(
    () => {
      if (!status?.isPending) void refresh(true);
    },
    {
      enabled: status?.canReadDiagnostics === true && status.isConnected,
      key: JSON.stringify(["project-usage", project.environmentId, project.id, range]),
      intervalMs: 30_000,
    },
  );
  async function refresh(automatic = false) {
    if (reading.current) return;
    reading.current = true;
    const next = projectUsageWindow(range);
    if (next.window.untilDay !== window.untilDay) setPeriod({ range, ...next });
    if (!automatic) setDay(null);
    setRefreshing(true);
    try {
      await usage.refresh({ ...next.window, projectId: project.id }, !automatic);
    } finally {
      reading.current = false;
      setRefreshing(false);
    }
  }

  return (
    <section
      aria-label={t.title}
      className="w-full min-w-0 overflow-hidden rounded-xl bg-muted p-3 text-left sm:p-4"
    >
      <header className="mb-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-0.5">
        <h3 className="min-w-0 truncate text-sm font-semibold">
          {t.title} · {project.title}
        </h3>
        <p className="text-xs text-muted-foreground">{t.scope}</p>
      </header>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1" role="group" aria-label={t.title}>
          <Button
            size="xs"
            variant={!showModels ? "secondary" : "ghost"}
            aria-pressed={!showModels}
            onClick={() => setShowModels(false)}
          >
            {locale === "zh-CN" ? "概览" : "Overview"}
          </Button>
          <Button
            size="xs"
            variant={showModels ? "secondary" : "ghost"}
            aria-pressed={showModels}
            onClick={() => setShowModels(true)}
          >
            {t.models}
          </Button>
        </div>
        <div className="flex items-center gap-1">
          {[...ranges].reverse().map((value) => (
            <Button
              key={value}
              size="xs"
              variant={range === value ? "secondary" : "ghost"}
              aria-pressed={range === value}
              onClick={() => {
                setDay(null);
                setPeriod({ range: value, ...projectUsageWindow(value) });
              }}
            >
              {value === "all" ? t.all : `${value}${t.dayCount}`}
            </Button>
          ))}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t.refresh}
            disabled={refreshing || !status?.canReadDiagnostics}
            onClick={() => void refresh()}
          >
            <RefreshCwIcon aria-hidden className={cn(refreshing && "motion-safe:animate-spin")} />
          </Button>
        </div>
      </div>
      <p className="mb-2 px-0.5 text-xs tabular-nums text-muted-foreground">
        {range === "all" ? t.retained : `${window.sinceDay} – ${window.untilDay}`}
      </p>
      {!available ? (
        <p role="status" className="text-sm text-muted-foreground">
          {pending || (status === undefined && usage.isPending) ? t.reading : t.failed}
        </p>
      ) : (
        <>
          {!showModels && (
            <>
              <dl className="grid grid-cols-3 gap-1">
                {stats.map(([label, value]) => (
                  <div key={label} className="min-w-0 rounded-md bg-foreground/12 px-2.5 py-2">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="wrap-anywhere text-sm leading-tight font-medium tabular-nums">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              <div
                className="mt-3 grid grid-flow-col grid-rows-7 auto-cols-fr gap-0.75"
                aria-label={t.activity}
              >
                {Array.from({ length: paddingDays }, (_, i) => (
                  <span key={i} className="aspect-square rounded-xs bg-foreground/10" aria-hidden />
                ))}
                {timeframe.map((date) => {
                  const value = activity.get(date) ?? 0;
                  const level =
                    value === 0 ? 0 : Math.min(4, Math.ceil(4 * Math.sqrt(value / peak)));
                  const style = cn("aspect-square min-w-0 rounded-xs", heat[level]);
                  return value === 0 ? (
                    <span key={date} className={style} aria-hidden />
                  ) : (
                    <button
                      key={date}
                      type="button"
                      className={cn(
                        style,
                        "cursor-pointer focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        selectedDay === date && "ring-1 ring-ring",
                      )}
                      aria-label={`${date} · ${formatCount(value)} Token`}
                      aria-pressed={selectedDay === date}
                      onClick={() => setDay(date)}
                    />
                  );
                })}
              </div>
              <div className="mt-2 flex min-h-5 flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                <span aria-live="polite">
                  {pending
                    ? t.reading
                    : !merged.records
                      ? t.empty
                      : range === "all"
                        ? t.recentActivity
                        : null}
                </span>
              </div>
            </>
          )}
          {!showModels && (
            <section
              aria-label={t.daily}
              className="mt-2 rounded-md border border-border/65 px-2.5 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold">{t.daily}</h4>
                <input
                  aria-label={t.date}
                  type="date"
                  className="max-w-full rounded-sm border border-border bg-background px-1.5 py-0.5 text-xs tabular-nums focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  min={window.sinceDay}
                  max={window.untilDay}
                  value={selectedDay}
                  onChange={(event) => {
                    const date = event.currentTarget.value;
                    if (date >= window.sinceDay && date <= window.untilDay) setDay(date);
                  }}
                />
              </div>
              <dl
                className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums sm:grid-cols-4"
                aria-live="polite"
              >
                {dailyStats.map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
              {dayUsage.costQuality.unpricedShare > 0 && dayUsage.costQuality.unpricedShare < 1 && (
                <p className="mt-1 text-xs text-muted-foreground">{t.unpriced}</p>
              )}
            </section>
          )}
          {merged.costQuality.unpricedShare > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">{t.unpriced}</p>
          )}
          {showModels && models.length === 0 && (
            <p className="text-xs text-muted-foreground">{t.empty}</p>
          )}
          {showModels && models.length > 0 && (
            <ul className="mt-2 max-h-36 overflow-y-auto border-t pt-1 text-xs">
              {models.map((model) => (
                <li
                  key={`${model.provider}:${model.model}`}
                  className="flex justify-between gap-3 py-1"
                >
                  <span className="min-w-0 wrap-anywhere">{projectModelName(model.model)}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {formatTokens(model.totalTokens)} Token
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

export function ProjectUsageButton({ project }: { project: UsageProject }) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button size="icon-xs" variant="ghost" aria-label={copy[locale].title} />}
      >
        <ChartNoAxesCombinedIcon aria-hidden />
      </PopoverTrigger>
      <PopoverPopup
        width="lg"
        align="end"
        side="top"
        padding="none"
        aria-label={copy[locale].title}
      >
        {open && <ProjectUsageSummary key={project.id} project={project} />}
      </PopoverPopup>
    </Popover>
  );
}
