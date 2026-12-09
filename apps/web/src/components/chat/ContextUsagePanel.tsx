import { Button } from "../ui/button";
import { useState } from "react";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { useI18n } from "../../i18n/WebI18nContext";
import { ContextUsageTrack, contextUsagePercent } from "../sidebar/ThreadContextUsage";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

type Usage = { usedTokens: number; maxTokens?: number | null | undefined };
type Cost = { amount: number; currency: string };
type Interval = {
  startedAt: { epochMilliseconds: number } | null;
  completedAt: { epochMilliseconds: number } | null;
};

function activeDuration(rows: ReadonlyArray<Interval>) {
  const spans = rows
    .flatMap(({ startedAt, completedAt }) =>
      startedAt && completedAt && completedAt.epochMilliseconds >= startedAt.epochMilliseconds
        ? [[startedAt.epochMilliseconds, completedAt.epochMilliseconds] as const]
        : [],
    )
    .sort((a, b) => a[0] - b[0]);
  if (!spans.length) return null;
  let end = -Infinity;
  let total = 0;
  for (const [start, stop] of spans) {
    total += Math.max(0, stop - Math.max(start, end));
    end = Math.max(end, stop);
  }
  return total;
}

function ContextStats({
  projection,
  cost,
  zh,
}: {
  projection: ThreadStructure | null;
  cost?: Cost | undefined;
  zh: boolean;
}) {
  const turns = projection?.providerTurns ?? [];
  const measured = turns.flatMap((turn) =>
    turn.turnTokenUsage &&
    !turn.turnTokenUsage.localCommand &&
    turn.turnTokenUsage.usageStatus !== "unavailable"
      ? [turn.turnTokenUsage]
      : [],
  );
  const count = (v: number) => v.toLocaleString(zh ? "zh-CN" : "en");
  const toolRows = (projection?.turnItems ?? []).filter(
    (item) =>
      ["dynamic_tool", "command_execution", "web_search", "file_search", "file_change"].includes(
        item.type,
      ) && !item.toolNonExecutionKind,
  );
  const timed = (ms: number | null) => {
    if (ms === null) return "–";
    const secs = Math.round(ms / 1000);
    return secs >= 60
      ? Math.floor(secs / 60) + (zh ? " 分 " : "m ") + (secs % 60) + (zh ? " 秒" : "s")
      : secs + (zh ? " 秒" : "s");
  };
  const streams = new Map<string, typeof toolRows>();
  for (const item of projection?.turnItems ?? []) {
    if (!item.providerTurnId || (item.type !== "reasoning" && item.type !== "assistant_message"))
      continue;
    const items = streams.get(item.providerTurnId);
    if (items) items.push(item);
    else streams.set(item.providerTurnId, [item]);
  }
  let firstReplyMs = 0,
    firstReplies = 0,
    outputMs = 0,
    timedTokens = 0;
  for (const turn of turns) {
    const items = streams.get(turn.id);
    if (!items?.length || !turn.startedAt || !turn.completedAt) continue;
    const first = items.reduce(
      (min, item) => (item.startedAt ? Math.min(min, item.startedAt.epochMilliseconds) : min),
      Infinity,
    );
    if (
      Number.isFinite(first) &&
      first >= turn.startedAt.epochMilliseconds &&
      first < turn.completedAt.epochMilliseconds
    ) {
      firstReplyMs += first - turn.startedAt.epochMilliseconds;
      firstReplies++;
    }
    const tokens = turn.turnTokenUsage;
    const duration = activeDuration(items);
    if (
      tokens?.usageStatus === "complete" &&
      !tokens.localCommand &&
      tokens.outputTokens > 0 &&
      duration &&
      items.every(
        (item) =>
          item.startedAt &&
          item.completedAt &&
          item.completedAt.epochMilliseconds > item.startedAt.epochMilliseconds,
      )
    ) {
      timedTokens += tokens.outputTokens;
      outputMs += duration;
    }
  }
  const cacheKnown = measured.filter(
    (u) => u.inputTokens !== undefined && u.cachedInputTokens !== undefined,
  );
  const input = cacheKnown.reduce((sum, u) => sum + u.inputTokens!, 0);
  const read = cacheKnown.reduce(
    (sum, u) => sum + Math.min(u.inputTokens!, u.cachedInputTokens!),
    0,
  );
  const output = measured.flatMap((u) => (u.outputTokens === undefined ? [] : [u.outputTokens]));
  const turnDuration = activeDuration(turns);
  const toolDuration = activeDuration(toolRows);
  const hasTiming =
    turnDuration !== null || toolDuration !== null || firstReplies > 0 || outputMs > 0;
  const hasTokenStats = cost !== undefined || cacheKnown.length > 0 || output.length > 0;
  if (!hasTiming && !hasTokenStats) return null;
  function metric(label: string, value: string) {
    return (
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 break-words text-sm font-semibold tabular-nums">{value}</dd>
      </div>
    );
  }
  return (
    <>
      {hasTiming && (
        <section className="border-t pt-3">
          <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
            {zh ? "会话统计" : "Conversation"}
          </h3>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
            {metric(zh ? "已结束轮次用时" : "Completed turn time", timed(turnDuration))}
            {metric(zh ? "工具活动用时" : "Tool activity time", timed(toolDuration))}
            {metric(
              zh ? "首次响应（估算）" : "First response (est.)",
              firstReplies ? (firstReplyMs / firstReplies / 1000).toFixed(1) + " s" : "–",
            )}
            {metric(
              zh ? "输出速度（估算）" : "Output rate (est.)",
              outputMs ? count(Math.round((timedTokens * 1000) / outputMs)) + " tok/s" : "–",
            )}
          </dl>
        </section>
      )}
      {hasTokenStats && (
        <section className={hasTiming ? undefined : "border-t pt-3"}>
          <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
            {zh ? "Token 用量" : "Token usage"}
          </h3>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
            {cost &&
              metric(
                zh ? "当前模型会话费用" : "Provider session cost",
                cost.currency +
                  " " +
                  cost.amount.toLocaleString(undefined, { maximumFractionDigits: 5 }),
              )}
            {metric(
              zh ? "缓存命中" : "Cache hit rate",
              input > 0 ? Math.round((read / input) * 100) + "%" : "–",
            )}
            {metric(
              zh ? "未缓存输入" : "Uncached input",
              cacheKnown.length ? count(input - read) : "–",
            )}
            {metric(zh ? "缓存读取" : "Cache reads", cacheKnown.length ? count(read) : "–")}
            {metric(
              zh ? "输出" : "Output",
              output.length ? count(output.reduce((a, b) => a + b, 0)) : "–",
            )}
          </dl>
        </section>
      )}
      <p className="text-2xs leading-relaxed text-muted-foreground">
        {zh
          ? "仅累计已上报的轮次和计数。– 表示暂无数据。"
          : "Totals include reported turns and counters. A dash indicates unavailable data."}
      </p>
    </>
  );
}

