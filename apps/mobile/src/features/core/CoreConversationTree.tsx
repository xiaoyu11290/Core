import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { LegendList } from "@legendapp/list/react-native";
import { useState, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { companionRunIsActive } from "@t3tools/client-runtime/composer-companions";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { CoreTaskIndexEntry, ThreadId } from "@t3tools/contracts";
import { useProjectBoard } from "./coreQueries";
import {
  displayDate,
  matchingTasks,
  needsReply,
  taskGroup,
  taskRows,
  panelTask,
  type CoreRoot,
  type TaskConversationLink,
  type projectConversations,
  type ChatActions,
} from "./coreWorkspaceModel";
import { TaskCard, TaskFilters, type TaskFilter } from "./CoreTaskCard";
import {
  Avatar,
  Glyph,
  Notice,
  Pager,
  QueryState,
  Search,
  Touch,
  ui,
  useCoreTheme,
} from "./CoreUI";

type Chats = ReturnType<typeof projectConversations>;
type Member = NonNullable<CoreTaskIndexEntry["members"]>[number];
type TreeItem =
  | { kind: "section"; key: string; title: string }
  | {
      kind: "thread";
      key: string;
      thread?: EnvironmentThreadShell | undefined;
      main?: boolean;
      member?: Member;
      task?: CoreTaskIndexEntry;
      nested?: boolean;
    }
  | { kind: "task"; key: string; task: CoreTaskIndexEntry; expanded: boolean }
  | { kind: "more"; key: string; title: string; open: () => void }
  | { kind: "extra"; key: string; body: ReactNode };
type TreeProps = {
  mode: "directory" | "tasks" | "children";
  project: EnvironmentProject;
  root: CoreRoot | null;
  chats: Chats;
  active: boolean;
  writable: boolean;
  mainEnabled: boolean;
  actions: ChatActions;
  bottom: number;
  current?: ThreadId | undefined;
  link?: TaskConversationLink | undefined;
  newChat?: () => void;
  allChats?: () => void;
  showDetail?: (card: string) => void;
};

function statusLabel(thread: EnvironmentThreadShell | undefined) {
  if (!thread) return "";
  if (thread.hasPendingApprovals) return "待确认";
  if (needsReply(thread)) return "待答复";
  if (companionRunIsActive(thread.runtime?.status)) return "执行中";
  if (thread.latestRun?.status === "failed") return "失败";
  return "";
}

const itemStyle = StyleSheet.create({
  section: {
    fontSize: 14,
    fontWeight: "500",
    letterSpacing: -0.1,
    marginTop: 18,
    marginBottom: 5,
    marginHorizontal: 12,
  },
  title: { fontSize: 16.5, fontWeight: "400", letterSpacing: -0.2, lineHeight: 23, flex: 1 },
  label: { fontSize: 12.5, lineHeight: 18, fontVariant: ["tabular-nums"] },
  button: {
    flexDirection: "row",
    borderRadius: 14,
    alignItems: "center",
    minHeight: 50,
    paddingRight: 12,
    gap: 9,
  },
  icon: { width: 42, alignItems: "center", justifyContent: "center" },
});
function ThreadRow({
  item,
  actions,
  current,
  link,
  enabled,
  mode,
}: {
  item: Extract<TreeItem, { kind: "thread" }>;
  actions: ChatActions;
  current: ThreadId | undefined;
  link: TaskConversationLink | undefined;
  enabled: boolean;
  mode: TreeProps["mode"];
}) {
  const c = useCoreTheme();
  const { thread, main, member, nested, task } = item;
  const title = main
    ? task
      ? "主对话 · #" + task.number
      : link && mode === "tasks"
        ? "项目主对话"
        : "主对话"
    : member?.title ||
      (thread?.title === "New thread" || thread?.title === "New chat" ? "新对话" : thread?.title) ||
      "未命名对话";
  const threadId = member?.threadId ?? thread?.id;
  const active = !!current && threadId === current && link?.cardId === task?.cardId;
  const state = statusLabel(thread) || (member?.activeRunId ? "执行中" : "");
  const timestamp =
    thread && !nested && mode === "directory" ? displayDate(thread.updatedAt) : null;
  const color = state === "执行中" ? c.green : state === "失败" ? c.hot : c.amber;
  const open = () => {
    Keyboard.dismiss();
    if (main) actions.openMain(task);
    else if (threadId) actions.openThread(threadId, task);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        main
          ? task
            ? "主对话"
            : title
          : member || mode === "children"
            ? "子对话 " + title
            : "对话 " + title,
        task ? "任务 #" + task.number : null,
        state,
      ]
        .filter(Boolean)
        .join("，")}
      accessibilityState={{ selected: active, disabled: !enabled }}
      disabled={!enabled}
      onPress={open}
      style={({ pressed }) => [
        itemStyle.button,
        {
          backgroundColor: pressed ? c.fill : active ? c.pale : "transparent",
          opacity: enabled ? 1 : 0.45,
          minHeight: nested ? 45 : 50,
          gap: 2,
        },
      ]}
    >
      {nested ? (
        <View style={{ width: 35, height: "100%", alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: 1, backgroundColor: c.line, height: "100%" }} />
        </View>
      ) : null}
      <View style={itemStyle.icon}>
        {thread && (member || mode === "children") && !main ? (
          <Avatar thread={thread} size={28} />
        ) : (
          <Glyph
            name={
              main
                ? "bubble.left.and.bubble.right"
                : thread?.pinnedAt
                  ? "pin.fill"
                  : member
                    ? "arrow.turn.down.right"
                    : "bubble.left"
            }
            size={main ? 19 : 17}
            color={main ? c.text : c.muted}
          />
        )}
      </View>
      <Text
        numberOfLines={1}
        style={[
          itemStyle.title,
          {
            fontSize: nested ? 15.5 : 16.5,
            color: c.text,
            fontWeight: main ? "600" : "400",
          },
        ]}
      >
        {title}
      </Text>
      {active ? (
        <Glyph name="checkmark" color={c.action} size={16} />
      ) : state ? (
        <Text style={[itemStyle.label, { color }]}>{state}</Text>
      ) : timestamp ? (
        <Text style={[itemStyle.label, { color: c.subtle }]}>{timestamp}</Text>
      ) : null}
    </Pressable>
  );
}

