import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { createMemoryHistory } from "@tanstack/react-router";
import type * as Context from "effect/Context";

import "~/index.css";
import { act, render } from "../../../test/render";
import { useSidebarPendingFileDropStore } from "../../sidebarPendingFileDropStore";
import { makeThreadFixture } from "../../test-fixtures";
import { ProjectDiscussionRow } from "./ProjectDiscussionRow";
import { useEnvironmentScope } from "../../state/session";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { projectTaskState } from "./projectTaskState";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage } from "../../i18n/messages";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  PROJECT_ID,
  runningRun,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";

vi.mock("../../state/session", { spy: true });
vi.mock("../../state/use-orchestration-command", { spy: true });
vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("keeps a completed worker proposal without opening the discussion or starting a turn", async () => {
  const thread = makeThreadFixture({ interactionMode: "plan", hasActionableProposedPlan: true });
  const command = vi.fn().mockResolvedValue(undefined);
  const open = vi.fn();
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(useOrchestrationCommand).mockReturnValue(command);
  await using screen = await render(
    <ul>
      <ProjectDiscussionRow
        discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
        provider={undefined}
        onOpen={open}
      />
    </ul>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Keep plan only" }));
  expect(command).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      threadId: thread.id,
      interactionMode: "default",
      dismissProposedPlans: true,
      createdAt: expect.any(String),
    },
  });
  expect(open).not.toHaveBeenCalled();
});

it("exposes model and status on keyboard focus and keeps the row menu separate from opening the discussion", async () => {
  const thread = makeThreadFixture({ title: "Review the measurements" });
  const open = vi.fn();
  const rest = vi.fn();
  await using screen = await render(
    <ul>
      <ProjectDiscussionRow
        discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
        provider={undefined}
        onOpen={open}
        onRest={rest}
      />
    </ul>,
  );
  const row = screen.getByRole("link", { name: thread.title });
  await expect.element(row).toHaveAccessibleDescription(/Not started · Codex · gpt-5\.4/);
  expect(row.element().querySelector('[data-worker-status="idle"]')).toBeTruthy();
  await userEvent.tab();
  await expect.element(row).toHaveFocus();
  await expect
    .element(page.getByRole("tooltip").getByText("Not started · Codex · gpt-5.4"))
    .toBeVisible();
  await userEvent.tab();
  const menu = screen.getByRole("button", { name: `Discussion actions · ${thread.title}` });
  await expect.element(menu).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await userEvent.click(page.getByRole("menuitem", { name: "Put discussion to rest" }));
  expect(rest).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  await userEvent.click(row);
  expect(open).toHaveBeenCalledOnce();
});

it("identifies the center conversation without reopening it from the right-hand list", async () => {
  const thread = makeThreadFixture({ title: "Review the measurements" });
  const open = vi.fn();
  await using screen = await render(
    <ul>
      <ProjectDiscussionRow
        discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
        provider={undefined}
        inCenter
        onOpen={open}
      />
    </ul>,
  );
  const row = screen.getByRole("button", { name: thread.title });
  await expect.element(row).toHaveAttribute("aria-disabled", "true");
  await expect.element(row).toHaveAttribute("aria-current", "page");
  await expect.element(row).toHaveAccessibleDescription(/Current conversation/);
  await userEvent.tab();
  await expect.element(row).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(open).not.toHaveBeenCalled();
});

