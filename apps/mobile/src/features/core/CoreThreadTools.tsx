import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { Alert, Keyboard, KeyboardAvoidingView, Modal, Platform, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  coreTaskRole,
  isProjectWorker,
  type CoreTaskIndexEntry,
  type ThreadId,
} from "@t3tools/contracts";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import { useVisibleThreadShells } from "../../state/entities";
import { useAppActive } from "../../lib/appState";
import { useWorkspaceState } from "../../state/workspace";
import { localizeMobileString } from "../../i18n/mobileStrings";
import { projectEnvironment } from "../../state/projects";
import { WorkspaceDocument } from "../files/WorkspaceDocument";
import { isWorkspaceDocument, resolveWorkspaceFilePath } from "../files/filePath";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { ThreadFileNavigatorPane, type FilePaneSearch } from "../files/thread-file-navigator-pane";
import { useTaskAction } from "./coreQueries";
import { type CoreRoot, type TaskConversationLink } from "./coreWorkspaceModel";
import { useProjectChats } from "./CoreWorkspace";
import { TaskDetail } from "./CoreTasks";
import { CoreConversationTree } from "./CoreConversationTree";
import {
  Action,
  Badge,
  Glyph,
  Group,
  IconButton,
  Notice,
  QueryState,
  Row,
  Search,
  Sheet,
  Touch,
  ui,
  useCoreTheme,
} from "./CoreUI";

export type CorePanelProps = {
  thread: EnvironmentThreadShell;
  project: EnvironmentProject;
  link: TaskConversationLink | undefined;
  cwd: string | null;
  canOperate: boolean;
  openFile: (path: string) => void;
  append: ((prompt: string) => void) | undefined;
};
const panels = [
  ["tasks", "任务"],
  ["children", "子对话"],
  ["files", "文件"],
] as const;
type Page = (typeof panels)[number][0];

function PanelDocument({
  path,
  thread,
  close,
}: {
  path: string;
  thread: EnvironmentThreadShell;
  close: () => void;
}) {
  const c = useCoreTheme();
  const { environmentId, id: threadId } = thread;
  const metadata = useEnvironmentQuery(
    projectEnvironment.fileMetadata({ environmentId, input: { path } }),
  );
  return (
    <View style={[ui.grow, { backgroundColor: c.card, paddingTop: 12 }]}>
      <View style={[ui.row, { paddingHorizontal: 10 }]}>
        <IconButton name="chevron.left" label="返回文件面板" onPress={close} />
        <Text style={[ui.name, { color: c.text }]}>文件</Text>
      </View>
      {metadata.isPending && !metadata.data ? (
        <Notice title="正在读取文件…" loading />
      ) : (
        <WorkspaceDocument
          path={path}
          environmentId={environmentId}
          threadId={threadId}
          metadata={metadata.data ?? null}
          returnToFiles={close}
        />
      )}
    </View>
  );
}

function FileMenu({ menu, leave }: { menu: AppBarMenu; leave: (run: () => void) => void }) {
  const c = useCoreTheme();
  return (
    <Menu
      accessibilityLabel={localizeMobileString(menu.title)}
      accessibilityRole="button"
      actions={menuActionsFromAppBarItems(menu.items)}
      onPressAction={({ nativeEvent }) => {
        const item = findAppBarMenuItem(menu.items, nativeEvent.event);
        if (item && !item.disabled) leave(item.onPress);
      }}
    >
      <View style={{ ...ui.center, width: 42, height: 44 }}>
        <Glyph
          name={menu.icon === "terminal" ? "terminal" : "arrow.triangle.branch"}
          size={17}
          color={c.muted}
        />
      </View>
    </Menu>
  );
}

