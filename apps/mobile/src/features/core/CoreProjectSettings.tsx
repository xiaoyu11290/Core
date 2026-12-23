import {
  CORE_CONFIRMATION_SECONDS,
  coreConfirmationDelay,
  projectConfirmationOverride,
  projectConfirmationPatch,
  type ProjectCoordinator,
  type ServerConfig,
} from "@t3tools/contracts";
import { coreReasoningDescriptor } from "@t3tools/shared/coreModelGuidance";
import { Fragment, useMemo, useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";
import { modelNoteExamples } from "@t3tools/client-runtime/coreModelNoteExamples";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { Menu } from "../../components/ui/Menu";
import { buildModelOptions, type ModelOption } from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useCoreSettingsWriter } from "./coreQueries";
import { modelNotes, modelNotePatch, type NoteScope } from "./coreProjectPreferences";
import {
  Action,
  Badge,
  Filter,
  Group,
  Notice,
  Row,
  Rule,
  Search,
  Section,
  Sheet,
  ui,
  useCoreTheme,
} from "./CoreUI";

type EditorProps = {
  project: EnvironmentProject;
  config: ServerConfig;
  writer: ReturnType<typeof useCoreSettingsWriter>;
};
type SectionKey = "rules" | "models";
const details = { simple: "单人优先", normal: "按需并行", detailed: "分阶段" };
const policy = { inherit: "沿用主模型", mixed: "按任务选模型" };
const explanations = {
  simple: "尽量由一个子对话完成并自查，每轮最多两个。",
  normal: "小任务交给一个子对话。互不依赖的工作可以并行，每轮最多四个。",
  detailed: "复杂任务分阶段验收。有风险时再安排独立复核。",
};

export function CoreProjectSettings({
  project,
  close,
  initialSection = "rules",
}: {
  project: EnvironmentProject;
  initialSection?: SectionKey;
  close: () => void;
}) {
  const c = useCoreTheme();
  const config = useEnvironmentServerConfig(project.environmentId);
  const writer = useCoreSettingsWriter(project.environmentId);
  const [section, setSection] = useState<SectionKey>(initialSection);
  return (
    <Sheet title="Core 项目设置" close={close}>
      <Text style={[ui.name, { color: c.text }]}>{project.title}</Text>
      {!writer.writable ? (
        <Text style={[ui.meta, { color: c.amber }]}>
          当前只读。要修改分工设置，请在电脑上授予「更改环境设置」权限。
        </Text>
      ) : null}
      <Filter<SectionKey>
        options={[
          ["rules", "任务分配"],
          ["models", "模型分工"],
        ]}
        selected={section}
        onSelect={setSection}
      />
      {!config ? (
        <Notice title="连接电脑后读取设置" />
      ) : section === "rules" ? (
        <Rules project={project} config={config} writer={writer} />
      ) : (
        <Models project={project} config={config} writer={writer} />
      )}
    </Sheet>
  );
}

function Rules({ project, config, writer }: EditorProps) {
  const c = useCoreTheme();
  const { settings } = config;
  const own = settings.projectCoordinators[project.id];
  const detail = settings.coreDispatchDetail ?? "normal";
  const worker = settings.coreDefaultWorkerPolicy ?? "mixed";
  const seconds = coreConfirmationDelay(settings);
  const label = (s: number) => (s === 0 ? "立即开始" : s + " 秒");
  const disabled = writer.pending || !writer.writable;
  function set(patch: ProjectCoordinator) {
    writer.save({ projectCoordinators: { [project.id]: patch } });
  }
  return (
    <>
      <Group style={ui.inset}>
        <Text style={[ui.name, { color: c.text }]}>任务拆分</Text>
        <Filter
          options={[
            ["default", "默认 · " + details[detail]],
            ["simple", details.simple],
            ["normal", details.normal],
            ["detailed", details.detailed],
          ]}
          selected={own?.dispatchDetail ?? "default"}
          disabled={disabled}
          onSelect={(d) => set({ dispatchDetail: d === "default" ? null : d })}
        />
        <Text style={[ui.meta, { color: c.muted }]}>
          {explanations[own?.dispatchDetail ?? detail]}
        </Text>
      </Group>
      <Group style={ui.inset}>
        <Text style={[ui.name, { color: c.text }]}>执行者模型</Text>
        <Filter
          options={[
            ["default", "默认"],
            ["mixed", policy.mixed],
            ["inherit", policy.inherit],
          ]}
          selected={own?.workerPolicy ?? "default"}
          disabled={disabled}
          onSelect={(d) => set({ workerPolicy: d === "default" ? null : d })}
        />
        <Text style={[ui.meta, { color: c.muted }]}>
          {(own?.workerPolicy ?? worker) === "inherit"
            ? "优先使用主对话的模型。"
            : "结合工作内容、模型备注和可用额度分工。"}
          {" 电脑默认选择「" + policy[worker] + "」。"}
        </Text>
      </Group>
      <Group style={ui.inset}>
        <Text style={[ui.name, { color: c.text }]}>模型确认时间</Text>
        <Filter
          options={[
            ["default", "默认 · " + label(seconds)],
            ...(config.environment.capabilities.coreImmediateDispatch
              ? [["0", label(0)] as const]
              : []),
            ...CORE_CONFIRMATION_SECONDS.map((s) => [String(s), label(s)] as const),
          ]}
          selected={String(projectConfirmationOverride(own) ?? "default")}
          disabled={disabled}
          onSelect={(value) => set(projectConfirmationPatch(value, own))}
        />
        <Text style={[ui.meta, { color: c.muted }]}>
          {coreConfirmationDelay(settings, own) === 0
            ? "直接用推荐模型开始，操作权限保持不变。"
            : "倒计时内可以换模型、取消或立即开始。"}
        </Text>
      </Group>
      {config.environment.capabilities.coreProjectMemoryControls ? (
        <Group style={ui.inset}>
          <Text style={[ui.name, { color: c.text }]}>自动引用项目记忆</Text>
          <Filter
            options={[
              ["on", "启用"],
              ["off", "暂停"],
            ]}
            selected={own?.memoryAutoRecall === false ? "off" : "on"}
            disabled={disabled}
            onSelect={(v) => set({ memoryAutoRecall: v === "on" })}
          />
          <Text style={[ui.meta, { color: c.muted }]}>
            让主对话与执行者在后续工作中引用项目记忆。
          </Text>
        </Group>
      ) : null}
      <Text style={[ui.meta, { color: c.muted }]}>
        选择后立即同步到电脑，只影响当前项目。选择「默认」可恢复跟随电脑设置。
      </Text>
    </>
  );
}

