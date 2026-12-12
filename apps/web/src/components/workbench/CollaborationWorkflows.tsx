import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { CoreProjectError } from "@t3tools/contracts";
import { workflowBrief, workflowModels, workflowOrder } from "@t3tools/shared/coreWorkflows";
import * as Schema from "effect/Schema";
import {
  ArrowRightIcon,
  BookOpenIcon,
  BugIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  Code2Icon,
  CopyIcon,
  FlaskConicalIcon,
  HistoryIcon,
  ListChecksIcon,
  PencilIcon,
  PlusIcon,
  PresentationIcon,
  RefreshCwIcon,
  RouteIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { randomUUID } from "../../lib/utils";
import { useTaskBoardProjectShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useDebouncedValue } from "../../state/queries";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Spinner } from "../ui/spinner";
import {
  type Model,
  type Template,
  type WorkflowUi,
  type WorkflowAction,
  modelKey,
  modelLabel,
  WorkflowCost,
  WorkflowModelSelect,
  WorkflowStatus,
  WorkflowConfirmation,
} from "./WorkflowControls";
import { WorkflowEditor } from "./WorkflowEditor";
import { WorkflowRunDetail } from "./WorkflowRunDetail";
import type { WorkbenchProps } from "./workbenchTypes";

const isWorkflowError = Schema.is(CoreProjectError);
const icons = new Map([
  ["paper", BookOpenIcon],
  ["software", Code2Icon],
  ["experiment", FlaskConicalIcon],
  ["slides", PresentationIcon],
  ["bug", BugIcon],
]);
const phases = (template: Template) =>
  workflowOrder(template.steps).map((ids) =>
    ids.map((id) => template.steps.findIndex((step) => step.id === id)),
  );

