import {
  EnvironmentId,
  MessageId,
  type OrchestrationV2Subagent,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import { taskBodyText, taskNodeTitle } from "@t3tools/shared/coreTaskText";
import { expect, it } from "vite-plus/test";
import { linkedTaskIds, projectReply } from "@t3tools/client-runtime/projectReply";
import {
  foldedDispatchSummary,
  indexProjectAssignments,
  projectTaskHistory,
  projectBriefItems,
  publicDispatchCopy,
} from "@t3tools/client-runtime/coreProjectTimeline";
import { workerCardBoundaries } from "./projectTimelineContext";
import { dispatchSummary } from "@t3tools/shared/coreTaskText";

it("summarizes dispatch goals without exposing templates or losing distinct follow-ups", () => {
  expect(publicDispatchCopy("派单说明：请 [[gemini-4-hydrogen]] 调研矩阵论。")).toEqual({
    before: "请 ",
    after: " 调研矩阵论。",
  });
  expect(
    dispatchSummary(
      "派单说明：请 [[gemini-4-hydrogen]] 调研**矩阵论**课程考试范围。\n保留全部细节",
      "执行者",
    ),
  ).toBe("调研矩阵论课程考试范围。");
  expect(
    dispatchSummary(
      "由 调研前沿思路 直接把你提出的两套方案落成代码并跑完实测：**方案 A** 与 __方案 C__。用户已批准直接全部执行，无需再询问确认。",
      "调研前沿思路",
    ),
  ).toBe("两套方案落成代码并跑完实测：方案 A 与 方案 C。");
  expect(
    dispatchSummary(
      "请 [[any-agent]] 核对 `矩阵` 与 [报告](https://example.com)。请务必逐项确认。",
      "通用线程",
    ),
  ).toBe("核对 矩阵 与 报告。");
  expect(dispatchSummary("继续收尾方案 A，".repeat(30), "通用线程").length).toBeLessThanOrEqual(56);
  expect(dispatchSummary("修复楼宇。", "西电校园")).toBe("修复楼宇。");
  expect(dispatchSummary("复核移动端。", "西电校园")).toBe("复核移动端。");
  expect(dispatchSummary("由 [[model-v2]] 核对 API 路径。", "通用线程")).toBe("核对 API 路径。");
  expect(
    dispatchSummary("Dispatch: Ask [[reviewer]] to compare to baseline.", "Thread review"),
  ).toBe("compare to baseline.");
  expect(dispatchSummary("实现".repeat(50), "修复楼宇遮挡", true)).toBe("修复楼宇遮挡");
});

it("keeps the point of a decision and hides markup, link destinations and clipped paths", () => {
  expect(
    taskNodeTitle(
      "**主对话决策**\n**今天提交。** [赛程原文](/Users/example/files/2026/notes.md)",
      "主对话决策",
    ),
  ).toBe("今天提交。");
  expect(
    taskNodeTitle(
      "主对话决策：**核查[官方更新](https://example.org/updates/(v2))的截止日期。**",
      "",
    ),
  ).toBe("核查官方更新的截止日期。");
  expect(
    taskBodyText(
      "记录在 [复核文档](/Users/me/Notes/This path has spaces/file.md) 和 [赛程原文](https://example.org/a",
    ),
  ).toBe("记录在 复核文档 和 赛程原文");
  expect(taskBodyText("完整版本见 /Users/me/papers/project/summary.md。")).toBe(
    "完整版本见 summary.md。",
  );
  expect(
    taskBodyText(
      "[Assistant quote](t3-citation://v1/a/b/c?text=quote&start=0&end=5&prefix=&suffix=&comment=Please+check+this)",
    ),
  ).toBe("Please check this");
  expect(
    taskNodeTitle(
      "Act as a reviewer.\nTask: **Check the [schedule](https://example.org/)**. Then verify links.",
      "worker",
    ),
  ).toBe("Check the schedule.");
});

it("replays retries at the original dispatch without hiding independent work on the same thread", () => {
  const f = makeStreamingTimelineFixture();
  const env = EnvironmentId.make("local");
  type Task = Extract<OrchestrationV2TurnItem, { type: "subagent" }>;
  const task = (ordinal: number, status: Task["status"], prompt = ""): Task => ({
    ...f.base(`dispatch-${ordinal}`, f.runId, ordinal),
    type: "subagent",
    origin: "app_owned",
    subagentId: NodeId.make(`worker-${ordinal}`),
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    title: "Migration",
    childThreadId: ThreadId.make("child"),
    result: null,
    status,
    prompt,
  });
  const brief = (...items: Task[]) =>
    projectBriefItems(
      items.map((item) => ({ item })),
      null,
      env,
    ).map(({ item }) => item);
  const original = task(1, "failed", "Dispatch: [[worker]] verify the migration.");
  const retry = task(2, "failed");
  const stopped = task(3, "interrupted");
  const running = task(4, "running");
  const other = { ...task(5, "running"), childThreadId: ThreadId.make("other") };
  expect(brief(original, retry, stopped, running, other)).toEqual([
    expect.objectContaining({
      id: original.id,
      ordinal: original.ordinal,
      prompt: original.prompt,
      subagentId: running.subagentId,
      status: "running",
    }),
    other,
  ]);
  expect(brief(retry, stopped, running)).toMatchObject([{ id: retry.id, status: "running" }]);
  const newRun = { ...running, runId: RunId.make("next") };
  const next = task(6, "completed", "A separate assignment");
  expect(brief(original, next, newRun)).toEqual([original, next, newRun]);
  const omitted = { ...retry, promptOmitted: true as const };
  expect(brief(original, omitted)).toEqual([original, omitted]);
  const resumed = {
    ...task(7, "completed", "Continue where you left off."),
    continuationOfSubagentId: original.subagentId,
  };
  expect(brief(original, next, resumed)).toMatchObject([
    { id: original.id, subagentId: resumed.subagentId, status: "completed" },
    next,
  ]);
  const discussion = [
    original,
    resumed,
    { ...running, continuationOfSubagentId: resumed.subagentId },
  ];
  expect(
    projectBriefItems(
      discussion.map((item) => ({ item })),
      null,
      env,
      "en",
      undefined,
      new Set([original.subagentId]),
    ),
  ).toEqual([]);
  expect(brief(original, { ...original, status: "cancelled" })).toMatchObject([
    { id: original.id, status: "cancelled" },
  ]);
  const scheduled = {
    ...task(8, "pending", "Continue where you left off."),
    id: TurnItemId.make("turn-item:delegated-task:limit-resume%3Achild"),
  };
  expect(brief(original, scheduled)).toMatchObject([{ id: original.id, status: "pending" }]);
  const card = ThreadId.make("card");
  const agents = new Map([
    [original.subagentId, { projectTaskThreadId: card, stageTitle: "First" }],
    [retry.subagentId, { projectTaskThreadId: ThreadId.make("different"), stageTitle: "First" }],
    [stopped.subagentId, { projectTaskThreadId: card, stageTitle: "Second" }],
    [running.subagentId, { projectTaskThreadId: card, stageTitle: "First" }],
  ]);
  const rows = [original, retry, stopped, running].map((item) => ({ item }));
  expect(projectBriefItems(rows, null, env, "en", undefined, undefined, agents)).toMatchObject([
    { item: { id: original.id, status: "running" } },
    { item: retry },
    { item: stopped },
  ]);
});

it("suppresses quietChildReceipt bubbles for direct child discussions and user comments", () => {
  const envId = EnvironmentId.make("env-1");
  const runId = RunId.make("run-1");
  const subagentId = NodeId.make("sub-1");
  const childThreadId = ThreadId.make("child-1");
  const rows = [
    {
      item: {
        id: TurnItemId.make("item-sub"),
        type: "subagent" as const,
        runId,
        subagentId,
        origin: "app_owned" as const,
        status: "completed" as const,
        childConversation: "direct" as const,
        childThreadId,
        driver: "gemini" as const,
        providerInstanceId: "gemini-1" as never,
        prompt: "",
        result: "Worker reply",
        title: "NRAD 论文协作",
        createdAt: null,
        updatedAt: null,
      },
    },
    {
      item: {
        id: TurnItemId.make("item-notif"),
        type: "notification" as const,
        runId,
        outcome: "completed" as const,
        source: { kind: "delegated_task" as const, taskIds: [subagentId], childThreadId },
        createdAt: null,
        updatedAt: null,
      },
    },
    {
      item: {
        id: TurnItemId.make("item-reply"),
        type: "assistant_message" as const,
        runId,
        text: quietChildReceipt,
        streaming: false,
        phase: "final_answer" as const,
        createdAt: null,
        updatedAt: null,
      },
    },
  ] as unknown as Parameters<typeof projectBriefItems>[0];

  const visible = projectBriefItems(rows, null, envId, "zh-CN");
  expect(visible.some((row) => row.item.type === "assistant_message")).toBe(false);
  const direct = projectBriefItems(rows, null, envId, "zh-CN", undefined, new Set([subagentId]));
  expect(direct.some((row) => row.item.type === "subagent")).toBe(false);
  expect(visible.some((row) => row.item.type === "subagent")).toBe(true);

  const local = { environmentId: envId, threadId: childThreadId };
  const remote = { environmentId: EnvironmentId.make("other"), threadId: childThreadId };
  const report = {
    source: { kind: "delegated_task" as const, taskIds: [subagentId], childThreadId },
    targets: [
      { ref: local, title: "Review" },
      { ref: remote, title: "Remote" },
    ],
  };
  const untitled = rows.map(({ item }) => ({
    item:
      item.type === "subagent"
        ? { ...item, title: null }
        : item.type === "assistant_message"
          ? { ...item, text: "Summary" }
          : item,
  }));
  const reply = projectBriefItems(untitled, null, envId, "en", new Map([[runId, report]])).at(
    -1,
  )?.item;
  expect(reply?.type).toBe("assistant_message");
  if (reply?.type === "assistant_message") {
    expect(reply.text.match(/Review/g)).toHaveLength(1);
    expect(reply.text.match(/Remote/g)).toHaveLength(1);
  }
});

it("keeps receipt order across reused chats and ignores references in code and external destinations", () => {
  const root = { threadId: ThreadId.make("main"), environmentId: EnvironmentId.make("local") };
  const current = {
    childThreadId: ThreadId.make("chat"),
    title: "Old name",
    status: "completed" as const,
    result: "核对了 12 份文件。",
    projectTaskThreadId: ThreadId.make("backup"),
    projectTaskTitle: "备份",
  };
  const other = {
    ...current,
    projectTaskThreadId: ThreadId.make("guide"),
    projectTaskTitle: "指南",
  };
  const example =
    "`[任务](#core-task-1)` [网站](https://example.org/#core-task-1)\n\n~~~md\n[执行](#core-worker-1)\n~~~";
  const text = projectReply(
    "已由 [执行](#core-worker-2) 核对 12 份文件，见 [详情](#core-task-2)。" + example,
    root,
    [other, current],
    true,
  );
  expect(text).toContain("[Old name](t3-thread://v2/local/chat)");
  expect(text).toContain("[备份](/local/main?projectTask=task%3Abackup)");
  expect(text).toContain(example);
  expect(text).not.toContain("guide");
  expect(linkedTaskIds("`[任务](/local/main?projectTask=task%3Aguide)`", root).size).toBe(0);
  const stale = projectReply("[旧卡](/local/main?projectTask=task%3Aguide)", root, [current], true);
  expect(stale).toContain("核对了 12 份文件");
  expect(stale).not.toContain("guide");
  expect(
    projectReply("可查看 [链接](#core-task-1)", root, [undefined, current], true),
  ).not.toContain("backup");
});

it("replaces a silent, stripped or tool-only wake once, after the run settles", () => {
  const f = makeStreamingTimelineFixture();
  const env = EnvironmentId.make("local");
  const task = {
    id: NodeId.make("part"),
    title: "校验",
    origin: "app_owned",
    status: "interrupted",
    startedAt: null,
    childThreadId: ThreadId.make("child"),
    projectTaskThreadId: ThreadId.make("card"),
    projectTaskTitle: "资料备份",
    result: "已校验 48 份文件。",
  } as OrchestrationV2Subagent;
  const rows = [
    {
      item: {
        ...f.base("wake", f.runId, 1),
        type: "notification" as const,
        summary: "Stopped",
        outcome: "cancelled" as const,
        source: { kind: "delegated_task" as const, taskIds: [task.id] },
      },
    },
  ];
  const history = projectTaskHistory(rows, undefined, indexProjectAssignments([task]), env);
  expect(projectBriefItems(rows, f.runId, env, "zh-CN", history.reports)).toHaveLength(0);
  for (const value of [
    null,
    "",
    quietChildReceipt,
    "执行者已更新任务结果。",
    "[详情](#core-task-1)",
    "![](preview.png)",
  ]) {
    const item: OrchestrationV2TurnItem =
      value === null
        ? {
            ...f.base("tool", f.runId, 2),
            type: "dynamic_tool",
            toolName: "task_status",
            input: {},
          }
        : {
            ...f.base("reply", f.runId, 2),
            type: "assistant_message",
            messageId: MessageId.make("reply"),
            streaming: false,
            phase: "final_answer",
            text: value,
          };
    const visible = projectBriefItems([...rows, { item }], null, env, "zh-CN", history.reports);
    expect(visible).toHaveLength(1);
    expect(visible[0]?.item).toMatchObject({
      type: "assistant_message",
      text: expect.stringMatching(/已中断.*已校验 48 份文件.*确认/u),
    });
  }
});

it("summarizes each completed assignment once across repeated wakes, even on the same card", () => {
  const f = makeStreamingTimelineFixture();
  const env = EnvironmentId.make("local");
  const task = {
    id: NodeId.make("first"),
    title: "校验",
    origin: "app_owned",
    status: "completed",
    startedAt: null,
    childThreadId: ThreadId.make("child"),
    projectTaskThreadId: ThreadId.make("card"),
    projectTaskTitle: "资料备份",
    result: "已核对 48 份文件。",
  } as OrchestrationV2Subagent;
  const edit = { ...task, id: NodeId.make("revision"), result: "补齐了第 49 份文件。" };
  const wake = (sequence: number, id: NodeId, text?: string) => {
    const run = RunId.make("report-" + sequence);
    const items: OrchestrationV2TurnItem[] = [
      {
        ...f.base("wake-" + sequence, run, sequence * 2),
        type: "notification",
        summary: "Delivery",
        outcome: "completed",
        source: { kind: "delegated_task", taskIds: [id] },
      },
    ];
    if (text !== undefined)
      items.push({
        ...f.base("reply-" + sequence, run, sequence * 2 + 1),
        type: "assistant_message",
        messageId: MessageId.make("reply-" + sequence),
        streaming: false,
        phase: "final_answer",
        text,
      });
    return items.map((item) => ({ item }));
  };
  const rows = [
    ...wake(1, task.id, quietChildReceipt),
    ...wake(2, task.id, "48 份全部通过。"),
    ...wake(3, task.id, quietChildReceipt),
    ...wake(4, task.id),
    ...wake(5, edit.id),
    ...wake(6, edit.id, quietChildReceipt),
  ];
  const history = projectTaskHistory(rows, undefined, indexProjectAssignments([task, edit]), env);
  const visible = projectBriefItems(rows, null, env, "zh-CN", history.reports);
  expect(visible.map(({ item }) => item.type === "assistant_message" && item.text)).toEqual([
    "48 份全部通过。",
    expect.stringContaining("第 49 份文件"),
  ]);
});

it("replaces only the matching dispatch when the final sentence already names its worker", () => {
  const f = makeStreamingTimelineFixture();
  const env = EnvironmentId.make("local");
  const task: OrchestrationV2TurnItem = {
    ...f.base("dispatch", f.runId, 1),
    type: "subagent",
    origin: "app_owned",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    subagentId: NodeId.make("a"),
    prompt: "派单说明：请 [[worker]] 校验。",
    childThreadId: ThreadId.make("worker"),
    result: null,
    status: "running",
  };
  const other = {
    ...task,
    subagentId: NodeId.make("b"),
    id: TurnItemId.make("other"),
    childThreadId: ThreadId.make("second"),
  };
  const reply: OrchestrationV2TurnItem = {
    ...f.base("reply", f.runId, 3),
    type: "assistant_message",
    phase: "final_answer",
    streaming: false,
    messageId: MessageId.make("reply"),
    text: "已安排 [执行](#core-worker-1) 校验文件。",
  };
  const visible = projectBriefItems(
    [{ item: task }, { item: other }, { item: reply }],
    null,
    env,
    "zh-CN",
    undefined,
    undefined,
    new Map([
      [task.subagentId, { projectTaskThreadId: ThreadId.make("a"), projectTaskTitle: "校验文件" }],
    ]),
  );
  expect(visible.map((row) => row.item.id)).toEqual([other.id, reply.id]);
  expect(visible[1]?.item).toMatchObject({
    text: expect.stringMatching(/t3-thread:.*worker.*projectTask=task%3Aa/u),
  });
});

it("keeps short and detailed answers intact and recovers a concise linked result when silent", () => {
  const root = { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("main") };
  const result = [
    "已核对 48 份文件。",
    "逐份校验通过。",
    "核验细节。".repeat(100),
    "清单 [源端清单](/data/archive/inventory.csv)",
    "复验 sha256sum -c SHA256SUMS",
    "待确认是否清理源文件。",
  ].join("\n");
  const task = {
    status: "completed" as const,
    childThreadId: ThreadId.make("child"),
    title: "备份核对",
    result,
    projectTaskThreadId: ThreadId.make("card"),
    projectTaskTitle: "资料迁移",
  };
  const short = "[执行](#core-worker-1) 已核对 48 份文件，详见 [记录](#core-task-1)。";
  for (const options of [{ dispatch: true }, { partial: true }]) {
    expect(projectReply(short, root, [task], true, options)).not.toContain("inventory.csv");
  }
  for (const text of ["", quietChildReceipt, short]) {
    const final = projectReply(text, root, [task], true);
    expect(final).toContain("48 份文件");
    expect(final).not.toContain("sha256sum -c SHA256SUMS");
    expect(final).not.toContain("核验细节");
    if (text === short) {
      expect(final).not.toContain("\n");
      expect(final).not.toContain("是否清理");
    } else expect(final).toContain("待确认是否清理源文件");
    expect(final.match(/t3-thread:/gu)).toHaveLength(1);
    expect(final.match(/projectTask=/gu)).toHaveLength(1);
  }
  const fallback = projectReply(
    "",
    root,
    [{ ...task, result: "已完成。\n## 结果\n共更新了 7 份简报。\n过程日志" }],
    true,
  );
  expect(fallback).toContain("7 份简报");
  expect(fallback).not.toContain("过程日志");
  const figures = "升级前平均 19 秒，峰值 82 秒。升级后平均 11 秒，峰值 41 秒。";
  expect(projectReply(quietChildReceipt, root, [{ ...task, result: figures }], true)).toContain(
    figures,
  );
  const quote = "定稿为“门开了。灯亮了。”";
  expect(projectReply("", root, [{ ...task, result: quote }], true)).toMatch(/门开了。灯亮了。”$/u);
  const files = {
    ...task,
    result: "已核对。[日程](docs/agenda.pdf) 和 [清单](docs/items.csv)。",
  };
  const recovered = projectReply(quietChildReceipt, root, [files], true);
  expect(recovered.match(/docs\/agenda\.pdf/gu)).toHaveLength(1);
  expect(recovered).toContain("docs/items.csv");
  expect(projectReply("只回一行。", root, [files], true)).toBe("只回一行。");
  const example = {
    ...task,
    result:
      "已处理。[说明](https://example.org/info.md) `[例子](source.txt)` ![图](screen.png) [旧任务](/local/main?projectTask=task%3Aother)。",
  };
  const filtered = projectReply("", root, [example], true);
  expect(filtered).not.toMatch(/\]\(<?(?:https|source|screen)|task%3Aother/u);
  const sameCard = projectReply(
    "",
    root,
    [
      task,
      { ...task, result: "抽检通过。", childThreadId: ThreadId.make("second") },
      { ...task, result: "**尚未验证**移动端。\n流程记录", childThreadId: ThreadId.make("third") },
      {
        ...task,
        result: "图标已更新。回归测试未通过，无法在安卓端打开。",
        childThreadId: ThreadId.make("fourth"),
      },
    ],
    true,
  );
  expect(sameCard.match(/projectTask=/gu)).toHaveLength(1);
  expect(sameCard).toContain("待确认是否清理");
  expect(sameCard).toContain("尚未验证移动端");
  expect(sameCard).toContain("回归测试未通过");
  expect(sameCard).not.toContain("流程记录");
  expect(
    projectReply("", root, [{ ...task, result: "## 更新了 7 份简报\n待核实附件" }], true),
  ).toContain("更新了 7 份简报。待核实附件。");
  expect(sameCard.split("\n\n")).toHaveLength(1);
  const long = [
    "**交付物**",
    "- [清单](/data/archive/inventory.csv)",
    "- 文件变更与校验日志。".repeat(90),
    "待核实最后一项。",
  ].join("\n\n");
  expect(projectReply(long, root, [task], true)).toBe(long);
});

it("does not expand a stage into the final report while another required assignment is in progress", () => {
  const f = makeStreamingTimelineFixture();
  const env = EnvironmentId.make("local");
  const first = {
    id: NodeId.make("one"),
    origin: "app_owned",
    runId: f.runId,
    childThreadId: ThreadId.make("child"),
    status: "completed",
    projectTaskThreadId: ThreadId.make("card"),
    projectTaskTitle: "Review",
    result: "Verified the archive.\n" + "A".repeat(165) + "\nReview pending.",
  } as OrchestrationV2Subagent;
  const second = { ...first, id: NodeId.make("two"), status: "running" as const, result: null };
  const rows: Array<{ item: OrchestrationV2TurnItem }> = [
    {
      item: {
        ...f.base("delivery", f.runId, 1),
        type: "notification" as const,
        summary: "Delivery",
        outcome: "completed" as const,
        source: { kind: "delegated_task" as const, taskIds: [first.id] },
      },
    },
  ];
  const history = projectTaskHistory(
    rows,
    undefined,
    indexProjectAssignments([first, second]),
    env,
  );
  expect(projectBriefItems(rows, null, env, "en", history.reports)).toHaveLength(0);
  const continuation = { ...second, runId: RunId.make("later") };
  const later = projectTaskHistory(
    rows,
    undefined,
    indexProjectAssignments([first, continuation]),
    env,
  );
  expect(later.reports.get(f.runId)?.stageOnly).toBe(false);
  const final = projectBriefItems(rows, null, env, "en", later.reports)[0]?.item;
  expect(final?.type === "assistant_message" && final.text).toContain("Verified the archive.");
  expect(final?.type === "assistant_message" && final.text).not.toContain("Review pending.");
  for (const text of ["Verified the archive.", "Verified the [archive](#core-task-1)."]) {
    const reply: OrchestrationV2TurnItem = {
      ...f.base("reply", f.runId, 2),
      type: "assistant_message",
      phase: "final_answer",
      streaming: false,
      messageId: MessageId.make("reply"),
      text,
    };
    const [inline] = projectBriefItems(
      [...rows, { item: reply }],
      null,
      env,
      "en",
      later.reports,
      undefined,
      undefined,
      "inline",
    );
    expect(
      inline?.item.type === "assistant_message" &&
        inline.item.text.match(/projectTask=task%3Acard/gu),
    ).toHaveLength(1);
  }
});

it("recovers old card transitions from assignments without inventing the history mode", () => {
  const task = (id: string, title: string) => ({
    id,
    childThreadId: "worker",
    projectTaskThreadId: id,
    projectTaskTitle: title,
  });
  const run = (id: string, delegatedTaskId: string) => ({
    threadId: "worker",
    userMessageId: id,
    delegatedTaskId,
    status: "completed",
  });
  const history = [
    run("1", "a"),
    run("2", "a"),
    { ...run("3", "b"), status: "queued" },
    run("4", "b"),
    { ...run("5", "a"), freshContext: true },
  ] as never;
  expect(workerCardBoundaries(history, undefined).size).toBe(0);
  const result = workerCardBoundaries(history, [task("a", "Deck"), task("b", "Canvas")] as never);
  expect(result.size).toBe(2);
  expect(result.get(MessageId.make("4"))).toMatchObject({
    previousTitle: "Deck",
    title: "Canvas",
    historyMode: "unknown",
  });
  expect(result.get(MessageId.make("5"))).toMatchObject({
    previousTitle: "Canvas",
    title: "Deck",
    historyMode: "unknown",
  });
});

it("only resolves worker placeholders in the first dispatch sentence", () => {
  expect(foldedDispatchSummary("Dispatch: Ask [[worker]] to check.\nMore")).toBe(
    "Ask the worker to check.",
  );
  expect(foldedDispatchSummary("本次任务：示例\n派单说明：安排 [[worker]]")).toBeUndefined();
  expect(
    foldedDispatchSummary(
      "Act as the writer sub-agent for this task.\n派单说明：请 [[worker]] 核对",
    ),
  ).toBe("请执行者核对");
});
