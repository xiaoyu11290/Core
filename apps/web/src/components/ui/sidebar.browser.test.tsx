import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar } from "./sidebar";

function CollapseFromInside() {
  const { setOpen } = useSidebar();
  return (
    <button type="button" onClick={() => setOpen(false)}>
      Collapse
    </button>
  );
}

function Harness(props: {
  readonly animations?: boolean;
  readonly onResize?: (width: number) => void;
  readonly side?: "left" | "right";
  readonly shouldAcceptWidth?: (input: { nextWidth: number }) => boolean;
}) {
  return (
    <SidebarProvider
      defaultOpen
      data-panel-animations={props.animations}
      style={{ "--panel-animation-duration": "175ms" } as React.CSSProperties}
    >
      <Sidebar
        side={props.side ?? "left"}
        collapsible="offcanvas"
        resizable={{
          ...(props.shouldAcceptWidth ? { shouldAcceptWidth: props.shouldAcceptWidth } : {}),
          minWidth: 200,
          maxWidth: 600,
          ...(props.onResize ? { onResize: props.onResize } : {}),
        }}
      >
        <CollapseFromInside />
        <SidebarRail />
      </Sidebar>
      <SidebarTrigger />
    </SidebarProvider>
  );
}

describe("Sidebar", () => {
  it("hands focus to the outside trigger when it collapses around the focused control", async () => {
    await page.viewport(1280, 800);
    await using screen = await render(<Harness />, { router: false /* no routes involved */ });

    await userEvent.click(screen.getByRole("button", { name: "Collapse" }));

    const sidebar = screen.container.querySelector<HTMLElement>('[data-slot="sidebar"]')!;
    await vi.waitFor(() => expect(sidebar.inert).toBe(true));
    const trigger = screen.container.querySelector('[data-slot="sidebar-trigger"]');
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it.each(["left", "right"] as const)(
    "resizes the %s sidebar by keyboard and keeps focus after collapsing it",
    async (side) => {
      await page.viewport(1280, 800);
      const onResize = vi.fn();
      await using screen = await render(<Harness side={side} onResize={onResize} />, {
        router: false,
      });
      const rail = screen.getByRole("separator", { name: "Resize sidebar" });
      const node = rail.element() as HTMLElement;
      expect(node.tabIndex).toBe(0);
      expect(document.getElementById(node.getAttribute("aria-controls")!)).not.toBeNull();
      node.focus();
      await userEvent.keyboard(side === "left" ? "{ArrowRight}" : "{ArrowLeft}");
      await expect.element(rail).toHaveAttribute("aria-valuenow", "272");
      expect(onResize).toHaveBeenLastCalledWith(272);
      await userEvent.keyboard("{End}");
      await expect.element(rail).toHaveAttribute("aria-valuenow", "600");
      await userEvent.keyboard("{Home}");
      await expect.element(rail).toHaveAttribute("aria-valuenow", "200");
      await userEvent.keyboard(side === "left" ? "{ArrowLeft}" : "{ArrowRight}");
      expect(onResize).toHaveBeenCalledTimes(3);
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() =>
        expect(document.activeElement).toBe(
          screen.container.querySelector('[data-slot="sidebar-trigger"]'),
        ),
      );
    },
  );

  it("applies a new expanded width immediately with drawer animations enabled", async () => {
    await page.viewport(1280, 800);
    await using screen = await render(<Harness animations />, { router: false });
    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const gap = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-gap"]')!;
    const pane = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
    expect(pane.getBoundingClientRect().width).toBe(256);

    wrapper.style.setProperty("--sidebar-width", "320px");

    expect(gap.getBoundingClientRect().width).toBe(320);
    expect(pane.getBoundingClientRect().width).toBe(320);
  });

  it("respects the main pane's minimum usable width for keyboard resizing", async () => {
    await page.viewport(1280, 800);
    const onResize = vi.fn();
    await using screen = await render(
      <Harness onResize={onResize} shouldAcceptWidth={({ nextWidth }) => nextWidth <= 275} />,
      { router: false },
    );
    const rail = screen.getByRole("separator");
    (rail.element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await expect.element(rail).toHaveAttribute("aria-valuenow", "272");
    expect(onResize).toHaveBeenCalledTimes(1);
  });

  it("abandons a rail drag when the sidebar collapses mid-drag", async () => {
    await page.viewport(1280, 800);
    const onResize = vi.fn();
    await using screen = await render(<Harness onResize={onResize} />, {
      router: false /* no routes involved */,
    });
    const rail = screen.container.querySelector<HTMLElement>('[data-sidebar="rail"]')!;
    const { left, top } = rail.getBoundingClientRect();
    const pointer = { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientY: top + 10 };
    const dragTo = (clientX: number) => {
      rail.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: left }));
      rail.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX }));
    };
    // A completed drag commits, so the abandoned one below is a real drag too.
    dragTo(left + 40);
    rail.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: left + 40 }));
    expect(onResize).toHaveBeenCalledTimes(1);

    dragTo(left + 80);
    await userEvent.click(
      screen.container.querySelector<HTMLElement>('[data-slot="sidebar-trigger"]')!,
    );
    rail.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: left + 80 }));

    expect(onResize).toHaveBeenCalledTimes(1);
  });
});