interface Brief {
  request: string;
  title: string;
  setRequest: (text: string) => void;
  setTitle: (text: string) => void;
}
function UseTemplate({
  ui,
  brief,
  template,
  edit,
  launch,
  remove,
}: {
  ui: WorkflowUi;
  brief: Brief;
  template: Template;
  edit: (copy: boolean) => void;
  launch: (id: string) => void;
  remove: () => void;
}) {
  const { view, zh } = ui;
  const { request, title, setRequest, setTitle } = brief;
  const [choices, setChoices] = useState(() => workflowModels(template.steps, view.models));
  const waves = phases(template);
  const capacity = Math.min(view.maxParallel, template.steps.length);
  const [parallel, setParallel] = useState(Math.min(capacity, 2));
  const [preview, setPreview] = useState<Extract<WorkflowAction, { action: "start" }> | null>(null);
  const chosen = choices.filter(
    (m): m is Model => !!m && view.models.some((option) => modelKey(option) === modelKey(m)),
  );
  const valid = chosen.length === template.steps.length;
  const name = title.trim() || request.trim().split("\n")[0]?.trim().slice(0, 80) || template.name;
  const prepare = () =>
    setPreview({
      action: "start",
      templateId: template.id,
      revision: template.revision,
      request: request.trim(),
      title: name,
      runtimeMode: view.runtimeMode,
      workspaceRoot: view.workspaceRoot,
      maxParallel: parallel,
      models: chosen,
      confirmed: true,
    });
  const stale =
    preview &&
    (preview.runtimeMode !== view.runtimeMode || preview.workspaceRoot !== view.workspaceRoot);
  const begin = async () => {
    if (!preview || stale) return;
    const receipt = await ui.submit(preview);
    if (receipt?.runId) {
      setPreview(null);
      launch(receipt.runId);
    }
  };
  return (
    <section className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold wrap-anywhere">{template.name}</h3>
        <div className="flex flex-wrap items-center gap-1">
          {!template.builtin && (
            <Button
              variant="ghost-muted"
              size="sm"
              disabled={!ui.allowed || ui.busy}
              onClick={() => edit(false)}
            >
              <PencilIcon />
              {zh ? "编辑" : "Edit"}
            </Button>
          )}
          <Button
            variant="ghost-muted"
            size="sm"
            disabled={!ui.allowed || ui.busy}
            onClick={() => edit(true)}
          >
            <CopyIcon />
            {zh ? "复制并编辑" : "Duplicate"}
          </Button>
          {!template.builtin && (
            <Button
              variant="ghost-destructive"
              size="icon-sm"
              aria-label={zh ? "删除模板" : "Delete template"}
              disabled={!ui.allowed || ui.busy}
              onClick={remove}
            >
              <Trash2Icon />
            </Button>
          )}
        </div>
      </div>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground wrap-anywhere">
        {template.description}
      </p>
      <div className="mt-5 grid gap-2">
        <label className="grid gap-1.5 text-sm font-medium">
          {zh ? "本次任务" : "Task"}
          <Textarea
            rows={3}
            value={request}
            maxLength={5000}
            disabled={!ui.allowed || ui.busy}
            onChange={(e) => setRequest(e.currentTarget.value)}
            placeholder={
              zh
                ? "写下目标、可用材料的相对路径和限制。每个步骤都能看到这段内容。"
                : "Describe the goal, relative paths and constraints. Every step sees this brief."
            }
          />
        </label>
        <Input
          aria-label={zh ? "运行名称" : "Run name"}
          size="sm"
          maxLength={80}
          placeholder={
            zh
              ? "运行名称（可选，默认取任务首行）"
              : "Run name (optional, defaults to the first line)"
          }
          value={title}
          disabled={!ui.allowed || ui.busy}
          onChange={(e) => setTitle(e.currentTarget.value)}
        />
      </div>
      <div className="mb-2 mt-5 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">
          {zh ? "步骤与分工" : "Steps and models"}{" "}
          <span className="ms-1 font-normal text-muted-foreground">{template.steps.length}</span>
        </h4>
        {capacity > 1 && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {zh ? "并行上限" : "Parallel limit"}
            <select
              className="rounded-md border border-border bg-background px-2 py-1 text-foreground"
              value={parallel}
              onChange={(e) => setParallel(Number(e.currentTarget.value))}
              disabled={!ui.allowed || ui.busy}
            >
              {Array.from({ length: capacity }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <ol className="divide-y divide-border/75 rounded-xl border border-border/80">
        {waves.flat().map((index, position) => {
          const step = template.steps[index]!;
          const dependencies = step.dependsOn
            .map((id) => template.steps.find((s) => s.id === id)?.title)
            .join(zh ? "、" : ", ");
          return (
            <li key={step.id} className="flex min-w-0 flex-wrap items-start gap-2 px-3 py-3">
              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary">
                {position + 1}
              </span>
              <details className="group/step min-w-0 flex-1 basis-48">
                <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-medium wrap-anywhere">
                    {step.title}
                    <ChevronDownIcon
                      aria-hidden
                      className="size-3.5 shrink-0 text-muted-foreground group-open/step:rotate-180"
                    />
                    {step.review && (
                      <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
                        <ClipboardCheckIcon className="size-3" />
                        {zh ? "需验收" : "Review"}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground wrap-anywhere">
                    {dependencies
                      ? zh
                        ? `等待 ${dependencies}`
                        : `After ${dependencies}`
                      : parallel > 1 && waves[0]!.length > 1
                        ? zh
                          ? "可并行开始"
                          : "Ready in parallel"
                        : zh
                          ? "可直接开始"
                          : "Ready"}
                  </span>
                </summary>
                <dl className="mt-2 grid gap-1.5 text-xs leading-relaxed whitespace-pre-line wrap-anywhere">
                  {[
                    [zh ? "目标" : "Goal", step.goal],
                    [zh ? "交付" : "Output", step.deliverable],
                    [zh ? "验收" : "Checks", step.acceptance],
                  ].map(([term, text]) => (
                    <div className="flex gap-2" key={term}>
                      <dt className="shrink-0 text-muted-foreground">{term}</dt>
                      <dd>{text}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              <div className="ms-auto w-56 max-w-full">
                <WorkflowModelSelect
                  ui={ui}
                  label={(zh ? "执行模型 " : "Model ") + step.title}
                  model={choices[index] ?? null}
                  change={(model) =>
                    setChoices((current) => current.map((m, i) => (i === index ? model : m)))
                  }
                />
              </div>
            </li>
          );
        })}
      </ol>
      {!valid && (
        <p role="status" className="mt-2 text-xs text-warning">
          {view.models.length
            ? zh
              ? "部分模型不可用，请重新选择。"
              : "Choose a replacement for unavailable models."
            : zh
              ? "项目暂无可用模型，请检查接入、额度和项目禁用项。"
              : "Check model access, quota and project restrictions."}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {zh
            ? "可逐步更换模型。确认前不会调用模型。"
            : "Change models per step. No calls before confirmation."}
        </p>
        <Button
          disabled={!valid || !request.trim() || !ui.allowed || ui.busy || parallel > capacity}
          onClick={prepare}
        >
          {zh ? "预览分工" : "Preview run"}
          <ArrowRightIcon />
        </Button>
      </div>
      {preview && (
        <WorkflowConfirmation
          ui={ui}
          title={zh ? "确认分工" : "Confirm workflow"}
          detail={name}
          action={zh ? "确认启动" : "Start workflow"}
          close={() => setPreview(null)}
          confirm={() => void begin()}
          disabled={!valid || parallel > capacity || !!stale}
        >
          {stale && (
            <p role="alert" className="text-sm text-destructive">
              {zh
                ? "项目权限或目录已变更，请返回重新预览。"
                : "Project access or path changed. Go back and review again."}
            </p>
          )}
          <WorkflowCost ui={ui} count={template.steps.length} parallel={parallel} />
          {request.trim() !== name && (
            <p className="text-sm leading-relaxed whitespace-pre-line wrap-anywhere">{request}</p>
          )}
          <ol className="divide-y divide-border/80">
            {waves.flat().map((index, i) => {
              const step = template.steps[index]!;
              return (
                <li key={step.id} className="py-2.5">
                  <details className="group/brief">
                    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="font-medium">
                        {i + 1}. {step.title}
                      </span>
                      <span className="min-w-0 text-xs text-muted-foreground wrap-anywhere">
                        {modelLabel(view, preview.models[index]!)}
                      </span>
                      <ChevronDownIcon className="ms-auto size-3.5 shrink-0 group-open/brief:rotate-180" />
                    </summary>
                    <p className="mt-1 text-xs leading-relaxed whitespace-pre-line wrap-anywhere">
                      {workflowBrief(request, step, template.steps)}
                    </p>
                  </details>
                </li>
              );
            })}
          </ol>
          <p className="text-xs text-muted-foreground">
            {zh
              ? "展开步骤可查看发送内容。后续步骤会附上指定前置步骤的回报节选。"
              : "Expand a step to inspect the outgoing brief. Later steps receive excerpts from their declared prerequisites."}
          </p>
        </WorkflowConfirmation>
      )}
    </section>
  );
}

function WorkflowLibrary({
  ui,
  brief,
  selected,
  select,
  edit,
  launch,
}: {
  ui: WorkflowUi;
  brief: Brief;
  selected: Template;
  select: (t: Template) => void;
  edit: (copy: boolean) => void;
  launch: (id: string) => void;
}) {
  const { zh, view } = ui;
  const [deleting, setDeleting] = useState(false);
  return (
    <div className="grid min-w-0 gap-5 @2xl:grid-cols-[13rem_minmax(0,1fr)] @2xl:gap-7">
      <nav
        aria-label={zh ? "模板列表" : "Template list"}
        className="flex min-w-0 gap-1 overflow-x-auto border-b border-border/75 pb-3 @2xl:flex-col @2xl:border-e @2xl:border-b-0 @2xl:pe-4"
      >
        {[false, true].map((builtin) => {
          const templates = view.templates.filter((t) => t.builtin === builtin);
          if (!templates.length) return null;
          return (
            <div key={String(builtin)} className="flex gap-1 @2xl:mb-3 @2xl:flex-col">
              <span className="hidden px-2.5 py-1.5 text-xs font-medium text-muted-foreground @2xl:block">
                {builtin ? (zh ? "内置模板" : "Built-in") : zh ? "我的模板" : "My templates"}
              </span>
              {templates.map((t) => {
                const Icon = icons.get(t.id) ?? RouteIcon;
                const current = t.id === selected.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-current={current ? "true" : undefined}
                    onClick={() => select(t)}
                    className={`flex max-w-52 min-w-0 shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-start text-sm focus-visible:outline-ring ${current ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
                  >
                    <Icon aria-hidden className="size-4 shrink-0" />
                    <span className="truncate">{t.name}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>
      <UseTemplate
        key={selected.id + ":" + selected.revision}
        ui={ui}
        template={selected}
        brief={brief}
        launch={launch}
        edit={edit}
        remove={() => setDeleting(true)}
      />
      {deleting && (
        <WorkflowConfirmation
          ui={ui}
          title={zh ? `删除「${selected.name}」？` : `Delete ${selected.name}?`}
          detail={
            zh
              ? "仅移除自定义模板，已启动的流程和历史记录会保留。"
              : "Only the custom template is removed. Existing runs and history are kept."
          }
          destructive
          action={zh ? "删除模板" : "Delete template"}
          close={() => setDeleting(false)}
          confirm={() =>
            void ui
              .submit({ action: "delete", templateId: selected.id, revision: selected.revision })
              .then((receipt) => {
                if (receipt) setDeleting(false);
              })
          }
        />
      )}
    </div>
  );
}

export function CollaborationWorkflows(props: WorkbenchProps) {
  const { environmentId, rootThreadId, project, item, navigate } = props;
  const zh = useI18n().locale === "zh-CN";
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [request, setRequest] = useState("");
  const [title, setTitle] = useState("");
  const headerRef = useRef<HTMLElement>(null);
  const [editor, setEditor] = useState<{ template?: Template; copy: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const inHistory = !!item;
  const runId = item && item !== "history" && /^[A-Za-z0-9_-]{1,96}$/u.test(item) ? item : null;
  const viewQuery = useEnvironmentQuery(
    serverEnvironment.coreWorkflowsQuery({
      environmentId,
      input: {
        projectId: project.id,
        rootThreadId,
        offset,
        ...(runId ? { runId } : {}),
      },
    }),
  );
  const { data: view, refresh } = viewQuery;
  const allowed = useAtomValue(serverEnvironment.coreWorkflowsAction.permissionAtom(environmentId));
  const command = useAtomCommand(serverEnvironment.coreWorkflowsAction, { reportFailure: false });
  const shells = useTaskBoardProjectShells(
    inHistory ? scopeProjectRef(environmentId, project.id) : null,
  );
  const changes = useDebouncedValue(
    JSON.stringify(
      shells
        .filter((s) => s.id.startsWith("core-step-"))
        .map((s) => [
          s.id,
          s.latestRun?.status,
          s.hasPendingApprovals,
          s.hasPendingUserInput,
          s.deletedAt,
        ]),
    ),
    350,
  );
  const last = useRef(changes);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Terminal events, approvals and other windows change the persisted workflow independently of this view.
  useEffect(() => {
    if (changes !== last.current) {
      last.current = changes;
      if (inHistory) refresh();
    }
    if (!inHistory) return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [changes, refresh, inHistory]);
  const go = (id?: string) => {
    setError(null);
    headerRef.current?.scrollIntoView({ block: "nearest" });
    navigate("workflows", id ? { item: id } : {});
  };
  const heading = (
    <header ref={headerRef} className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold tracking-tight">{zh ? "协作流程" : "Workflows"}</h2>
        <div className="flex gap-0.5 rounded-lg bg-muted/60 p-0.5">
          <Button
            size="sm"
            variant={inHistory ? "ghost-muted" : "outline"}
            aria-pressed={!inHistory}
            onClick={() => go()}
          >
            <ListChecksIcon />
            {zh ? "模板" : "Templates"}
          </Button>
          <Button
            size="sm"
            variant={inHistory ? "outline" : "ghost-muted"}
            aria-pressed={inHistory}
            onClick={() => go("history")}
          >
            <HistoryIcon />
            {zh ? "运行记录" : "History"}
            {view && view.total > 0 ? ` · ${view.total}` : ""}
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={zh ? "刷新流程" : "Refresh workflows"}
          onClick={refresh}
          disabled={viewQuery.isPending}
        >
          <RefreshCwIcon />
        </Button>
        {!inHistory && (
          <Button
            size="sm"
            variant="outline"
            disabled={!allowed || busy || !view}
            onClick={() => {
              setError(null);
              setEditor({ copy: false });
            }}
          >
            <PlusIcon />
            {zh ? "新建模板" : "New template"}
          </Button>
        )}
      </div>
    </header>
  );
  if (!view)
    return (
      <>
        {heading}
        {viewQuery.error ? (
          <p role="alert" className="text-sm text-destructive">
            {viewQuery.error}
          </p>
        ) : (
          <Spinner size="md" />
        )}
      </>
    );
  const selected = view.templates.find((t) => t.id === selectedId) ?? view.templates[0];
  const submit: WorkflowUi["submit"] = async (input) => {
    if (inFlight.current || !allowed) return null;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const key = JSON.stringify([environmentId, project.id, rootThreadId, input]);
    const requestId = retry.current?.key === key ? retry.current.id : randomUUID();
    retry.current = { key, id: requestId };
    try {
      const result = await command({
        environmentId,
        input: { ...input, projectId: project.id, rootThreadId, requestId },
      });
      if (result._tag === "Failure") {
        const cause = squashAtomCommandFailure(result);
        setError(
          isWorkflowError(cause)
            ? cause.message
            : zh
              ? "操作未确认，请刷新核对后重试。"
              : "No confirmation received. Refresh before retrying.",
        );
        refresh();
        return null;
      }
      retry.current = null;
      return result.value;
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  const ui = { view, busy, zh, allowed, submit, error } satisfies WorkflowUi;
  return (
    <section className="@container min-w-0 pb-8">
      {heading}
      {!allowed && (
        <p className="mb-4 text-sm text-muted-foreground">
          {zh
            ? "当前连接只支持查看，需操作权限才能编辑或运行。"
            : "Read-only connection. Operation access is required to edit or run workflows."}
        </p>
      )}
      {(error || viewQuery.error) && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {error || viewQuery.error}
        </p>
      )}
      {view.run ? (
        <WorkflowRunDetail
          key={view.run.id}
          ui={ui}
          run={view.run}
          host={props}
          back={() => go("history")}
        />
      ) : inHistory ? (
        <div>
          {!view.runs.length ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-16 text-sm text-muted-foreground">
              <HistoryIcon className="size-6" />
              {zh ? "还没有运行记录" : "No runs yet"}
              <Button size="sm" variant="outline" onClick={() => go()}>
                {zh ? "选择模板" : "Choose a template"}
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border/70">
              {view.runs.map((run) => (
                <li key={run.id}>
                  <button
                    type="button"
                    onClick={() => go(run.id)}
                    className="flex w-full min-w-0 flex-wrap items-center gap-3 rounded-lg px-3 py-3.5 text-start hover:bg-muted/50"
                  >
                    <span className="grid min-w-0 flex-1 basis-48 gap-1">
                      <span className="truncate text-sm font-medium">{run.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {run.templateName} ·{" "}
                        {new Date(run.updatedAt).toLocaleString(zh ? "zh-CN" : "en")}
                      </span>
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {run.completed}/{run.total}
                    </span>
                    <WorkflowStatus state={run.state} zh={zh} />
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {view.total > 15 && (
            <footer className="mt-4 flex items-center justify-end gap-3 text-xs text-muted-foreground">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={zh ? "上一页" : "Previous"}
                disabled={!offset}
                onClick={() => setOffset(Math.max(0, offset - 15))}
              >
                <ChevronLeftIcon />
              </Button>
              {offset + 1}–{offset + view.runs.length} / {view.total}
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={zh ? "下一页" : "Next"}
                disabled={offset + view.runs.length >= view.total}
                onClick={() => setOffset(offset + 15)}
              >
                <ChevronRightIcon />
              </Button>
            </footer>
          )}
        </div>
      ) : (
        selected && (
          <WorkflowLibrary
            ui={ui}
            brief={{ request, title, setRequest, setTitle }}
            selected={selected}
            select={(template) => {
              setSelectedId(template.id);
              setError(null);
            }}
            edit={(copy) => {
              setError(null);
              setEditor({ template: selected, copy });
            }}
            launch={(id) => {
              setOffset(0);
              setRequest("");
              setTitle("");
              go(id);
            }}
          />
        )
      )}
      {editor && (
        <WorkflowEditor
          ui={ui}
          template={editor.template}
          copy={editor.copy}
          close={() => {
            setEditor(null);
            setError(null);
          }}
          onDone={(id) => {
            setEditor(null);
            setSelectedId(id);
          }}
        />
      )}
    </section>
  );
}
