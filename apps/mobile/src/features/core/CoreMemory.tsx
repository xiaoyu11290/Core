import { useNavigation } from "@react-navigation/native";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { CoreMemoryFilter, CoreMemorySummary } from "@t3tools/contracts";
import { AuthFilesystemReadScope } from "@t3tools/contracts";
import { useEnvironmentScope } from "../../state/session";
import { useState } from "react";
import { Text, View } from "react-native";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { basename, fileRoutePathSegments } from "../files/filePath";
import { displayDate, type CoreRoot, type ChatActions } from "./coreWorkspaceModel";
import { useCoreSettingsWriter } from "./coreQueries";
import { useEnvironmentServerConfig } from "../../state/entities";
import { DecisionControls, NewDecision } from "./CoreDecisions";
import {
  Action,
  Badge,
  Filter,
  Glyph,
  Group,
  IconButton,
  Notice,
  Pager,
  QueryState,
  Row,
  Search,
  Sheet,
  Touch,
  ui,
  useCoreTheme,
} from "./CoreUI";

type Props = {
  project: EnvironmentProject;
  active: boolean;
  root: CoreRoot | null;
  actions: ChatActions;
};

const memoryState = {
  decision: "项目决定",
  pending: "待验收",
  needs_work: "待返工",
  accepted: "验收通过",
};
const decisionState = { active: "有效", paused: "已暂停", conflict: "存在冲突", expired: "已过期" };
export function CoreMemory({ close, ...props }: Props & { close: () => void }) {
  return (
    <Sheet title="项目记忆" close={close}>
      <Memory {...props} />
    </Sheet>
  );
}
const reportFilters = [
  ["reports", "全部记录"],
  ["pending", "待验收"],
  ["needs_work", "待返工"],
  ["accepted", "已通过"],
] as const;
function Memory({ project, root, active, actions }: Props) {
  const c = useCoreTheme();
  const controls = useEnvironmentServerConfig(project.environmentId)?.environment.capabilities
    .coreDecisionReview;
  const writer = useCoreSettingsWriter(project.environmentId);
  const [adding, setAdding] = useState(false);
  const [review, setReview] = useState<"all" | "attention" | "paused">("all");
  const [filter, setFilter] = useState<CoreMemoryFilter>("decision");
  const decisions = filter === "decision";
  const [text, setText] = useState("");
  const term = useDebouncedValue(text.trim(), 220);
  const [pages, setPages] = useState([0]);
  const offset = pages.at(-1) ?? 0;
  const [selection, setSelection] = useState<CoreMemorySummary | null>(null);
  const q = useEnvironmentQuery(
    root && active
      ? serverEnvironment.coreMemorySearch({
          environmentId: root.environmentId,
          input: {
            projectId: root.projectId,
            rootThreadId: root.rootThreadId,
            query: term,
            filter,
            offset,
            ...(controls && filter === "decision" && review !== "all"
              ? { decisionFilter: review }
              : {}),
          },
        })
      : null,
  );
  if (!root)
    return (
      <Notice
        title="尚未关联项目记忆"
        detail="可以先打开这个项目的主对话。"
        action="打开主对话"
        onPress={actions.openMain}
      />
    );
  return (
    <>
      <View style={ui.row}>
        <View style={ui.grow}>
          <Filter
            options={[
              ["decision", "项目决定"],
              ["reports", "执行记录"],
            ]}
            selected={decisions ? "decision" : "reports"}
            onSelect={(v) => {
              setFilter(v);
              setReview("all");
              setText("");
              setPages([0]);
              setAdding(false);
              setSelection(null);
            }}
          />
        </View>
        {decisions && controls && writer.writable ? (
          <IconButton
            label="新增项目决定"
            name="plus.circle"
            tint={c.action}
            onPress={() => setAdding(true)}
            disabled={!active}
          />
        ) : null}
        <IconButton
          name="arrow.clockwise"
          label="刷新记忆"
          onPress={q.refresh}
          disabled={!active || q.isPending}
        />
      </View>
      <Text style={[ui.body, { color: c.muted }]}>
        {decisions
          ? "这里保留项目要长期遵守的约定。Core 会根据对话内容挑选相关记忆。"
          : "这里保留执行回报、验收意见和返工记录，供你追溯每次交付。"}
      </Text>
      <Search
        maxLength={500}
        value={text}
        onChange={(v) => {
          setText(v);
          setPages([0]);
        }}
        placeholder={decisions ? "搜索项目决定" : "搜索执行回报与验收意见"}
      />
      {!decisions ? (
        <Filter
          options={reportFilters}
          selected={filter}
          onSelect={(v) => {
            setFilter(v);
            setPages([0]);
          }}
        />
      ) : null}
      {filter === "decision" && controls ? (
        <Filter
          options={[
            ["all", "所有决定"],
            ["attention", "待核对"],
            ["paused", "已暂停"],
          ]}
          selected={review}
          onSelect={(v) => {
            setPages([0]);
            setReview(v);
          }}
        />
      ) : null}
      {adding ? (
        <NewDecision
          root={root}
          writer={writer}
          close={() => {
            setAdding(false);
            q.refresh();
          }}
        />
      ) : null}
      <View key={offset + "-" + filter} style={{ gap: 10 }}>
        {!active ? (
          <Notice title="连接电脑后查看记忆" />
        ) : !q.data ? (
          <QueryState query={q} />
        ) : (
          <>
            {q.data.entries.map((entry) => (
              <Group key={JSON.stringify([entry.source, entry.id])}>
                <Touch
                  label={memoryState[entry.status] + "，" + entry.title}
                  onPress={() => setSelection(entry)}
                  style={ui.inset}
                >
                  <View style={ui.row}>
                    <Badge
                      text={
                        entry.decision
                          ? decisionState[entry.decision.state]
                          : memoryState[entry.status]
                      }
                      color={
                        entry.decision
                          ? entry.decision.state === "paused"
                            ? c.muted
                            : entry.decision.state === "active"
                              ? c.text
                              : c.amber
                          : entry.status === "accepted"
                            ? c.green
                            : c.amber
                      }
                    />
                    <Text style={[ui.meta, ui.grow, { color: c.muted }]}>
                      {displayDate(entry.date)}
                    </Text>
                    <Glyph name="chevron.right" size={13} color={c.subtle} />
                  </View>
                  <Text numberOfLines={3} style={[ui.name, { color: c.text }]}>
                    {entry.title}
                  </Text>
                  {entry.decision?.reviewDue ? <Badge text="需要复核" color={c.amber} /> : null}
                  {entry.fileReview?.changes.length ? (
                    <Badge text="交付文件已变动，需复验" color={c.amber} />
                  ) : null}
                </Touch>
              </Group>
            ))}
            {!q.data.entries.length ? (
              <Notice
                title={
                  term
                    ? "没有匹配的记录"
                    : decisions && review === "all"
                      ? "还没有项目决定"
                      : "暂无这类记录"
                }
                detail={
                  decisions && !term && review === "all"
                    ? "例如「论文统一使用学校模板」。执行回报可在「执行记录」中查看。"
                    : undefined
                }
                icon="brain"
              />
            ) : null}
            <Pager
              offset={offset}
              next={q.data.nextOffset}
              total={q.data.total}
              more={(next) => setPages([...pages, next])}
              previous={() => setPages(pages.slice(0, -1))}
            />
          </>
        )}
      </View>
      {selection && active ? (
        <MemoryDetail
          entry={selection}
          project={project}
          root={root}
          close={() => {
            setSelection(null);
            q.refresh();
          }}
          actions={actions}
        />
      ) : null}
    </>
  );
}
function MemoryDetail({
  entry,
  project,
  root,
  close,
  actions,
}: {
  entry: CoreMemorySummary;
  project: EnvironmentProject;
  root: CoreRoot;
  close: () => void;
  actions: ChatActions;
}) {
  const nav = useNavigation();
  const c = useCoreTheme();
  const q = useEnvironmentQuery(
    serverEnvironment.coreMemoryLookup({
      environmentId: root.environmentId,
      input: {
        projectId: root.projectId,
        rootThreadId: root.rootThreadId,
        id: entry.id,
        source: entry.source,
      },
    }),
  );
  const body = q.data;
  const canBrowse = useEnvironmentScope(root.environmentId, AuthFilesystemReadScope);
  const controls = useEnvironmentServerConfig(root.environmentId)?.environment.capabilities
    .coreDecisionReview;
  const fileStates = { missing: "文件缺失", changed: "内容已改变", unavailable: "无法复核" };
  return (
    <Sheet title={memoryState[entry.status]} close={close}>
      {!body && q.isSuccess ? (
        <Notice title="这条记忆已变更或不可用" action="返回记忆库" onPress={close} />
      ) : !body ? (
        <QueryState query={q} />
      ) : (
        <>
          <Group style={ui.inset}>
            <Text style={[ui.name, { color: c.text }]}>{entry.title}</Text>
            <Text style={[ui.meta, { color: c.muted }]}>{displayDate(entry.date)}</Text>
            <Text style={[ui.body, { color: c.text }]} selectable>
              {body.text}
            </Text>
          </Group>
          {body.reviewNote ? (
            <Group style={ui.inset}>
              <Badge text="验收意见" />
              <Text selectable style={[ui.body, { color: c.text }]}>
                {body.reviewNote}
              </Text>
            </Group>
          ) : null}
          {body.decision?.conflicts?.map((d) => (
            <Group key={d.id} style={ui.inset}>
              <Badge text={"冲突记录 · " + displayDate(d.date)} color={c.amber} />
              <Text selectable style={[ui.body, { color: c.text }]}>
                {d.text}
              </Text>
            </Group>
          ))}
          {controls && body.decision ? (
            <DecisionControls body={body} id={entry.id} root={root} close={close} />
          ) : null}
          {body.fileReview?.changes.map((f) => (
            <Text key={f.path} style={[ui.meta, { color: c.amber }]}>
              {fileStates[f.state]} · {f.path}
            </Text>
          ))}
          {body.files.map((path) => (
            <Group key={path}>
              <Row
                icon="doc"
                title={basename(path)}
                detail={path}
                disabled={!canBrowse}
                onPress={() => {
                  close();
                  nav.navigate("ThreadFile", {
                    environmentId: root.environmentId,
                    threadId: body.sourceAvailable ? entry.source : root.rootThreadId,
                    cwd: body.worktreePath ?? project.workspaceRoot,
                    projectName: project.title,
                    path: fileRoutePathSegments(path),
                  });
                }}
              />
            </Group>
          ))}
          {body.sourceAvailable ? (
            <Action
              title="定位来源对话"
              icon="bubble.left"
              onPress={() => {
                close();
                actions.openThread(entry.source);
              }}
            />
          ) : null}
          <Action
            primary
            title="回到主对话"
            onPress={() => {
              close();
              actions.openMain();
            }}
          />
        </>
      )}
    </Sheet>
  );
}
