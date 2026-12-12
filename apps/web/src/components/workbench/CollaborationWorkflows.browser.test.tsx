import { createMemoryHistory } from "@tanstack/react-router";
import {
  WS_METHODS,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type CoreWorkflowRun,
  type CoreWorkflowsAction,
  type CoreWorkflowsQuery,
  type CoreWorkflowsView,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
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

it("keeps edits, confirms the full group once and opens the failed step for a separate retry", async () => {
  const root = threadWithHistory("workflow-root", 1);
  using _env = installFakeEnvironment([root], {
    coreWorkbench: true,
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: root.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "zh",
    appLocale: "zh-CN",
    panelAnimationDurationMs: 0,
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  startI18n();
  await whenLocaleReady();
  const instanceId = ProviderInstanceId.make("codex");
  const a = { instanceId, model: "writer" },
    b = { instanceId, model: "editor" };
  const steps = ["材料梳理", "独立核查", "汇总"].map((title, index) => ({
    id: "s" + index,
    title,
    goal: "目标" + index,
    deliverable: title + ".md",
    acceptance: "逐项核对",
    review: index === 2,
    model: null,
    dependsOn: index === 2 ? ["s0", "s1"] : [],
  }));
  const template = {
    id: "paper",
    name: "论文阅读",
    builtin: true,
    revision: 1,
    description: "核对论文材料和证据",
    steps,
  };
  const modelChoices = [a, b].map((model) => ({ ...model, label: model.model, provider: "Codex" }));
  const base = {
    projectId: PROJECT_ID,
    rootThreadId: root.id,
    runtimeMode: "approval-required" as const,
    workspaceRoot: "/work",
    maxParallel: 2,
  };
  const view: CoreWorkflowsView = {
    templates: [template],
    models: modelChoices,
    runtimeMode: base.runtimeMode,
    workspaceRoot: base.workspaceRoot,
    maxParallel: 2,
    runs: [],
    total: 0,
    run: null,
  };
  const sent: CoreWorkflowsAction[] = [];
  const runId = "flow_" + "a".repeat(64);
  using _query = answerRpc(WS_METHODS.coreWorkflowsQuery, (input: CoreWorkflowsQuery) => {
    if (!input.runId) return Effect.succeed(view);
    const run: CoreWorkflowRun = {
      ...base,
      id: runId,
      title: "报告检查",
      templateName: template.name,
      templateId: template.id,
      revision: 2,
      state: "failed",
      completed: 1,
      total: 3,
      updatedAt: 10,
      createdAt: 1,
      request: "请使用资料目录",
      steps: steps.map((step, index) => ({
        ...step,
        model: index === 1 ? b : a,
        state: index === 1 ? "failed" : index === 0 ? "completed" : "pending",
        result: index === 0 ? "已梳理材料。" : null,
        error: index === 1 ? "需要重新核对" : null,
        attempts:
          index === 2
            ? []
            : [
                {
                  threadId: ThreadId.make("worker" + index),
                  runId: RunId.make("run" + index),
                  started: 2,
                  finished: 9,
                  result: null,
                  model: index === 1 ? b : a,
                  feedback: null,
                  error: null,
                },
              ],
      })),
    };
    return Effect.succeed({ ...view, run, total: 1 });
  });
  using _submit = answerRpc(WS_METHODS.coreWorkflowsAction, (input: CoreWorkflowsAction) =>
    Effect.sync(() => {
      sent.push(input);
      return { runId };
    }),
  );
  await page.viewport(1180, 900);
  const router = getRouter(
    createMemoryHistory({
      initialEntries: [
        `/workbench?section=workflows&environmentId=${ENVIRONMENT_ID}&projectId=${PROJECT_ID}`,
      ],
    }),
  );
  await router.load();
  // AppRoot supplies the workbench route and dialog portals.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  const modal = page.getByRole("dialog");
  await button("复制并编辑").click();
  const editor = modal.getByRole("textbox", { name: "模板名称" });
  await editor.fill("阅读模板草稿");
  await userEvent.keyboard("{Escape}");
  await modal.getByRole("button", { name: "继续编辑" }).click();
  await expect.element(editor).toHaveValue("阅读模板草稿");
  await modal.getByRole("checkbox", { name: /汇总/ }).click();
  await modal.getByRole("button", { name: "保存模板" }).click();
  await expect.element(modal.getByText(/循环依赖/)).toBeVisible();
  await modal.getByRole("button", { name: "取消", exact: true }).click();
  await modal.getByRole("button", { name: "放弃修改" }).click();
  await screen.getByRole("textbox", { name: "本次任务" }).fill("请使用资料目录");
  await page.viewport(420, 850);
  await button("预览分工").click();
  await modal.getByText(/1\. 材料梳理/).click();
  await expect.element(modal.getByText(/材料梳理\.md/)).toBeVisible();
  await vi.waitFor(() =>
    expect(modal.element().scrollWidth).toBeLessThanOrEqual(modal.element().clientWidth + 1),
  );
  expect(sent).toHaveLength(0);
  await modal.getByRole("button", { name: "确认启动" }).click();
  await expect.element(button("重试这一步")).toBeVisible();
  expect(sent).toMatchObject([
    { action: "start", ...base, models: [a, b, a], confirmed: true, request: "请使用资料目录" },
  ]);
  await button("重试这一步").click();
  await expect.element(modal.getByText(/独立核查\.md/)).toBeVisible();
  expect(sent).toHaveLength(1);
  await modal.getByRole("button", { name: "确认重试" }).click();
  await vi.waitFor(() =>
    expect(sent[1]).toMatchObject({ action: "retry", runId, stepId: "s1", model: b, revision: 2 }),
  );
});