function Models(props: EditorProps) {
  const { project, config } = props;
  const c = useCoreTheme();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "notes">("all");
  const [limit, setLimit] = useState(12);
  const [editing, setEditing] = useState<{ key: string; scope: NoteScope } | null>(null);
  const entries = useMemo(() => {
    const models = buildModelOptions(config, null, undefined, project.id);
    const keys = new Map<string, Set<string>>();
    return models
      .map((m) => {
        const notes = modelNotes(config.settings, project.id, m);
        const label = m.providerBadge?.displayName || m.providerLabel;
        const ids = keys.get(label) ?? new Set<string>();
        ids.add(m.selection.instanceId);
        keys.set(label, ids);
        return { m, notes, label, ids };
      })
      .map(({ m, notes, label, ids }) => ({
        model: m,
        notes,
        account:
          ids.size > 1
            ? label + " " + (1 + Array.from(ids).indexOf(m.selection.instanceId))
            : label,
      }));
  }, [config, project.id]);
  const term = query.trim().toLowerCase();
  const results = entries.filter(({ model, account, notes }) => {
    if (
      filter === "notes" &&
      !notes.project.note &&
      !notes.environment.note &&
      !notes.project.effort &&
      !notes.environment.effort
    )
      return false;
    return [model.label, model.selection.model, account, notes.project.note, notes.environment.note]
      .join(" ")
      .toLowerCase()
      .includes(term);
  });
  const entry = entries.find((e) => e.model.key === editing?.key);
  return (
    <>
      <Search
        value={query}
        placeholder="搜索模型、账号或备注"
        onChange={(v) => {
          setQuery(v);
          setLimit(12);
        }}
      />
      <Filter
        options={[
          ["all", "可用模型 · " + entries.length],
          ["notes", "已设置"],
        ]}
        selected={filter}
        onSelect={(v) => {
          setFilter(v);
          setLimit(12);
        }}
      />
      <Text style={[ui.meta, { color: c.muted }]}>
        项目备注优先。留空时使用这台电脑上的「我的备注」。
      </Text>
      <Group>
        {results.slice(0, limit).map(({ model: m, notes, account }, index) => (
          <Fragment key={m.key}>
            {index ? <Rule /> : null}
            <Row
              title={m.label || m.selection.model}
              detail={
                account + " · " + (notes.project.note || notes.environment.note || "未填写备注")
              }
              icon="cpu"
              onPress={() => setEditing({ key: m.key, scope: "project" })}
            />
          </Fragment>
        ))}
        {results.length === 0 ? (
          <Notice title={term ? "未找到匹配模型" : "暂无符合条件的模型"} />
        ) : null}
      </Group>
      {results.length > limit ? (
        <Action
          title={"显示更多 · 还有 " + (results.length - limit) + " 个"}
          onPress={() => setLimit(limit + 12)}
        />
      ) : null}
      {editing && entry ? (
        <ModelEditor
          key={editing.key + ":" + editing.scope}
          {...props}
          model={entry.model}
          scope={editing.scope}
          account={entry.account}
          close={() => setEditing(null)}
          switchTo={(scope) => setEditing({ ...editing, scope })}
        />
      ) : null}
    </>
  );
}

