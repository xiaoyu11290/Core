import { useAtomValue, useAtomSet } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type {
  EnvironmentThreadShell,
  EnvironmentProject,
} from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { ConversationSwipe } from "./ConversationSwipe";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { useAppActive } from "../../lib/appState";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { useWorkspaceState } from "../../state/workspace";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import {
  threadFamilies,
  steadyVisibleThreadShellsAtom,
  steadyShellsHoldingAtom,
} from "../../state/threads";
import { useEnvironmentScope } from "../../state/session";
import { useLaunchingThreads } from "../../state/use-pending-new-tasks";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import { useHomeRouteVisible, useAtomValueWhileVisible } from "../home/home-route-visibility";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { openSettings } from "../settings/settings-navigation";
import {
  landingConversation,
  projectDirectory,
  projectKey,
  projectConversations,
  needsReply,
  taskConversationLink,
  type CoreRoot,
  type ChatActions,
} from "./coreWorkspaceModel";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { actionFailed, useSingleAction } from "./coreQueries";
import {
  Action,
  Brand,
  Glyph,
  Group,
  IconButton,
  Notice,
  Row,
  Rule,
  Search,
  Sheet,
  Touch,
  ui,
  useCoreTheme,
} from "./CoreUI";
import { restoreConversationAtom } from "./corePhone";
import { CoreWelcome } from "./CoreWelcome";
import { CoreConversationTree } from "./CoreConversationTree";
import { CoreProjectSettings } from "./CoreProjectSettings";
import { CoreMemory } from "./CoreMemory";
import { CoreUsageCard } from "./CoreUsageCard";

export function useProjectChats(
  project: EnvironmentProject,
  threads: readonly EnvironmentThreadShell[],
  active: boolean,
  writable: boolean,
) {
  const { environmentId, id: projectId } = project;
  const config = useEnvironmentServerConfig(environmentId);
  const coordinator = config?.settings.projectCoordinators?.[projectId];
  const bound = coordinator?.enabled ? coordinator.rootThreadId : null;
  const chats = useMemo(
    () => projectConversations(project, threads, bound),
    [project, threads, bound],
  );
  const { rootId } = chats;
  const root: CoreRoot | null =
    rootId && config?.environment.capabilities.coreProjectTasks
      ? { environmentId, projectId, rootThreadId: rootId }
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The initial snapshot omits project workers and settled conversations.
  useEffect(
    () =>
      active && rootId ? threadFamilies.mount(appAtomRegistry, environmentId, rootId) : undefined,
    [active, environmentId, rootId],
  );
  const select = useSelectWorkspaceDetail();
  const openThread: ChatActions["openThread"] = (id, task) => {
    const coreTask = task && root ? taskConversationLink(root, task, id) : undefined;
    select({
      name: "Thread",
      params: {
        environmentId: String(environmentId),
        threadId: String(id),
        ...(coreTask ? { coreTask } : {}),
      },
    });
  };
  const openProject = useAtomCommand(serverEnvironment.coreOpenProject, { reportFailure: false });
  const { pending, run } = useSingleAction();
  const openMain: ChatActions["openMain"] = (task) => {
    if (rootId && (chats.main || task || !writable)) {
      openThread(rootId, task);
      return;
    }
    if (!writable || !config?.environment.capabilities.coreProjectTasks) return;
    void run(async () => {
      const result = await openProject({
        environmentId,
        input: {
          projectId,
          ...(project.defaultModelSelection ? { fallback: project.defaultModelSelection } : {}),
        },
      });
      if (result._tag === "Failure") actionFailed("无法打开主对话", result.cause);
      else openThread(result.value);
    });
  };
  const mainEnabled =
    !pending &&
    (!!rootId || Boolean(writable && config?.environment.capabilities.coreProjectTasks));
  return { root, chats, openThread, openMain, mainEnabled, config };
}
type DirectoryProps = {
  projects: readonly EnvironmentProject[];
  threads: readonly EnvironmentThreadShell[];
  environments: readonly WorkspaceEnvironment[];
  settled: boolean;
  active: boolean;
  allChats: () => void;
};

export function CoreBack({ onPress }: { onPress: () => void }) {
  const c = useCoreTheme();
  return (
    <Touch label="返回对话列表" onPress={onPress} style={{ ...ui.row, gap: 4, height: 44 }}>
      <Glyph name="chevron.left" color={c.action} size={14} />
      <Text style={[ui.name, { color: c.action }]}>对话列表</Text>
    </Touch>
  );
}

