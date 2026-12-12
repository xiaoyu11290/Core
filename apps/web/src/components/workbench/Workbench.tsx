import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  AuthOrchestrationReadScope,
  AuthFilesystemReadScope,
  type ThreadId,
  type ProjectId,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  BookOpenCheckIcon,
  HistoryIcon,
  HomeIcon,
  InboxIcon,
  LayersIcon,
  NetworkIcon,
  Repeat2Icon,
  RouteIcon,
  ChevronDownIcon,
  FolderClosedIcon,
} from "lucide-react";
import { lazy, Suspense } from "react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useI18n } from "~/i18n/WebI18nContext";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects, useServerConfigs } from "~/state/entities";
import { usePrimaryEnvironmentId, useEnvironments } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { buildThreadRouteParams } from "~/threadRoutes";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { SidebarInset, SidebarTrigger, useSidebar } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { useWorkbenchHome, workbenchSections, type WorkbenchSearch } from "./workbenchNavigation";
import type { WorkbenchProps, WorkbenchSection, WorkbenchProject } from "./workbenchTypes";

const surfaces = {
  inbox: {
    zh: "待办中心",
    en: "Inbox",
    icon: InboxIcon,
    component: lazy(() => import("./ActionInbox").then((m) => ({ default: m.ActionInbox }))),
  },
  versions: {
    zh: "成果版本",
    en: "Versions",
    icon: LayersIcon,
    component: lazy(() => import("./VersionLibrary").then((m) => ({ default: m.VersionLibrary }))),
  },
  impact: {
    zh: "影响检查",
    en: "Impact",
    icon: NetworkIcon,
    component: lazy(() => import("./ImpactReview").then((m) => ({ default: m.ImpactReview }))),
  },
  workflows: {
    zh: "协作流程",
    en: "Workflows",
    icon: RouteIcon,
    component: lazy(() =>
      import("./CollaborationWorkflows").then((m) => ({ default: m.CollaborationWorkflows })),
    ),
  },
  exchange: {
    zh: "跨项目协作",
    en: "Exchange",
    icon: Repeat2Icon,
    component: lazy(() =>
      import("./ProjectExchange").then((m) => ({ default: m.ProjectExchange })),
    ),
  },
  models: {
    zh: "模型档案",
    en: "Models",
    icon: BookOpenCheckIcon,
    component: lazy(() => import("./ModelProfiles").then((m) => ({ default: m.ModelProfiles }))),
  },
  history: {
    zh: "时间机器",
    en: "Time machine",
    icon: HistoryIcon,
    component: lazy(() =>
      import("./ProjectTimeMachine").then((m) => ({ default: m.ProjectTimeMachine })),
    ),
  },
};
const needsFiles = (section: WorkbenchSection) =>
  section === "versions" || section === "history" || section === "impact";