export function ContextUsagePanel({
  usage,
  projection,
  cost,
}: {
  usage: Usage | null | undefined;
  projection: ThreadStructure | null;
  cost?: Cost | undefined;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [open, setOpen] = useState(false);
  const percent = contextUsagePercent(usage);
  const title = zh ? "上下文已用" : "Context used";
  const used = usage?.usedTokens;
  const capacity = usage?.maxTokens;
  const knownUsed = typeof used === "number" && Number.isFinite(used) && used >= 0 ? used : null;
  const knownCapacity =
    typeof capacity === "number" && Number.isFinite(capacity) && capacity > 0 ? capacity : null;
  const count = (tokens: number | null) =>
    tokens === null ? "–" : tokens.toLocaleString(zh ? "zh-CN" : "en");
  const percentageLabel =
    percent === null ? "–" : percent > 0 && percent < 1 ? "<1%" : Math.round(percent) + "%";
  const usageDescription =
    percent === null
      ? zh
        ? "占比尚未上报"
        : "Percentage unavailable"
      : title + " " + percentageLabel;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip disabled={open}>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={<Button type="button" size="xs" variant="ghost-muted" />}
              aria-label={zh ? "查看上下文用量" : "View context usage"}
              aria-description={usageDescription}
              data-core-context-usage
            />
          }
        >
          <ContextUsageTrack percent={percent} />
          <span className="text-2xs tabular-nums">{percentageLabel}</span>
        </TooltipTrigger>
        <TooltipPopup side="top" align="end">
          {percent === null
            ? (zh ? "上下文用量 · " : "Context usage · ") + usageDescription
            : `${usageDescription} · ${count(knownUsed)} / ${count(knownCapacity)} tokens`}
        </TooltipPopup>
      </Tooltip>
      <PopoverPopup side="top" align="end" width="md" aria-label={title}>
        {open && (
          <div className="space-y-3 text-foreground">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">{title}</h2>
              <strong className="text-sm tabular-nums">{percentageLabel}</strong>
            </div>
            <div
              role="progressbar"
              aria-label={title}
              aria-valuenow={percent === null ? undefined : Math.min(percent, 100)}
              aria-valuetext={usageDescription}
            >
              <ContextUsageTrack percent={percent} fullWidth />
            </div>
            <dl className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <dt className="text-muted-foreground">{zh ? "已用 token" : "Used tokens"}</dt>
                <dd className="mt-1 break-words font-medium tabular-nums">{count(knownUsed)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{zh ? "窗口上限" : "Window capacity"}</dt>
                <dd className="mt-1 break-words font-medium tabular-nums">
                  {count(knownCapacity)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{zh ? "剩余 token" : "Remaining tokens"}</dt>
                <dd className="mt-1 break-words font-medium tabular-nums">
                  {count(
                    knownUsed === null || knownCapacity === null
                      ? null
                      : Math.max(0, knownCapacity - knownUsed),
                  )}
                </dd>
              </div>
            </dl>
            {percent === null && (
              <p className="text-xs text-muted-foreground">
                {knownUsed === null
                  ? zh
                    ? "等待模型上报上下文用量。"
                    : "Waiting for context usage."
                  : zh
                    ? "模型尚未上报上下文窗口上限。"
                    : "The model has not reported its context limit."}
              </p>
            )}
            <ContextStats projection={projection} cost={cost} zh={zh} />
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}