it("offers a direct link to the full approval interface on compact discussion rows", async () => {
  const thread = makeThreadFixture({ title: "Review", hasPendingApprovals: true });
  await using screen = await render(
    <ul>
      <ProjectDiscussionRow
        compact
        discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
        provider={undefined}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  await expect
    .element(screen.getByRole("link", { name: "Review request" }))
    .toHaveAttribute("href", `/${thread.environmentId}/${thread.id}`);
});

it("leaves other discussion rows outside the composer drop target", async () => {
  const source = makeThreadFixture({ id: ThreadId.make("source"), title: "Measurements" });
  const target = makeThreadFixture({ id: ThreadId.make("target"), title: "Report" });
  await using screen = await render(
    <ul>
      {[source, target].map((thread) => (
        <ProjectDiscussionRow
          key={thread.id}
          discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
          provider={undefined}
          onOpen={vi.fn()}
        />
      ))}
    </ul>,
    { router: `/${target.environmentId}/${target.id}` },
  );
  const dataTransfer = new DataTransfer();
  await act(() => {
    for (const [type, thread] of [
      ["dragstart", source],
      ["drop", target],
    ] as const) {
      screen
        .getByRole("link", { name: thread.title })
        .element()
        .dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    }
  });
  const store = useSidebarPendingFileDropStore.getState();
  expect(
    store.consumePendingFileDrop({ environmentId: target.environmentId, threadId: target.id }),
  ).toBeNull();
});

it("shows the Chinese archive consequence without truncation before a narrow-screen selection", async () => {
  await page.viewport(320, 600);
  const thread = makeThreadFixture({ title: "校对表格" });
  const archive = vi.fn();
  const hint =
    "Core 会保留聊天记录并关闭已有的访客共享。排队中的消息会取消，恢复讨论后也不会发送。";
  await using screen = await render(
    <WebI18nContext
      value={{
        locale: "zh-CN",
        appLocale: "zh-CN",
        setAppLocale: () => {},
        t: (key, values) => translateWebMessage("zh-CN", key, values),
      }}
    >
      <ul>
        <ProjectDiscussionRow
          discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
          provider={undefined}
          onArchive={archive}
        />
      </ul>
    </WebI18nContext>,
  );
  const trigger = screen.getByRole("button", { name: /校对表格/ });
  (trigger.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  const archiveItem = page.getByRole("menuitem", { name: "归档讨论", exact: true });
  await expect.element(archiveItem).toHaveAccessibleDescription(hint);
  const text = archiveItem.getByText(hint, { exact: true });
  await expect.element(text).toBeVisible();
  const box = text.element();
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
  expect(box.getBoundingClientRect().right).toBeLessThanOrEqual(320);
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger).toHaveFocus();
  expect(archive).not.toHaveBeenCalled();
});

it("explains archive on the real discussion menu before dispatching only for the chosen worker", async () => {
  vi.mocked(useOrchestrationCommand).mockRestore();
  vi.mocked(useEnvironmentScope).mockRestore();
  await page.viewport(1440, 900);
  const main = threadWithHistory("archive-project", 1);
  const idle = {
    ...threadWithHistory("archive-idle", 0),
    title: "Correct the table",
    workerOf: main.id,
    coreTaskRole: "worker" as const,
  };
  const active = {
    ...threadWithHistory("archive-active", 0),
    title: "Active writer",
    workerOf: main.id,
    coreTaskRole: "worker" as const,
  };
  const busy = { ...active, runs: [runningRun(active.id, "busy-run", 1, "busy-user")] };
  const related = {
    ...threadWithHistory("archive-related", 0),
    title: "Other team",
    workerOf: ThreadId.make("another-root"),
  };
  using _environment = installFakeEnvironment([main, idle, busy, related], {
    acceptCommands: true,
    projectOrganization: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  const [{ AppRoot }, { getRouter }, { __setClientSettingsForTests }] = await Promise.all([
    import("../../AppRoot"),
    import("../../router"),
    import("../../hooks/useSettings"),
  ]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    confirmThreadArchive: false,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  await screen.getByRole("button", { name: "Discussions", exact: true }).click();
  const discussions = screen.getByRole("region", { name: "Discussions" });
  await expect.element(discussions.getByText(busy.title, { exact: true })).toBeVisible();
  await expect
    .element(discussions.getByRole("button", { name: `Discussion actions · ${busy.title}` }))
    .not.toBeInTheDocument();
  await discussions.getByRole("button", { name: /Related discussions/ }).click();
  await expect.element(discussions.getByText(related.title, { exact: true })).toBeVisible();
  await expect
    .element(discussions.getByRole("button", { name: `Discussion actions · ${related.title}` }))
    .not.toBeInTheDocument();
  // On desktop the action becomes pointer-interactive when its discussion is hovered.
  await discussions.getByRole("link", { name: idle.title, exact: true }).hover();
  await discussions.getByRole("button", { name: `Discussion actions · ${idle.title}` }).click();
  const item = page.getByRole("menuitem", { name: "Archive discussion", exact: true });
  const hint =
    "Core keeps the chat history and ends any guest sharing. Queued messages are cancelled and won’t be sent if you restore the discussion.";
  await expect.element(item.getByText(hint)).toBeVisible();
  await expect.element(item).toHaveAccessibleDescription(hint);
  const archived = () =>
    dispatchedCommands().filter((command) => command.type === "thread.archive");
  expect(archived()).toHaveLength(0);
  await item.click();
  await expect
    .poll(() => archived())
    .toMatchObject([{ type: "thread.archive", threadId: idle.id }]);
  expect(archived()).toHaveLength(1);
});
