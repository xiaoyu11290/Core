import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  readBrowserClientSettings,
  writeBrowserClientSettings,
} from "../../clientPersistenceStorage";
import {
  __resetClientSettingsPersistenceForTests,
  ensureClientSettingsHydrated,
} from "../../hooks/useSettings";
import { AppearanceSettingsPanel } from "./AppearanceSettingsPanel";
import { LabsSettingsPanel } from "./LabsSettingsPanel";
import { GeneralSettingsPanel, NotificationsSettingsPanel } from "./SettingsPanels";
import { SourceControlSettingsPanel } from "./SourceControlSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";

it.each([
  {
    route: "attention",
    panel: NotificationsSettingsPanel,
    label: "In-app notifications",
    key: "inAppNotificationsEnabled",
  },
  {
    route: "general",
    panel: GeneralSettingsPanel,
    label: "Rich text composer",
    key: "composerRichTextEnabled",
  },
  {
    route: "source-control",
    panel: SourceControlSettingsPanel,
    label: "Hide whitespace changes by default",
    key: "diffIgnoreWhitespace",
  },
  {
    route: "labs",
    panel: LabsSettingsPanel,
    label: "Boring sidebar (group by project)",
    key: "boringSidebarEnabled",
  },
] as const)(
  "keeps the $route preference after reloading browser settings",
  async ({ route, panel: Panel, label, key }) => {
    const previous = readBrowserClientSettings();
    using _restore = {
      [Symbol.dispose]() {
        if (previous) writeBrowserClientSettings(previous);
        else window.localStorage.removeItem("t3code:client-settings:v1");
        __resetClientSettingsPersistenceForTests();
      },
    };
    writeBrowserClientSettings(DEFAULT_CLIENT_SETTINGS);
    __resetClientSettingsPersistenceForTests();
    await ensureClientSettingsHydrated();
    const panel = () => (
      <SettingsScopeProvider search={{}} onChange={() => {}}>
        <div className="flex h-dvh flex-col">
          <Panel />
        </div>
      </SettingsScopeProvider>
    );
    const initial = DEFAULT_CLIENT_SETTINGS[key];
    await using first = await render(panel(), { router: `/settings/${route}` });
    await first.getByRole("switch", { name: label, exact: true }).click();
    await vi.waitFor(() => expect(readBrowserClientSettings()?.[key]).toBe(!initial));
    await first.unmount();
    __resetClientSettingsPersistenceForTests();
    await ensureClientSettingsHydrated();
    await using reopened = await render(panel(), { router: `/settings/${route}` });
    const control = reopened.getByRole("switch", { name: label, exact: true });
    await expect.element(control).toHaveAttribute("aria-checked", String(!initial));
    await control.click();
    await vi.waitFor(() => expect(readBrowserClientSettings()?.[key]).toBe(initial));
  },
);

it("restores independently saved message background and interface accent preferences", async () => {
  const previous = readBrowserClientSettings();
  using _restore = {
    [Symbol.dispose]() {
      if (previous) writeBrowserClientSettings(previous);
      else window.localStorage.removeItem("t3code:client-settings:v1");
      __resetClientSettingsPersistenceForTests();
    },
  };
  writeBrowserClientSettings(DEFAULT_CLIENT_SETTINGS);
  __resetClientSettingsPersistenceForTests();
  await ensureClientSettingsHydrated();
  const panel = () => (
    <SettingsScopeProvider search={{}} onChange={() => {}}>
      <div className="flex h-dvh flex-col">
        <AppearanceSettingsPanel />
      </div>
    </SettingsScopeProvider>
  );
  await using first = await render(panel(), { router: "/settings/appearance" });
  await first.getByRole("combobox", { name: "User message background" }).click();
  await page.getByRole("option", { name: "Strong", exact: true }).click();
  await vi.waitFor(() => expect(readBrowserClientSettings()?.userMessageBackground).toBe("strong"));
  await first.getByRole("button", { name: "Add accent color for Interface" }).click();
  await page.getByRole("textbox", { name: "Custom hex accent color" }).fill("#804bd6");
  await vi.waitFor(() => expect(readBrowserClientSettings()?.interfaceAccentColor).toBe("#804bd6"));
  await first.unmount();
  __resetClientSettingsPersistenceForTests();
  await ensureClientSettingsHydrated();
  await using reopened = await render(panel(), { router: "/settings/appearance" });
  await expect
    .element(reopened.getByRole("combobox", { name: "User message background" }))
    .toHaveTextContent("Strong");
  await reopened.getByRole("button", { name: "Change accent color for Interface" }).click();
  await page.getByRole("button", { name: "Clear color" }).click();
  await vi.waitFor(() => expect(readBrowserClientSettings()?.interfaceAccentColor).toBeNull());
  expect(readBrowserClientSettings()?.userMessageBackground).toBe("strong");
});
