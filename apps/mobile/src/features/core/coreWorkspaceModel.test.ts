import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  coreProjectMainThreadId,
  type CoreTaskBoard,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { makeThreadShellFixture } from "../../test-fixtures";
import {
  directoryConversations,
  landingConversation,
  shouldSwitchConversationPage,
  taskGroup,
  projectConversations,
  projectDirectory,
  projectKey,
  taskConversationLink,
  taskForConversation,
  matchingTasks,
  panelTask,
  currentTaskLink,
  taskRows,
  usageSeries,
} from "./coreWorkspaceModel";

const project = { environmentId: EnvironmentId.make("laptop"), id: ProjectId.make("repo") };
const root = coreProjectMainThreadId(project.id);
it("keeps a project separate from the computer total and fills inactive days before slicing a usage period", () => {
  const range = { sinceDay: "2026-12-22", untilDay: "2027-01-01", timeZone: "Asia/Shanghai" };
  const daily = [
    { day: "2026-12-25", totalTokens: 15000 },
    { day: "2026-12-29", totalTokens: 21 },
    { day: "2027-01-01", totalTokens: 37 },
  ];
  const summary = { ...range, projectId: project.id };
  expect(usageSeries(summary, range, project.id, daily, 7)).toMatchObject({
    values: [0, 0, 0, 21, 0, 0, 37],
    total: 58,
    first: "2026-12-26",
  });
  expect(usageSeries(summary, range, undefined, daily, 30)).toBeNull();
  expect(usageSeries(summary, range, "other", daily, 30)).toBeNull();
  const computer = { ...range, attributedProjectsOnly: true };
  expect(usageSeries(computer, range, undefined, daily, 30)?.total).toBe(15058);
  expect(usageSeries(computer, range, project.id, daily, 7)).toBeNull();
  expect(usageSeries({ ...computer, timeZone: "UTC" }, range, undefined, daily, 7)).toBeNull();
  expect(usageSeries(range, range, undefined, daily, 30)).toBeNull();
});
const make = (id: string) =>
  makeThreadShellFixture({
    environmentId: project.environmentId,
    projectId: project.id,
    id: ThreadId.make(id),
    title: "同名项目",
  });
it("keeps the desktop binding, workers and regular conversations separate even on identical checkouts", () => {
  const worker = make("worker");
  const chat = make("chat");
  const other = EnvironmentId.make("remote");
  const state = projectConversations(
    project,
    [
      make(root),
      chat,
      {
        ...worker,
        lineage: { rootThreadId: root, parentThreadId: root, relationshipToParent: "subagent" },
      },
      {
        ...make("executor"),
        lineage: {
          rootThreadId: root,
          parentThreadId: worker.id,
          relationshipToParent: "subagent",
          coreTaskRole: "worker",
        },
      },
      {
        ...make("orphan"),
        lineage: {
          rootThreadId: chat.id,
          parentThreadId: chat.id,
          relationshipToParent: "subagent",
        },
      },
      { ...make("hidden"), archivedAt: "2026-10-01" },
      { ...make("removed"), deletedAt: "2026-10-02" },
      { ...make(root), environmentId: other, title: "other" },
      { ...make("other"), projectId: ProjectId.make("other") },
    ],
    undefined,
  );
  expect(landingConversation(state, chat.id)).toBe(chat.id);
  expect(landingConversation(state, worker.id)).toBe(root);
  expect(landingConversation(state, "removed")).toBe(root);
  expect(landingConversation(projectConversations(project, [chat], root))).toBe(root);
  expect(landingConversation(projectConversations(project, [chat], null))).toBe(chat.id);
  expect(landingConversation(projectConversations(project, [], null))).toBeUndefined();
  expect(state.main?.title).toBe("同名项目");
  expect(state.workers.map((t) => t.id).sort()).toEqual(["executor", "worker"]);
  expect(state.conversations.map((t) => t.id)).toEqual(["chat"]);
  const branch = {
    ...make("task-fork"),
    lineage: {
      rootThreadId: root,
      parentThreadId: worker.id,
      relationshipToParent: "fork" as const,
    },
  };
  const crossProject = [...state.byId.values(), branch, { ...worker, environmentId: other }];
  expect(
    directoryConversations(crossProject, () => undefined).map((t) => [t.environmentId, t.id]),
  ).toEqual([
    [project.environmentId, root],
    [project.environmentId, chat.id],
    [other, worker.id],
  ]);
  expect(projectKey(project)).not.toBe(projectKey({ ...project, environmentId: other }));
  expect(projectConversations(project, [chat], root).rootId).toBe(root);
  expect(projectConversations(project, [chat], undefined).rootId).toBeUndefined();
});