export function Workbench({ search }: { search: WorkbenchSearch }) {
  const zh = useI18n().locale === "zh-CN";
  const label = zh ? "工作中心" : "Work center";
  const [home, setHome] = useWorkbenchHome();
  const routerNavigate = useNavigate();
  const { open, isMobile } = useSidebar();
  const primary = usePrimaryEnvironmentId();
  const configs = useServerConfigs();
  const { environments } = useEnvironments();
  const connected = environments.filter(
    (env) => configs.get(env.environmentId)?.environment.capabilities.coreWorkbench,
  );
  const environmentId =
    connected.find((env) => env.environmentId === (search.environmentId ?? primary))
      ?.environmentId ?? (!search.environmentId ? connected[0]?.environmentId : undefined);
  const config = environmentId && configs.get(environmentId);
  const readable = useEnvironmentScope(environmentId ?? null, AuthOrchestrationReadScope);
  const files = useEnvironmentScope(environmentId ?? null, AuthFilesystemReadScope);
  const candidates = useProjects();
  const projects: WorkbenchProject[] = candidates.flatMap((p) => {
    if (
      !config ||
      p.environmentId !== environmentId ||
      p.archivedAt != null ||
      isScratchProject(p, config.scratchWorkspaceRoot)
    )
      return [];
    const binding = config.settings.projectCoordinators[p.id];
    if (!binding?.enabled || !binding.rootThreadId) return [];
    return [
      {
        id: p.id,
        title: p.title,
        workspaceRoot: p.workspaceRoot,
        rootThreadId: binding.rootThreadId,
      },
    ];
  });
  const project = search.projectId ? projects.find((p) => p.id === search.projectId) : projects[0];
  const section = search.section ?? "inbox";
  const navigate: WorkbenchProps["navigate"] = (next, options) => {
    const projectId = options?.projectId ?? project?.id;
    void routerNavigate({
      to: "/workbench",
      search: {
        ...(environmentId ? { environmentId } : {}),
        ...(projectId ? { projectId } : {}),
        section: next,
        path: options?.path,
        item: options?.item,
      },
    });
  };
  const openThread = (threadId: ThreadId, taskId?: string) => {
    if (!environmentId) return;
    void routerNavigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
      search: taskId ? { projectTask: taskId } : {},
    });
  };
  const draft = (text: string, projectId?: ProjectId) => {
    const target = projectId ? projects.find((p) => p.id === projectId) : project;
    if (!environmentId || !target) {
      toastManager.add({
        type: "error",
        title: zh
          ? "原项目已不可用，草稿未写入。"
          : "This project is unavailable. Draft unchanged.",
      });
      return;
    }
    const ref = scopeThreadRef(environmentId, target.rootThreadId);
    const store = useComposerDraftStore.getState();
    const old = store.getComposerDraft(ref)?.prompt ?? "";
    if (!old.trimEnd().endsWith(text)) store.setPrompt(ref, old ? old + "\n\n" + text : text);
    openThread(target.rootThreadId);
  };
  const Component = surfaces[section].component;
  const unavailable = !environmentId || !project || !readable;
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, label)}
      className="h-dvh min-h-0 overflow-hidden"
    >
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex min-w-0 flex-1 items-center gap-2 [-webkit-app-region:no-drag]">
          {(!open || isMobile) && <SidebarTrigger />}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={zh ? "返回主对话" : "Back to main chat"}
            onClick={() =>
              project ? openThread(project.rootThreadId) : void routerNavigate({ to: "/" })
            }
          >
            <ArrowLeftIcon />
          </Button>
          <h1 className="shrink-0 text-sm font-semibold">{label}</h1>
          {connected.length > 1 && (
            <select
              aria-label={zh ? "环境" : "Environment"}
              className="min-w-0 max-w-40 truncate rounded-md border border-border bg-background px-2 py-1 text-xs"
              value={environmentId ?? ""}
              onChange={(event) => {
                const selected = connected.find(
                  (c) => c.environmentId === event.currentTarget.value,
                );
                if (selected)
                  void routerNavigate({
                    to: "/workbench",
                    search: { environmentId: selected.environmentId, section },
                  });
              }}
            >
              {connected.map((env) => (
                <option key={env.environmentId} value={env.environmentId}>
                  {env.label}
                </option>
              ))}
            </select>
          )}
          {projects.length > 0 && (
            <label className="relative flex min-w-0 max-w-60 items-center gap-1 rounded-lg px-2 py-1 text-sm text-muted-foreground hover:bg-muted focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
              <FolderClosedIcon className="size-3.5 shrink-0" />
              <span className="truncate">
                {project?.title ?? (zh ? "选择项目" : "Select project")}
              </span>
              <ChevronDownIcon className="size-3 shrink-0" />
              <select
                aria-label={zh ? "当前项目" : "Current project"}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                value={project?.id ?? ""}
                onChange={(e) => {
                  const next = projects.find((p) => p.id === e.currentTarget.value);
                  if (next) navigate(section, { projectId: next.id });
                }}
              >
                {!project && (
                  <option value="" disabled>
                    {zh ? "选择项目" : "Choose project"}
                  </option>
                )}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                    {projects.some((other) => other.id !== p.id && other.title === p.title)
                      ? ` · ${p.workspaceRoot}`
                      : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="shrink-0 [-webkit-app-region:no-drag]">
          <Button
            size="sm"
            variant={home ? "secondary" : "ghost"}
            aria-pressed={home}
            aria-label={zh ? "设为首页" : "Use as home"}
            title={zh ? "启动时打开待办中心" : "Open Inbox at startup"}
            onClick={() => setHome(!home)}
          >
            <HomeIcon />
            <span className="hidden sm:inline">
              {home ? (zh ? "已设为首页" : "Home") : zh ? "设为首页" : "Use as home"}
            </span>
          </Button>
        </div>
      </WorkspacePageHeader>
      <nav aria-label={label} className="flex shrink-0 overflow-x-auto border-b border-border/75">
        <div className="mx-auto flex w-full max-w-6xl gap-1 px-4 sm:px-6">
          {workbenchSections.map((key) => {
            const { zh: cn, en, icon: Icon } = surfaces[key];
            return (
              <Link
                key={key}
                to="/workbench"
                search={{
                  ...(environmentId ? { environmentId } : {}),
                  ...(project ? { projectId: project.id } : {}),
                  section: key,
                }}
                aria-current={section === key ? "page" : undefined}
                className={`flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-ring ${section === key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              >
                <Icon className="size-4" aria-hidden />
                {zh ? cn : en}
              </Link>
            );
          })}
        </div>
      </nav>
      <div
        key={JSON.stringify([environmentId, project?.id, section])}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both"
      >
        <WorkspacePageContainer width="expanded">
          {unavailable || !environmentId || !project ? (
            <div
              role="status"
              className="mx-auto mt-20 flex max-w-md flex-col items-center gap-4 text-center text-sm text-muted-foreground"
            >
              {zh
                ? "请选择已连接并启用了主对话的项目。"
                : "Choose a connected project with a main chat."}
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void routerNavigate({ to: "/workbench", search: { section: "inbox" } })
                }
              >
                {zh ? "打开可用项目" : "Show available projects"}
              </Button>
            </div>
          ) : needsFiles(section) && !files ? (
            <p role="status" className="text-sm text-muted-foreground">
              {zh
                ? "当前连接没有读取项目文件的权限。"
                : "Your connection cannot read files in this project."}
            </p>
          ) : (
            <Suspense
              fallback={
                <div className="flex h-40 items-center justify-center">
                  <Spinner size="md" tone="muted" />
                </div>
              }
            >
              <Component
                environmentId={environmentId}
                project={project}
                rootThreadId={project.rootThreadId}
                projects={projects}
                section={section}
                item={search.item}
                path={search.path}
                navigate={navigate}
                openThread={openThread}
                draft={draft}
              />
            </Suspense>
          )}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}
