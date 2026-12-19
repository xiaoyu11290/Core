import "~/index.css";
import { setAppearanceMode } from "~/hooks/useTheme";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  type CoreTaskBoardInput,
  type CoreTaskTimelineNode,
  type CoreTaskManageInput,
  type ProjectCoordinator,
  type CoreTaskNodeDetailInput,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests, persistClientSettingsPatch } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  dispatchedCommands,
  answerRpc,
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});
it.each(["zh-CN", "en"] as const)(
  "renders the task board and routes child replies in %s",
  async (language) => {
    const zh = language === "zh-CN";
    const main = {
      ...threadWithHistory("timeline-" + language, 1),
      title: zh ? "项目主对话" : "Project conversation",
    };
    const worker = {
      ...threadWithHistory("analysis-" + language, 1),
      title: zh ? "数据分析" : "Data analysis",
      workerOf: main.id,
      coreTaskRole: "worker" as const,
    };
    const reviewer = {
      ...threadWithHistory("review-" + language, 1),
      workerOf: main.id,
      coreTaskRole: "worker" as const,
      title: zh ? "复核记录" : "Review notes",
    };
    using _env = installFakeEnvironment([main, worker, reviewer], {
      acceptCommands: true,
      projectOrganization: true,
      coreProjectTasks: true,
      projectRoots: { [PROJECT_ID]: main.id },
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      language,
      interactionStyle: zh ? "sakuga" : "classic",
      onboardingCompletedAt: "2026-01-01T00:00:00Z",
    });
    const root = { environmentId: ENVIRONMENT_ID, threadId: main.id };
    const cardId = "task:project-task:v2:review",
      sourceId = "task:project-task:v2:data";
    const cards = [
      {
        cardId,
        title: zh ? "复核延迟测量结果" : "Review latency measurements",
        number: 2,
        revisionNum: 2,
        status: "in_progress",
        summary: zh
          ? "**两轮结果已对齐。** [测量记录](/Users/demo/Documents/复核/延迟测量记录.md) 中保留了原始样本和采样时间。"
          : "Samples aligned. Reviewing the repeat measurements.",
        updatedAt: "2026-12-13",
        members: [
          {
            threadId: worker.id,
            title: worker.title,
            status: "running",
            activeRunId: worker.runs[0]!.id,
          },
          { threadId: reviewer.id, title: reviewer.title, status: "completed", activeRunId: null },
        ],
      },
      {
        cardId: sourceId,
        title: zh ? "整理基准数据" : "Prepare baseline data",
        number: 1,
        revisionNum: 1,
        status: "completed",
        summary: zh ? "交付基准数据与测量说明。" : "Delivered the dataset and measurement notes.",
        updatedAt: "2026-12-12",
        members: [],
      },
    ];
    const rows: CoreTaskTimelineNode[] = (
      [
        "user_request",
        "boss_decision",
        "dispatch",
        "child_followup_comment",
        "child_delivery",
        "dispatch",
        "boss_delivery",
      ] as const
    ).map((kind, i) => ({
      nodeId: "node-" + i,
      cardId,
      seq: i + 1,
      revisionNum: 2,
      kind,
      parentNodeId: i ? "node-" + [0, 0, 1, 2, 2, 1, 4][i] : null,
      sourceCardId: i === 2 ? sourceId : null,
      sourceNodeId: i === 2 ? "delivery/first" : null,
      assignmentId: i === 2 || i === 4 ? "review-1" : i === 5 ? "review-2" : null,
      threadId: i < 2 || i === 6 ? main.id : i === 5 ? worker.id : reviewer.id,
      messageId: null,
      turnId: null,
      runId: i === 4 || i === 2 ? "run-1" : null,
      status: i === 5 ? "running" : "completed",
      syncState: i === 3 ? "pending_sync_to_boss" : "synced",
      toolCount: i === 4 ? 2 : 0,
      title: (zh
        ? [
            "复核延迟数据",
            "先统一采样区间，再对比两轮延迟。",
            "复用基准数据，核对两轮分布。",
            "补充长尾样本",
            "交付对照表",
            "独立核查采样上限。",
            "延迟中位数持平。",
          ]
        : [
            "Review latency data",
            "Align sampling intervals",
            "Reuse baseline data",
            "Include tail samples",
            "Deliver comparison table",
            "Check sampling limits",
            "Report the results",
          ])[i]!,
      previewText: (zh
        ? [
            "请对比两轮测量，并说明长尾差异。",
            "**先统一采样区间，再对比两轮延迟。** [赛程原文](/Users/demo/Documents/复核/赛程原文.md) 列出了新旧采样规则。",
            "Act as the review sub-agent for this task.\n派单说明：请 [[worker]] 复用基准数据，核对两轮分布。",
            "请把第 95 百分位的差异也列出来。",
            "全部已完成。两轮中位数均为 42 毫秒，P95 从 96 降至 88 毫秒。",
            "派单说明：请 [[worker]] 独立核查采样上限。",
            "**延迟中位数持平。** 第 95 百分位降低了 8 毫秒，详见[对照表](https://example.org/report)。",
          ]
        : [
            "Compare both runs and explain tail latency.",
            "Align the windows before comparing samples.",
            "Compare against the dataset delivered earlier.",
            "Please include the 95th percentile difference.",
            "Done. Both medians were 42 ms. P95 fell from 96 to 88 ms.",
            "Check each sampling limit.",
            "Median latency was unchanged.",
          ])[i]!,
      createdAt: `2026-12-13T08:0${i}:02Z`,
    }));
    rows.push(
      {
        ...rows[4]!,
        nodeId: "reply-1",
        seq: 8,
        kind: "child_interim",
        syncState: "pending_sync_to_boss",
      },
      {
        ...rows[4]!,
        nodeId: "step-1",
        seq: 9,
        kind: "child_interim",
        previewText: zh ? "剔除了 3 条预热记录。" : "Removed 3 warm-up samples.",
        toolCount: 1,
      },
      {
        ...rows[5]!,
        nodeId: "step-2",
        parentNodeId: "node-5",
        seq: 10,
        kind: "child_interim",
        previewText: zh
          ? "已核对 120 组采样，正在检查超时记录。"
          : "Checked 120 samples, reviewing the timeouts.",
      },
      {
        ...rows[0]!,
        nodeId: "reopen",
        seq: 0,
        kind: "task_lifecycle",
        title: zh ? "已重开 · v2 修订" : "Reopened · v2",
        previewText: "",
      },
    );

    const snapshotNode = {
      ...rows[0]!,
      nodeId: "archived",
      revisionNum: 1,
      title: zh ? "第一轮测量" : "First measurement",
      previewText: zh ? "第一轮测量" : "First measurement",
    };
    const pending = {
      ...rows[3]!,
      nodeId: "claim",
      previewText: zh ? "这条补充说明应归属哪组数据？" : "Which dataset should include this note?",
      syncState: "pending_claim",
      cardId: null,
    };
    let details = 0,
      subs = 0,
      reads = 0,
      childReads = 0,
      preferred: string | null = null;
    const actions: CoreTaskManageInput[] = [];
    const subscribers = new Set<Queue.Queue<number>>();
    const burst = () => {
      for (const listener of subscribers)
        for (let i = 1; i <= 12; i++) Queue.offerUnsafe(listener, i);
    };
    using _changes = answerRpc("core.taskBoardChanges", () =>
      Stream.unwrap(
        Effect.gen(function* () {
          const listener = yield* Queue.unbounded<number>();
          subs++;
          subscribers.add(listener);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              subs--;
              subscribers.delete(listener);
            }),
          );
          return Stream.fromQueue(listener);
        }),
      ),
    );
    let pageRequested = false;
    let releasePage!: () => void;
    const pageGate = new Promise<void>((resolve) => {
      releasePage = resolve;
    });
    using _read = answerRpc("core.taskBoard", (input: CoreTaskBoardInput) => {
      if (input.timeline && !input.childThreadId) reads++;
      if (input.attributionOnly || input.childThreadId) childReads++;
      if (input.taskOffset === 20) {
        pageRequested = true;
        return Effect.promise(async () => {
          await pageGate;
          return {
            open: [],
            closed: [],
            closedTotal: 0,
            nextWakeAt: null,
            tasks: [],
            taskTotal: 21,
          };
        });
      }
      return Effect.succeed({
        open: [],
        closed: [],
        closedTotal: 1,
        nextWakeAt: null,
        ...(input.timeline
          ? {
              tasks: cards,
              taskTotal: zh ? 2 : 21,
              selectedCard: cards.find((c) => c.cardId === input.activityTaskId),
              nodes: input.activityTaskId
                ? input.revisionNum === 1
                  ? [snapshotNode]
                  : rows.toSorted((a, b) => a.seq - b.seq)
                : [],
              nodeTotal: rows.length,
              revisions: [
                { revisionNum: 1, completedAt: "2026-12-12", summary: cards[1]!.summary },
              ],
              pendingClaims: [pending],
              pendingClaimCount: 1,
              childCards: zh ? cards : [cards[0]],
              childDefaultCard: preferred,
            }
          : {}),
      });
    });
    const detailReads: CoreTaskNodeDetailInput[] = [];
    using _detail = answerRpc("core.taskNodeDetail", (input: CoreTaskNodeDetailInput) => {
      detailReads.push(input);
      const { nodeId } = input;
      const node = rows.find((n) => n.nodeId === nodeId)!;
      details++;
      return Effect.succeed({
        node,
        body:
          nodeId === "node-4"
            ? zh
              ? "两轮中位数均为 42 毫秒，P95 从 96 降至 88 毫秒。对照表已保存至 latency.csv。"
              : "Both medians were 42 ms. P95 fell from 96 to 88 ms. Saved latency.csv."
            : nodeId !== "node-2"
              ? node.previewText
              : zh
                ? "**使用原始记录重新计算两轮延迟分布。**\n参考[赛程原文](/Users/demo/Documents/复核/赛程原文.md)和[数据说明](https://example.org/reference)。"
                : "Recalculate both distributions from the original samples.",
        toolTrace:
          nodeId !== "node-4"
            ? []
            : [
                { id: "1", type: "read", status: "completed", detail: "baseline.csv" },
                { id: "2", type: "compare", status: "completed", detail: "measurements.csv" },
              ],
      });
    });
    using _manage = answerRpc("core.taskManage", (input: CoreTaskManageInput) => {
      actions.push(input);
      if (input.action === "set_child_default_card") preferred = input.cardId ?? null;
      return Effect.succeed({ rootThreadId: main.id, cardId: input.cardId ?? null });
    });
    await page.viewport(1400, 960);
    useRightPanelStore.getState().openProjectView(root, "tasks");
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
    );
    await router.load();
    await using screen = await render(<AppRoot router={router} />, { router: false });
    const shot = async (name: string) => {
      const panel = screen.container.querySelector<HTMLElement>('[data-project-panel="tasks"]');
      if (panel && panel.clientWidth)
        expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth + 1);

      if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
        await page.screenshot({
          path: `node_modules/.cache/task-timeline/${language}-${name}.png`,
        });
    };
    const board = screen.getByRole("button", { name: new RegExp(cards[0]!.title) });
    await expect.element(board).toBeVisible();
    await vi.waitFor(() => expect(subscribers.size).toBe(1));
    const beforeBurst = reads;
    burst();
    await vi.waitFor(() => expect(reads).toBe(beforeBurst + 1));
    setAppearanceMode(zh ? "dark" : "light");
    await shot("board");
    const ring = screen.container.querySelector('[data-worker-status="running"] > svg')!;
    expect(ring).toBeTruthy();
    const assertMotion = async () => {
      await vi.waitFor(() => {
        const style = getComputedStyle(ring);
        expect(style.animationName).toBe("spin");
        expect(style.animationIterationCount).toBe("infinite");
        expect(style.animationPlayState).toBe("running");
        expect(ring.getAnimations()[0]?.playState).toBe("running");
      });
      const before = getComputedStyle(ring).transform;
      await vi.waitFor(() => expect(getComputedStyle(ring).transform).not.toBe(before));
    };
    await assertMotion();
    await persistClientSettingsPatch({ motionMode: "power-saver" });
    await vi.waitFor(() => expect(getComputedStyle(ring).animationName).toBe("none"));
    expect(ring.getAnimations()).toHaveLength(0);
    await persistClientSettingsPatch({ motionMode: "performance" });
    await assertMotion();
    expect(details).toBe(0);
    if (!zh) {
      await screen.getByRole("button", { name: "Load more" }).click();
      await vi.waitFor(() => expect(pageRequested).toBe(true));
      try {
        await expect.element(board).not.toBeInTheDocument();
      } finally {
        releasePage();
      }
      await screen.getByRole("button", { name: "Previous" }).click();
    }
    const card = board.element().closest("article")!;
    expect(card.textContent).not.toContain(cards[0]!.summary);
    const initialBorder = getComputedStyle(card).borderColor;
    await board.hover();
    await vi.waitFor(() => expect(getComputedStyle(card).borderColor).not.toBe(initialBorder));
    await shot("hover");
    const opener = board.element() as HTMLButtonElement;
    const hovered = getComputedStyle(card).backgroundColor;
    opener.focus();
    await userEvent.keyboard("{Space>}");
    try {
      await vi.waitFor(() => expect(opener.matches(":active")).toBe(true));
      expect(getComputedStyle(card).backgroundColor).not.toBe(hovered);
      await shot("pressed");
    } finally {
      opener.blur();
      await userEvent.keyboard("{/Space}");
    }
    await page
      .elementLocator(card)
      .getByRole("button", { name: zh ? "暂停" : "Pause" })
      .click();
    await vi.waitFor(() =>
      expect(dispatchedCommands()).toContainEqual(
        expect.objectContaining({ type: "run.interrupt", threadId: worker.id }),
      ),
    );
    await expect.element(board).toBeVisible();
    const point = { x: card.clientWidth - 9, y: card.clientHeight - 7 };
    const box = card.getBoundingClientRect();
    expect(
      getComputedStyle(document.elementFromPoint(box.left + point.x, box.top + point.y)!).cursor,
    ).toBe("pointer");
    await page.elementLocator(card).click({ position: point });
    await expect.element(screen.getByText(rows[3]!.previewText)).toBeVisible();
    expect(
      screen.container.querySelector('[data-causal-node="node-3"]')?.getBoundingClientRect().width,
    ).toBeGreaterThan(100);
    expect(
      screen.container
        .querySelector("[data-causal-node]")
        ?.closest("[data-dispatch-branches]")
        ?.querySelector("path[d^='M']"),
    ).toBeTruthy();
    const tree = screen.container.querySelector<HTMLElement>("[data-dispatch-branches]")!;
    const panel = tree.closest('[data-project-panel="tasks"]')!;
    expect(panel.textContent).not.toMatch(
      /任务管理|合并任务|同步此结果|Manage task|Merge tasks|Sync result|执行记录|Execution · Delivery/,
    );
    expect(panel.querySelector('[role="dialog"]')).toBeNull();
    expect(tree.querySelectorAll("[data-dispatch-block]")).toHaveLength(2);
    expect(tree.querySelectorAll("[data-causal-node]")).toHaveLength(7);
    expect(
      tree.querySelector('[data-causal-node="reply-1"],[data-causal-node="node-4"]'),
    ).toBeNull();
    const firstBranch = tree.querySelector('[data-causal-node="node-2"]')!;
    expect(firstBranch.textContent).toContain(
      zh ? "复用基准数据，核对两轮分布。" : rows[2]!.previewText,
    );
    expect(firstBranch.textContent).toContain(reviewer.title);
    expect(firstBranch.textContent).toContain(zh ? "P95 从 96 降至 88" : "P95 fell from 96 to 88");
    expect(firstBranch.textContent).not.toContain(zh ? "全部已完成" : "Done.");
    expect(tree.textContent).toContain(zh ? "已核对 120" : "Checked 120");
    expect(tree.textContent).not.toContain("warm-up");
    expect(tree.textContent).toContain(zh ? "列出了新旧采样规则" : rows[1]!.previewText);
    const comment = tree.querySelector<HTMLElement>('[data-causal-node="node-3"]')!;
    expect(getComputedStyle(comment).borderLeftWidth).toBe("1px");
    expect(comment.closest("details")).toBeNull();

    expect(tree.textContent).not.toMatch(/\*\*|\/Users\/|https?:\/\/|\[\[worker/);
    expect(tree.querySelectorAll('[aria-expanded="true"]')).toHaveLength(0);
    expect(details).toBe(0);
    const assertBranches = () => {
      const svg = tree.querySelector("svg[data-causal-branches]")!;
      const bounds = svg.getBoundingClientRect();
      const branches = svg.querySelectorAll("g[data-branch-from]");
      const trunk = tree.querySelector('[data-causal-node="node-1"]')!.getBoundingClientRect();
      const forks = Array.from(svg.querySelectorAll('[data-branch-from="node-1"]'));
      expect(forks).toHaveLength(2);
      expect(
        new Set(forks.map((g) => g.firstElementChild!.getBoundingClientRect().left)).size,
      ).toBe(2);
      for (const branch of tree.querySelectorAll("[data-dispatch-block]")) {
        expect(branch.getBoundingClientRect().left - trunk.left).toBeGreaterThanOrEqual(16);
        expect(branch.scrollWidth).toBeLessThanOrEqual(branch.clientWidth + 1);
      }
      for (const label of tree.querySelectorAll("[data-branch-title]")) {
        const rect = label.getBoundingClientRect();
        for (const g of branches) expect(g.getBoundingClientRect().right).toBeLessThan(rect.left);
      }
      for (const g of branches) {
        const target = tree.querySelector(
          `[data-causal-node="${g.getAttribute("data-branch-to")}"]`,
        )!;
        const arrow = g.lastElementChild!.getBoundingClientRect();
        const row = target.getBoundingClientRect();
        expect(Math.abs(row.left - arrow.right)).toBeLessThan(6);
        expect(arrow.top).toBeGreaterThan(row.top + 5);
        expect(arrow.bottom).toBeLessThan(row.top + 30);
      }
      expect(
        new Set(Array.from(branches, (g) => getComputedStyle(g).stroke)).size,
      ).toBeGreaterThanOrEqual(3);
      expect(svg.querySelectorAll("path[stroke-dasharray]").length).toBeGreaterThan(0);
      expect(svg.querySelectorAll('path:not([stroke-dasharray])[d*="Q"]').length).toBeGreaterThan(
        0,
      );
      for (const edge of svg.querySelectorAll("path, circle")) {
        const r = edge.getBoundingClientRect();
        expect(r.left).toBeGreaterThanOrEqual(bounds.left + 1);
        expect(r.right).toBeLessThanOrEqual(bounds.right - 1);
        expect(r.top).toBeGreaterThanOrEqual(bounds.top + 1);
        expect(r.bottom).toBeLessThanOrEqual(bounds.bottom - 1);
      }
      expect(tree.scrollWidth).toBeLessThanOrEqual(tree.clientWidth + 1);
    };
    await vi.waitFor(assertBranches);
    const branchRing = tree.querySelector(
      '[data-causal-node="node-5"] [data-worker-status="running"] > svg',
    )!;
    expect(getComputedStyle(branchRing).animationIterationCount).toBe("infinite");
    await persistClientSettingsPatch({ motionMode: "power-saver" });
    await vi.waitFor(() => expect(branchRing.getAnimations()).toHaveLength(0));
    await persistClientSettingsPatch({ motionMode: "performance" });
    await vi.waitFor(() => expect(branchRing.getAnimations()[0]?.playState).toBe("running"));
    if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
      console.info(
        "Readable tree",
        JSON.stringify({
          page: location.origin,
          title: document.title,
          language,
          overlay: !!document.querySelector("vite-error-overlay"),
          width: tree.clientWidth,
          rows: tree.querySelectorAll("[data-causal-node]").length,
          indent:
            firstBranch.getBoundingClientRect().left -
            tree.querySelector('[data-causal-node="node-1"]')!.getBoundingClientRect().left,
          rails: Array.from(tree.querySelectorAll("g[data-branch-from]")).map((g) => [
            g.getAttribute("data-branch-from"),
            g.getAttribute("data-branch-to"),
            g.firstElementChild!.getBoundingClientRect().left - tree.getBoundingClientRect().left,
          ]),
          details,
        }),
      );
    }
    await shot("timeline");
    useRightPanelStore.getState().setMaximized(root, true);
    await vi.waitFor(() => expect(tree.clientWidth).toBeGreaterThan(800));
    await vi.waitFor(assertBranches);
    await shot("full");
    useRightPanelStore.getState().setMaximized(root, false);
    await vi.waitFor(() => expect(tree.clientWidth).toBeLessThan(800));
    tree.style.width = "320px";
    await vi.waitFor(assertBranches);
    await shot("narrow");
    tree.style.removeProperty("width");
    await screen
      .getByRole("combobox", { name: zh ? "聚焦模式" : "Focus mode" })
      .selectOptions("focus");
    await vi.waitFor(() => expect(tree.querySelector("[data-dispatch-block]")).toBeNull());
    expect(tree.textContent).toContain(rows[3]!.previewText);
    expect(tree.textContent).toContain("P95");
    expect(tree.textContent).not.toContain("120");
    expect(details).toBe(0);
    await shot("focus");
    await screen
      .getByRole("combobox", { name: zh ? "聚焦模式" : "Focus mode" })
      .selectOptions("all");
    const dispatchRow = screen.container.querySelector<HTMLElement>('[data-causal-node="node-2"]')!;
    const disclosure = page.elementLocator(dispatchRow.querySelector("[data-branch-title]")!);
    await page
      .elementLocator(dispatchRow)
      .click({ position: { x: dispatchRow.clientWidth - 12, y: dispatchRow.clientHeight - 9 } });
    await expect
      .element(
        screen.getByText(
          zh ? /使用原始记录重新计算两轮延迟分布/ : /Recalculate both distributions/,
        ),
      )
      .toBeVisible();
    await expect.element(screen.getByText(/latency\.csv/)).toBeVisible();
    expect(details).toBe(2);
    expect(dispatchRow.textContent).toContain(zh ? "剔除了 3 条" : "Removed 3 warm-up");
    expect(dispatchRow.textContent).not.toMatch(/\*\*|\/Users\/|https?:\/\//);
    expect(detailReads).toHaveLength(2);
    expect(detailReads).toContainEqual(
      expect.objectContaining({ nodeId: "node-2", includeToolTrace: false }),
    );
    expect(detailReads).toContainEqual(
      expect.objectContaining({ nodeId: "node-4", includeToolTrace: true }),
    );
    expect(dispatchRow.querySelector("details")?.open).toBe(false);
    expect(dispatchRow.querySelector("pre")).toBeNull();
    await vi.waitFor(assertBranches);
    await shot("expanded");
    tree.style.width = "320px";
    await vi.waitFor(assertBranches);
    await shot("narrow-expanded");
    tree.style.removeProperty("width");
    const tools = page.elementLocator(dispatchRow.querySelector("details > summary")!);
    await tools.click();
    await expect.element(screen.getByText("read · completed")).toBeVisible();
    expect(details).toBe(2);
    await screen.getByText("read · completed").click();
    await expect.element(screen.getByText("baseline.csv")).toBeVisible();
    await shot("detail");
    await vi.waitFor(assertBranches);
    await tools.click();
    await disclosure.click();
    await expect.element(screen.getByText(/latency\.csv/)).not.toBeInTheDocument();
    await disclosure.click();
    await expect.element(screen.getByText(/latency\.csv/)).toBeVisible();
    expect(details).toBe(2);
    await screen.getByRole("combobox", { name: zh ? "版本" : "Version" }).selectOptions("1");
    await expect.element(screen.getByText(snapshotNode.title)).toBeVisible();
    await shot("snapshot");
    if (!zh) {
      await screen.getByRole("combobox", { name: "Version" }).selectOptions("");
      await screen.getByText("1 unclaimed message").click();
      await screen.getByRole("button", { name: "Claim here" }).click();
      await vi.waitFor(() =>
        expect(actions).toContainEqual(
          expect.objectContaining({ action: "claim_node", targetCardId: cardId }),
        ),
      );
    }
    await screen.getByRole("button", { name: zh ? "返回列表" : "Back to tasks" }).click();
    await vi.waitFor(() => expect(subs).toBe(1));
    useRightPanelStore.getState().openProjectView(root, "context");
    await vi.waitFor(() => expect(subs).toBe(0));
    const filesReads = reads;
    burst();
    expect(reads).toBe(filesReads);
    useRightPanelStore.getState().openProjectView(root, "tasks");
    await vi.waitFor(() => expect(subs).toBe(1));
    useRightPanelStore.getState().close(root);
    await vi.waitFor(() => expect(subs).toBe(0));
    const closedReads = reads;
    burst();
    expect(reads).toBe(closedReads);
    useRightPanelStore.getState().openProjectView(root, "tasks");
    await vi.waitFor(() => expect(subs).toBe(1));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.waitFor(() => expect(subs).toBe(0));
      await vi.waitFor(() =>
        expect(document.documentElement.hasAttribute("data-motion-paused")).toBe(true),
      );
      const idleReads = reads;
      burst();
      expect(reads).toBe(idleReads);
      if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
        const perf = cdp();
        await perf.send("Performance.enable");
        const snapshot = async () => {
          const result = await perf.send("Performance.getMetrics");
          return Object.fromEntries(result.metrics.map((m) => [m.name, m.value]));
        };
        const start = await snapshot();
        // oxlint-disable-next-line t3code/no-real-time-wait-in-tests, t3code/no-frame-waits-in-browser-tests -- fixed CDP sampling interval for opt-in renderer measurements after the unsubscribe assertion.
        await new Promise((resolve) => setTimeout(resolve, 300));
        const end = await snapshot();
        console.warn(
          "task board hidden sample",
          JSON.stringify({
            language,
            subscriptions: subs,
            boardReads: reads - idleReads,
            elapsedMs: 1000 * (end.Timestamp! - start.Timestamp!),
            rendererTaskMs: 1000 * (end.TaskDuration! - start.TaskDuration!),
            heapUsedBytes: end.JSHeapUsedSize,
          }),
        );
        await perf.send("Performance.disable");
      }
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
    }
    await vi.waitFor(() => expect(subs).toBe(1));
    if (zh) {
      await board.click();
      await expect.element(screen.getByRole("combobox", { name: "聚焦模式" })).toBeVisible();
    }
    await screen
      .getByRole("button", { name: new RegExp(worker.title) })
      .last()
      .click();
    await expect
      .element(screen.getByRole("combobox", { name: zh ? "聚焦模式" : "Focus mode" }))
      .not.toBeInTheDocument();
    const editor = screen.getByTestId("composer-editor").last();
    await expect.element(editor).toBeVisible();
    const pane = editor.element().closest("[data-side-chat-pane]");
    expect(pane).not.toBeNull();
    expect(pane?.textContent).not.toMatch(
      /当前回复将同步至|归属任务|仅原聊|待认领|当前任务 ·|Task attribution|Reply will sync|Keep in chat|unclaimed message|Discussing task/,
    );
    expect(
      pane?.querySelector('select[aria-label="归属任务"],select[aria-label="Task attribution"]'),
    ).toBeNull();
    await vi.waitFor(() => expect(subs).toBe(0));
    const previous = reads;
    const text = zh ? "请核对两轮采样结果" : "Check tail latency";
    await editor.fill(text);
    await editor.click();
    await shot("composer");
    let launches = 0;
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node instanceof HTMLElement && node.matches(".sakuga-launch")) launches++;
        }
      }
    });
    observer.observe(document.body, { childList: true });
    try {
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => {
        const sent = dispatchedCommands().findLast(
          (command) => command.type === "message.dispatch",
        );
        expect(sent).toMatchObject({ type: "message.dispatch", threadId: worker.id, text });
        expect(sent).not.toHaveProperty("taskChatOnly", true);
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches && document.hasFocus())
          expect(launches).toBe(zh ? 1 : 0);
      });
      if (zh) await shot("launch");
    } finally {
      observer.disconnect();
    }
    burst();
    expect(reads).toBe(previous);
    expect(childReads).toBe(0);
  },
);

