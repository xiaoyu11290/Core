import { createMemoryHistory } from "@tanstack/react-router";
import {
  WS_METHODS,
  coreExchangeMessage,
  ProjectId,
  type CoreCoordinationAction,
  type CoreCoordinationQuery,
  type CoreCoordinationView,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { setTheme } from "~/hooks/useTheme";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("retains a draft and previews exactly the selected reply before a separate return confirmation", async () => {
  const other = ProjectId.make("measurements");
  const root = threadWithHistory("paper", 1);
  const target = { ...threadWithHistory("metrics", 1), projectId: other };
  using _environment = installFakeEnvironment([root, target], {
    coreWorkbench: true,
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: root.id, [other]: target.id },
    extraProjects: [{ id: other, title: "实验结果", pinnedAt: null }],
  });
  const projects = [
    { id: PROJECT_ID, title: "render", rootThreadId: root.id },
    { id: other, title: "实验结果", rootThreadId: target.id },
  ];
  const detail: NonNullable<CoreCoordinationView["detail"]> = {
    id: "exchange-123",
    version: 2,
    from: { projectId: PROJECT_ID, threadId: root.id },
    to: { projectId: other, threadId: target.id },
    request: {
      text: "核对实验数据",
      evidence: [],
      approvedText: coreExchangeMessage("request", { text: "核对实验数据", evidence: [] }),
    },
    response: null,
    status: "waiting",
    execution: "ready",
    createdAt: 10,
    updatedAt: 20,
    summary: "核对实验数据",
    requestRunId: null,
    returnRunId: null,
    error: null,
    events: [],
  };
  const evidence: CoreCoordinationView["evidence"] = [
    {
      id: "r/result",
      kind: "answer",
      title: "核对结果",
      excerpt: "已核对 32 组结果",
      revision: "first",
      truncated: false,
    },
    {
      id: "r/appendix",
      kind: "report",
      title: "另一报告",
      excerpt: "没有授权的附件说明",
      revision: "second",
      truncated: false,
    },
  ];
  const sent: CoreCoordinationAction["operation"][] = [];
  using _query = answerRpc(WS_METHODS.coreCoordinationQuery, (input: CoreCoordinationQuery) => {
    const inbox = input.view === "inbox";
    const request: CoreCoordinationView["items"][number] = {
      id: "exchange:" + detail.id,
      kind: "exchange",
      exchangeId: detail.id,
      projectId: other,
      threadId: target.id,
      title: detail.summary,
      detail: "等待确认回传",
      dueAt: null,
      completedAt: null,
      snoozedUntil: null,
      updatedAt: 20,
      version: 0,
    };
    const value: CoreCoordinationView = {
      projects,
      items: inbox ? [request] : [],
      exchanges: inbox ? [] : [detail],
      counts: { attention: 1, completed: 0, later: 0, running: 0, overdue: 0 },
      offset: 0,
      total: 1,
      nextOffset: null,
      nextWakeAt: null,
      evidence: input.evidenceProjectId === other ? evidence : [],
      unavailable: [],
      ...(input.exchangeId === detail.id ? { detail } : {}),
    };
    return Effect.succeed(value);
  });
  using _actions = answerRpc(
    WS_METHODS.coreCoordinationAction,
    ({ operation }: CoreCoordinationAction) =>
      Effect.sync(() => {
        sent.push(operation);
        return { id: operation.id, version: 3, status: "returned" };
      }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "zh",
    appLocale: "zh-CN",
    panelAnimationDurationMs: 0,
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  startI18n();
  await whenLocaleReady();
  setTheme("light");
  await page.viewport(1120, 860);
  const router = getRouter(
    createMemoryHistory({
      initialEntries: [
        "/workbench?section=inbox&environmentId=" + ENVIRONMENT_ID + "&projectId=" + PROJECT_ID,
      ],
    }),
  );
  await router.load();
  // AppRoot owns the workbench route and dialog portals.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  await expect.element(button("查看协作")).toBeVisible();
  await button("查看协作").click();
  await expect.element(button("选择回传内容")).toBeVisible();
  await button("选择回传内容").click();
  const modal = page.getByRole("dialog");
  const note = modal.getByRole("textbox", { name: "回传说明" });
  await expect.element(note).toBeVisible();
  await note.fill("按指定口径回传。");
  const evidenceOption = modal.getByRole("checkbox", { name: /核对结果/ });
  await evidenceOption.click();
  await userEvent.keyboard("{Escape}");
  await button("继续编辑").click();
  await expect.element(note).toHaveValue("按指定口径回传。");
  await expect.element(evidenceOption).toBeChecked();
  await page.viewport(420, 850);
  await modal.getByRole("button", { name: "预览完整消息" }).click();
  await expect.element(modal.getByText(/已核对 32 组结果/)).toBeVisible();
  await expect.element(modal.getByText(/没有授权的附件说明/)).not.toBeInTheDocument();
  await vi.waitFor(() => {
    const dialog = modal.element();
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth + 1);
  });
  expect(sent).toEqual([]);
  await modal.getByRole("button", { name: "确认回传" }).click();
  await vi.waitFor(() =>
    expect(sent).toEqual([
      {
        kind: "respond",
        id: detail.id,
        version: 2,
        confirmed: true,
        approvedText: coreExchangeMessage("response", {
          text: "按指定口径回传。",
          evidence: [evidence[0]!],
        }),
        packet: { text: "按指定口径回传。", evidence: [evidence[0]] },
      },
    ]),
  );
});