export function CoreThreadTools({
  initialCard,
  thread,
  project,
  cwd,
  canOperate,
  openFile,
  append,
  menus,
  link,
  dismiss,
}: CorePanelProps & {
  initialCard?: string | undefined;
  menus: readonly AppBarMenu[];
  dismiss: () => void;
}) {
  const c = useCoreTheme();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState(true);
  const [page, setPage] = useState<Page>("tasks");
  const [subpage, setSubpage] = useState<
    "quick" | "defaults" | { card: string } | { path: string } | null
  >(initialCard ? { card: initialCard } : null);
  const after = useRef<(() => void) | { file: string } | null>(null);
  const [resumeSearch, setResumeSearch] = useState<FilePaneSearch | null>(null);
  const inPreview = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!inPreview.current) return;
      inPreview.current = false;
      setShown(true);
    }, []),
  );
  const { environments } = useWorkspaceState();
  const active = useAppActive();
  const ready =
    active &&
    environments.some(
      (e) => e.environmentId === project.environmentId && e.connectionState === "connected",
    );
  const shells = useVisibleThreadShells(active);
  const { root, chats, openThread, openMain, mainEnabled, config } = useProjectChats(
    project,
    shells,
    ready,
    canOperate && ready,
  );
  const { rootId } = chats;
  const main = thread.id === rootId;
  const worker = !!rootId && (isProjectWorker(rootId, thread) || !!coreTaskRole(rootId, thread));
  const shortcuts =
    config?.settings.projectCoordinators[project.id]?.quickActions ??
    config?.settings.coreQuickActions;
  const done = () => {
    const next = after.current;
    after.current = null;
    if (next && typeof next !== "function") {
      inPreview.current = true;
      openFile(next.file);
      return;
    }
    dismiss();
    next?.();
  };
  function leave(next?: (() => void) | { file: string }) {
    if (!shown || after.current) return;
    Keyboard.dismiss();
    after.current = next ?? null;
    setShown(false);
    if (Platform.OS !== "ios") done();
  }
  const jump = (id: ThreadId, task?: CoreTaskIndexEntry) => leave(() => openThread(id, task));
  const more = worker && root ? "defaults" : main && append && shortcuts?.length ? "quick" : null;
  return (
    <Modal
      presentationStyle="pageSheet"
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      visible={shown}
      allowSwipeDismissal
      onRequestClose={() => (subpage ? setSubpage(null) : leave())}
      onDismiss={done}
    >
      <View
        style={[
          ui.grow,
          { backgroundColor: c.card, paddingTop: Platform.OS === "android" ? insets.top : 0 },
        ]}
      >
        <KeyboardAvoidingView
          accessibilityElementsHidden={!!subpage}
          pointerEvents={subpage ? "none" : "auto"}
          enabled={page === "files"}
          behavior="padding"
          style={{ flex: 1, backgroundColor: c.card }}
        >
          <View
            style={{
              alignSelf: "center",
              width: 36,
              height: 5,
              borderRadius: 3,
              backgroundColor: c.line,
              marginTop: 8,
            }}
          />
          <View style={[ui.row, { minHeight: 52, paddingLeft: 20, paddingRight: 8, gap: 1 }]}>
            <Text style={[ui.name, ui.grow, { color: c.text }]} numberOfLines={1}>
              {project.title}
            </Text>
            {page === "files"
              ? menus.map((m) => <FileMenu key={m.title} menu={m} leave={leave} />)
              : null}
            {page === "tasks" && more ? (
              <IconButton
                name={more === "defaults" ? "arrow.turn.down.right" : "bolt"}
                label={more === "defaults" ? "默认追问归属" : "快捷指令"}
                onPress={() => {
                  Keyboard.dismiss();
                  setSubpage(more);
                }}
              />
            ) : null}
            <IconButton name="xmark" label="关闭面板" onPress={() => leave()} />
          </View>
          <View
            style={{
              flexDirection: "row",
              backgroundColor: c.fill,
              padding: 4,
              borderRadius: 28,
              marginHorizontal: 17,
              marginBottom: 10,
            }}
          >
            {panels.map(([key, title]) => (
              <Touch
                key={key}
                selected={page === key}
                label={title + "面板"}
                onPress={() => {
                  Keyboard.dismiss();
                  setPage(key);
                }}
                style={{
                  ...ui.center,
                  flex: 1,
                  minHeight: 38,
                  borderRadius: 24,
                  backgroundColor: page === key ? c.card : "transparent",
                  boxShadow: page === key ? c.shadow : undefined,
                }}
              >
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: page === key ? "600" : "400",
                    color: page === key ? c.text : c.muted,
                  }}
                >
                  {title}
                </Text>
              </Touch>
            ))}
          </View>
          {page === "files" ? (
            cwd ? (
              <ThreadFileNavigatorPane
                renderToolbar={({ value, onChange, refresh }) => (
                  <View
                    style={[
                      ui.row,
                      { paddingLeft: 17, paddingRight: 8, gap: 3, paddingTop: 2, paddingBottom: 7 },
                    ]}
                  >
                    <View style={ui.grow}>
                      <Search value={value} onChange={onChange} placeholder="搜索文件" />
                    </View>
                    <IconButton name="arrow.clockwise" label="刷新文件" onPress={refresh} />
                  </View>
                )}
                cwd={cwd}
                environmentId={project.environmentId}
                projectName={project.title}
                selectedPath={null}
                resumeSearch={resumeSearch}
                onSelectFile={(path, search) => {
                  if (isWorkspaceDocument(path)) {
                    Keyboard.dismiss();
                    setSubpage({ path: resolveWorkspaceFilePath(cwd, path) });
                  } else {
                    setResumeSearch(search);
                    leave({ file: path });
                  }
                }}
              />
            ) : (
              <Notice title="还没有可用目录" detail="等电脑准备好这个对话的项目目录后再打开。" />
            )
          ) : (
            <CoreConversationTree
              key={page}
              mode={page}
              project={project}
              active={ready}
              writable={canOperate && ready}
              root={root}
              chats={chats}
              current={thread.id}
              link={link}
              mainEnabled={mainEnabled}
              bottom={insets.bottom}
              actions={{
                openThread: jump,
                openMain: (task) => leave(() => openMain(task)),
              }}
              showDetail={(card) => setSubpage({ card })}
            />
          )}
        </KeyboardAvoidingView>
        {subpage ? (
          <View
            style={{
              position: "absolute",
              top: Platform.OS === "android" ? insets.top : 0,
              left: 0,
              right: 0,
              bottom: 0,
            }}
            accessibilityViewIsModal
          >
            {typeof subpage === "object" && "path" in subpage ? (
              <PanelDocument path={subpage.path} thread={thread} close={() => setSubpage(null)} />
            ) : null}
            {typeof subpage === "object" && "card" in subpage && root ? (
              <TaskDetail
                embedded
                card={subpage.card}
                root={root}
                active={ready}
                writable={canOperate && ready}
                chats={chats}
                actions={{ openThread: jump, openMain: (task) => jump(root.rootThreadId, task) }}
                close={() => setSubpage(null)}
              />
            ) : null}
            {subpage === "quick" && append && shortcuts?.length ? (
              <Sheet embedded title="快捷指令" close={() => setSubpage(null)}>
                {shortcuts.map((item) => (
                  <Group key={item.id}>
                    <Row
                      title={item.label}
                      detail={item.prompt}
                      icon="bolt"
                      onPress={() => {
                        leave(() => append(item.prompt));
                      }}
                    />
                  </Group>
                ))}
              </Sheet>
            ) : null}
            {subpage === "defaults" && root ? (
              <FollowUp
                root={root}
                childThreadId={thread.id}
                active={ready}
                close={() => setSubpage(null)}
                onDetails={(card) => setSubpage({ card })}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function FollowUp({
  root,
  childThreadId,
  active,
  close,
  onDetails,
}: {
  root: CoreRoot;
  childThreadId: ThreadId;
  active: boolean;
  close: () => void;
  onDetails: (id: string) => void;
}) {
  const c = useCoreTheme();
  const { environmentId, projectId, rootThreadId } = root;
  const query = useEnvironmentQuery(
    active
      ? serverEnvironment.coreTaskBoard({
          environmentId,
          input: {
            projectId,
            rootThreadId,
            childThreadId,
            closedOffset: 0,
            attributionOnly: true,
            timeline: true,
          },
        })
      : null,
  );
  const { permission, pending, submit } = useTaskAction(root, query.refresh);
  const cards = query.data?.childCards ?? [];
  const preferred = query.data?.childDefaultCard;
  const choose = (id?: string) => {
    const task = cards.find((t) => t.cardId === id);
    Alert.alert(
      task ? "默认归入任务 #" + task.number + "？" : "清除默认任务？",
      "电脑和手机共用这个默认值。从具体任务进入时，优先使用你选的任务。之前的记录不会改变。",
      [
        { text: "取消", style: "cancel" },
        {
          text: task ? "设为默认" : "清除默认",
          onPress: () =>
            submit(
              { action: "set_child_default_card", childThreadId, ...(id ? { cardId: id } : {}) },
              close,
            ),
        },
      ],
    );
  };
  return (
    <Sheet embedded title="默认追问归属" close={close}>
      {!active ? (
        <Notice title="连接电脑后查看归属" />
      ) : !query.data ? (
        <QueryState query={query} />
      ) : (
        <>
          <Text style={[ui.body, { color: c.muted }]}>
            从对话列表直接打开时，后续追问按这里的设置归属。从任务进入时，沿用所选任务。
          </Text>
          {cards.length ? (
            cards.map((t) => (
              <Group key={t.cardId}>
                <Row
                  title={"#" + t.number + "  " + t.title}
                  detail="查看任务详情"
                  icon="checklist"
                  onPress={() => onDetails(t.cardId)}
                />
                <View style={{ paddingHorizontal: 16, paddingBottom: 14 }}>
                  {preferred === t.cardId ? (
                    <Badge text="默认任务" color={c.action} />
                  ) : permission ? (
                    <Action
                      compact
                      title="设为默认"
                      disabled={pending}
                      onPress={() => choose(t.cardId)}
                    />
                  ) : null}
                </View>
              </Group>
            ))
          ) : (
            <Notice title="当前没有可选的任务" />
          )}
          {preferred && permission ? (
            <Action title="清除默认任务" disabled={pending} onPress={() => choose()} />
          ) : null}
        </>
      )}
    </Sheet>
  );
}