it("moves delivered and interrupted tasks between sections and reopens the next revision", async () => {
  const main = threadWithHistory("status-board", 1);
  using _env = installFakeEnvironment([main], {
    acceptCommands: true,
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "zh-CN",
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  const root = { environmentId: ENVIRONMENT_ID, threadId: main.id };
  const member = (title: string, status: string) => ({
    threadId: title,
    title,
    status,
    activeRunId: null,
  });
  const backup = {
    cardId: "backup",
    dispositionKey: "assignment-backup",
    number: 3,
    title: "3090 比赛资料备份至 2080Ti 并清理重复内容",
    revisionNum: 1,
    status: "open",
    summary: "",
    updatedAt: "2026-12-14",
    members: [member("官方提交入口与截止时间核实", "interrupted")],
  };
  const deploy = {
    ...backup,
    dispositionKey: "assignment-deploy",
    cardId: "deploy",
    number: 2,
    title: "2080Ti 部署 B02 提交环境",
    members: [
      member("11.15 新版附件与提交规范独立核对", "completed"),
      member("赛题附件与现有提交材料核对", "completed"),
    ],
  };
  let cards = [backup, deploy];
  let submitted: string | null = null;
  using _settings = answerRpc(
    "server.updateSettings",
    (input: {
      patch: {
        projectCoordinators?: Record<string, ProjectCoordinator>;
      };
    }) => {
      const patch = input.patch.projectCoordinators?.[PROJECT_ID];
      const value = patch?.taskDispositions?.[backup.dispositionKey];
      if (value) {
        cards =
          value === "deleted"
            ? cards.filter((c) => c.cardId !== backup.cardId)
            : cards.map((c) =>
                c.cardId === backup.cardId
                  ? {
                      ...c,
                      status:
                        typeof value === "object" && value.snoozedUntil > 0 ? "snoozed" : "open",
                    }
                  : c,
              );
        Queue.offerUnsafe(changes!, ++seq);
      }
      if (patch?.taskSubmissions) submitted = patch.taskSubmissions["r/revision"] ?? null;
      return Effect.succeed({} as never);
    },
  );
  let changes: Queue.Queue<number>;
  let seq = 0;
  using _changes = answerRpc("core.taskBoardChanges", () =>
    Stream.unwrap(
      Effect.gen(function* () {
        changes = yield* Queue.unbounded<number>();
        return Stream.fromQueue(changes);
      }),
    ),
  );
  using _board = answerRpc("core.taskBoard", (input: CoreTaskBoardInput) =>
    Effect.succeed({
      tasks: cards,
      taskTotal: cards.length,
      open: [],
      ...(!input.timeline && input.activityTaskId
        ? {
            open: [
              {
                id: backup.cardId,
                title: backup.title,
                state: "open",
                executing: false,
                rootThreadId: main.id,
              },
            ],
            activity: {
              entries: [
                {
                  id: "comment/revision",
                  kind: "request",
                  discussion: {
                    memberId: "revision",
                    threadId: main.id,
                    environmentId: null,
                    title: "复核",
                    question: "核对一下",
                    reply: "已核对",
                    status: "completed",
                    entryId: "r/revision",
                    revision: "v-review",
                    at: "2026-12-14T12:01:00Z",
                    startedAt: "2026-12-14T12:00:00Z",
                  },
                },
              ],
              total: 1,
            },
          }
        : {}),
      selectedCard: cards.find((c) => c.cardId === input.activityTaskId),
      closed: [],
      closedTotal: cards.filter((c) => c.status === "completed").length,
      nextWakeAt: null,
      nodes: [],
      nodeTotal: 0,
    }),
  );
  using _manage = answerRpc("core.taskManage", (input: CoreTaskManageInput) => {
    const reopen = input.action === "reopen_task";
    expect(input.action).toBe(reopen ? "reopen_task" : "complete_task");
    expect(input.cardId).toBe(backup.cardId);
    cards = cards.map((c) =>
      c.cardId === input.cardId
        ? {
            ...c,
            status: reopen ? "in_progress" : "completed",
            revisionNum: c.revisionNum + Number(reopen),
          }
        : c,
    );
    Queue.offerUnsafe(changes!, ++seq);
    return Effect.succeed({ rootThreadId: main.id, cardId: input.cardId });
  });
  await page.viewport(1400, 960);
  useRightPanelStore.getState().openProjectView(root, "tasks");
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  const open = screen.getByRole("button", { name: /3090 比赛资料/ });
  const shot = async (name: string) => {
    if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
      await page.screenshot({ path: `node_modules/.cache/task-timeline/status-${name}.png` });
  };
  await expect.element(open).toBeVisible();
  await shot("list");
  await open.click();
  await expect.element(button("标记完成")).toBeVisible();
  await expect.element(button("任务管理")).not.toBeInTheDocument();
  await shot("detail");
  await button("返回列表").click();
  const section = (name: string) =>
    screen.getByRole("heading", { name }).element().closest("section")!;
  const active = () => section("进行中 / 待处理");
  const history = () => section("已完成 / 历史");
  await vi.waitFor(() => expect(active().textContent).toContain(deploy.title));
  cards = [backup, { ...deploy, status: "completed" }];
  Queue.offerUnsafe(changes!, ++seq);
  await vi.waitFor(() => expect(history().textContent).toContain(deploy.title));
  await shot("calibrated");
  await page.elementLocator(active()).getByRole("button", { name: "标记完成" }).click();
  await vi.waitFor(() => expect(history().textContent).toContain(backup.title));
  await shot("completed");
  await page
    .elementLocator(open.element().closest("article")!)
    .getByRole("button", { name: "重开任务" })
    .click();
  await vi.waitFor(() => expect(active().textContent).toContain(backup.title));
  await vi.waitFor(() => expect(active().textContent).toContain("v2 修订"));
  await shot("reopened");
  await open.click();
  await button("标记完成").click();
  await expect.element(button("重开任务")).toBeVisible();
  await shot("detail-completed");
  await button("重开任务").click();
  await expect.element(button("标记完成")).toBeVisible();
  await vi.waitFor(() =>
    expect(screen.getByRole("combobox", { name: "版本" }).element().textContent).toContain(
      "当前 v3",
    ),
  );
  expect(seq).toBe(5);
  await button("返回列表").click();
  const menu = () =>
    page
      .elementLocator(open.element().closest("article")!)
      .getByRole("button", { name: "更多任务操作" });
  await menu().click();
  await page.getByRole("menuitem", { name: "一小时后再看" }).click();
  await vi.waitFor(() => expect(section("稍后").textContent).toContain(backup.title));
  await menu().click();
  await page.getByRole("menuitem", { name: "移回待办" }).click();
  await vi.waitFor(() => expect(active().textContent).toContain(backup.title));
  await open.click();
  await screen.getByText("证据与复核", { exact: true }).click();
  await button("提交修订").click();
  await vi.waitFor(() => expect(submitted).toBe("v-review"));
  await shot("review");
  await button("更多任务操作").click();
  await shot("actions");
  await page.getByRole("menuitem", { name: "从任务板移除" }).click();
  await expect.element(open).not.toBeInTheDocument();
  await vi.waitFor(() => expect(history().textContent).toContain(deploy.title));
});
