import "~/index.css";
import { selectActiveRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useDiffPanelStore } from "~/diffPanelStore";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  assistantItem,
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

it("opens the main chat without a dashboard and keeps linked discussions and their drafts", async () => {
  await page.viewport(1440, 900);
  const main = { ...threadWithHistory("project-main", 1), title: "Research workspace" };
  const child = { ...threadWithHistory("project-review", 1), title: "Review experiment results" };
  const second = { ...threadWithHistory("project-plan", 1), title: "Plan next experiment" };
  const notes = {
    ...threadWithHistory("project-side-notes", 1),
    title: "Working notes",
    sideChatOf: child.id,
  };
  const otherId = ProjectId.make("field-notes");
  const other = {
    ...threadWithHistory("notes-main", 1),
    title: "Field notebook",
    projectId: otherId,
  };
  using _environment = installFakeEnvironment([main, child, second, notes, other], {
    projectRoots: { [PROJECT_ID]: main.id, [otherId]: other.id },
    extraProjects: [{ id: otherId, title: "Field notes" }],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const path = `/${ENVIRONMENT_ID}/${main.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const workspaceMenu = screen.getByRole("button", { name: "Project workspace", exact: true });
  async function openProjectTool(name: string) {
    await workspaceMenu.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  const left = screen.getByRole("navigation", { name: "Project conversations" });
  const discussions = screen.getByRole("region", { name: "Discussions" });
  const mainEditor = screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true });
  await expect.element(mainEditor).toBeVisible();
  await expect.element(discussions).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("region", { name: "Project overview" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "查看过程" })).not.toBeInTheDocument();
  await openProjectTool("Discussions");
  const filter = discussions.getByRole("button", { name: "Filter discussions" });
  await filter.click();
  await expect
    .element(page.getByRole("menuitemradio", { name: "Needs your input" }))
    .not.toBeInTheDocument();
  await page.getByRole("menuitemradio", { name: "Archived", exact: true }).click();
  await filter.click();
  await page.getByRole("menuitemradio", { name: "All statuses", exact: true }).click();
  await mainEditor.fill("Keep this draft");
  await expect
    .element(left.getByRole("button", { name: other.title, exact: true }))
    .not.toBeInTheDocument();
  await discussions.getByRole("link", { name: child.title, exact: true }).click();
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true }))
    .toBeVisible();
  await expect.element(mainEditor).toHaveTextContent("Keep this draft");
  await left.getByRole("button", { name: second.title, exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`);
  const planEditor = screen.getByRole("textbox", { name: `Message ${second.title}`, exact: true });
  await expect.element(planEditor).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true }))
    .toBeVisible();
  await planEditor.fill("Keep the plan");
  await left.getByRole("button", { name: child.title, exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${child.id}`);
  await expect
    .element(left.getByRole("button", { name: child.title, exact: true }))
    .toHaveAttribute("aria-current", "page");
  await expect
    .element(discussions.getByRole("button", { name: child.title, exact: true }))
    .toHaveAttribute("aria-disabled", "true");
  await expect
    .poll(
      () =>
        screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true }).elements()
          .length,
    )
    .toBe(1);
  await left.getByRole("button", { name: second.title, exact: true }).click();
  await expect.element(planEditor).toHaveTextContent("Keep the plan");
  await openProjectTool("Context");
  await expect.element(screen.getByRole("heading", { name: "Source files" })).toBeVisible();
  await screen.getByRole("button", { name: "Add panel surface", exact: true }).click();
  await page.getByRole("menuitem", { name: "Custom views", exact: true }).click();
  await expect.element(screen.getByRole("button", { name: "Pin a file" })).toBeVisible();
  await openProjectTool("Discussions");
  await expect
    .element(discussions.getByRole("link", { name: child.title, exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Return to project split" }).click();
  await expect.poll(() => router.state.location.pathname).toBe(path);
  await expect.element(mainEditor).toHaveTextContent("Keep this draft");
  await expect.element(planEditor).toHaveTextContent("Keep the plan");
  await left.getByRole("button", { name: notes.title, exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${notes.id}`);
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${notes.title}`, exact: true }))
    .toBeVisible();
  await left.getByRole("button", { name: main.title, exact: true }).click();
  await expect.element(mainEditor).toHaveTextContent("Keep this draft");
  expect(router.state.location.pathname).toBe(path);
  await screen.getByRole("combobox", { name: /切换项目|Switch project/ }).click();
  await page.getByRole("option", { name: /Field notes/ }).click();
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${other.title}`, exact: true }))
    .toBeVisible();
  await expect
    .element(left.getByRole("button", { name: child.title, exact: true }))
    .not.toBeInTheDocument();
});

