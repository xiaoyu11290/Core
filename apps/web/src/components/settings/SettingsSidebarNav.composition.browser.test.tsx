import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { AppRouteModal } from "../AppRouteModal";
import { SidebarProvider } from "../ui/sidebar";
import { SettingsSidebarNav } from "./SettingsSidebarNav";
import { SETTINGS_NAV_GROUPS, SETTINGS_SECTION_LABELS } from "./settingsSearch";

vi.mock("./useAvailableSettingsSearchItems", () => ({
  useAvailableSettingsSearchItems: () => [
    { id: "theme", title: "Theme", to: "/settings/appearance" },
  ],
}));

it("ignores composing keys in the search", async () => {
  await page.viewport(1280, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" onBack={() => {}} />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Theme/ })).toBeVisible();

  for (const composition of [
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Escape", isComposing: false, keyCode: 229 },
    { key: "ArrowDown", isComposing: true, keyCode: 40 },
    { key: "ArrowUp", isComposing: true, keyCode: 38 },
  ]) {
    const event = new KeyboardEvent("keydown", {
      ...composition,
      bubbles: true,
      cancelable: true,
    });
    await act(() => search.element().dispatchEvent(event));
    expect(event.defaultPrevented, JSON.stringify(composition)).toBe(false);
    expect(screen.router?.state.location.pathname).toBe("/settings/general");
    await expect.element(search).toHaveValue("theme");
  }

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
});

function renderNav() {
  return render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" onBack={() => {}} />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
}

it("opens search from the physical Slash and F keys on non-US layouts", async () => {
  await using _screen = await renderNav();
  const search = page.getByRole("combobox", { name: "Search settings" });

  for (const { init, opens } of [
    { init: { key: "/", code: "Digit7", shiftKey: true }, opens: true }, // German Shift+7
    { init: { key: ".", code: "Slash" }, opens: true }, // Russian Slash key
    { init: { key: "а", code: "KeyF", ctrlKey: true }, opens: true }, // Russian Ctrl+F
    { init: { key: "?", code: "Slash", shiftKey: true }, opens: false },
  ]) {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const event = new KeyboardEvent("keydown", {
      ...init,
      bubbles: true,
      cancelable: true,
    });
    await act(() => document.body.dispatchEvent(event));
    expect(event.defaultPrevented, JSON.stringify(init)).toBe(opens);
    if (opens) await expect.element(search).toHaveFocus();
  }
});

it("tabs through every visible settings section and opens its route", async () => {
  await page.viewport(1280, 800);
  await using screen = await renderNav();
  await expect
    .element(page.getByRole("button", { name: "Voice", exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "More settings" }).click();
  await userEvent.click(page.getByRole("combobox", { name: "Search settings" }));

  for (const to of SETTINGS_NAV_GROUPS.flatMap((group) => group.paths)) {
    await userEvent.tab();
    const section = page.getByRole("button", { name: SETTINGS_SECTION_LABELS[to], exact: true });
    await expect.element(section).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe(to));
  }
});

it.each([1280, 390])("names each group by a heading outside it at %ipx wide", async (width) => {
  await page.viewport(width, 800);
  await using _screen = await renderNav();

  await page.getByRole("button", { name: "More settings" }).click();
  for (const { heading: name } of SETTINGS_NAV_GROUPS) {
    const heading = page.getByRole("heading", { name, level: 3 });
    await expect.element(heading).toBeInTheDocument();
    const group = page.getByRole("group", { name }).element();
    expect(group.getAttribute("aria-labelledby")).toBe(heading.element().id);
    expect(group.contains(heading.element()), `the ${name} heading is inside its group`).toBe(
      false,
    );
  }
  const groups = page.getByRole("group").elements();
  expect(groups).toHaveLength(SETTINGS_NAV_GROUPS.length);
  for (const group of groups) {
    const first = group.querySelector("[data-settings-section]")?.textContent;
    const heading = document.getElementById(group.getAttribute("aria-labelledby") ?? "");
    expect(heading?.tagName, `the group starting at ${first} has no heading`).toBe("H3");
  }
  expect(page.getByRole("tree").query()).toBeNull();
});

it("keeps compact settings open when leaving search and navigates by touch", async () => {
  await page.viewport(390, 844);
  const onBack = vi.fn();
  await using screen = await render(
    <AppRouteModal label="Settings">
      <SidebarProvider defaultOpen>
        <SettingsSidebarNav pathname="/settings/general" onBack={onBack} />
      </SidebarProvider>
    </AppRouteModal>,
    { router: "/settings/general" },
  );
  const trigger = page.getByRole("button", { name: "Search settings", exact: true });
  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search settings" });
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger).toHaveFocus();
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toHaveAttribute("data-open");
  await trigger.click();
  await search.fill("theme");
  await page.getByRole("button", { name: "Close settings search" }).click();
  await expect.element(trigger).toHaveFocus();
  await trigger.click();
  await page.getByRole("button", { name: "More settings" }).click();
  await page.getByRole("button", { name: "Voice", exact: true }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/settings/voice"));
  await expect.element(trigger).toBeVisible();
  await page.getByRole("button", { name: "Back to app" }).click();
  expect(onBack).toHaveBeenCalledOnce();
});

it("keeps the back action and search visible while browsing the last group", async () => {
  await page.viewport(1320, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <div className="flex h-72 overflow-hidden">
        <div className="relative flex min-h-0 shrink-0 flex-col">
          <SettingsSidebarNav pathname="/settings/about" onBack={() => {}} />
        </div>
      </div>
    </SidebarProvider>,
    { router: "/settings/about" },
  );
  const search = screen.getByRole("combobox", { name: "Search settings" });
  const back = screen.getByRole("button", { name: "Back to app" });
  const viewport = screen.container.querySelector<HTMLElement>(
    '[data-slot="scroll-area-viewport"]',
  );
  if (!viewport) throw Error("Missing navigation viewport");
  const before = search.element().getBoundingClientRect().top;
  viewport.scrollTop = viewport.scrollHeight;
  expect(viewport.scrollTop).toBeGreaterThan(0);
  expect(search.element().getBoundingClientRect().top).toBe(before);
  expect(back.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(before);
});