export function CoreConversationTree({
  mode,
  project,
  chats,
  root,
  active,
  writable,
  mainEnabled,
  actions,
  bottom,
  current,
  link,
  newChat,
  allChats,
  showDetail,
}: TreeProps) {
  const c = useCoreTheme();
  const [text, setText] = useState("");
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [disclosure, setDisclosure] = useState<Record<string, boolean>>({});
  const home = mode === "directory";
  const children = mode === "children";
  const ready = active && root !== null;
  const selected = children && link ? { cardId: link.cardId, offset: 0, revision: 0 } : undefined;
  const board = useProjectBoard(
    ready && !home && (!children || selected) ? root : null,
    offset,
    selected,
  );
  const tasks = taskRows(board.data);
  const total =
    board.data?.taskTotal ?? (board.data?.open.length ?? 0) + (board.data?.closedTotal ?? 0);
  const query = text.trim().toLowerCase();
  const match = (t: EnvironmentThreadShell) =>
    !query ||
    t.title.toLowerCase().includes(query) ||
    t.modelSelection.model.toLowerCase().includes(query);
  const matches = matchingTasks(tasks, query);
  const visibleTasks = filter === "all" ? matches : matches.filter((t) => taskGroup(t) === filter);
  const mainMatch =
    !query ||
    "主对话".includes(query) ||
    project.title.toLowerCase().includes(query) ||
    (chats.main && match(chats.main));
  const rows: TreeItem[] = [];
  const group = (title: string) => rows.push({ kind: "section", key: "section:" + title, title });
  const extraRow = (key: string, body: ReactNode) => rows.push({ kind: "extra", key, body });
  const more = (title: string, open: () => void) =>
    rows.push({ kind: "more", key: title, title, open });
  const addThread = (t: EnvironmentThreadShell) =>
    rows.push({ kind: "thread", key: "thread:" + t.id, thread: t });
  const selectedTask = children ? panelTask(board.data, link?.cardId) : undefined;
  if (
    mainMatch &&
    (home || children || link || (root && current !== chats.rootId)) &&
    (mainEnabled || chats.main)
  ) {
    rows.push({
      kind: "thread",
      main: true,
      key: "main",
      thread: chats.main,
      ...(selectedTask ? { task: selectedTask } : {}),
    });
  }
  const addChild = (task: CoreTaskIndexEntry, member: Member, nested: boolean) => {
    rows.push({
      kind: "thread",
      key: JSON.stringify([task.cardId, member.threadId]),
      member,
      task,
      nested,
      thread: chats.byId.get(member.threadId),
    });
  };
  const addTask = (t: CoreTaskIndexEntry) => {
    const expanded = disclosure[t.cardId] ?? (!!query || link?.cardId === t.cardId);
    rows.push({ kind: "task", task: t, key: "task:" + t.cardId, expanded });
    if (expanded) for (const m of t.members ?? []) addChild(t, m, true);
  };
  if (mode === "tasks") {
    if (!root)
      extraRow(
        "no-main",
        <Notice
          title="还没有项目任务"
          action={mainEnabled ? "打开主对话" : undefined}
          onPress={mainEnabled ? () => actions.openMain() : undefined}
        />,
      );
    else if (ready && !board.data) extraRow("pending", <QueryState query={board} />);
    else if (!active) extraRow("offline", <Notice title="连接电脑后查看任务" />);
    if (total > 20)
      group(
        "第 " +
          (offset + 1) +
          "–" +
          Math.min(offset + 20, total) +
          " 项 · 共 " +
          total +
          " 项，按本页筛选",
      );
    visibleTasks.forEach(addTask);
    if (board.data && (total > 20 || offset))
      extraRow(
        "pages",
        <Pager
          offset={offset}
          total={total}
          next={offset + 20 < total ? offset + 20 : null}
          previous={() => {
            setFilter("all");
            setOffset(Math.max(0, offset - 20));
          }}
          more={(value) => {
            setFilter("all");
            setOffset(value);
          }}
        />,
      );
    if (ready && board.data && !visibleTasks.length)
      extraRow(
        "empty",
        <Notice
          title={query || filter !== "all" ? "没有匹配的任务" : "还没有任务"}
          action={!query && mainEnabled && current !== chats.rootId ? "进入主对话" : undefined}
          onPress={
            !query && mainEnabled && current !== chats.rootId ? () => actions.openMain() : undefined
          }
        />,
      );
  }
  if (children) {
    const members =
      selectedTask?.members?.filter(
        (m) =>
          !query ||
          m.title.toLowerCase().includes(query) ||
          chats.byId.get(m.threadId)?.modelSelection.model.toLowerCase().includes(query),
      ) ?? [];
    if (selectedTask && members.length) {
      group("#" + selectedTask.number + "  " + selectedTask.title);
      for (const m of members) addChild(selectedTask, m, false);
    }
    const seen = new Set(members.map((m) => m.threadId));
    const rest =
      selected && ready && !board.data
        ? []
        : chats.workers.filter((t) => !seen.has(t.id) && match(t));
    if (rest.length) {
      group(seen.size ? "其他子对话" : "子对话");
      rest.forEach(addThread);
    }
    if (selected && ready && !board.data) extraRow("loading-members", <QueryState query={board} />);
    else if (!members.length && !rest.length)
      extraRow("empty", <Notice title={query ? "没有匹配的子对话" : "还没有子对话"} />);
  }
  if (home) {
    const independent = chats.conversations.filter(match);
    if (independent.length) {
      group("独立会话");
      independent.forEach(addThread);
    }
    if (!rows.length)
      extraRow(
        "empty",
        <Notice
          title={query ? "未找到相关会话" : "还没有对话"}
          action={!query && writable ? "新建对话" : undefined}
          onPress={newChat}
        />,
      );
    if (query && allChats) more("搜索所有项目的对话", allChats);
  }
  return (
    <View style={ui.grow}>
      <View style={{ marginHorizontal: 17, marginBottom: 6, marginTop: home ? 5 : 2 }}>
        <Search
          value={text}
          placeholder={home ? "搜索会话" : children ? "搜索子对话" : "搜索标题、内容或执行者"}
          onChange={(v) => {
            setText(v);
            setFilter("all");
            setDisclosure({});
          }}
        />
        {mode === "tasks" && matches.length ? (
          <TaskFilters tasks={matches} selected={filter} onSelect={setFilter} />
        ) : null}
      </View>
      <LegendList
        renderScrollComponent={NativeScrollView}
        estimatedItemSize={mode === "tasks" ? 160 : 50}
        recycleItems={false}
        style={ui.grow}
        extraData={{ current, link, actions, mainEnabled, mode, disclosure, c }}
        data={rows}
        key={offset}
        keyExtractor={(item) => item.key}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 8,
          paddingBottom: Math.max(24, bottom + 15),
          paddingTop: 3,
        }}
        renderItem={({ item }) => {
          if (item.kind === "extra")
            return <View style={{ paddingHorizontal: 12 }}>{item.body}</View>;
          if (item.kind === "section")
            return (
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={[itemStyle.section, { color: c.muted }]}
              >
                {item.title}
              </Text>
            );
          if (item.kind === "more")
            return (
              <Touch
                style={{ ...ui.row, paddingLeft: 13, minHeight: 44 }}
                label={item.title}
                onPress={item.open}
              >
                <Text style={[ui.body, { color: c.muted }]}>{item.title}</Text>
                <Glyph name="chevron.right" color={c.subtle} size={12} />
              </Touch>
            );
          if (item.kind === "thread")
            return (
              <ThreadRow
                item={item}
                current={current}
                mode={mode}
                enabled={!item.main || (mainEnabled && !(children && link && ready && !board.data))}
                link={link}
                actions={actions}
              />
            );
          const t = item.task;
          return (
            <TaskCard
              task={t}
              chats={chats}
              expanded={item.expanded}
              active={link?.cardId === t.cardId}
              open={() => {
                Keyboard.dismiss();
                actions.openMain(t);
              }}
              toggle={() => setDisclosure({ ...disclosure, [t.cardId]: !item.expanded })}
              detail={() => {
                Keyboard.dismiss();
                showDetail?.(t.cardId);
              }}
            />
          );
        }}
      />
    </View>
  );
}