function ModelEditor({
  model,
  project,
  config,
  writer,
  account,
  scope,
  close,
  switchTo,
}: EditorProps & {
  model: ModelOption;
  scope: NoteScope;
  account: string;
  close: () => void;
  switchTo: (scope: NoteScope) => void;
}) {
  const c = useCoreTheme();
  const saved = modelNotes(config.settings, project.id, model);
  const [base] = useState(() => saved[scope]);
  const [draft, setDraft] = useState(base);
  const examples = modelNoteExamples("zh-CN", base.note, draft.note);
  const here = scope === "project";
  const dirty = modelNotePatch(project.id, model.selection, scope, base, draft);
  const conflict = base.note !== saved[scope].note || base.effort !== saved[scope].effort;
  const desc = coreReasoningDescriptor(model);
  const levels = desc?.type === "select" ? desc.options : [];
  const inherited = (here && saved.environment.effort) || saved.automatic;
  const effort = levels.find((l) => l.id === inherited)?.label;
  const enabled = writer.writable && !writer.pending;
  function leave(then: () => void) {
    if (writer.pending) return;
    if (!dirty) {
      then();
      return;
    }
    Alert.alert("放弃未保存的修改？", "电脑上原有的备注会保留。", [
      { text: "继续编辑", style: "cancel" },
      { text: "放弃修改", style: "destructive", onPress: then },
    ]);
  }
  function save() {
    if (!dirty || conflict || !enabled) return;
    const apply = () => writer.save(dirty, close);
    if (here) {
      apply();
      return;
    }
    Alert.alert("保存到这台电脑？", "所有使用该账号和模型、且未单独设置的项目都会沿用这份偏好。", [
      { text: "取消", style: "cancel" },
      { text: "保存", onPress: apply },
    ]);
  }
  return (
    <Sheet
      title={account}
      preventDismiss={!!dirty || writer.pending}
      close={() => leave(close)}
      save={
        writer.writable
          ? {
              label: here ? "保存到当前项目" : "保存到这台电脑",
              disabled: !dirty || conflict || !enabled,
              submit: save,
            }
          : undefined
      }
    >
      <Text style={[ui.name, { color: c.text }]}>{model.label}</Text>
      <Filter
        options={[
          ["project", "项目备注"],
          ["environment", "我的备注"],
        ]}
        selected={scope}
        disabled={writer.pending}
        onSelect={(v) => {
          if (v !== scope) leave(() => switchTo(v));
        }}
      />
      <Text style={[ui.meta, { color: c.muted }]}>
        {here ? "只用于「" + project.title + "」。" : "用于这台电脑上没有单独设置的项目。"}
      </Text>
      {here && saved.environment.note ? (
        <Group style={ui.inset}>
          <Badge text="我的备注" />
          <Text style={[ui.body, { color: c.text }]} selectable>
            {saved.environment.note}
          </Text>
        </Group>
      ) : null}
      <Group style={ui.inset}>
        <TextInput
          accessibilityLabel={here ? "当前模型的项目备注" : "当前模型的我的备注"}
          value={draft.note}
          maxLength={240}
          multiline
          editable={enabled}
          textAlignVertical="top"
          onChangeText={(note) => setDraft({ ...draft, note })}
          placeholder="这个模型适合处理哪些工作？"
          placeholderTextColor={c.subtle}
          style={[ui.body, { minHeight: 100, color: c.text }]}
        />
        <View style={ui.row}>
          {enabled && !conflict && examples.length > 0 && (
            <Menu
              accessibilityLabel="分工示例"
              accessibilityRole="button"
              actions={examples.map(({ id, label }) => ({ id, title: label }))}
              onPressAction={({ nativeEvent }) => {
                const example = examples.find(({ id }) => id === nativeEvent.event);
                if (example) setDraft({ ...draft, note: example.note });
              }}
            >
              <View style={[ui.center, { minHeight: 44 }]}>
                <Text style={[ui.meta, { color: c.action }]}>分工示例</Text>
              </View>
            </Menu>
          )}
          <Text style={[ui.grow, ui.meta, { color: c.muted, textAlign: "right" }]}>
            {draft.note.length} / 240
          </Text>
        </View>
      </Group>
      {levels.length ? (
        <View>
          <Section title="建议思考强度" />
          <Filter
            options={[
              ["", (here ? "跟随电脑" : "自动") + (effort ? " · " + effort : "")],
              ...levels.map((level) => [level.id, level.label] as const),
            ]}
            selected={draft.effort}
            disabled={!enabled}
            onSelect={(effort) => setDraft({ ...draft, effort })}
          />
        </View>
      ) : null}
      {conflict ? (
        <Notice
          title="电脑已更新这个模型的设置"
          detail="为避免覆盖新内容，请保留需要的文字，关闭后重新打开。"
        />
      ) : null}
    </Sheet>
  );
}
