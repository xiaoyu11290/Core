import type { CoreTaskTimelineNode as Node, CoreTaskIndexEntry } from "@t3tools/contracts";
import { dispatchSummary, taskBodyText } from "@t3tools/shared/coreTaskText";
import {
  BotIcon,
  ChevronRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { WorkerStatusRing } from "../chat/ProjectWorkerLink";
import { causalSections, type CausalSection } from "./causalSections";
import { DispatchBranches } from "./DispatchBranches";
import type { Scope } from "./TaskClaimActions";
import type { TaskDetailCache } from "./taskDetailCache";

const labels = {
  user_request: ["用户提出要求", "Request"],
  boss_decision: ["主对话决策", "Decision"],
  dispatch: ["派单指令", "Instructions"],
  child_interim: ["进展", "Progress"],
  question_gate: ["阻塞提问", "Question"],
  child_followup_comment: ["用户评论", "Comment"],
  child_delivery: ["交付结果", "Delivery"],
  boss_delivery: ["主对话最终汇总", "Final delivery"],
  task_lifecycle: ["生命周期", "Lifecycle"],
} as const;
const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
function Time({ node }: { node: Node }) {
  const time = new Date(node.createdAt);
  return Number.isFinite(time.getTime()) ? (
    <time
      className="shrink-0 tabular-nums"
      dateTime={node.createdAt}
      aria-label={time.toLocaleString()}
    >
      {clock.format(time)}
    </time>
  ) : null;
}
type Context = {
  scope: Scope;
  cache: TaskDetailCache;
  zh: boolean;
};
type Props = Context & {
  task: CoreTaskIndexEntry | undefined;
  cards: readonly CoreTaskIndexEntry[];
  focus: boolean;
  onJump: (node: Node) => void;
  onSource: (node: Node) => void;
};
function detailKey(n: Node) {
  return JSON.stringify([n.nodeId, n.revisionNum, n.runId, n.toolCount, n.status, n.previewText]);
}
function Detail({
  node,
  cache,
  scope,
  zh,
  tools = true,
}: { node: Node; tools?: boolean } & Context) {
  const key = detailKey(node) + (tools ? "/tools" : "/body");
  const [showTools, setShowTools] = useState(false);
  const [cached] = useState(() => cache.get(key));
  const query = useEnvironmentQuery(
    cached
      ? null
      : serverEnvironment.coreTaskNodeDetail({
          environmentId: scope.root.environmentId,
          input: {
            rootThreadId: scope.root.threadId,
            projectId: scope.projectId,
            nodeId: node.nodeId,
            includeToolTrace: tools,
          },
        }),
  );
  const detail = cached ?? query.data;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Retain successful detail responses in the mounted root's bounded cache.
  useLayoutEffect(() => {
    if (detail) cache.set(key, detail);
  }, [cache, key, detail]);
  if (!detail)
    return (
      <p className="text-muted-foreground">
        {query.error ?? (query.isPending ? "…" : zh ? "原文不可用" : "Source unavailable")}
      </p>
    );
  return (
    <>
      <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
        {taskBodyText(detail.body)}
        {detail.bodyTruncated && "…"}
      </p>
      {tools && detail.toolTrace.length > 0 && (
        <details
          onToggle={(event) => setShowTools(event.currentTarget.open)}
          className="mt-2 rounded-md border border-border/70 px-2 py-1.5 text-xs text-muted-foreground [&_summary]:cursor-pointer"
        >
          <summary>
            {zh ? "工具" : "Tools"} {detail.toolTrace.length}
            {node.toolCount > detail.toolTrace.length && " / " + node.toolCount}
          </summary>
          {showTools &&
            detail.toolTrace.map((t) => (
              <details key={t.id} className="mt-1 ps-2">
                <summary>
                  {t.type} · {t.status}
                </summary>
                <pre className="whitespace-pre-wrap wrap-anywhere">{t.detail}</pre>
              </details>
            ))}
        </details>
      )}
    </>
  );
}
function statusOf({ node, delivery, summaryKind }: CausalSection) {
  if (summaryKind === "question" && !delivery) return "waiting";
  const status = delivery?.status ?? node.status;
  switch (status) {
    case "running":
    case "pending":
    case "completed":
    case "waiting":
    case "failed":
    case "cancelled":
    case "interrupted":
    case "idle":
      return status;
    case "in_progress":
      return "running";
    default:
      return null;
  }
}

function BranchDetails({ section, context }: { section: CausalSection; context: Context }) {
  const { node, progress, delivery } = section;
  const { zh } = context;
  const parts = [
    ...(node.kind === "dispatch" ? [node] : []),
    ...progress,
    ...(delivery ? [delivery] : []),
  ];
  const trace = delivery?.toolCount ? delivery : (parts.findLast((n) => n.toolCount > 0) ?? node);
  return (
    <div className="space-y-2.5 border-t border-border/70 px-3 py-2.5">
      {parts.map((part) => (
        <section key={detailKey(part)}>
          <h5 className="mb-0.5 text-xs font-medium text-muted-foreground">
            {labels[part.kind][zh ? 0 : 1]}
          </h5>
          {part.kind === "dispatch" ||
          part.kind === "child_delivery" ||
          Array.from(part.previewText).length >= 240 ||
          (part === trace && part.toolCount > 0) ? (
            <Detail key={String(part === trace)} node={part} {...context} tools={part === trace} />
          ) : (
            <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
              {taskBodyText(part.previewText)}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

function Branch({
  section,
  member,
  source,
  context,
  onJump,
  onSource,
}: {
  section: CausalSection;
  member: string | undefined;
  source: number | undefined;
  context: Context;
  onJump: Props["onJump"];
  onSource: Props["onSource"];
}) {
  const { node, summary, summaryKind } = section;
  const { zh } = context;
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const name = taskBodyText(member ?? "") || (zh ? "执行者" : "Worker");
  const state = statusOf(section);
  const goal =
    node.kind === "dispatch"
      ? dispatchSummary(node.previewText, taskBodyText(node.title) || name)
      : labels[node.kind][zh ? 0 : 1];
  const status = state ? t(`projectTasks.${state}`) : null;
  const fallback =
    state === "failed" || state === "interrupted" || state === "cancelled"
      ? zh
        ? "未记录具体原因"
        : "No reason recorded"
      : state === "completed"
        ? zh
          ? "未记录交付内容"
          : "No delivery recorded"
        : zh
          ? "等待首条进展"
          : "Awaiting the first update";
  return (
    <article
      data-causal-node={node.nodeId}
      data-dispatch-block=""
      data-dispatch-status={state}
      className="ms-6 min-w-0 rounded-xl border border-border/80 bg-card"
    >
      <div className="relative rounded-xl px-3 py-2.5 hover:bg-accent/45 has-[button:active]:bg-accent/70">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <button
            type="button"
            onClick={() => onJump(node)}
            disabled={!node.threadId}
            aria-label={name}
            className="relative z-10 inline-flex min-w-0 max-w-full items-center gap-1 rounded text-foreground/90 enabled:cursor-pointer enabled:hover:text-primary"
          >
            <BotIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{name}</span>
            {node.threadId && <ArrowUpRightIcon aria-hidden className="size-3 shrink-0" />}
          </button>
          {state && status && (
            <span className="inline-flex items-center gap-1">
              <WorkerStatusRing state={state} label={status} />
              <span aria-hidden>{status}</span>
            </span>
          )}
          {node.sourceCardId ? (
            <button
              type="button"
              className="relative z-10 cursor-pointer rounded text-primary hover:underline"
              aria-description={taskBodyText(node.sourceTitle ?? "")}
              onClick={() => onSource(node)}
            >
              ⑂ {zh ? "复用自" : "From"} {source ? "#" + source : zh ? "历史任务" : "earlier task"}
              {node.sourceRevision ? " v" + node.sourceRevision : ""}
            </button>
          ) : (
            section.reuse && <span className="text-primary">{zh ? "同窗复用" : "Reused chat"}</span>
          )}
          <span className="ms-auto inline-flex items-center gap-1.5">
            <Time node={node} />
            <ChevronRightIcon aria-hidden className={`size-3.5 ${expanded ? "rotate-90" : ""}`} />
          </span>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          className="mt-1 block w-full cursor-pointer text-start text-sm font-semibold leading-snug wrap-anywhere after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          onClick={() => setExpanded((v) => !v)}
        >
          <span data-branch-title="">{goal}</span>
        </button>
        {!expanded && (
          <p className="mt-1 text-sm leading-relaxed text-foreground/85 wrap-anywhere">
            <span
              className={`me-1.5 text-xs font-medium ${summaryKind === "question" ? "text-warning" : summaryKind === "result" ? "text-success" : "text-primary"}`}
            >
              {summaryKind === "result"
                ? zh
                  ? "结果"
                  : "Result"
                : summaryKind === "question"
                  ? zh
                    ? "待确认"
                    : "Question"
                  : zh
                    ? "进展"
                    : "Progress"}
            </span>
            {summary || fallback}
          </p>
        )}
      </div>
      {expanded && <BranchDetails section={section} context={context} />}
    </article>
  );
}

function Milestone({
  section,
  context,
  onJump,
  member,
}: {
  section: CausalSection;
  context: Context;
  onJump: Props["onJump"];
  member: string | undefined;
}) {
  const { zh } = context;
  const { node, delivery, branch, summary } = section;
  const [expanded, setExpanded] = useState(false);
  const event = branch && delivery ? delivery : node;
  const preview = taskBodyText(event.previewText) || taskBodyText(event.title);
  const toggle = () => setExpanded((v) => !v);
  if (event.kind === "task_lifecycle") {
    const reopen = /重开|reopen/iu.test(event.title);
    const Icon = reopen ? RotateCcwIcon : CheckIcon;
    return (
      <div
        data-causal-node={node.nodeId}
        className="relative py-1 before:absolute before:-left-4 before:top-3.5 before:size-1.5 before:rounded-full before:bg-muted-foreground"
      >
        <button
          type="button"
          data-lifecycle-event=""
          aria-expanded={expanded}
          className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
          onClick={toggle}
        >
          <Icon aria-hidden className="size-3" />
          {event.title}
          <Time node={event} />
        </button>
        {expanded && <Detail key={detailKey(event)} node={event} {...context} />}
      </div>
    );
  }
  const comment = event.kind === "child_followup_comment";
  const text = branch ? summary || preview : preview;
  return (
    <article
      data-causal-node={node.nodeId}
      data-user-comment={comment ? "" : undefined}
      data-causal-kind={event.kind}
      className={
        comment
          ? "ms-9 border-s border-primary ps-3 py-1"
          : "relative min-w-0 py-1.5 before:absolute before:-left-4 before:top-[11px] before:size-1.5 before:rounded-full before:bg-muted-foreground"
      }
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span
          className={`font-semibold ${event.kind === "boss_delivery" ? "text-success" : comment || event.kind === "user_request" ? "text-primary" : "text-foreground/80"}`}
        >
          {labels[event.kind][zh ? 0 : 1]}
        </span>
        {event.threadId && (
          <button
            type="button"
            onClick={() => onJump(event)}
            aria-label={(zh ? "跳原对话" : "Open chat") + (member ? " · " + member : "")}
            className="inline-flex min-w-0 max-w-full cursor-pointer items-center hover:text-primary"
          >
            {(branch || comment) && <span className="truncate">{member}</span>}
            <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0" />
          </button>
        )}
        <span className="ms-auto">
          <Time node={event} />
        </span>
      </div>
      {event.quotePreview && (
        <blockquote className="my-1 line-clamp-2 text-xs text-muted-foreground wrap-anywhere">
          {taskBodyText(event.quotePreview)}
        </blockquote>
      )}
      <div className="mt-1">
        {expanded ? (
          <Detail key={detailKey(event)} node={event} {...context} />
        ) : (
          <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
            {text}
            {Array.from(event.previewText).length === 240 && !branch && "…"}
          </p>
        )}
        {comment && summary && !expanded && (
          <p className="mt-1 text-sm text-muted-foreground wrap-anywhere">{summary}</p>
        )}
        {expanded && comment && section.progress.length > 0 && (
          <BranchDetails section={section} context={context} />
        )}
      </div>
      {(Array.from(event.previewText).length >= 240 ||
        event.toolCount > 0 ||
        branch ||
        (comment && section.progress.length > 0) ||
        event.kind === "user_request") && (
        <button
          type="button"
          className="mt-1 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-primary"
          onClick={toggle}
          aria-expanded={expanded}
        >
          <ChevronRightIcon aria-hidden className={`size-3 ${expanded ? "rotate-90" : ""}`} />
          {expanded ? (zh ? "收起" : "Collapse") : zh ? "查看原文" : "Original"}
          {!!event.toolCount && " · " + (zh ? "工具 " : "Tools ") + event.toolCount}
        </button>
      )}
    </article>
  );
}

export function ReadableTimeline({
  nodes,
  revision,
  task,
  cards,
  focus,
  onJump,
  onSource,
  ...context
}: Props & { nodes: readonly Node[] | undefined; revision: number | undefined }) {
  const sections = causalSections(
    nodes?.filter((n) => revision === undefined || n.revisionNum === revision) ?? [],
    focus,
  );
  const members = new Map(task?.members?.map((m) => [String(m.threadId), m.title]));
  return (
    <DispatchBranches sections={sections} focus={focus}>
      <div className="space-y-3">
        {sections.map((section) => {
          const node = section.node;
          const member = members.get(node.threadId ?? "");
          return section.branch && !focus ? (
            <Branch
              key={node.nodeId}
              section={section}
              member={member}
              context={context}
              source={
                node.sourceNumber ?? cards.find((c) => c.cardId === node.sourceCardId)?.number
              }
              onJump={onJump}
              onSource={onSource}
            />
          ) : (
            <Milestone
              key={node.nodeId}
              section={section}
              member={member}
              context={context}
              onJump={onJump}
            />
          );
        })}
      </div>
    </DispatchBranches>
  );
}
