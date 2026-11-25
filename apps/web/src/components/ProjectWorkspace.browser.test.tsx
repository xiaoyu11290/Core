import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ProjectId } from "@t3tools/contracts";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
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

it("keeps two different discussions, their drafts and a revisitable overview in the selected project", async () => {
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
  const nav = screen.getByRole("group", { name: "Project workspace" });
  const left = screen.getByRole("navigation", { name: "Project conversations" });
  const discussions = screen.getByRole("region", { name: "Discussions" });
  const mainEditor = screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true });
  await expect
    .element(nav.getByRole("button", { name: "Discussions" }))
    .toHaveAttribute("aria-pressed", "true");
  await mainEditor.fill("Keep this draft");
  await expect
    .element(left.getByRole("button", { name: other.title, exact: true }))
    .not.toBeInTheDocument();
  await discussions.getByRole("button", { name: child.title, exact: true }).click();
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true }))
    .toBeVisible();
  await expect.element(mainEditor).toHaveTextContent("Keep this draft");
  await screen.getByRole("button", { name: "Open project overview for render" }).click();
  const overview = screen.getByRole("region", { name: "Project overview" });
  await expect.element(overview.getByText("Main and child conversations")).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true }))
    .toBeVisible();
  await overview.getByRole("button", { name: "Back to conversation" }).click();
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
  await nav.getByRole("button", { name: "Context" }).click();
  await expect.element(screen.getByRole("heading", { name: "Source files" })).toBeVisible();
  await screen.getByRole("button", { name: "Custom views", exact: true }).click();
  await expect.element(screen.getByRole("button", { name: "Pin a file" })).toBeVisible();
  await nav.getByRole("button", { name: "Discussions" }).click();
  await expect
    .element(discussions.getByRole("button", { name: child.title, exact: true }))
    .toBeVisible();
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
