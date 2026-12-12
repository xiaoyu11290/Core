import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  CoreProjectError,
  type CoreCoordinationAction,
  type CoreCoordinationQuery,
  type CoreCoordinationView,
  type ProjectId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { useI18n } from "~/i18n/WebI18nContext";
import { useEnvironment } from "~/state/environments";
import { useQuietThreadShells } from "~/state/entities";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { toastManager } from "../ui/toast";
import { CenterHeader, fieldClass } from "./WorkbenchUi";
import type { WorkbenchProps, WorkbenchProject } from "./workbenchTypes";

const isCoordinationError = Schema.is(CoreProjectError);
type Action = CoreCoordinationAction["operation"];
export type Item = CoreCoordinationView["items"][number];
export type Exchange = CoreCoordinationView["exchanges"][number];
export type Detail = NonNullable<CoreCoordinationView["detail"]>;
export type Evidence = CoreCoordinationView["evidence"][number];
export type Coordination = ReturnType<typeof useCoordination>;
export const inputClass = fieldClass + " w-full text-foreground";

// Drafts survive temporary disconnects and navigation without writing unshared material to disk.
export function createCoordinationDraft<T>() {
  const store = create<{ values: ReadonlyMap<string, T> }>(() => ({ values: new Map() }));
  return function useCoordinationDraft(key: string) {
    const draft = store((state) => state.values.get(key));
    function set(value: T | undefined) {
      store.setState((state) => {
        const values = new Map(state.values);
        if (value === undefined) values.delete(key);
        else values.set(key, value);
        return { values };
      });
    }
    return [draft, set] as const;
  };
}

