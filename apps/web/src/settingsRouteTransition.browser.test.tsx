import "./index.css";
import type * as Context from "effect/Context";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page } from "vite-plus/test/browser";
import { AppRoot } from "./AppRoot";
import { __setClientSettingsForTests } from "./hooks/useSettings";
import { getRouter } from "./router";
import {
  installFakeEnvironment,
  threadWithHistory,
  ENVIRONMENT_ID,
  type FakeDriver,
} from "../test/fakeEnvironment";
import { act, render } from "../test/render";
import "./components/ChatView";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("moves only real Settings boundaries and reveals the incoming conversation without snapshotting the old one", async () => {
  const a = threadWithHistory("motion-a", 1);
  const b = threadWithHistory("motion-b", 1);
  using _environment = installFakeEnvironment([a, b]);
  const enabled = {
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    panelAnimationDurationMs: 175,
  };
  __setClientSettingsForTests(enabled);
  using transitions = vi.spyOn(document, "startViewTransition");
  using arrivals = vi.spyOn(Element.prototype, "animate");
  const router = getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${a.id}`] }));
  await router.load();
  await using app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();
  const shell = app.container.querySelector("[data-chat-frame]");
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: b.id },
    }),
  );
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  expect(app.container.querySelector("[data-chat-frame]")).toBe(shell);
  expect(arrivals.mock.contexts).toContain(shell?.querySelector("[data-chat-pane-body]"));
  expect(transitions).not.toHaveBeenCalled();

  await act(() => router.navigate({ to: "/settings/general" }));
  await expect
    .element(page.getByRole("heading", { name: "Time format", exact: true }))
    .toBeVisible();
  expect(transitions.mock.calls[0]?.[0]).toMatchObject({ types: ["core-settings-open"] });
  await act(() => router.navigate({ to: "/settings/appearance" }));
  expect(transitions).toHaveBeenCalledTimes(1);
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: b.id },
    }),
  );
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  expect(transitions.mock.calls[1]?.[0]).toMatchObject({ types: ["core-settings-close"] });

  await act(() => __setClientSettingsForTests({ ...enabled, panelAnimationDurationMs: 0 }));
  await act(() => router.navigate({ to: "/settings/general" }));
  await expect
    .element(page.getByRole("heading", { name: "Time format", exact: true }))
    .toBeVisible();
  expect(transitions).toHaveBeenCalledTimes(2);

  const media = cdp();
  try {
    await media.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    await act(() => __setClientSettingsForTests(enabled));
    await act(() =>
      router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId: a.id },
      }),
    );
    await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();
    expect(transitions).toHaveBeenCalledTimes(2);
  } finally {
    await media.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("a rapid back skips the old Settings snapshot without losing either navigation", async () => {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    panelAnimationDurationMs: 175,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  const config = router.options.defaultViewTransition;
  if (!config || typeof config !== "object" || typeof config.types !== "function") {
    throw new Error("Expected typed Settings transition in Chromium");
  }
  const fromLocation = router.buildLocation({ to: "/settings/general" });
  const toLocation = router.buildLocation({ to: "/" });
  const commits: string[] = [];
  const aborted = document.startViewTransition({
    types: ["core-settings-open"],
    update: () => {
      commits.push("open");
    },
  });
  const errors: string[] = [];
  const observe = (event: PromiseRejectionEvent) => {
    if (event.promise === aborted.ready) errors.push(event.reason?.name ?? "unknown");
  };
  window.addEventListener("unhandledrejection", observe);
  try {
    const types = config.types({
      fromLocation,
      toLocation,
      pathChanged: true,
      hrefChanged: true,
      hashChanged: false,
    });
    if (!types) throw new Error("Expected a closing Settings transition");
    const closing = document.startViewTransition({
      types,
      update: () => {
        commits.push("back");
      },
    });
    await Promise.all([aborted.finished, closing.finished]);
    expect(commits).toEqual(["open", "back"]);
    expect(errors).toEqual([]);
  } finally {
    window.removeEventListener("unhandledrejection", observe);
  }
});
