import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { ProjectId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import "~/components/ChatView";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import {
  __setClientSettingsForTests,
  getClientSettings,
  updateClientSettings,
} from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { useUiStateStore } from "~/uiStateStore";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  runningRun,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const updateProject = vi.hoisted(() => vi.fn());
vi.mock("../state/use-atom-command", async (original) => {
  const actual = await original<typeof import("../state/use-atom-command")>();
  const { projectEnvironment } = await import("../state/projects");
  return {
    ...actual,
    useAtomCommand: (...args: Parameters<typeof actual.useAtomCommand>) =>
      args[0] === projectEnvironment.update ? updateProject : actual.useAtomCommand(...args),
  };
});

it("archives a project or a single conversation without activating the row", async () => {
  await page.viewport(1400, 900);
  const projectId = ProjectId.make("quick-archive");
  const main = { ...threadWithHistory("home", 1), projectId, title: "Project home" };
  const chat = { ...threadWithHistory("notes", 1), projectId, title: "Attention maps" };
  const other = { ...threadWithHistory("training", 1), projectId, title: "Training progress" };
  const running = { ...other, runs: [runningRun(other.id, "active", 1, "message")] };
  const current = threadWithHistory("current", 1);
  using _environment = installFakeEnvironment([main, chat, running, current], {
    acceptCommands: true,
    projectOrganization: true,
    extraProjects: [{ id: projectId, title: "EMOTrans" }],
    projectRoots: { [projectId]: main.id },
  });
  updateProject.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  const previous = getClientSettings();
  const expanded = useUiStateStore.getState().projectExpandedById;
  using _reset = {
    [Symbol.dispose]() {
      __setClientSettingsForTests(previous);
      useUiStateStore.setState({ projectExpandedById: expanded });
    },
  };
  useUiStateStore.setState({
    projectExpandedById: { [`${ENVIRONMENT_ID}:/workspace/EMOTrans`]: true },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    appLocale: "en",
    interactionStyle: "classic",
    confirmThreadArchive: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const path = `/${ENVIRONMENT_ID}/${current.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  // AppRoot provides its own router.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const folder = screen.getByRole("navigation", { name: "EMOTrans", exact: true });
  const heading = folder.getByRole("button", { name: "EMOTrans", exact: true });
  const project = folder.getByRole("button", { name: "Archive project “EMOTrans”" });
  const target = folder.getByText(chat.title, { exact: true });
  await expect.element(target).toBeVisible();
  const row = target.element().closest<HTMLElement>("[data-sidebar-row]")!;
  const archive = folder.getByRole("button", { name: "Archive thread", exact: true });
  expect(row.contains(archive.element())).toBe(true);
  expect(
    folder
      .getByText(running.title)
      .element()
      .closest("[data-sidebar-row]")!
      .querySelector('[aria-label="Archive thread"]'),
  ).toBeNull();
  const actions = project.element().closest<HTMLElement>("[data-project-actions]")!;
  const bounds = () => [heading.element(), row].map((el) => el.getBoundingClientRect().toJSON());
  const initial = bounds();
  await vi.waitFor(() => expect(getComputedStyle(actions).opacity).toBe("0"));
  expect(getComputedStyle(archive.element()).opacity).toBe("0");
  await userEvent.hover(heading);
  await vi.waitFor(() => expect(getComputedStyle(actions).opacity).toBe("1"));
  expect(bounds()).toEqual(initial);
  await userEvent.hover(target);
  await expect.element(archive).toHaveStyle({ opacity: "1" });
  expect(bounds()).toEqual(initial);
  await vi.waitFor(() => expect(getComputedStyle(actions).opacity).toBe("0"));
  (heading.element() as HTMLElement).focus();
  await vi.waitFor(() => expect(getComputedStyle(actions).opacity).toBe("1"));
  await userEvent.hover(project);
  await expect.element(page.getByText("Archive project “EMOTrans”", { exact: true })).toBeVisible();
  await project.click();
  await vi.waitFor(() =>
    expect(updateProject).toHaveBeenCalledExactlyOnceWith({
      environmentId: ENVIRONMENT_ID,
      input: { projectId, archived: true },
    }),
  );
  expect(router.history.location.pathname).toBe(path);
  await expect.element(target).toBeVisible();
  row.focus();
  await expect.element(archive).toHaveStyle({ opacity: "1" });
  await archive.click();
  const dialog = page.getByRole("alertdialog");
  await expect
    .element(dialog.getByText(`Archive thread “${chat.title}”?`, { exact: true }))
    .toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(dispatchedCommands().some((c) => c.type === "thread.archive")).toBe(false);
  await archive.click();
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "thread.archive", threadId: chat.id }),
    ),
  );
  await page.getByRole("button", { name: /^(Undo|.+ to undo)$/ }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "thread.unarchive", threadId: chat.id }),
    ),
  );
  expect(router.history.location.pathname).toBe(path);
  await act(() =>
    updateClientSettings({ appLocale: "zh-CN", interactionStyle: "sakuga", sakugaWorkspace: true }),
  );
  await expect.element(folder.getByRole("button", { name: "归档项目“EMOTrans”" })).toBeVisible();
  await expect.element(folder.getByRole("button", { name: "归档任务", exact: true })).toBeVisible();
});