export function CoreConversationsScreen({ allChats }: { allChats: () => void }) {
  const selectTab = useSelectWorkspaceTab();
  const { environments, state } = useWorkspaceState();
  const visible = useHomeRouteVisible();
  const active = useAppActive();
  const projects = useProjects();
  const holding = useAtomValueWhileVisible(steadyShellsHoldingAtom, visible && active);
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(steadyVisibleThreadShellsAtom, visible && active),
  );
  const directory = useMemo(() => projectDirectory(projects, threads), [projects, threads]);
  if (!directory.length)
    return <CoreWelcome state={state} settings={() => selectTab("settings")} allChats={allChats} />;
  return (
    <Directory
      projects={directory}
      environments={environments}
      threads={threads}
      settled={
        !holding &&
        state.hasLoadedShellSnapshot &&
        !state.hasPendingShellSnapshot &&
        !state.isLoadingConnections
      }
      active={active && visible}
      allChats={allChats}
    />
  );
}

function Directory(props: DirectoryProps) {
  const c = useCoreTheme();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const chosen = preferences._tag === "Success" ? preferences.value.lastThreadProject : undefined;
  const [requested, setRequested] = useState<string | null>(null);
  const savePreferences = useAtomSet(updateMobilePreferencesAtom);
  const [initial] = useState(() =>
    projectKey(
      props.projects.find((p) =>
        props.environments.some(
          (e) => e.environmentId === p.environmentId && e.connectionState === "connected",
        ),
      ) ?? props.projects[0]!,
    ),
  );
  const project =
    props.projects.find(
      (p) => p.environmentId === chosen?.environmentId && p.id === chosen.projectId,
    ) ??
    props.projects.find((p) => projectKey(p) === initial) ??
    props.projects[0]!;
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState("");
  const nav = useNavigation();
  const close = () => {
    setQuery("");
    setPicker(false);
  };
  const environments = new Map(props.environments.map((e) => [e.environmentId, e]));
  const attention = useMemo(() => {
    const keys = new Set<string>();
    for (const t of props.threads) {
      if (!t.deletedAt && !t.archivedAt && !t.lineage.sideChat && needsReply(t))
        keys.add(projectKey({ environmentId: t.environmentId, id: t.projectId }));
    }
    return keys;
  }, [props.threads]);
  const items = picker
    ? props.projects.filter((p) =>
        [p.title, environments.get(p.environmentId)?.environmentLabel, p.workspaceRoot]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      )
    : [];
  const titles = new Map<string, number>();
  const groupKey = (p: EnvironmentProject) => JSON.stringify([p.environmentId, p.title]);
  if (picker)
    for (const p of props.projects) {
      const key = groupKey(p);
      titles.set(key, (titles.get(key) ?? 0) + 1);
    }
  const otherWaiting = props.projects.some((p) => p !== project && attention.has(projectKey(p)));
  return (
    <>
      <Project
        key={projectKey(project)}
        {...props}
        project={project}
        otherWaiting={otherWaiting}
        lastThreadId={
          chosen?.projectId === project.id && chosen.environmentId === project.environmentId
            ? chosen.threadId
            : undefined
        }
        preferencesLoaded={preferences._tag !== "Initial"}
        openSelected={requested === projectKey(project)}
        didSelect={() => setRequested(null)}
        showPicker={() => setPicker(true)}
      />
      {picker ? (
        <Sheet title="切换项目" close={close}>
          <Search value={query} onChange={setQuery} placeholder="搜索项目、电脑或目录" />
          <Group>
            {items.length ? (
              items.map((p, i) => {
                const env = environments.get(p.environmentId);
                const key = projectKey(p);
                const current = key === projectKey(project);
                return (
                  <View key={key}>
                    {i ? <Rule /> : null}
                    <Row
                      title={p.title}
                      detail={[
                        env?.environmentLabel,
                        env?.connectionState === "connected" ? "已连接" : "未连接",
                        attention.has(key) ? "有待答复或审批" : null,
                        (titles.get(groupKey(p)) ?? 0) > 1 ? p.workspaceRoot : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      icon={p.pinnedAt ? "pin.fill" : "folder"}
                      trailing={current ? <Glyph name="checkmark" color={c.action} /> : null}
                      onPress={() => {
                        setRequested(key);
                        savePreferences({
                          lastThreadProject: { environmentId: p.environmentId, projectId: p.id },
                        });
                        close();
                      }}
                    />
                  </View>
                );
              })
            ) : (
              <Notice title="没有匹配的项目" />
            )}
          </Group>
          <Action
            icon="folder.badge.plus"
            title="添加电脑上的项目"
            onPress={() => {
              close();
              nav.navigate("AddProject");
            }}
          />
          <Action
            icon="desktopcomputer"
            title="管理电脑连接"
            onPress={() => {
              close();
              openSettings(nav, "SettingsEnvironments");
            }}
          />
        </Sheet>
      ) : null}
    </>
  );
}

function Project({
  project,
  environments,
  threads,
  active,
  allChats,
  showPicker,
  otherWaiting,
  settled,
  lastThreadId,
  preferencesLoaded,
  openSelected,
  didSelect,
}: Omit<DirectoryProps, "projects"> & {
  project: EnvironmentProject;
  showPicker: () => void;
  otherWaiting: boolean;
  lastThreadId: string | undefined;
  preferencesLoaded: boolean;
  openSelected: boolean;
  didSelect: () => void;
}) {
  const nav = useNavigation();
  const tab = useSelectWorkspaceTab();
  const select = useSelectWorkspaceDetail();
  const c = useCoreTheme();
  const insets = useSafeAreaInsets();
  const [overlay, setOverlay] = useState<"menu" | "settings" | "usage" | "memory" | null>(null);
  const { environmentId, id: projectId } = project;
  const env = environments.find((e) => e.environmentId === environmentId);
  const online = env?.connectionState === "connected";
  const linked = env?.connectionState === "connecting" || env?.connectionState === "reconnecting";
  const ready = active && online;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const writable = online && canOperate;
  const { chats, root, openThread, openMain, mainEnabled, config } = useProjectChats(
    project,
    threads,
    ready,
    writable,
  );
  const retryEnvironment = useRetryEnvironment();
  const connections = () => openSettings(nav, "SettingsEnvironments");
  const close = () => setOverlay(null);
  const afterMenu = (fn: () => void) => () => {
    close();
    fn();
  };
  function newChat() {
    if (!writable) return;
    select({
      name: "Thread",
      params: {
        draft: {
          requestId: uuidv4(),
          environmentId: String(environmentId),
          projectId: String(projectId),
          title: project.title,
        },
      },
    });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restore the native detail once after the environment and preferences arrive, never on a swipe back.
  useEffect(() => {
    if (!active || !preferencesLoaded || !config) return;
    if (openSelected) {
      didSelect();
      appAtomRegistry.set(restoreConversationAtom, false);
      if (mainEnabled) openMain();
      return;
    }
    if (!appAtomRegistry.get(restoreConversationAtom)) return;
    const id = landingConversation(chats, lastThreadId);
    if (!id) return;
    if (lastThreadId && id !== lastThreadId && !settled) return;
    let cancelled = false;
    whenRootNavigationReady(() => {
      if (cancelled || !appAtomRegistry.get(restoreConversationAtom)) return;
      const state = rootNavigationRef.getRootState();
      if (state?.routes[state.index]?.name !== "Home") return;
      appAtomRegistry.set(restoreConversationAtom, false);
      openThread(id);
    });
    return () => {
      cancelled = true;
    };
  });
  const actions: ChatActions = {
    openMain: (task) => {
      close();
      openMain(task);
    },
    openThread: (id, task) => {
      close();
      openThread(id, task);
    },
  };
  const status = online ? (writable ? "已连接" : "只读") : linked ? "连接中" : "已断开";
  const resumeId = landingConversation(chats, lastThreadId);
  return (
    <ConversationSwipe
      destination="chat"
      enabled={active && !overlay && !!resumeId}
      onNavigate={() => {
        if (resumeId) openThread(resumeId);
      }}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: c.card,
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <View style={[ui.row, { paddingLeft: 20, paddingRight: 10, minHeight: 54 }]}>
          <View style={ui.grow}>
            <Brand />
          </View>
          <IconButton name="ellipsis" label="更多选项" onPress={() => setOverlay("menu")} />
          <IconButton
            name="square.and.pencil"
            label="新建对话"
            disabled={!writable}
            onPress={newChat}
          />
        </View>
        <Touch
          label={"切换项目，" + project.title + (otherWaiting ? "，其他项目有待答复或审批" : "")}
          onPress={showPicker}
          style={{
            ...ui.row,
            marginHorizontal: 17,
            marginTop: 6,
            marginBottom: 5,
            paddingHorizontal: 15,
            minHeight: 62,
            gap: 12,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: c.rim,
            backgroundColor: c.hero,
          }}
        >
          <Glyph name="folder.fill" size={21} color={c.action} />
          <View style={[ui.grow, { gap: 2 }]}>
            <Text style={[ui.name, { color: c.text, fontWeight: "700" }]} numberOfLines={1}>
              {project.title}
            </Text>
            <View style={{ ...ui.row, gap: 6 }}>
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: online ? c.green : c.amber,
                }}
              />
              <Text
                style={[ui.meta, { color: c.muted, fontSize: 12, flexShrink: 1 }]}
                numberOfLines={1}
              >
                {env?.environmentLabel ?? "电脑"} · {status}
              </Text>
            </View>
          </View>
          {otherWaiting ? (
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.hot }} />
          ) : null}
          <Glyph name="chevron.up.chevron.down" size={14} color={c.muted} />
        </Touch>
        {!online || !canOperate ? (
          <View style={{ ...ui.row, paddingHorizontal: 18, minHeight: 46 }}>
            <Touch
              onPress={connections}
              label={status + "，检查电脑连接"}
              style={{ ...ui.row, ...ui.grow, minHeight: 44 }}
            >
              <Glyph
                name={online ? "lock" : linked ? "wifi" : "wifi.slash"}
                color={c.muted}
                size={14}
              />
              <Text style={[ui.meta, { color: c.muted, flexShrink: 1 }]}>
                {online
                  ? "当前仅可查看"
                  : env?.isEnabled === false
                    ? "已暂停连接"
                    : linked
                      ? "正在自动重连"
                      : "检查电脑连接"}
              </Text>
            </Touch>
            {!online ? (
              <Action
                compact
                icon="arrow.clockwise"
                title={env?.isEnabled === false ? "启用连接" : "立即重连"}
                onPress={() => void retryEnvironment(environmentId)}
              />
            ) : null}
          </View>
        ) : null}
        <CoreConversationTree
          mode="directory"
          project={project}
          chats={chats}
          root={root}
          active={ready}
          writable={writable}
          actions={actions}
          mainEnabled={mainEnabled}
          allChats={allChats}
          newChat={newChat}
          bottom={insets.bottom + 82}
        />
        {overlay === "menu" ? (
          <Sheet title={project.title} close={close}>
            <Group>
              <Row
                icon="desktopcomputer"
                title={env?.environmentLabel ?? "电脑连接"}
                detail={status + " · 管理连接"}
                onPress={afterMenu(connections)}
              />
              <Rule />
              <Row
                icon="magnifyingglass"
                title="搜索所有对话"
                detail="跨项目搜索、置顶与归档"
                onPress={afterMenu(allChats)}
              />
              <Rule />
              <Row
                icon="folder.badge.plus"
                title="添加项目"
                onPress={afterMenu(() => nav.navigate("AddProject"))}
              />
            </Group>
            <Group>
              {config?.environment.capabilities.coreProjectTasks ? (
                <>
                  <Row
                    icon="slider.horizontal.3"
                    title="项目设置"
                    onPress={() => setOverlay("settings")}
                  />
                  <Rule />
                </>
              ) : null}
              {root && config?.environment.capabilities.coreProjectMemory ? (
                <>
                  <Row icon="brain" title="项目记忆" onPress={() => setOverlay("memory")} />
                  <Rule />
                </>
              ) : null}
              <Row icon="chart.bar" title="用量" onPress={() => setOverlay("usage")} />
              <Rule />
              <Row icon="gearshape" title="设置" onPress={afterMenu(() => tab("settings"))} />
            </Group>
          </Sheet>
        ) : null}
        {overlay === "settings" ? <CoreProjectSettings project={project} close={close} /> : null}
        {overlay === "memory" ? (
          <CoreMemory
            active={ready}
            project={project}
            root={root}
            actions={actions}
            close={close}
          />
        ) : null}
        {overlay === "usage" ? (
          <Sheet title="用量" close={close}>
            <CoreUsageCard project={project} active={ready} startWithProject />
            <Group>
              <Row icon="chart.bar" title="模型用量" onPress={afterMenu(() => tab("usage"))} />
            </Group>
          </Sheet>
        ) : null}
      </View>
    </ConversationSwipe>
  );
}
