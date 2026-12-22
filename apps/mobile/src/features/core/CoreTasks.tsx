import { TaskStatus } from "./CoreTaskCard";
import { Fragment, useState } from "react";
import { Alert, Text, View } from "react-native";
import { MessageId, ThreadId, type CoreTaskTimelineNode } from "@t3tools/contracts";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import {
  type CoreRoot,
  displayDate,
  taskClosed,
  panelTask,
  taskNodeLabels,
  type projectConversations,
  type ChatActions,
} from "./coreWorkspaceModel";
import { useProjectBoard, useTaskAction } from "./coreQueries";
import {
  Action,
  Avatar,
  Badge,
  Filter,
  Glyph,
  Group,
  IconButton,
  Notice,
  Pager,
  QueryState,
  Row,
  Rule,
  Section,
  Sheet,
  Touch,
  ui,
  useCoreTheme,
} from "./CoreUI";

const timelineIcons = {
  user_request: "text.bubble",
  boss_decision: "checklist",
  dispatch: "arrow.triangle.branch",
  child_interim: "waveform.path.ecg",
  question_gate: "questionmark.bubble",
  child_followup_comment: "bubble.left.and.bubble.right",
  child_delivery: "doc.badge.arrow.up",
  boss_delivery: "checkmark.seal",
  task_lifecycle: "clock.arrow.circlepath",
} as const;