it("uses the server task index even when paging and when several cards share an executor", () => {
  const member = {
    threadId: ThreadId.make("executor"),
    title: "同一执行者",
    status: "completed" as const,
    activeRunId: null,
  };
  const board: CoreTaskBoard = {
    open: [],
    closed: [],
    closedTotal: 0,
    nextWakeAt: null,
    tasks: [1, 2].map((number) => ({
      cardId: "task:" + number,
      title: "检查",
      status: "open",
      number,
      revisionNum: 1,
      summary: "",
      updatedAt: "",
      members: [member],
    })),
  };
  expect(taskRows(board).map((t) => t.cardId)).toEqual(["task:1", "task:2"]);
  expect(taskRows({ ...board, tasks: [], taskTotal: 2 })).toEqual([]);
  const tasks = taskRows(board);
  const sample = { ...tasks[0]!, latestPreview: "核对幻灯片", summary: "年度报告" };
  expect(matchingTasks([sample], "幻灯片")).toEqual([sample]);
  expect(matchingTasks([sample], "报告")).toEqual([sample]);
  expect(taskGroup({ ...sample, pendingCount: 1 })).toBe("attention");
  expect(taskGroup({ ...sample, status: "closed", pendingCount: 1 })).toBe("done");
  expect(taskGroup({ ...sample, status: "in_progress" })).toBe("live");
  expect(taskGroup({ ...sample, status: "snoozed" })).toBe("later");
  const scope = { environmentId: project.environmentId, projectId: project.id, rootThreadId: root };
  const child = make("executor");
  const fromOne = taskConversationLink(scope, tasks[0]!, child.id);
  const fromTwo = taskConversationLink(scope, tasks[1]!, child.id);
  const returnToMain = panelTask({ ...board, selectedCard: tasks[0]! }, fromTwo?.cardId);
  expect(returnToMain && taskConversationLink(scope, returnToMain, root)?.taskKey).toBe("2");
  expect(panelTask({ ...board, tasks: [], selectedCard: tasks[1]! }, fromTwo?.cardId)?.number).toBe(
    2,
  );
  expect(panelTask(board, undefined)).toBeUndefined();
  expect(panelTask(board, "another-task")).toBeUndefined();
  expect(taskForConversation(fromOne, child, root)?.taskKey).toBe("1");
  expect(taskForConversation(fromTwo, child, root)?.taskKey).toBe("2");
  expect(currentTaskLink(fromTwo, null)).toBe(fromTwo);
  const closedLink = currentTaskLink(fromTwo, {
    ...board,
    selectedCard: { ...tasks[1]!, title: "检查完成", status: "completed" },
  });
  expect(closedLink?.title).toBe("检查完成");
  expect(closedLink?.taskKey).toBeUndefined();
  expect(currentTaskLink(closedLink, board)?.taskKey).toBe("2");
  expect(
    currentTaskLink(fromTwo, { ...board, selectedCard: { ...tasks[1]!, members: [] } }),
  ).toBeUndefined();
  expect(currentTaskLink(fromTwo, { ...board, tasks: [] })).toBeUndefined();
  expect(taskForConversation(fromTwo, make("unrelated"), root)).toBeUndefined();
  expect(taskForConversation(fromTwo, child, ThreadId.make("different-main"))).toBeUndefined();
  expect(
    taskForConversation(fromTwo, { ...child, environmentId: EnvironmentId.make("other") }, root),
  ).toBeUndefined();
  expect(
    taskForConversation(fromTwo, { ...child, projectId: ProjectId.make("other") }, root),
  ).toBeUndefined();
  expect(taskForConversation(undefined, child, root)).toBeUndefined();
  expect(taskConversationLink(scope, tasks[0]!, make("unrelated").id)).toBeUndefined();
  expect(
    taskConversationLink(scope, { ...tasks[0]!, status: "completed" }, child.id)?.taskKey,
  ).toBeUndefined();
  expect(taskConversationLink(scope, tasks[1]!, root)?.number).toBe(2);
  expect(
    matchingTasks([...tasks, { ...tasks[0]!, number: 11 }], "#1").map((t) => t.number),
  ).toEqual([1]);
  expect(matchingTasks(tasks, "同一执行者")).toHaveLength(2);
});

it("puts a request awaiting the owner before an untouched project main chat", () => {
  const empty = { ...project, id: ProjectId.make("empty") };
  const details = {
    scripts: [],
    defaultModelSelection: null,
    workspaceRoot: "/repo",
    title: "Core",
    createdAt: "2026-11-01",
    updatedAt: "2026-11-01",
  };
  const rows = projectDirectory(
    [
      { ...empty, ...details },
      { ...project, ...details },
    ],
    [
      { ...make("question"), hasPendingUserInput: true, updatedAt: "2026-11-02" },
      { ...make("main"), projectId: empty.id, visibleItemCount: 0, updatedAt: "2026-11-03" },
    ],
  );
  expect(rows.map((p) => p.id)).toEqual([project.id, empty.id]);
});

it("navigates between the list and a chat on intentional horizontal swipes only", () => {
  expect(shouldSwitchConversationPage("list", 88, 12, 12)).toBe(true);
  expect(shouldSwitchConversationPage("chat", -48, 2, -800)).toBe(true);
  expect(shouldSwitchConversationPage("chat", 88, 12, 120)).toBe(false);
  expect(shouldSwitchConversationPage("list", 64, 98, 800)).toBe(false);
  expect(shouldSwitchConversationPage("list", 20, 3, 800)).toBe(false);
  expect(shouldSwitchConversationPage("list", 88, 3, -800)).toBe(false);
});
