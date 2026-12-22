import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { CoreProposal, EnvironmentId, ModelSelection, ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { Alert, Keyboard, Text, View } from "react-native";
import { useAppActive } from "../../lib/appState";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import {
  Action,
  Badge,
  Glyph,
  Group,
  Notice,
  Row,
  Rule,
  Search,
  Sheet,
  Touch,
  ui,
  useCoreTheme,
} from "./CoreUI";
import {
  dispatchDecision,
  proposalChoiceLabels,
  proposalGroups,
  sameChoice,
} from "./coreDispatchModel";
import { actionFailed, useSingleAction } from "./coreQueries";

type Channel = { environmentId: EnvironmentId; threadId: ThreadId };

export function CoreDispatch(props: Channel) {
  const focused = useIsFocused();
  const active = useAppActive();
  const allowed = useAtomValue(serverEnvironment.coreDecision.permissionAtom(props.environmentId));
  return focused && active && allowed ? <LiveAssignments {...props} /> : null;
}
function LiveAssignments({ environmentId, threadId }: Channel) {
  const proposals = useAtomValue(
    serverEnvironment.coreProposals({ environmentId, input: { threadId } }),
  );
  if (proposals._tag !== "Success" || !proposals.value?.length) return null;
  const groups = proposalGroups(threadId, proposals.value);
  if (!groups.length) return null;
  return (
    <AssignmentList
      key={JSON.stringify([environmentId, threadId])}
      environmentId={environmentId}
      groups={groups}
    />
  );
}
function AssignmentList({
  environmentId,
  groups,
}: {
  environmentId: EnvironmentId;
  groups: CoreProposal[][];
}) {
  const c = useCoreTheme();
  const [visible, setVisible] = useState(false);
  const count = groups.reduce((n, g) => n + g.length, 0);
  const first = groups[0]![0]!;
  const title = count > 1 ? count + " 项分工待确认" : "派单待确认";
  const deadlines = groups.flat().flatMap((v) => (v.deadline === null ? [] : [v.deadline]));
  return (
    <>
      <Group style={{ backgroundColor: c.hero, borderColor: c.rim, marginVertical: 5 }}>
        <Touch
          label={title + "，" + first.title}
          onPress={() => {
            Keyboard.dismiss();
            setVisible(true);
          }}
          style={{ ...ui.row, paddingHorizontal: 15, paddingVertical: 10 }}
        >
          <Glyph name="person.2.fill" color={c.action} />
          <View style={ui.grow}>
            <Text style={[ui.body, { color: c.text, fontWeight: "600" }]} numberOfLines={1}>
              {title}
            </Text>
            <Text style={[ui.meta, { color: c.muted }]} numberOfLines={1}>
              {first.title}
            </Text>
          </View>
          <Countdown
            environmentId={environmentId}
            deadline={deadlines.length ? Math.min(...deadlines) : null}
            short
          />
          <Glyph name="chevron.right" size={12} color={c.action} />
        </Touch>
      </Group>
      {visible ? (
        <Sheet title="确认分工" close={() => setVisible(false)}>
          {groups.map((group) => (
            <ProposalGroup key={group[0]!.id} items={group} environmentId={environmentId} />
          ))}
        </Sheet>
      ) : null}
    </>
  );
}
type CountdownProps = { environmentId: EnvironmentId; deadline: number | null; short?: boolean };
function Countdown({ environmentId, deadline, short }: CountdownProps) {
  const c = useCoreTheme();
  const tick = useVisibleSecondClock(deadline !== null);
  const remaining =
    deadline !== null
      ? Math.max(0, Math.ceil((deadline - toServerClock(environmentId, tick)) / 1000))
      : null;
  const label =
    remaining === null
      ? short
        ? "查看"
        : "待确认"
      : remaining === 0
        ? "正在同步"
        : remaining + " 秒后" + (short ? "自动派发" : "按原推荐自动派发");
  return (
    <Text style={[ui.meta, { fontWeight: "600", color: remaining === null ? c.action : c.amber }]}>
      {label}
    </Text>
  );
}
function ProposalGroup({
  items,
  environmentId,
}: {
  items: CoreProposal[];
  environmentId: EnvironmentId;
}) {
  const c = useCoreTheme();
  const first = items[0]!;
  const providers = useEnvironmentServerConfig(environmentId)?.providers ?? [];
  const [picks, setPicks] = useState<ReadonlyMap<string, ModelSelection>>(new Map());
  const [editing, setEditing] = useState<string | null>(null);
  const current = items.find((v) => v.id === editing);
  const { pending, run } = useSingleAction();
  const decide = useAtomCommand(serverEnvironment.coreDecision, { reportFailure: false });
  const batch = !!first.batchId;
  function send(cancel: boolean) {
    const input = dispatchDecision(items, picks, cancel, toServerClock(environmentId, Date.now()));
    if (!input) {
      Alert.alert("分工已变化或已超时", "请以电脑端最新状态为准。");
      return;
    }
    void run(async () => {
      const result = await decide({ environmentId, input });
      if (result._tag === "Failure")
        actionFailed(cancel ? "未能取消分工" : "派单没有完成", result.cause);
    });
  }
  return (
    <Group style={ui.inset}>
      <View style={ui.row}>
        <View style={ui.grow}>
          <Badge text={first.dispatcherRole === "manager" ? "负责人派单" : "主对话派单"} />
        </View>
        <Countdown environmentId={environmentId} deadline={first.deadline} />
      </View>
      {first.dispatcherTitle ? (
        <Text style={[ui.meta, { color: c.muted }]}>{first.dispatcherTitle}</Text>
      ) : null}
      {items.map((item, i) => {
        const pick = picks.get(item.id);
        const label = proposalChoiceLabels(item, providers)(pick ?? item.recommendation);
        return (
          <View key={item.id} style={{ gap: 6 }}>
            {i ? <Rule /> : null}
            <Text style={[ui.name, { color: c.text }]}>
              {batch ? i + 1 + ". " : ""}
              {item.title}
            </Text>
            {item.brief ? (
              <Text style={[ui.body, { color: c.muted }]} selectable>
                {item.brief}
              </Text>
            ) : null}
            <Row
              title={label.model}
              detail={(pick ? "已改选" : "推荐") + " · " + label.detail}
              icon="cpu"
              onPress={() => {
                if (!pending) setEditing(item.id);
              }}
            />
          </View>
        );
      })}
      {picks.size && first.deadline !== null ? (
        <Text style={[ui.meta, { color: c.amber }]}>
          改选后请在倒计时结束前确认，否则仍按原推荐派发。
        </Text>
      ) : null}
      <View style={ui.row}>
        <View style={ui.grow}>
          <Action
            compact
            disabled={pending}
            title={batch ? "取消整组" : "取消派单"}
            destructive
            onPress={() => send(true)}
          />
        </View>
        <View style={ui.grow}>
          <Action
            compact
            disabled={pending}
            title={batch ? "确认整组" : "确认派单"}
            primary
            onPress={() => send(false)}
          />
        </View>
      </View>
      {current ? (
        <ModelChoices
          item={current}
          selected={picks.get(current.id) ?? current.recommendation}
          environmentId={environmentId}
          close={() => setEditing(null)}
          choose={(choice) => {
            const next = new Map(picks);
            if (sameChoice(choice, current.recommendation)) next.delete(current.id);
            else next.set(current.id, choice);
            setPicks(next);
            setEditing(null);
          }}
        />
      ) : null}
    </Group>
  );
}

function ModelChoices({
  item,
  selected,
  environmentId,
  choose,
  close,
}: {
  item: CoreProposal;
  selected: ModelSelection;
  environmentId: EnvironmentId;
  choose: (selection: ModelSelection) => void;
  close: () => void;
}) {
  const c = useCoreTheme();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(20);
  const label = proposalChoiceLabels(
    item,
    useEnvironmentServerConfig(environmentId)?.providers ?? [],
  );
  const term = query.trim().toLowerCase();
  const choices = item.choices
    .map((choice) => ({ choice, ...label(choice) }))
    .filter((row) =>
      [row.model, row.detail, row.choice.model].join(" ").toLowerCase().includes(term),
    );
  return (
    <Sheet title="选择模型与思考强度" close={close}>
      <Countdown environmentId={environmentId} deadline={item.deadline} />
      <Search
        value={query}
        onChange={(value) => {
          setLimit(20);
          setQuery(value);
        }}
        placeholder="搜索这次可用的模型或账号"
      />
      <Group>
        {choices.slice(0, limit).map(({ choice, model, detail }, i) => {
          const active = sameChoice(selected, choice);
          return (
            <View key={JSON.stringify([choice.instanceId, choice.model, choice.options])}>
              {i ? <Rule /> : null}
              <Row
                title={model}
                detail={(sameChoice(choice, item.recommendation) ? "原推荐 · " : "") + detail}
                trailing={
                  <Glyph
                    name={active ? "checkmark.circle.fill" : "circle"}
                    size={20}
                    color={active ? c.action : c.subtle}
                  />
                }
                onPress={() => choose(choice)}
              />
            </View>
          );
        })}
        {choices.length === 0 ? <Notice title="没有匹配的可选模型" /> : null}
      </Group>
      {choices.length > limit ? (
        <Action compact title="显示更多模型" onPress={() => setLimit(limit + 20)} />
      ) : null}
    </Sheet>
  );
}
