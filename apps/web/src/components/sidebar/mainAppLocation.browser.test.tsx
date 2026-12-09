import { EnvironmentId, MessageId, ThreadId, type AssistantCitation } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  assistantCitationFromLocation,
  assistantCitationNavigation,
} from "../../lib/assistantCitationNavigation";
import {
  startMainAppLocationTracking,
  useCloseAppModal,
  useBackFromSettings,
  useNavigateToMainApp,
} from "./mainAppLocation";

const THREAD_PATH = "/environment-one/thread-one";

const citation: AssistantCitation = {
  version: 1,
  environmentId: EnvironmentId.make("environment-one"),
  threadId: ThreadId.make("thread-one"),
  messageId: MessageId.make("assistant-one"),
  text: "quoted reply",
  start: 0,
  end: 12,
  prefix: "",
  suffix: "",
};

function ReturnControls() {
  const closeAppModal = useCloseAppModal();
  const backFromSettings = useBackFromSettings();
  const navigateToMainApp = useNavigateToMainApp();
  return (
    <>
      <button type="button" onClick={backFromSettings}>
        Return from Settings
      </button>
      <button type="button" onClick={() => void closeAppModal()}>
        Close modal
      </button>
      <button type="button" onClick={() => void navigateToMainApp()}>
        Back to app
      </button>
    </>
  );
}

// The tracker records on onResolved, which the router emits only once React commits the page.
async function settled(router: AnyRouter, navigation: Promise<void>) {
  await navigation;
  await vi.waitFor(() =>
    expect(router.state.resolvedLocation?.href).toBe(router.state.location.href),
  );
}

describe("main app return location", () => {
  it("closes Usage without leaving the current document when the app started with history", async () => {
    await using screen = await render(<ReturnControls />, { router: "/" });
    const router = screen.router!;
    await settled(router, router.navigate({ href: THREAD_PATH }));
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    using go = vi.spyOn(router.history, "go");

    await settled(router, router.navigate({ href: "/usage" }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
    expect(go).not.toHaveBeenCalled();
  });

  it("returns to the thread without re-opening the quote source it was opened at", async () => {
    await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    const returnLocation = async (from: string, control: string) => {
      await settled(router, router.navigate(assistantCitationNavigation(citation, null)));
      expect(assistantCitationFromLocation(router.state.location.href)).toEqual(citation);
      await settled(router, router.navigate({ href: from }));
      await userEvent.click(screen.getByRole("button", { name: control }));
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
      return router.state.location.href;
    };

    const closingUsage = await returnLocation("/usage", "Close modal");
    const sidebarBack = await returnLocation("/pull-requests", "Back to app");

    expect({ closingUsage, sidebarBack }).toEqual({
      closingUsage: THREAD_PATH,
      sidebarBack: THREAD_PATH,
    });
  });

  it("leaves no stop on Usage for history back after its modal closes", async () => {
    const otherThreadPath = "/environment-one/thread-two";
    await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: otherThreadPath }));
    await settled(router, router.navigate({ href: "/usage" }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherThreadPath));

    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherThreadPath));
    router.history.back();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherThreadPath));
    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherThreadPath));
  });
  it("returns through actual history to the opening draft even after visiting a different thread", async () => {
    const draft = "/draft/draft-one?rightPanel=files#selection";
    const category = "/settings/appearance?machine=local";
    await using screen = await render(<ReturnControls />, { router: draft });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    await settled(router, router.navigate({ href: category }));
    await settled(router, router.navigate({ href: "/settings/general" }));
    await settled(router, router.navigate({ href: THREAD_PATH }));
    router.history.back();
    await vi.waitFor(() =>
      expect(router.state.resolvedLocation?.pathname).toBe("/settings/general"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Return from Settings" }));
    await vi.waitFor(() => expect(router.state.resolvedLocation?.href).toBe(draft));
    router.history.forward();
    await vi.waitFor(() => expect(router.state.resolvedLocation?.href).toBe(category));
  });

  it("recovers the exact opening location when tracking restarts on a settings entry", async () => {
    const draft = "/draft/remembered?panel=files#selection";
    await using screen = await render(<ReturnControls />, { router: draft });
    const router = screen.router!;
    {
      using _first = { [Symbol.dispose]: startMainAppLocationTracking(router) };
      await settled(router, router.navigate({ href: "/settings/appearance" }));
    }
    using _restarted = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    await userEvent.click(screen.getByRole("button", { name: "Return from Settings" }));
    await vi.waitFor(() => expect(router.state.resolvedLocation?.href).toBe(draft));
  });

  it("returns to the workspace from a direct settings URL with no predecessor", async () => {
    await using screen = await render(<ReturnControls />, {
      router: "/settings/appearance?machine=local",
    });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    await userEvent.click(screen.getByRole("button", { name: "Return from Settings" }));
    await vi.waitFor(() => expect(router.state.resolvedLocation?.href).toBe("/"));
  });
});