export function useCoordination(props: WorkbenchProps, input: CoreCoordinationQuery) {
  const { environmentId } = props;
  const zh = useI18n().locale === "zh-CN";
  const connected = useEnvironment(environmentId)?.connection.phase === "connected";
  const allowed = useAtomValue(
    serverEnvironment.coreCoordinationAction.permissionAtom(environmentId),
  );
  const query = useEnvironmentQuery(
    serverEnvironment.coreCoordinationQuery({ environmentId, input }),
  );
  const update = useAtomCommand(serverEnvironment.coreCoordinationAction, { reportFailure: false });
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const projects = props.projects;
  const shells = useQuietThreadShells();
  const signature = useDebouncedValue(
    JSON.stringify(
      shells
        .filter((thread) => thread.environmentId === environmentId)
        .map((thread) => [
          thread.id,
          thread.latestRun?.status,
          thread.hasPendingApprovals,
          thread.hasPendingUserInput,
          thread.pendingSubagentRequest,
          thread.latestRun?.status === "running" ? null : thread.updatedAt,
        ]),
    ),
    350,
  );
  const previous = useRef(signature);
  const refresh = useEffectEvent(() => {
    if (connected && !document.hidden) query.refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- new live requests and terminal turns invalidate the work center's durable snapshot.
  useEffect(() => {
    if (signature !== previous.current) {
      previous.current = signature;
      refresh();
    }
  }, [signature]);
  const nextWake = query.data?.nextWakeAt;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh on foreground and once at the earliest due date, even if the Mac went to sleep.
  useEffect(() => {
    if (!connected) return;
    const focus = () => refresh();
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    let timer: number | undefined;
    if (nextWake !== null && nextWake !== undefined) {
      const target = nextWake;
      const remaining = () => target - toServerClock(environmentId, Date.now());
      const schedule = () => {
        timer = window.setTimeout(
          () => (remaining() > 0 ? schedule() : refresh()),
          Math.min(2_000_000_000, Math.max(0, remaining()) + 100),
        );
      };
      schedule();
    }
    return () => {
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [connected, environmentId, nextWake]);
  const writable = connected && allowed;
  const busy = !writable || pending;
  async function submit(operation: Action) {
    if (inFlight.current || !writable) return;
    inFlight.current = true;
    setPending(true);
    try {
      const result = await update({ environmentId, input: { operation } });
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: zh ? "未能完成操作" : "Could not save changes",
          description:
            zh && isCoordinationError(error)
              ? error.message
              : zh
                ? "请检查连接与权限，刷新后重试。"
                : "Check your connection and permissions, then refresh.",
        });
        return;
      }
      return result.value;
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  function projectName(id: ProjectId) {
    const project = projects.find((item) => item.id === id);
    return project
      ? displayProject(project, projects)
      : (query.data?.projects.find((item) => item.id === id)?.title ??
          (zh ? "不可用项目" : "Unavailable project"));
  }
  return {
    query,
    data: query.data,
    zh,
    connected,
    allowed,
    writable,
    pending,
    busy,
    projects,
    projectName,
    submit,
  };
}

function displayProject(project: WorkbenchProject, projects: readonly WorkbenchProject[]) {
  return projects.some((other) => other.id !== project.id && other.title === project.title)
    ? project.title + " · " + project.workspaceRoot
    : project.title;
}

export function CoordinationHeader({
  ctx,
  title,
  summary,
  children,
}: {
  ctx: Coordination;
  title: string;
  summary: string;
  children: ReactNode;
}) {
  const { zh, query } = ctx;
  return (
    <>
      <CenterHeader
        title={title}
        detail={summary}
        pending={!ctx.connected || query.isPending}
        refresh={query.refresh}
      >
        {children}
      </CenterHeader>
      {!ctx.writable && (
        <p role="status" className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          {!ctx.connected
            ? zh
              ? "连接已断开。已保留本次草稿，重新连接后可继续。"
              : "Disconnected. Drafts remain in this session."
            : zh
              ? "当前连接为只读，无法修改记录或发送消息。"
              : "Read-only connection. Changes and sending are unavailable."}
        </p>
      )}
      {query.error && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-lg bg-warning-surface px-3 py-2 text-sm text-warning-foreground"
        >
          {zh && isCoordinationError(query.failure)
            ? query.failure.message
            : zh
              ? "暂时无法读取，请检查连接。"
              : "Could not load data. Check your connection."}
          <Button variant="outline" size="xs" disabled={!ctx.connected} onClick={query.refresh}>
            {zh ? "重试" : "Retry"}
          </Button>
        </p>
      )}
      {!!ctx.data?.unavailable.length && (
        <p role="status" className="text-xs text-warning-foreground">
          {zh
            ? "以下项目暂未能核对全部任务，请刷新后再试。"
            : "Some tasks could not be checked. Refresh to try again."}{" "}
          {ctx.data.unavailable.map(ctx.projectName).join("、")}
        </p>
      )}
    </>
  );
}

export function ProjectSelect({
  ctx,
  value,
  onChange,
  all = false,
  exclude,
  disabled = false,
  label,
}: {
  ctx: Coordination;
  value: ProjectId | undefined;
  onChange: (id: ProjectId | undefined) => void;
  all?: boolean;
  exclude?: ProjectId | undefined;
  disabled?: boolean;
  label: string;
}) {
  const { projects, zh } = ctx;
  const available = projects.filter((p) => p.id !== exclude);
  const selected = available.find((p) => p.id === value);
  const empty = all ? (zh ? "全部项目" : "All projects") : zh ? "选择项目" : "Choose a project";
  return (
    <label className="relative inline-flex max-w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm hover:bg-muted/60 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring has-disabled:opacity-60">
      <span className="truncate">
        {selected
          ? displayProject(selected, projects)
          : value
            ? zh
              ? "项目不可用"
              : "Unavailable project"
            : empty}
      </span>
      <ChevronDownIcon aria-hidden className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
      <select
        aria-label={label}
        disabled={disabled}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        value={selected?.id ?? ""}
        onChange={(e) => onChange(available.find((item) => item.id === e.currentTarget.value)?.id)}
      >
        {(all || !selected) && (
          <option value="" disabled={!all}>
            {empty}
          </option>
        )}
        {available.map((p) => (
          <option value={p.id} key={p.id}>
            {displayProject(p, projects)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CoordinationFilters({
  ctx,
  query,
  setQuery,
  selected,
  select,
  children,
}: {
  ctx: Coordination;
  query: string;
  setQuery: (text: string) => void;
  selected: ProjectId | undefined;
  select: (id: ProjectId | undefined) => void;
  children?: ReactNode;
}) {
  const label = ctx.zh ? "按项目筛选" : "Filter by project";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-[min(100%,11rem)] flex-1">
        <InputGroup>
          <InputGroupAddon align="inline-start">
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            maxLength={240}
            value={query}
            aria-label={ctx.zh ? "搜索项目或内容" : "Search projects or text"}
            placeholder={ctx.zh ? "搜索项目或内容…" : "Search projects or text…"}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        </InputGroup>
      </div>
      <div className="max-w-full sm:max-w-55">
        <ProjectSelect ctx={ctx} value={selected} onChange={select} all label={label} />
      </div>
      {children}
    </div>
  );
}

export function CoordinationPages({
  ctx,
  onChange,
}: {
  ctx: Coordination;
  onChange: (offset: number) => void;
}) {
  const { data, zh } = ctx;
  if (!data || (!data.offset && !data.nextOffset)) return null;
  const step = data.nextOffset === null ? 40 : data.nextOffset - data.offset;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums text-muted-foreground">
      <span className="mr-auto">
        {data.offset + 1}–{data.nextOffset ?? data.total} / {data.total}
      </span>
      <Button
        size="xs"
        variant="outline"
        disabled={!data.offset}
        onClick={() => onChange(Math.max(0, data.offset - step))}
      >
        <ChevronLeftIcon />
        {zh ? "上一页" : "Previous"}
      </Button>
      <Button
        size="xs"
        variant="outline"
        disabled={data.nextOffset === null}
        onClick={() => onChange(data.nextOffset!)}
      >
        {zh ? "下一页" : "Next"}
        <ChevronRightIcon />
      </Button>
    </div>
  );
}

export function formatWhen(epoch: number, zh: boolean) {
  return new Intl.DateTimeFormat(zh ? "zh-CN" : "en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(epoch);
}