type DetailProps = {
  embedded?: boolean;
  root: CoreRoot;
  card: string;
  active: boolean;
  writable: boolean;
  actions: ChatActions;
  chats: ReturnType<typeof projectConversations>;
  close: () => void;
};
export function TaskDetail({
  embedded,
  root,
  card,
  active,
  writable,
  actions,
  chats,
  close,
}: DetailProps) {
  const c = useCoreTheme();
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [events, setEvents] = useState<"all" | "updates" | "decisions">("all");
  const [selected, setSelected] = useState<CoreTaskTimelineNode | null>(null);
  const query = useProjectBoard(active ? root : null, 0, { cardId: card, offset, revision });
  const { permission, pending, submit } = useTaskAction(root, query.refresh);
  const board = query.data;
  const task = panelTask(board, card);
  const nodes = (board?.nodes ?? []).filter((node) => {
    if (events === "all") return true;
    if (events === "updates") return node.kind.startsWith("child_") || node.kind === "dispatch";
    return (
      node.kind.startsWith("boss_") ||
      node.kind === "question_gate" ||
      node.kind === "task_lifecycle"
    );
  });
  const change = writable && permission && revision === 0 && !!task;
  const historical = board?.revisions?.find((r) => r.revisionNum === revision);
  const closed = task && taskClosed(task);
  const statusLabel = closed ? "重开任务" : "标记完成";
  const openMain = () => {
    close();
    actions.openMain(task);
  };
  const jump = (id: ThreadId) => {
    close();
    actions.openThread(id, task);
  };
  const claim = (node: CoreTaskTimelineNode, keep: boolean) => {
    Alert.alert(keep ? "仅保留在原对话？" : "归入当前任务？", node.previewText.slice(0, 180), [
      { text: "取消", style: "cancel" },
      {
        text: keep ? "仅留在对话" : "确认归入",
        onPress: () =>
          submit(
            keep
              ? { action: "ignore_claim", nodeId: node.nodeId }
              : { action: "claim_node", nodeId: node.nodeId, targetCardId: card },
          ),
      },
    ]);
  };
  return (
    <Sheet
      embedded={embedded}
      title={selected ? taskNodeLabels[selected.kind] : task ? "任务 #" + task.number : "项目任务"}
      close={close}
      back={selected ? () => setSelected(null) : undefined}
    >
      {!active ? (
        <Notice title="连接电脑后继续" />
      ) : selected ? (
        <NodeBody
          key={selected.nodeId}
          root={root}
          node={selected}
          jump={jump}
          writable={change}
          back={() => {
            setSelected(null);
            query.refresh();
          }}
        />
      ) : !board ? (
        <QueryState query={query} />
      ) : !task ? (
        <Notice title="该任务已变更或不可用" action="重新读取" onPress={query.refresh} />
      ) : (
        <>
          <Group style={ui.inset}>
            <View style={ui.row}>
              {revision ? (
                <Badge text={"第 " + revision + " 版快照"} />
              ) : (
                <TaskStatus task={task} />
              )}
              <View style={ui.grow} />
              <Text style={[ui.meta, { color: c.subtle }]}>{displayDate(task.updatedAt)}</Text>
            </View>
            <Text selectable style={[ui.name, { color: c.text, fontSize: 20, lineHeight: 27 }]}>
              {task.title}
            </Text>
            {historical?.summary || (!revision && task.summary && task.summary !== task.title) ? (
              <Text selectable style={[ui.body, { color: c.muted }]}>
                {historical?.summary || task.summary}
              </Text>
            ) : null}
            {!revision &&
            task.latestPreview &&
            ![task.title, task.summary].includes(task.latestPreview) ? (
              <View style={{ backgroundColor: c.hero, borderRadius: 12, padding: 12, gap: 4 }}>
                <Text style={[ui.caption, { color: c.action }]}>最近动态</Text>
                <Text numberOfLines={4} selectable style={[ui.body, { color: c.text }]}>
                  {task.latestPreview}
                </Text>
              </View>
            ) : null}
            {board.revisions?.length ? (
              <Filter
                options={[
                  ["0", "当前 · v" + task.revisionNum],
                  ...board.revisions.map(
                    (r) => [String(r.revisionNum), "快照 v" + r.revisionNum] as const,
                  ),
                ]}
                selected={String(revision)}
                onSelect={(v) => {
                  setRevision(Number(v));
                  setEvents("all");
                  setOffset(0);
                }}
              />
            ) : null}
            <View style={ui.row}>
              <View style={ui.grow}>
                <Action compact primary icon="bubble.left" title="进入主对话" onPress={openMain} />
              </View>
              {change ? (
                <View style={ui.grow}>
                  <Action
                    compact
                    icon={closed ? "arrow.uturn.backward" : "checkmark"}
                    title={statusLabel}
                    disabled={pending}
                    onPress={() =>
                      Alert.alert(
                        statusLabel + "？",
                        closed
                          ? "电脑和手机都会回到进行中，已完成版本会保留。"
                          : "这会更新电脑上的任务状态。已有的验收记录会保留，执行中的对话不会被停止。",
                        [
                          { text: "取消", style: "cancel" },
                          {
                            text: statusLabel,
                            onPress: () =>
                              submit({
                                action: closed ? "reopen_task" : "complete_task",
                                cardId: card,
                              }),
                          },
                        ],
                      )
                    }
                  />
                </View>
              ) : null}
            </View>
          </Group>
          {!revision && task.members?.length ? (
            <View>
              <Section title={"参与对话 · " + task.members.length} />
              <Group>
                {task.members.map((m, i) => {
                  const thread = chats.byId.get(m.threadId);
                  const label =
                    m.status === "waiting"
                      ? "等待答复"
                      : m.activeRunId
                        ? "执行中"
                        : m.status === "completed"
                          ? "已完成"
                          : m.status === "failed"
                            ? "失败"
                            : m.status === "interrupted"
                              ? "已中断"
                              : "进入对话";
                  return (
                    <Fragment key={m.threadId}>
                      {i ? <Rule /> : null}
                      <View style={{ ...ui.row, gap: 0, paddingRight: 6 }}>
                        <View style={ui.grow}>
                          <Row
                            leading={thread ? <Avatar thread={thread} /> : <Glyph name="person" />}
                            title={m.title}
                            detail={[thread?.modelSelection.model, label]
                              .filter(Boolean)
                              .join(" · ")}
                            onPress={() => jump(m.threadId)}
                            trailing={change && !closed ? <View /> : undefined}
                          />
                        </View>
                        {change && !closed ? (
                          <IconButton
                            label={
                              "将任务 #" + task.number + " 设为「" + m.title + "」的默认追问任务"
                            }
                            tint={c.muted}
                            name="arrow.turn.down.right"
                            disabled={pending}
                            onPress={() =>
                              Alert.alert(
                                "切换对话的默认任务？",
                                "与电脑版一致，后续发给「" +
                                  m.title +
                                  "」的补充将关联到任务 #" +
                                  task.number +
                                  "。直接点击对话名称可保留原设置。",
                                [
                                  { text: "取消", style: "cancel" },
                                  {
                                    text: "切换并进入",
                                    onPress: () =>
                                      submit(
                                        {
                                          action: "set_child_default_card",
                                          childThreadId: m.threadId,
                                          cardId: card,
                                        },
                                        () => jump(m.threadId),
                                      ),
                                  },
                                ],
                              )
                            }
                          />
                        ) : null}
                      </View>
                    </Fragment>
                  );
                })}
              </Group>
            </View>
          ) : null}
          {change && board.pendingClaims?.length ? (
            <View>
              <Section title="待归属的讨论" />
              {board.pendingClaims.map((n) => (
                <Group key={n.nodeId} style={ui.inset}>
                  <Text style={[ui.body, { color: c.text }]} numberOfLines={4}>
                    {n.previewText}
                  </Text>
                  <View style={ui.row}>
                    <Action
                      compact
                      title="认领到此任务"
                      disabled={pending}
                      onPress={() => claim(n, false)}
                    />
                    <Action
                      compact
                      title="仅留在对话"
                      disabled={pending}
                      onPress={() => claim(n, true)}
                    />
                  </View>
                </Group>
              ))}
            </View>
          ) : null}
          <View>
            <Section title="执行过程" />
            {(board.nodes?.length ?? 0) > 2 ? (
              <Filter
                selected={events}
                onSelect={setEvents}
                options={[
                  ["all", "全部动态"],
                  ["updates", "执行与交付"],
                  ["decisions", "决策与答复"],
                ]}
              />
            ) : null}
            <Group style={{ paddingVertical: 6 }}>
              {nodes.length ? (
                nodes.map((n, i) => {
                  const color =
                    n.kind === "question_gate"
                      ? c.amber
                      : n.kind === "boss_delivery" || n.kind === "child_delivery"
                        ? c.green
                        : c.action;
                  const source = n.threadId && chats.byId.get(ThreadId.make(n.threadId));
                  const title =
                    n.title && n.title !== n.previewText && n.title !== taskNodeLabels[n.kind]
                      ? n.title
                      : "";
                  return (
                    <Touch
                      key={n.nodeId}
                      label={taskNodeLabels[n.kind] + "，" + (title || n.previewText.slice(0, 56))}
                      onPress={() => setSelected(n)}
                      style={{ flexDirection: "row", gap: 10, paddingHorizontal: 13 }}
                    >
                      <View style={{ width: 32, alignItems: "center" }}>
                        <View
                          style={{
                            height: 13,
                            width: 2,
                            backgroundColor: i ? c.rim : "transparent",
                          }}
                        />
                        <View
                          style={{
                            ...ui.center,
                            width: 32,
                            height: 32,
                            borderRadius: 16,
                            backgroundColor: c.pale,
                          }}
                        >
                          <Glyph name={timelineIcons[n.kind]} size={17} color={color} />
                        </View>
                        <View
                          style={{
                            flex: 1,
                            width: 2,
                            backgroundColor: i === nodes.length - 1 ? "transparent" : c.rim,
                          }}
                        />
                      </View>
                      <View style={[ui.grow, { paddingVertical: 14, gap: 5 }]}>
                        <View style={ui.row}>
                          <Text style={[ui.name, { fontSize: 15, color }]}>
                            {taskNodeLabels[n.kind]}
                          </Text>
                          <Text style={[ui.meta, ui.grow, { color: c.muted, textAlign: "right" }]}>
                            {displayDate(n.createdAt)}
                          </Text>
                          <Glyph name="chevron.right" size={12} color={c.subtle} />
                        </View>
                        {source && source.id !== root.rootThreadId && source.title !== title ? (
                          <Text style={[ui.caption, { color: c.muted }]} numberOfLines={1}>
                            {source.title}
                          </Text>
                        ) : null}
                        {title ? (
                          <Text
                            style={[ui.name, { color: c.text, fontSize: 15 }]}
                            numberOfLines={2}
                          >
                            {title}
                          </Text>
                        ) : null}
                        {n.previewText ? (
                          <Text numberOfLines={4} style={[ui.body, { color: c.muted }]}>
                            {n.previewText}
                          </Text>
                        ) : null}
                        {n.toolCount ? (
                          <Text style={[ui.caption, { color: c.muted }]}>
                            {n.toolCount} 次工具调用
                          </Text>
                        ) : null}
                        {n.syncState === "pending_sync_to_boss" ? (
                          <Badge text="待同步给主对话" color={c.amber} />
                        ) : null}
                      </View>
                    </Touch>
                  );
                })
              ) : (
                <Notice title={events === "all" ? "这个版本还没有动态" : "本页没有相关动态"} />
              )}
            </Group>
          </View>
          <Pager
            offset={offset}
            next={offset + 30 < (board.nodeTotal ?? 0) ? offset + 30 : null}
            total={board.nodeTotal ?? 0}
            previous={() => {
              setOffset(Math.max(0, offset - 30));
              setEvents("all");
            }}
            more={(value) => {
              setOffset(value);
              setEvents("all");
            }}
          />
        </>
      )}
    </Sheet>
  );
}