it("restores collapsed and expanded desktop state after remounting", async () => {
  await page.viewport(1280, 800);
  const storageKey = "sidebar_persistence_test";
  localStorage.removeItem(storageKey);
  const layout = () => (
    <SidebarProvider storageKey={storageKey}>
      <SidebarTrigger />
    </SidebarProvider>
  );
  {
    await using screen = await render(layout(), { router: false /* no routes involved */ });
    const trigger = screen.getByRole("button", { name: "Toggle main sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(trigger);
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
  }
  {
    await using screen = await render(layout(), { router: false /* no routes involved */ });
    const trigger = screen.getByRole("button", { name: "Toggle main sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(trigger);
  }
  await using screen = await render(layout(), { router: false /* no routes involved */ });
  await expect
    .element(screen.getByRole("button", { name: "Toggle main sidebar" }))
    .toHaveAttribute("aria-pressed", "true");
  localStorage.removeItem(storageKey);
});

it("keeps the mobile sheet closed and leaves the saved desktop state alone", async () => {
  await page.viewport(390, 844);
  const storageKey = "sidebar_mobile_persistence_test";
  localStorage.setItem(storageKey, "false");
  {
    await using screen = await render(
      <SidebarProvider storageKey={storageKey}>
        <SidebarTrigger />
      </SidebarProvider>,
      { router: false /* no routes involved */ },
    );
    const trigger = screen.getByRole("button", { name: "Toggle main sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(trigger);
    await expect.element(trigger).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem(storageKey)).toBe("false");
  }
  await using screen = await render(
    <SidebarProvider storageKey={storageKey}>
      <SidebarTrigger />
    </SidebarProvider>,
    { router: false /* no routes involved */ },
  );
  await expect
    .element(screen.getByRole("button", { name: "Toggle main sidebar" }))
    .toHaveAttribute("aria-pressed", "false");
  localStorage.removeItem(storageKey);
});

function MobileSheetMountedProbe() {
  const { mobileSheetMounted } = useSidebar();
  return <output aria-label="Sheet mounted">{String(mobileSheetMounted)}</output>;
}

it("keeps closed mobile sheet contents mounted and reports the sheet only while it shows", async () => {
  await page.viewport(390, 844);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar>
        <span>Sheet contents</span>
      </Sidebar>
      <SidebarTrigger />
      <MobileSheetMountedProbe />
    </SidebarProvider>,
    { router: false /* no routes involved */ },
  );
  const sheetMounted = screen.getByLabelText("Sheet mounted");
  // Window shortcuts registered by sidebar children only work while they stay mounted.
  expect(document.querySelector('[data-mobile="true"]')?.textContent).toContain("Sheet contents");
  await expect.element(sheetMounted).toHaveTextContent("false");

  await userEvent.click(screen.getByRole("button", { name: "Toggle main sidebar" }));
  await expect.element(sheetMounted).toHaveTextContent("true");

  await userEvent.keyboard("{Escape}");
  await expect.element(sheetMounted).toHaveTextContent("false");
  expect(document.querySelector('[data-mobile="true"]')?.textContent).toContain("Sheet contents");
});

it.each([0, 325])(
  "uses the configured %i ms transition for the mobile sheet",
  async (durationMs) => {
    await page.viewport(390, 844);
    const previous = getClientSettings();
    using _restoreSettings = { [Symbol.dispose]: () => __setClientSettingsForTests(previous) };
    __setClientSettingsForTests({ ...previous, panelAnimationDurationMs: durationMs });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar>
          <span>Sheet contents</span>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
      { router: false /* no routes involved */ },
    );
    await userEvent.click(screen.getByRole("button", { name: "Toggle main sidebar" }));
    const popup = document.querySelector<HTMLElement>(
      '[data-mobile="true"][data-sidebar="sidebar"]',
    )!;
    expect(getComputedStyle(popup).transitionDuration).toBe(`${durationMs / 1000}s`);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(popup.checkVisibility()).toBe(false));
    expect(
      document.querySelector<HTMLElement>('[data-slot="sheet-viewport"]')?.checkVisibility(),
    ).toBe(false);
  },
);