it("shows the dispatch and legacy completion as sentences linking to the worker", async () => {
  await page.viewport(1440, 900);
  const worker = threadWithHistory("model-studio", 1);
  const run = worker.runs[0]!;
  const child = {
    ...worker,
    messages: [
      {
        id: MessageId.make("model-studio-assistant-0"),
        threadId: worker.id,
        runId: run.id,
        nodeId: null,
        createdBy: "agent" as const,
        creationSource: "provider" as const,
        role: "assistant" as const,
        text: "The model is ready",
        streaming: false,
        attachments: [],
        createdAt: run.completedAt!,
        updatedAt: run.completedAt!,
      },
    ],
    checkpoints: [
      {
        id: CheckpointId.make("worker-checkpoint"),
        threadId: worker.id,
        scopeId: CheckpointScopeId.make("worker-scope"),
        runId: run.id,
        nodeId: NodeId.make("worker-node"),
        parentCheckpointId: null,
        ordinalWithinScope: 1,
        appRunOrdinal: 1,
        ref: CheckpointRef.make("refs/checkpoints/worker"),
        status: "ready" as const,
        files: [{ path: "rotation.ts", kind: "modified", additions: 2, deletions: 1 }],
        capturedAt: run.completedAt!,
      },
    ],
  };
  const original = threadWithHistory("workspace-main", 2);
  const dispatch = original.runs[0]!.id;
  const wake = original.runs[1]!.id;
  const aside = assistantItem(
    original.id,
    dispatch,
    "routing",
    1,
    "Private model selection and quota",
  );
  const taskId = NodeId.make("make-model");
  const task: OrchestrationV2TurnItem = {
    ...aside,
    id: TurnItemId.make("assignment"),
    ordinal: 2,
    type: "subagent",
    origin: "app_owned",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    subagentId: taskId,
    childThreadId: child.id,
    title: child.title,
    prompt: "Dispatch: The model is taking shape in [[worker]].\nPrivate handoff",
    result: "Internal worker report with a list of changed files",
  };
  const notice: OrchestrationV2TurnItem = {
    ...aside,
    id: TurnItemId.make("wake"),
    ordinal: 3,
    runId: wake,
    type: "notification",
    outcome: "completed",
    source: { kind: "delegated_task", taskIds: [taskId], childThreadId: child.id },
    summary: "Internal completion receipt",
  };
  const main = {
    ...original,
    items: [
      original.items[0]!,
      aside,
      task,
      notice,
      assistantItem(
        original.id,
        wake,
        "done",
        4,
        "The interactive model is ready to rotate.\n\nImplementation and file changes from the old client",
      ),
    ],
  };
  using _environment = installFakeEnvironment([main, child], {
    projectRoots: { [PROJECT_ID]: main.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText(/The model is taking shape in/)).toBeVisible();
  await expect.element(screen.getByText(/The interactive model is ready to rotate/)).toBeVisible();
  const links = screen.getByRole("link", { name: /Thread model-studio.*Completed/i });
  await expect.element(links.nth(1)).toBeVisible();
  expect(links.elements()).toHaveLength(2);
  for (const hidden of [
    "Private model selection",
    "Internal worker report",
    "Internal completion receipt",
    "Implementation and file changes",
  ]) {
    expect(screen.container.textContent).not.toContain(hidden);
  }
  const mainEditor = screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true });
  await mainEditor.fill("Keep my draft");
  for (const index of [0, 1]) {
    await links.nth(index).click();
    const editor = screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true });
    await expect.element(editor).toBeVisible();
    expect(
      editor.element().closest("[data-side-chat-pane]")?.getAttribute("data-side-chat-pane"),
    ).toBe(child.id);
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
    await expect.element(mainEditor).toHaveTextContent("Keep my draft");
  }
  await expect
    .element(screen.getByRole("button", { name: child.title + " · Completed", exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Worker tools", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "Thread details" }).click();
  const resources = page.getByRole("dialog").getByRole("button", { name: "Project resources" });
  await resources.click();
  await page.getByRole("menuitem", { name: "Project folders", exact: true }).click();
  expect(
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, {
      environmentId: ENVIRONMENT_ID,
      threadId: child.id,
    })?.kind,
  ).toBe("files");
  await userEvent.keyboard("{Escape}");
  const diff = screen.getByRole("button", { name: "Open diff", exact: true });
  await expect.element(diff).toBeVisible();
  expect(diff.element().closest("[data-side-chat-pane]")?.getAttribute("data-side-chat-pane")).toBe(
    child.id,
  );
  await diff.click();
  await expect.element(screen.getByRole("button", { name: /Diff scope/i })).toBeVisible();
  expect(
    useDiffPanelStore.getState().byThreadKey[
      scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: child.id })
    ],
  ).toMatchObject({ kind: "turn", turnId: run.id, filePath: "rotation.ts" });
  await expect.element(mainEditor).toHaveTextContent("Keep my draft");
});
