import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  type CoreModelSample,
  type CoreProfilesView,
  type CoreSkillArea,
} from "@t3tools/contracts";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  SearchIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";
import { useState } from "react";
import { projectModelName } from "~/deepSeekHarness";
import { useI18n } from "~/i18n/WebI18nContext";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { ModelNoteInput, ModelNoteDrafts } from "../settings/ModelNoteInput";
import type { WorkbenchProps } from "./workbenchTypes";
import { CenterHeader, EmptyNotice, fieldClass, QueryNotice, when } from "./WorkbenchUi";
import { modelRecords, modelSuggestion, type ModelRecord } from "./modelProfiles.logic";

const areas: Record<CoreSkillArea | "all", [string, string]> = {
  all: ["全部工作", "All work"],
  code: ["软件开发", "Software"],
  review: ["核对与测试", "Review & QA"],
  writing: ["文稿", "Writing"],
  slides: ["演示文稿", "Slides"],
  research: ["研究", "Research"],
  data: ["数据处理", "Data"],
  visual: ["视觉设计", "Visuals"],
  other: ["其他", "Other"],
};
const codes = new Map(
  Object.entries({
    usage_limit: "额度不足",
    provider_error: "服务返回错误",
    authentication: "未通过认证",
    context_window: "超出上下文",
    timeout: "执行超时",
    network_error: "网络异常",
    rate_limit: "请求受限",
    permission_denied: "权限不足",
    unknown: "未记录原因",
    interrupted: "执行中断",
  }),
);
function duration(s: number | null) {
  if (s === null) return "–";
  if (s < 60) return s + "s";
  return s >= 3600
    ? `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`
    : `${Math.floor(s / 60)}m ${s % 60}s`;
}
const ratio = (n: number, total: number) => (total ? Math.round((n / total) * 100) + "%" : "–");