function NodeBody({
  root,
  node,
  jump,
  writable,
  back,
}: {
  root: CoreRoot;
  node: CoreTaskTimelineNode;
  jump: (id: ThreadId) => void;
  writable: boolean;
  back: () => void;
}) {
  const c = useCoreTheme();
  const [trace, setTrace] = useState(false);
  const { pending, submit } = useTaskAction(root, back);
  const q = useEnvironmentQuery(
    serverEnvironment.coreTaskNodeDetail({
      environmentId: root.environmentId,
      input: {
        projectId: root.projectId,
        rootThreadId: root.rootThreadId,
        nodeId: node.nodeId,
        includeToolTrace: trace,
      },
    }),
  );
  if (q.isSuccess && !q.data)
    return <Notice title="这条记录已不可用" action="返回任务" onPress={back} />;
  if (!q.data) return <QueryState query={q} />;
  const { body, toolTrace, bodyTruncated, node: current } = q.data;
  const openSource = () => {
    if (!current.threadId) return;
    const threadId = ThreadId.make(current.threadId);
    if (current.messageId)
      requestThreadMessageJump(
        scopedThreadKey(root.environmentId, threadId),
        MessageId.make(current.messageId),
      );
    jump(threadId);
  };
  return (
    <>
      <Group style={ui.inset}>
        <Text style={[ui.name, { color: c.text }]}>{current.title}</Text>
        <Text style={[ui.meta, { color: c.muted }]}>{displayDate(current.createdAt)}</Text>
        {current.quotePreview ? (
          <Text selectable style={[ui.body, { color: c.muted }]}>
            {current.quotePreview}
          </Text>
        ) : null}
        <Text selectable style={[ui.body, { color: c.text }]}>
          {body || current.previewText}
        </Text>
        {bodyTruncated ? <Text style={{ color: c.muted }}>完整内容请查看来源对话。</Text> : null}
      </Group>
      {current.threadId ? (
        <Action
          title={current.messageId ? "定位原消息" : "查看来源对话"}
          icon="bubble.left"
          onPress={openSource}
        />
      ) : null}
      {writable && current.syncState === "pending_sync_to_boss" ? (
        <Action
          title="同步给主对话"
          disabled={pending}
          onPress={() =>
            Alert.alert("同步这条讨论？", "主对话将能读取这条补充。", [
              { text: "取消", style: "cancel" },
              {
                text: "同步",
                onPress: () => submit({ action: "sync_child_to_boss", nodeId: current.nodeId }),
              },
            ])
          }
        />
      ) : null}
      {current.toolCount ? (
        <Action
          title={trace ? "收起工具调用" : "查看工具调用 · " + current.toolCount}
          onPress={() => setTrace(!trace)}
        />
      ) : null}
      {trace
        ? toolTrace.map((t) => (
            <Group style={ui.inset} key={t.id}>
              <Badge text={t.type + " · " + t.status} />
              <Text selectable style={[ui.meta, { color: c.text }]}>
                {t.detail}
              </Text>
            </Group>
          ))
        : null}
    </>
  );
}
