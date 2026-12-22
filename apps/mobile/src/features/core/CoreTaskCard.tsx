import { ScrollView, Text, View } from "react-native";
import type { CoreTaskIndexEntry } from "@t3tools/contracts";
import { Avatar, Glyph, Group, Touch, ui, useCoreTheme } from "./CoreUI";
import { displayDate, taskGroup, taskState, type projectConversations } from "./coreWorkspaceModel";

const groups = [
  ["all", "全部"],
  ["attention", "待处理"],
  ["live", "跟进中"],
  ["later", "已暂停"],
  ["done", "已结束"],
] as const;
export type TaskFilter = (typeof groups)[number][0];

function useStatusTheme() {
  const c = useCoreTheme();
  return {
    all: { color: c.text, icon: "square.grid.2x2" },
    attention: { color: c.amber, icon: "exclamationmark.bubble.fill" },
    live: { color: c.action, icon: "play.circle.fill" },
    later: { color: c.muted, icon: "pause.circle.fill" },
    done: { color: c.green, icon: "checkmark.circle.fill" },
  } as const;
}

export function TaskFilters({
  tasks,
  selected,
  onSelect,
}: {
  tasks: readonly CoreTaskIndexEntry[];
  selected: TaskFilter;
  onSelect: (value: TaskFilter) => void;
}) {
  const c = useCoreTheme();
  const counts = { all: tasks.length, attention: 0, live: 0, later: 0, done: 0 };
  for (const task of tasks) counts[taskGroup(task)]++;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 6, paddingTop: 4 }}
      keyboardShouldPersistTaps="handled"
    >
      {groups.map(([id, title]) => {
        const count = counts[id];
        if (!count && id !== selected) return null;
        const active = id === selected;
        return (
          <Touch
            key={id}
            label={title + " " + count + " 项"}
            selected={active}
            onPress={() => onSelect(active ? "all" : id)}
            style={{ minHeight: 44, ...ui.center }}
          >
            <View
              style={[
                ui.row,
                {
                  backgroundColor: active ? c.accent : c.fill,
                  gap: 5,
                  borderRadius: 21,
                  paddingVertical: 8,
                  paddingHorizontal: 13,
                },
              ]}
            >
              <Text
                style={{ fontSize: 14, fontWeight: "500", color: active ? c.onAccent : c.text }}
              >
                {title}
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  color: active ? c.onAccent : c.muted,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {count}
              </Text>
            </View>
          </Touch>
        );
      })}
    </ScrollView>
  );
}

export function TaskStatus({ task }: { task: CoreTaskIndexEntry }) {
  const style = useStatusTheme()[taskGroup(task)];
  return (
    <View style={[ui.row, { gap: 5 }]}>
      <Glyph name={style.icon} color={style.color} size={15} />
      <Text style={[ui.caption, { color: style.color }]}>
        {taskState(task)}
        {taskGroup(task) === "attention" && task.pendingCount ? " · " + task.pendingCount : ""}
      </Text>
    </View>
  );
}

export function TaskCard({
  task,
  chats,
  expanded,
  active,
  toggle,
  detail,
  open,
}: {
  task: CoreTaskIndexEntry;
  chats: ReturnType<typeof projectConversations>;
  expanded: boolean;
  active: boolean;
  toggle: () => void;
  detail: () => void;
  open: () => void;
}) {
  const c = useCoreTheme();
  const members = task.members ?? [];
  const running = members.filter((m) => m.activeRunId).length;
  const latest = [task.latestPreview, task.summary].find(
    (s) => s?.trim() && s.trim() !== task.title.trim(),
  );
  const closed = taskGroup(task) === "done";
  return (
    <View style={{ marginHorizontal: 14, marginTop: 6, marginBottom: 6 }}>
      <Group
        style={{ borderColor: active ? c.action : c.border, borderWidth: active ? 1.3 : 0.75 }}
      >
        <Touch
          label={"任务 #" + task.number + "，" + task.title + "，" + taskState(task) + "，查看详情"}
          onPress={detail}
          style={{ padding: 15, paddingBottom: 12, gap: 8 }}
        >
          <View style={[ui.row, { gap: 8 }]}>
            <Text style={[ui.caption, { color: c.muted, fontVariant: ["tabular-nums"] }]}>
              #{task.number}
            </Text>
            <TaskStatus task={task} />
            <View style={ui.grow} />
            {active ? <Text style={[ui.caption, { color: c.action }]}>当前</Text> : null}
            <Text style={[ui.meta, { color: c.muted }]}>{displayDate(task.updatedAt)}</Text>
          </View>
          <View style={ui.row}>
            <Text
              numberOfLines={2}
              style={[ui.name, ui.grow, { color: c.text, fontWeight: "700" }]}
            >
              {task.title}
            </Text>
            <Glyph name="chevron.right" size={13} color={c.subtle} />
          </View>
          {latest ? (
            <Text
              numberOfLines={2}
              style={[ui.body, { color: c.muted, fontSize: 14, lineHeight: 20 }]}
            >
              {latest}
            </Text>
          ) : null}
        </Touch>
        <View
          style={[
            ui.row,
            { borderTopWidth: 0.5, borderTopColor: c.line, marginHorizontal: 14, gap: 4 },
          ]}
        >
          {members.length ? (
            <Touch
              label={(expanded ? "收起" : "展开") + "任务 #" + task.number + " 的子对话"}
              onPress={toggle}
              selected={expanded}
              style={{ ...ui.row, ...ui.grow, minHeight: 49, gap: 6 }}
            >
              <View style={{ ...ui.row, gap: 0 }}>
                {members.slice(0, 3).map((member, i) => {
                  const thread = chats.byId.get(member.threadId);
                  return (
                    <View
                      key={member.threadId}
                      style={[
                        ui.center,
                        {
                          backgroundColor: c.fill,
                          marginLeft: i ? -6 : 0,
                          borderRadius: 16,
                          width: 29,
                          height: 29,
                        },
                      ]}
                    >
                      {thread ? (
                        <Avatar thread={thread} size={24} />
                      ) : (
                        <Glyph name="person.fill" color={c.action} size={13} />
                      )}
                    </View>
                  );
                })}
              </View>
              <Text numberOfLines={1} style={[ui.meta, { color: c.muted, flexShrink: 1 }]}>
                {running ? running + " 个执行中" : members.length + " 个子对话"}
              </Text>
              <Glyph name={expanded ? "chevron.up" : "chevron.down"} size={11} color={c.muted} />
            </Touch>
          ) : (
            <Text style={[ui.meta, ui.grow, { color: c.muted }]}>主对话</Text>
          )}
          <Touch
            label={"进入任务 #" + task.number + " 的主对话"}
            onPress={open}
            style={{ ...ui.row, minHeight: 48, gap: 5 }}
          >
            <View
              style={{
                ...ui.row,
                backgroundColor: c.fill,
                paddingVertical: 7,
                paddingHorizontal: 12,
                borderRadius: 20,
                gap: 6,
              }}
            >
              <Text style={[ui.meta, { fontWeight: "600", color: c.action }]}>
                {closed ? "查看对话" : "继续对话"}
              </Text>
              <Glyph name="arrow.up.right" size={13} color={c.action} />
            </View>
          </Touch>
        </View>
      </Group>
    </View>
  );
}