export function ModelProfiles(props: WorkbenchProps) {
  const zh = useI18n().locale === "zh-CN";
  const { environmentId, rootThreadId, project } = props;
  const query = useEnvironmentQuery(
    serverEnvironment.coreProfilesQuery({
      environmentId,
      input: { projectId: project.id, rootThreadId },
    }),
  );
  return (
    <div className="min-w-0 space-y-5">
      <CenterHeader
        title={zh ? "模型能力档案" : "Model profiles"}
        detail={
          zh
            ? `来自「${project.title}」的派单和流程记录。任务类型按标题归类，用户反馈与主对话验收分开统计。`
            : "Project assignments and workflow runs grouped by title. Your feedback and task reviews are counted separately."
        }
        refresh={query.refresh}
        pending={query.isPending}
      />
      <QueryNotice error={query.error} pending={query.isPending && !query.data} />
      {query.data && (
        <ModelNoteDrafts>
          <Records view={query.data} props={props} />
        </ModelNoteDrafts>
      )}
    </div>
  );
}
function Records({ view, props }: { view: CoreProfilesView; props: WorkbenchProps }) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [search, setSearch] = useState("");
  const [area, setArea] = useState<CoreSkillArea | "all">("all");
  const [selected, select] = useState(props.item);
  const [visible, setVisible] = useState(30);
  const all = modelRecords(view, area);
  const filtered = all.filter((m) =>
    [m.model.label, m.model.model, m.model.provider, m.model.note]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const suggestion = modelSuggestion(all);
  const active = filtered.find((m) => m.key === selected) ?? filtered[0];
  const summary = zh
    ? suggestion?.basis === "first"
      ? "首次验收"
      : suggestion?.basis === "rated"
        ? "用户采用"
        : "执行完成"
    : suggestion?.basis === "first"
      ? "First reviews passed"
      : suggestion?.basis === "rated"
        ? "Adopted"
        : "Completed";
  const modelName = (row: ModelRecord) => projectModelName(row.model.model, row.model.label);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-44 flex-1 items-center">
          <SearchIcon className="absolute left-3 size-4 text-muted-foreground" />
          <input
            className={fieldClass + " w-full pl-9"}
            aria-label={zh ? "搜索模型" : "Search models"}
            placeholder={zh ? "搜索模型、接入或备注" : "Search models, providers or notes"}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisible(30);
            }}
          />
        </label>
        <select
          aria-label={zh ? "任务类型" : "Type of work"}
          value={area}
          className={fieldClass}
          onChange={(e) => setArea(e.target.value as CoreSkillArea | "all")}
        >
          {Object.entries(areas).map(([key, name]) => (
            <option key={key} value={key}>
              {name[zh ? 0 : 1]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/35 px-4 py-3">
        <div className="min-w-0 flex-1 basis-60">
          {suggestion ? (
            <p className="text-sm font-medium wrap-anywhere">
              {zh ? "可优先考虑" : "Consider"}{" "}
              <button
                className="cursor-pointer font-semibold text-primary hover:underline"
                onClick={() => {
                  select(suggestion.best.key);
                  setSearch("");
                }}
              >
                {modelName(suggestion.best)}
              </button>{" "}
              · {summary} {suggestion.numerator}/{suggestion.denominator}
            </p>
          ) : (
            <p className="text-sm font-medium">
              {zh ? "暂无足够样本推荐模型" : "Not enough evidence to suggest a model"}
            </p>
          )}
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {zh
              ? "同类样本至少 3 次。先看用户采用率，其次看首次验收率，再看完成率。同率时优先样本多、用时短的模型。"
              : "Requires 3 samples. Uses adoption first, then first review, then completion. More evidence and lower time break ties."}
          </p>
        </div>
        {suggestion && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              props.draft(
                zh
                  ? `这次优先让 ${modelName(suggestion.best)} 负责${area === "all" ? "主要工作" : areas[area][0]}。具体要求如下。\n`
                  : `Prefer ${modelName(suggestion.best)} for ${areas[area][1]}.\n`,
              )
            }
          >
            <MessageSquarePlusIcon />
            {zh ? "起草分工" : "Draft assignment"}
          </Button>
        )}
      </div>
      {!active ? (
        <EmptyNotice title={zh ? "没有匹配的模型" : "No matching models"}>
          {zh
            ? "调整筛选条件，或在设置中启用可用模型。"
            : "Change your filters or enable a model in Settings."}
        </EmptyNotice>
      ) : (
        <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(13rem,18rem)_minmax(0,1fr)]">
          <div className="min-w-0">
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">
              {zh ? "按样本数量排序" : "By assignment count"} · {filtered.length}
            </h3>
            <div className="max-h-56 space-y-1 overflow-y-auto lg:max-h-[calc(100dvh-19rem)]">
              {filtered.slice(0, visible).map((m) => (
                <button
                  type="button"
                  aria-pressed={m.key === active.key}
                  className="flex w-full min-w-0 flex-col gap-1 rounded-lg p-3 text-left hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary"
                  key={m.key}
                  onClick={() => select(m.key)}
                >
                  <span className="flex w-full items-center justify-between gap-2 text-sm font-medium">
                    <span className="truncate">{modelName(m)}</span>
                    {m.key === active.key && <CheckIcon className="size-3.5 shrink-0" />}
                  </span>
                  <span className="flex w-full justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">
                      {m.model.provider || (zh ? "历史记录" : "History")}
                    </span>
                    <span className="shrink-0">
                      {m.rows.length} {zh ? "次" : "runs"}
                    </span>
                  </span>
                </button>
              ))}
              {visible < filtered.length && (
                <Button variant="ghost" size="sm" onClick={() => setVisible(visible + 30)}>
                  {zh ? "更多模型" : "More models"}
                </Button>
              )}
            </div>
          </div>
          <ModelDetail key={active.key} row={active} props={props} />
        </div>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {zh
          ? `当前项目最近 ${view.samples.length} 次有记录的执行。中断不计入完成率，首次验收只统计第一轮已有明确结论的工作。用量为执行者报告的输入与输出 Token，缺失项不按零计。`
          : `Latest ${view.samples.length} recorded runs. Interruptions are excluded from completion rates. First-pass rates count reviewed first attempts. Reported tokens exclude missing counts.`}
        {view.truncated && (zh ? " 最多显示 300 次。" : " Limited to 300 runs.")}
      </p>
    </>
  );
}

function ModelDetail({ row, props }: { row: ModelRecord; props: WorkbenchProps }) {
  const { locale } = useI18n(),
    zh = locale === "zh-CN";
  const { environmentId, project } = props;
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const [limit, setLimit] = useState(10);
  const id = "profile-note-" + encodeURIComponent(row.key);
  const { model } = row;
  const connected = useEnvironment(environmentId)?.connection.phase === "connected";
  const own = useAtomValue(
    serverEnvironment.settingsValueAtom(environmentId),
    (s) =>
      s?.projectCoordinators[project.id]?.modelUsageNotes?.[model.instanceId]?.[model.model] ?? "",
  );
  const editable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings);
  const writable = useAtomValue(serverEnvironment.coreProfilesAction.permissionAtom(environmentId));
  const feedback = useAtomCommand(serverEnvironment.coreProfilesAction);
  const [status, setStatus] = useState("all");
  const filtered = row.rows.filter(
    (r) =>
      status === "all" ||
      r.status === status ||
      r.review === status ||
      r.verdict?.choice === status,
  );
  const values = [
    [zh ? "完成率" : "Completed", ratio(row.done, row.count), `${row.done} / ${row.count}`],
    [
      zh ? "首次验收率" : "First pass",
      ratio(row.passed, row.first),
      `${row.passed} / ${row.first}`,
    ],
    [zh ? "采用率" : "Adopted", ratio(row.liked, row.rated), `${row.liked} / ${row.rated}`],
    [
      zh ? "中位耗时" : "Median",
      duration(row.seconds),
      row.seconds === null ? (zh ? "样本不足" : "Limited data") : zh ? "已完成" : "Completed",
    ],
  ];
  return (
    <section className="min-w-0 space-y-4">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="min-w-0 flex-1 text-base font-semibold wrap-anywhere">
            {projectModelName(model.model, model.label)}
            {!model.available && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {zh ? "当前不可分派" : "Unavailable"}
              </span>
            )}
          </h3>
          {editable && (
            <Button
              variant="ghost"
              size="xs"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <ChevronDownIcon /> : <PencilIcon />}
              {expanded ? (zh ? "收起" : "Collapse") : zh ? "项目备注" : "Project note"}
            </Button>
          )}
        </div>
        {expanded ? (
          <div className="mt-2 grid gap-2">
            <label htmlFor={id} id={id + "-hint"} className="text-xs text-muted-foreground">
              {zh
                ? "只用于本项目分工。清空后沿用你填写的通用备注。"
                : "Project routing note. Clear to use your shared note."}
            </label>
            <ModelNoteInput
              id={id}
              saved={own}
              disabled={pending || !connected}
              hintId={id + "-hint"}
              placeholder={zh ? "希望这个模型负责什么？" : "What should this model work on?"}
              resetLabel={zh ? "清除项目备注" : "Clear note"}
              onSave={async (text) => {
                setPending(true);
                const result = await update({
                  environmentId,
                  input: {
                    patch: {
                      projectCoordinators: {
                        [project.id]: {
                          modelUsageNotes: {
                            [model.instanceId]: { [model.model]: text.trim() || null },
                          },
                        },
                      },
                    },
                  },
                }).finally(() => setPending(false));
                return result._tag === "Success";
              }}
            />
          </div>
        ) : (
          model.note && (
            <p className="mt-1 text-sm break-words text-muted-foreground">{model.note}</p>
          )
        )}
      </div>
      <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border p-4 sm:grid-cols-4">
        {values.map(([label, value, detail]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-xl font-medium tracking-tight tabular-nums">{value}</dd>
            <dd className="mt-0.5 text-xs text-muted-foreground">
              {detail === "0 / 0" ? (zh ? "暂无样本" : "No samples") : detail}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {zh ? "已验收" : "Accepted"} {row.accepted}
        </span>
        <span>
          {zh ? "退回" : "Returned"} {row.returned}
        </span>
        <span>
          {zh ? "失败" : "Failed"} {row.failed}
        </span>
        <span>
          {zh ? "中断" : "Interrupted"} {row.interrupted}
        </span>
        <span>
          {row.partial && row.tokens !== null ? (zh ? "已知用量 " : "Known ") : ""}
          {row.tokens?.toLocaleString() ?? "–"} tokens
        </span>
      </div>
      {row.problems.length > 0 && (
        <p className="rounded-lg bg-muted/40 p-3 text-xs">
          {zh ? "失败原因" : "Failures"} ·{" "}
          {row.problems
            .map(
              ([reason, n]) =>
                `${(zh ? codes.get(reason) : null) ?? reason.replaceAll("_", " ")} × ${n}`,
            )
            .join(" · ")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2">
        <h4 className="text-sm font-medium">{zh ? "执行记录" : "Run history"}</h4>
        <select
          className={fieldClass}
          aria-label={zh ? "筛选执行记录" : "Filter history"}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          {Object.entries({
            all: zh ? "全部" : "All",
            adopted: zh ? "已采用" : "Adopted",
            rejected: zh ? "未采用" : "Not adopted",
            failed: zh ? "失败" : "Failed",
            needs_work: zh ? "退回" : "Returned",
            interrupted: zh ? "中断" : "Interrupted",
          }).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      </div>
      {filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {zh ? "没有符合条件的执行记录。" : "No matching assignments."}
        </p>
      ) : (
        filtered.slice(0, limit).map((sample) => (
          <Sample
            key={sample.revision}
            sample={sample}
            open={() =>
              sample.workflowId
                ? props.navigate("workflows", { item: sample.workflowId })
                : props.openThread(props.rootThreadId, sample.taskId)
            }
            showWorker={() => props.openThread(sample.threadId)}
            disabled={pending || !connected || !writable}
            apply={async (choice, note) => {
              setPending(true);
              const result = await feedback({
                environmentId,
                input: {
                  projectId: project.id,
                  rootThreadId: props.rootThreadId,
                  id: sample.id,
                  revision: sample.revision,
                  choice,
                  ...(note ? { note } : {}),
                },
              }).finally(() => setPending(false));
              return result._tag === "Success";
            }}
          />
        ))
      )}
      {filtered.length > limit && (
        <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 10)}>
          {zh ? "查看更多" : "Show more"}
        </Button>
      )}
    </section>
  );
}

function Sample({
  sample: s,
  open,
  showWorker,
  disabled,
  apply,
}: {
  sample: CoreModelSample;
  open: () => void;
  showWorker: () => void;
  disabled: boolean;
  apply: (choice: "adopted" | "rejected" | null, note: string) => Promise<boolean>;
}) {
  const { locale } = useI18n(),
    zh = locale === "zh-CN";
  const [choice, choose] = useState<"adopted" | "rejected" | null>(null);
  const [note, setNote] = useState(s.verdict?.note ?? "");
  return (
    <article className="space-y-2 border-b border-border/60 pb-3 text-sm">
      <button
        type="button"
        onClick={open}
        className="cursor-pointer text-left font-medium wrap-anywhere hover:text-primary"
      >
        {s.title}
        {s.stage && s.stage !== s.title ? ` · ${s.stage}` : ""}
      </button>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{areas[s.area][zh ? 0 : 1]}</span>
        <span>{when(s.at, locale)}</span>
        <span>
          {s.review === "accepted"
            ? zh
              ? "已验收"
              : "Accepted"
            : s.review === "needs_work"
              ? zh
                ? "已退回"
                : "Returned"
              : s.status === "completed"
                ? zh
                  ? "已完成"
                  : "Completed"
                : zh
                  ? codes.get(s.failure ?? "unknown")
                  : s.status}
        </span>
        <span>{duration(s.durationMs === null ? null : Math.round(s.durationMs / 1000))}</span>
        <span>
          {s.tokens === null ? "–" : (s.partial ? "≥ " : "") + s.tokens.toLocaleString()} tokens
        </span>
        <Button size="xs" variant="ghost" onClick={showWorker}>
          {zh ? "执行对话" : "Worker chat"}
          <ArrowUpRightIcon />
        </Button>
      </div>
      {s.verdict?.note && (
        <p className="text-xs whitespace-pre-wrap wrap-anywhere">{s.verdict.note}</p>
      )}
      {s.status === "completed" && (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            disabled={disabled}
            variant={s.verdict?.choice === "adopted" ? "secondary" : "ghost"}
            aria-pressed={s.verdict?.choice === "adopted"}
            onClick={() => choose("adopted")}
          >
            <ThumbsUpIcon />
            {zh ? "采用" : "Adopted"}
          </Button>
          <Button
            size="xs"
            disabled={disabled}
            variant={s.verdict?.choice === "rejected" ? "secondary" : "ghost"}
            aria-pressed={s.verdict?.choice === "rejected"}
            onClick={() => choose("rejected")}
          >
            <ThumbsDownIcon />
            {zh ? "未采用" : "Not adopted"}
          </Button>
          {s.verdict && (
            <Button
              size="xs"
              disabled={disabled}
              variant="ghost"
              onClick={() => void apply(null, "")}
            >
              {zh ? "撤销反馈" : "Clear feedback"}
            </Button>
          )}
        </div>
      )}
      {choice && (
        <form
          className="flex flex-wrap gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            void apply(choice, note.trim()).then((ok) => {
              if (ok) choose(null);
            });
          }}
        >
          <input
            type="text"
            aria-label={zh ? "反馈理由" : "Feedback"}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={fieldClass + " flex-1 basis-40"}
            maxLength={400}
            placeholder={zh ? "选填，仅保存在项目中" : "Optional, kept in this project"}
          />
          <Button size="sm" disabled={disabled} type="submit">
            {choice === "adopted"
              ? zh
                ? "确认采用"
                : "Confirm adoption"
              : zh
                ? "确认未采用"
                : "Confirm rejection"}
          </Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => choose(null)}>
            {zh ? "取消" : "Cancel"}
          </Button>
        </form>
      )}
    </article>
  );
}
