import { useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { CoreMemoryBody, ProjectCoordinator } from "@t3tools/contracts";
import { uuidv4 } from "../../lib/uuid";
import { useCoreSettingsWriter } from "./coreQueries";
import type { CoreRoot } from "./coreWorkspaceModel";
import { Action, Badge, Group, Row, Sheet, ui, useCoreTheme } from "./CoreUI";

type Props = { root: CoreRoot; close: () => void };
type Writer = ReturnType<typeof useCoreSettingsWriter>;

export function NewDecision({ root, writer, close }: { writer: Writer } & Props) {
  const c = useCoreTheme();
  const [text, setText] = useState("");
  const [key] = useState(
    () => new Date(toServerClock(root.environmentId, Date.now())).toISOString() + "-" + uuidv4(),
  );
  function cancel() {
    if (writer.pending) return;
    if (!text.trim()) {
      close();
      return;
    }
    Alert.alert("放弃这条决定？", "尚未保存到电脑。", [
      { text: "继续编辑", style: "cancel" },
      { text: "放弃", style: "destructive", onPress: close },
    ]);
  }
  const submit = () => {
    if (writer.pending || !text.trim()) return;
    writer.save(
      {
        projectCoordinators: {
          [root.projectId]: {
            decisions: {
              [key]: { text: text.trim(), sourceThreadId: root.rootThreadId, manual: true },
            },
          },
        },
      },
      close,
    );
  };
  return (
    <Sheet
      title="新增项目决定"
      close={cancel}
      preventDismiss={!!text.trim() || writer.pending}
      save={{
        label: "保存项目决定",
        disabled: !writer.writable || writer.pending || !text.trim(),
        submit,
      }}
    >
      <Text style={[ui.body, { color: c.muted }]}>
        保存到当前项目的记忆库。启用自动引用时，主对话和执行者可以在后续工作中引用这条决定。
      </Text>
      <Group style={ui.inset}>
        <TextInput
          accessibilityLabel="项目决定内容"
          value={text}
          maxLength={800}
          multiline
          editable={writer.writable && !writer.pending}
          textAlignVertical="top"
          onChangeText={setText}
          placeholder="记录已经确定的约定或要求"
          placeholderTextColor={c.subtle}
          style={[ui.body, { minHeight: 135, color: c.text }]}
        />
        <Text style={[ui.meta, { color: c.muted, textAlign: "right" }]}>{text.length} / 800</Text>
      </Group>
    </Sheet>
  );
}

const stateNames = { active: "有效", paused: "已暂停", expired: "已过期", conflict: "可能冲突" };
const dayLabel = (millis: number) => {
  const d = new Date(millis);
  return d.getFullYear() + " 年 " + (d.getMonth() + 1) + " 月 " + d.getDate() + " 日";
};
export function DecisionControls({
  body,
  id,
  root,
  close,
}: Props & { body: CoreMemoryBody; id: string }) {
  const writer = useCoreSettingsWriter(root.environmentId);
  const c = useCoreTheme();
  const d = body.decision;
  const [day, setDay] = useState<Date | null>(null);
  if (!d) return null;
  const paused = d.state === "paused";
  const stamp = () => toServerClock(root.environmentId, Date.now());
  const apply = (patch: ProjectCoordinator) =>
    writer.save({ projectCoordinators: { [root.projectId]: patch } }, close);
  const review = (v: NonNullable<ProjectCoordinator["decisionReviews"]>[string]) =>
    apply({ decisionReviews: { [id]: v } });
  function setExpiry() {
    if (!day) return;
    const end = new Date(day);
    end.setHours(0, 0, 0, 0);
    end.setDate(end.getDate() + 1);
    review({ expiresAt: end.getTime(), reviewedAt: stamp() });
  }
  const oldKey = body.decisionKey;
  return (
    <Group style={ui.inset}>
      <Badge
        text={stateNames[d.state] + (d.reviewDue ? " · 需要复核" : "")}
        color={d.state === "active" && !d.reviewDue ? c.green : c.amber}
      />
      <Text style={[ui.meta, { color: c.muted }]}>
        {d.expiresAt ? "有效至 " + dayLabel(d.expiresAt - 1) : "未设置有效期"}
        {d.reviewedAt ? " · 上次核对 " + dayLabel(d.reviewedAt) : ""}
      </Text>
      {d.state === "conflict" ? (
        <Text style={[ui.body, { color: c.amber }]}>
          这些决定可能冲突。请先核对原文，再选择是否并存。
        </Text>
      ) : null}
      {writer.writable ? (
        <>
          {d.conflicts?.length && d.conflictRevision ? (
            <View style={ui.stack}>
              <Action
                compact
                title="确认可并存"
                disabled={writer.pending}
                onPress={() => {
                  const revision = d.conflictRevision;
                  if (!d.conflicts || !revision) return;
                  const now = stamp();
                  apply({
                    decisionReviews: Object.fromEntries(
                      [id, ...d.conflicts.map((peer) => peer.id)].map((key) => [
                        key,
                        { coexist: revision, reviewedAt: now },
                      ]),
                    ),
                  });
                }}
              />
              <Action
                compact
                title="只用当前决定"
                disabled={writer.pending}
                onPress={() =>
                  Alert.alert("暂停其他冲突决定？", "保留原文，之后可以单独恢复。", [
                    { text: "取消", style: "cancel" },
                    {
                      text: "只用当前决定",
                      onPress: () =>
                        apply({
                          decisionReviews: {
                            ...Object.fromEntries(
                              (d.conflicts ?? []).map((peer) => [
                                peer.id,
                                { paused: true, coexist: null },
                              ]),
                            ),
                            [id]: { coexist: null, reviewedAt: stamp() },
                          },
                        }),
                    },
                  ])
                }
              />
            </View>
          ) : null}
          {d.reviewDue ? (
            <Action
              compact
              title="确认仍然适用"
              disabled={writer.pending}
              onPress={() => review({ reviewedAt: stamp() })}
            />
          ) : null}
          <View style={ui.row}>
            <View style={ui.grow}>
              <Action
                compact
                title={paused ? "恢复引用" : "暂停引用"}
                disabled={writer.pending}
                onPress={() => review({ paused: !paused, coexist: null })}
              />
            </View>
            <View style={ui.grow}>
              <Action
                compact
                title="设置有效期"
                disabled={writer.pending}
                onPress={() =>
                  setDay(day ? null : new Date(d.expiresAt ? d.expiresAt - 1 : stamp()))
                }
              />
            </View>
          </View>
          {day ? (
            <>
              <DateTimePicker
                locale="zh-CN"
                value={day}
                mode="date"
                display="spinner"
                onValueChange={(_, date) => setDay(date)}
              />
              <Action
                compact
                title={"有效至 " + dayLabel(day.getTime())}
                disabled={writer.pending}
                onPress={setExpiry}
              />
            </>
          ) : null}
          {d.expiresAt ? (
            <Action
              compact
              title="改为长期有效"
              disabled={writer.pending}
              onPress={() => review({ expiresAt: null, reviewedAt: stamp() })}
            />
          ) : null}
          {oldKey && body.sourceKind === "manual" ? (
            <Row
              title="移除手动决定"
              icon="trash"
              disabled={writer.pending}
              titleStyle={{ color: c.hot }}
              onPress={() =>
                Alert.alert(
                  "从项目记忆中移除？",
                  "电脑和手机将同时移除这条手动决定。如需保留原文，可选择暂停引用。",
                  [
                    { text: "取消", style: "cancel" },
                    {
                      text: "移除",
                      style: "destructive",
                      onPress: () =>
                        apply({ decisions: { [oldKey]: null }, decisionReviews: { [id]: null } }),
                    },
                  ],
                )
              }
            />
          ) : null}
        </>
      ) : null}
    </Group>
  );
}
