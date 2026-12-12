import { useNavigate } from "@tanstack/react-router";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { CoreCoordinationQuery, ProjectId } from "@t3tools/contracts";
import {
  AlarmClockIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  CalendarDaysIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleIcon,
  ClipboardCheckIcon,
  Clock3Icon,
  InboxIcon,
  MessageCircleQuestionIcon,
  PencilIcon,
  PlusIcon,
  Repeat2Icon,
  RouteIcon,
  ShieldQuestionIcon,
} from "lucide-react";
import { useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn, randomUUID } from "~/lib/utils";
import { useDebouncedValue } from "~/state/queries";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import {
  CoordinationHeader,
  CoordinationFilters,
  CoordinationPages,
  ProjectSelect,
  createCoordinationDraft,
  formatWhen,
  inputClass,
  useCoordination,
  type Coordination,
  type Item,
} from "./Coordination";
import type { WorkbenchProps } from "./workbenchTypes";

const types = {
  question: { icon: MessageCircleQuestionIcon, zh: "待答复", en: "Questions" },
  approval: { icon: ShieldQuestionIcon, zh: "待确认", en: "Approvals" },
  blocked: { icon: CircleAlertIcon, zh: "执行受阻", en: "Blocked" },
  review: { icon: ClipboardCheckIcon, zh: "待验收", en: "Reviews" },
  memory: { icon: BookOpenIcon, zh: "项目决定", en: "Decisions" },
  exchange: { icon: Repeat2Icon, zh: "跨项目协作", en: "Exchanges" },
  workflow: { icon: RouteIcon, zh: "协作流程", en: "Workflows" },
  todo: { icon: CircleIcon, zh: "我的待办", en: "My to-dos" },
  running: { icon: Clock3Icon, zh: "进行中", en: "Running" },
} as const;
type Tab = NonNullable<CoreCoordinationQuery["tab"]>;
const tabs = {
  attention: ["待处理", "To do"],
  overdue: ["已逾期", "Overdue"],
  later: ["稍后提醒", "Later"],
  completed: ["已完成", "Completed"],
  running: ["后台进行中", "In progress"],
} as const;
const typeKeys = Object.keys(types) as Item["kind"][];
const tabKeys = Object.keys(tabs) as Tab[];
interface Draft {
  id: string;
  projectId: ProjectId;
  version: number;
  title: string;
  note: string;
  due: string;
  reminder: string;
  mode: "edit" | "create" | "remind";
  locked: boolean;
}
const useDraft = createCoordinationDraft<Draft>();
function dateInput(time: number | null) {
  if (time === null) return "";
  const d = new Date(time);
  return new Date(time - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function timestamp(value: string) {
  return value ? new Date(value).getTime() : null;
}
function isValid(value: string) {
  if (!value) return true;
  const time = timestamp(value);
  return time !== null && Number.isSafeInteger(time) && time >= 0 && dateInput(time) === value;
}

function Editor({
  ctx,
  draft,
  setDraft,
  close,
  now,
  onSaved,
}: {
  ctx: Coordination;
  draft: Draft;
  setDraft: (draft: Draft | undefined) => void;
  close: () => void;
  now: number;
  onSaved: (draft: Draft) => void;
}) {
  const { zh, busy, projects } = ctx;
  const editing = draft.mode !== "remind";
  const available = projects.some((p) => p.id === draft.projectId);
  const invalid = !isValid(draft.due) || !isValid(draft.reminder);
  const past = !!draft.reminder && (timestamp(draft.reminder) ?? 0) <= now;
  const base = { id: draft.id, projectId: draft.projectId, version: draft.version };
  const save = async () => {
    if (busy || !available || invalid || past || !draft.title.trim()) return;
    const dueAt = timestamp(draft.due);
    const saved = await ctx.submit(
      draft.mode === "remind"
        ? { kind: "remind", ...base, dueAt, snoozedUntil: timestamp(draft.reminder) }
        : { kind: draft.mode, ...base, title: draft.title.trim(), note: draft.note.trim(), dueAt },
    );
    if (saved) {
      setDraft(undefined);
      onSaved(draft);
    }
  };
  const patch = (next: Partial<Draft>) => setDraft({ ...draft, ...next });
  function tomorrow() {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    patch({ reminder: dateInput(d.getTime()) });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !ctx.pending) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {draft.mode === "create"
              ? zh
                ? "新建待办"
                : "New to-do"
              : editing
                ? zh
                  ? "编辑待办"
                  : "Edit to-do"
                : zh
                  ? "截止与提醒"
                  : "Due date and reminder"}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid min-w-0 gap-4 text-sm">
            <div className="grid min-w-0 gap-1.5">
              <span className="text-xs text-muted-foreground">{zh ? "所属项目" : "Project"}</span>
              <ProjectSelect
                ctx={ctx}
                label={zh ? "所属项目" : "Project"}
                value={draft.projectId}
                disabled={busy || draft.locked}
                onChange={(projectId) => {
                  if (projectId) patch({ projectId });
                }}
              />
            </div>
            {editing ? (
              <>
                <label className="grid gap-1.5">
                  <span>{zh ? "待办内容" : "To-do"}</span>
                  <input
                    autoFocus
                    className={inputClass}
                    maxLength={160}
                    disabled={busy}
                    value={draft.title}
                    placeholder={zh ? "要处理的事…" : "What needs your attention?"}
                    onChange={(e) => patch({ title: e.currentTarget.value })}
                  />
                </label>
                <label className="grid gap-1.5">
                  <span>{zh ? "备注（可选）" : "Notes (optional)"}</span>
                  <textarea
                    className={inputClass}
                    rows={3}
                    maxLength={2000}
                    disabled={busy}
                    value={draft.note}
                    onChange={(e) => patch({ note: e.currentTarget.value })}
                  />
                </label>
              </>
            ) : (
              <p className="break-words font-medium">{draft.title}</p>
            )}
            <label className="grid gap-1.5">
              <span>{zh ? "截止时间（可选）" : "Due date (optional)"}</span>
              <input
                className={inputClass}
                type="datetime-local"
                min="1970-01-02T00:00"
                max="9999-12-31T23:59"
                disabled={busy}
                value={draft.due}
                onChange={(e) => patch({ due: e.currentTarget.value })}
              />
            </label>
            {!editing && (
              <>
                <label className="grid gap-1.5">
                  <span>{zh ? "稍后提醒" : "Remind me"}</span>
                  <input
                    className={inputClass}
                    type="datetime-local"
                    max="9999-12-31T23:59"
                    disabled={busy}
                    value={draft.reminder}
                    onChange={(e) => patch({ reminder: e.currentTarget.value })}
                  />
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    onClick={() => patch({ reminder: dateInput(now + 3600000) })}
                  >
                    {zh ? "1 小时后" : "In one hour"}
                  </Button>
                  <Button variant="outline" size="xs" disabled={busy} onClick={tomorrow}>
                    {zh ? "明早 9 点" : "Tomorrow at 9"}
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    disabled={busy || !draft.reminder}
                    onClick={() => patch({ reminder: "" })}
                  >
                    {zh ? "取消稍后提醒" : "Clear reminder"}
                  </Button>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {zh
                    ? "设置提醒后，事项会暂时移至「稍后提醒」，到时回到待办中心。运行的任务会继续执行。"
                    : "Snoozed items return to this inbox at the selected time. Active tasks keep running."}
                </p>
              </>
            )}
            {!available || invalid || past ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                {!available
                  ? zh
                    ? "项目已不可用。"
                    : "Project unavailable."
                  : invalid
                    ? zh
                      ? "请输入有效日期。"
                      : "Enter a valid date."
                    : zh
                      ? "提醒时间须晚于现在。"
                      : "Choose a future reminder."}
              </p>
            ) : null}
            {!ctx.writable && (
              <p role="status" className="text-xs text-warning-foreground">
                {zh ? "暂时无法写入，草稿已保留。" : "Read-only. Draft retained."}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="ghost-muted"
            disabled={ctx.pending}
            onClick={() => {
              setDraft(undefined);
              close();
            }}
          >
            {zh ? "取消" : "Cancel"}
          </Button>
          <Button
            disabled={busy || !available || invalid || past || !draft.title.trim()}
            onClick={() => void save()}
          >
            {zh ? "保存" : "Save"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function TaskRow({
  ctx,
  item,
  now,
  open,
  edit,
}: {
  ctx: Coordination;
  item: Item;
  now: number;
  open: () => void;
  edit: (mode: "edit" | "remind") => void;
}) {
  const { zh, busy } = ctx;
  const manual = item.kind === "todo";
  const done = item.completedAt !== null;
  const overdue = !done && item.dueAt !== null && item.dueAt <= now;
  const later = item.snoozedUntil !== null;
  const type = types[item.kind];
  const Icon = done ? CircleCheckIcon : type.icon;
  const action = manual
    ? zh
      ? "编辑"
      : "Edit"
    : item.kind === "question"
      ? zh
        ? "去答复"
        : "Answer"
      : item.kind === "approval"
        ? zh
          ? "去确认"
          : "Review"
        : item.kind === "memory"
          ? zh
            ? "去核对"
            : "Check"
          : item.exchangeId
            ? zh
              ? "查看协作"
              : "Exchange"
            : item.workflowId
              ? zh
                ? "查看流程"
                : "Workflow"
              : item.taskId
                ? zh
                  ? "查看任务"
                  : "Task"
                : zh
                  ? "打开对话"
                  : "Open chat";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3.5 sm:px-4">
      {manual ? (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          disabled={busy}
          aria-label={
            (done ? (zh ? "重新打开待办" : "Reopen") : zh ? "完成待办" : "Complete") +
            " · " +
            item.title
          }
          onClick={() =>
            void ctx.submit({
              kind: "complete",
              projectId: item.projectId,
              id: item.id,
              version: item.version,
              completed: !done,
            })
          }
        >
          <Icon />
        </Button>
      ) : (
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground",
            item.kind === "blocked" || overdue
              ? "bg-warning-surface text-warning-foreground"
              : item.kind === "question" || item.kind === "approval"
                ? "bg-primary/10 text-primary"
                : "",
          )}
        >
          <Icon aria-hidden className="size-4" />
        </span>
      )}
      <div className="min-w-[min(100%,13rem)] flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="max-w-full truncate font-medium">
            {ctx.projectName(item.projectId)}
            {item.partnerProjectId ? " → " + ctx.projectName(item.partnerProjectId) : ""}
          </span>
          <span>·</span>
          <span>{zh ? type.zh : type.en}</span>
          {later && (
            <span className="inline-flex items-center gap-1">
              <AlarmClockIcon aria-hidden className="size-3.5" />
              {formatWhen(item.snoozedUntil!, zh)}
            </span>
          )}
          {done ? (
            <span className="inline-flex items-center gap-1 text-success">
              <CheckIcon aria-hidden className="size-3.5" />
              {formatWhen(item.completedAt!, zh)}
            </span>
          ) : item.dueAt !== null ? (
            <span
              className={cn(
                "inline-flex items-center gap-1",
                overdue && "font-medium text-warning-foreground",
              )}
            >
              <CalendarDaysIcon aria-hidden className="size-3.5" />
              {overdue ? (zh ? "已逾期" : "Overdue") : zh ? "截止" : "Due"}{" "}
              {formatWhen(item.dueAt, zh)}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          disabled={manual && busy}
          onClick={open}
          className={cn(
            "mt-1 block max-w-full text-left text-sm font-medium break-words hover:text-primary focus-visible:outline-ring",
            done && "text-muted-foreground line-through",
          )}
        >
          {item.title}
        </button>
        {item.detail && item.detail !== item.title && (
          <p className="mt-0.5 line-clamp-2 break-words text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
            {item.detail}
          </p>
        )}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {!done && !item.id.startsWith("dispatch:") && (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            title={zh ? "截止与提醒" : "Due date and reminder"}
            aria-label={(zh ? "截止与提醒" : "Due date and reminder") + " · " + item.title}
            disabled={busy}
            onClick={() => edit("remind")}
          >
            <AlarmClockIcon />
          </Button>
        )}
        <Button size="xs" variant="outline" disabled={manual && busy} onClick={open}>
          {manual ? <PencilIcon /> : null}
          {action}
          {!manual ? <ArrowUpRightIcon /> : null}
        </Button>
      </div>
    </li>
  );
}

export function ActionInbox(props: WorkbenchProps) {
  const [filter, setFilter] = useState<ProjectId>();
  const [kind, setKind] = useState<Item["kind"]>();
  const [tab, setTab] = useState<Tab>("attention");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const term = useDebouncedValue(query.trim(), 200);
  const ctx = useCoordination(props, {
    view: "inbox",
    tab,
    query: term,
    offset,
    ...(filter ? { projectId: filter } : {}),
    ...(kind ? { kind } : {}),
  });
  const { zh, busy, data } = ctx;
  const [draft, setDraft] = useDraft(JSON.stringify([props.environmentId, props.project.id]));
  const [editing, setEditing] = useState(false);
  const now = toServerClock(props.environmentId, Date.parse(useNowMinute() + "Z"));
  const groups = useSettingsProjectGroups();
  const navigate = useNavigate();
  function openSource(item: Item) {
    if (item.workflowId) {
      props.navigate("workflows", { projectId: item.projectId, item: item.workflowId });
      return;
    }
    if (item.exchangeId) {
      props.navigate("exchange", { projectId: item.projectId, item: item.exchangeId });
      return;
    }
    if (item.decisionId) {
      const group = groups.find((g) =>
        g.memberProjects.some(
          (member) => member.id === item.projectId && member.environmentId === props.environmentId,
        ),
      );
      const member = group?.memberProjects.find(
        (m) => m.id === item.projectId && m.environmentId === props.environmentId,
      );
      if (group && member)
        void navigate({
          to: "/settings/memory",
          search: {
            machine: props.environmentId,
            project: group.projectKey,
            checkout: member.physicalProjectKey,
            decision: item.decisionId,
          },
        });
      else
        toastManager.add({
          type: "error",
          title: zh
            ? "该项目已不可用，请刷新待办中心。"
            : "This project is unavailable. Refresh the inbox.",
        });
      return;
    }
    if (item.threadId) props.openThread(item.threadId, item.taskId);
  }
  function reset() {
    setOffset(0);
    setTab("attention");
  }
  function edit(mode: Draft["mode"], item?: Item) {
    if (draft) {
      if (item && (draft.id !== item.id || draft.mode !== mode)) {
        toastManager.add({
          type: "info",
          title: zh
            ? "请先继续编辑或取消上次草稿。"
            : "Resume or discard your existing draft first.",
        });
        return;
      }
      setEditing(true);
      return;
    }
    setDraft({
      mode,
      id: item?.id ?? randomUUID(),
      projectId: item?.projectId ?? filter ?? props.project.id,
      version: item?.version ?? 0,
      title: item?.title ?? "",
      note: item?.detail ?? "",
      locked: !!item,
      due: dateInput(item?.dueAt ?? null),
      reminder: mode === "remind" ? dateInput(item?.snoozedUntil ?? null) : "",
    });
    setEditing(true);
  }
  function saved(value: Draft) {
    setEditing(false);
    if (value.mode === "create") {
      setQuery("");
      setKind(undefined);
      reset();
      if (filter && filter !== value.projectId) setFilter(value.projectId);
    }
    toastManager.add({
      type: "success",
      title:
        value.mode === "remind"
          ? zh
            ? "已更新截止与提醒"
            : "Due date and reminder updated"
          : zh
            ? "已保存待办"
            : "To-do saved",
    });
  }
  return (
    <section
      aria-label={zh ? "待办中心" : "Inbox"}
      className="mx-auto w-full max-w-[1160px] space-y-5 py-5"
    >
      <CoordinationHeader
        ctx={ctx}
        title={zh ? "待办中心" : "Inbox"}
        summary={
          zh
            ? "集中处理需要你答复、确认和验收的事项。"
            : "Answer questions, review requests and follow up across projects."
        }
      >
        <Button size="sm" disabled={busy} onClick={() => edit("create")}>
          <PlusIcon />
          {draft ? (zh ? "继续编辑" : "Resume draft") : zh ? "新建待办" : "New to-do"}
        </Button>
      </CoordinationHeader>
      <CoordinationFilters
        ctx={ctx}
        query={query}
        setQuery={(v) => {
          setQuery(v);
          setOffset(0);
        }}
        selected={filter}
        select={(id) => {
          setFilter(id);
          reset();
        }}
      >
        <label className="relative inline-flex max-w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
          <span className="truncate">
            {kind ? (zh ? types[kind].zh : types[kind].en) : zh ? "全部类型" : "All types"}
          </span>
          <ChevronDownIcon aria-hidden className="size-3.5 text-muted-foreground" />
          <select
            value={kind ?? ""}
            aria-label={zh ? "按类型筛选" : "Filter by type"}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            onChange={(e) => {
              setKind(typeKeys.find((k) => k === e.currentTarget.value));
              reset();
            }}
          >
            <option value="">{zh ? "全部类型" : "All types"}</option>
            {typeKeys
              .filter((k) => k !== "running")
              .map((k) => (
                <option key={k} value={k}>
                  {zh ? types[k].zh : types[k].en}
                </option>
              ))}
          </select>
        </label>
      </CoordinationFilters>
      <nav
        className="flex flex-wrap items-center gap-1"
        aria-label={zh ? "待办状态" : "Inbox status"}
      >
        {tabKeys.map((key) => (
          <Button
            size="sm"
            key={key}
            variant={tab === key ? "secondary" : "ghost-muted"}
            aria-pressed={tab === key}
            onClick={() => {
              setTab(key === "running" && tab === key ? "attention" : key);
              setOffset(0);
            }}
          >
            {key === "running" ? tab === key ? <ChevronDownIcon /> : <ChevronRightIcon /> : null}
            {tabs[key][zh ? 0 : 1]}
            {data && (
              <span
                className={cn(
                  "text-xs tabular-nums",
                  key === "overdue" && data.counts.overdue > 0
                    ? "text-warning-foreground"
                    : "text-muted-foreground",
                )}
              >
                {data.counts[key]}
              </span>
            )}
          </Button>
        ))}
      </nav>
      {!data || term !== query.trim() ? (
        ctx.query.error ? null : (
          <p role="status" className="py-8 text-center text-sm text-muted-foreground">
            {zh ? "正在读取待办…" : "Loading inbox…"}
          </p>
        )
      ) : !data.items.length ? (
        <div
          role="status"
          className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-12 text-sm text-muted-foreground"
        >
          <InboxIcon className="size-6" aria-hidden />
          {query || kind || filter
            ? zh
              ? "没有符合筛选条件的事项。"
              : "No matching items."
            : tab === "attention"
              ? zh
                ? "目前没有需要你处理的事项。"
                : "You're caught up."
              : zh
                ? "此处暂无记录。"
                : "Nothing here yet."}
          {tab === "attention" && data.counts.running > 0 && (
            <Button size="xs" variant="ghost" onClick={() => setTab("running")}>
              {zh ? "查看后台工作" : "Show work in progress"}
            </Button>
          )}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border/70 rounded-xl border border-border bg-card">
            {data.items.map((item) => (
              <TaskRow
                key={item.projectId + "-" + item.id}
                ctx={ctx}
                item={item}
                now={now}
                open={() => (item.kind === "todo" ? edit("edit", item) : openSource(item))}
                edit={(mode) => edit(mode, item)}
              />
            ))}
          </ul>
          <CoordinationPages ctx={ctx} onChange={setOffset} />
        </>
      )}
      {editing && draft && (
        <Editor
          key={draft.id}
          ctx={ctx}
          draft={draft}
          setDraft={setDraft}
          close={() => setEditing(false)}
          now={now}
          onSaved={saved}
        />
      )}
    </section>
  );
}
