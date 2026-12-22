import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import type { MobileLocale } from "../../i18n/mobileStrings";

const { Children, harness } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  harness: {
    // The app-wide error slot other features (composer sends, branch refreshes) write to.
    pendingConnectionError: null as string | null,
    connectPress: vi.fn(),
    alert: vi.fn(),
    locale: "en" as MobileLocale,
    scanValue: "",
    scanFailure: undefined as unknown,
  },
}));

vi.mock("react-native", () => ({
  View: Children,
  ActivityIndicator: Children,
  Platform: { OS: "ios" },
  Text: ({
    children,
    accessibilityLiveRegion,
  }: {
    children?: ReactNode;
    accessibilityLiveRegion?: "polite" | "assertive";
  }) => <span aria-live={accessibilityLiveRegion}>{children}</span>,
  TextInput: ({
    value,
    onChangeText,
    onBlur,
  }: {
    value?: string;
    onChangeText: (value: string) => void;
    onBlur?: () => void;
  }) => (
    <input
      value={value}
      onBlur={onBlur}
      onInput={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
  Pressable: Children,
  Alert: { alert: harness.alert, prompt: vi.fn() },
  Linking: { openSettings: vi.fn() },
  StyleSheet: { absoluteFill: {} },
}));
vi.mock("react-native-svg", () => ({
  default: Children,
  Defs: Children,
  RadialGradient: Children,
  Rect: () => null,
  Stop: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: vi.fn() },
  useIsFocused: () => true,
  useNavigation: () => ({ canGoBack: () => true, goBack: vi.fn(), dispatch: vi.fn() }),
  useRoute: () => ({ name: "ConnectionsNew" }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("@clerk/expo", () => ({ useAuth: () => ({ isLoaded: false, isSignedIn: false }) }));
vi.mock("expo-camera", () => ({
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned: (result: { data: string }) => void }) => (
    <button onClick={() => onBarcodeScanned({ data: harness.scanValue })}>Scan fixture</button>
  ),
  useCameraPermissions: () => [{ granted: true }, vi.fn()],
}));
vi.mock("expo-clipboard", () => ({
  isPasteButtonAvailable: true,
  ClipboardPasteButton: ({
    onPress,
  }: {
    onPress: (data: { type: "text"; text: string }) => void;
  }) => (
    <button
      data-paste
      onClick={() => onPress({ type: "text", text: "http://192.168.1.4:3773/pair#token=pasted" })}
    >
      Paste fixture
    </button>
  ),
}));
vi.mock("expo-haptics", () => ({
  notificationAsync: vi.fn(async () => {}),
  NotificationFeedbackType: { Success: "success", Error: "error" },
}));
vi.mock("../../components/ui/ListRow", () => ({ ListRow: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../i18n/mobileStrings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/mobileStrings")>();
  return {
    ...actual,
    localizeMobileString: (value: string) => actual.localizeMobileString(value, harness.locale),
    localizeAlertArguments: (...args: Parameters<typeof actual.localizeAlertArguments>) =>
      actual.localizeAlertArguments(args[0], args[1], args[2], harness.locale),
  };
});
vi.mock("./pairing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pairing")>();
  return {
    ...actual,
    extractPairingUrlFromQrPayload: (payload: string) => {
      if (harness.scanFailure !== undefined) throw harness.scanFailure;
      return actual.extractPairingUrlFromQrPayload(payload);
    },
  };
});
vi.mock("../../components/ui/FrostedCutout", () => ({ FrostedCutout: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../settings/components/SettingsScreen", () => ({
  SettingsScreen: ({
    actions,
    children,
  }: {
    actions: Array<{ onPress: () => void; disabled?: boolean }>;
    children?: ReactNode;
  }) => (
    <>
      <button data-submit disabled={actions[0]?.disabled} onClick={actions[0]?.onPress}>
        Connect fixture
      </button>
      {children}
    </>
  ),
}));
vi.mock("../settings/settings-navigation", () => ({
  leaveSettingsPage: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({
  workspaceHasColumns: () => false,
}));
vi.mock("../cloud/publicConfig", () => ({ hasCloudPublicConfig: () => false }));
vi.mock("./CloudEnvironmentRows", () => ({ CloudEnvironmentRows: () => null }));
vi.mock("./environmentSections", () => ({
  splitEnvironmentSections: () => ({ connectedCloudEnvironments: [] }),
}));
vi.mock("./devAutoConnect", () => ({
  autoConnectReport: () => ({ connecting: false, error: null }),
  devAutoConnectAttemptAtom: {},
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  setPendingConnectionError: (message: string | null) => {
    harness.pendingConnectionError = message;
  },
  useRemoteConnections: () => ({
    connectionPairingUrl: "https://example.com/#token=Settings",
    connectedEnvironments: [],
    pairingConnectionError: harness.pendingConnectionError,
    onChangeConnectionPairingUrl: vi.fn(),
    onConnectPress: harness.connectPress,
    onSetEnvironmentEnabled: vi.fn(),
    onRemoveEnvironmentPress: vi.fn(),
  }),
}));

import { ConnectionsNewRouteScreen } from "./ConnectionsNewRouteScreen";

it("keeps link credentials out of password fields and clears them when the target changes", async () => {
  harness.connectPress.mockReset();
  harness.connectPress.mockResolvedValue({ ok: true, error: null });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__DEV__", false);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    const address = container.querySelectorAll("input")[0]!;
    const code = container.querySelectorAll("input")[1]!;
    const change = (input: HTMLInputElement, text: string) => {
      act(() => {
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const blur = (input: HTMLInputElement) => {
      act(() => {
        input.dispatchEvent(new Event("focusout", { bubbles: true }));
      });
    };
    change(address, "http://192.168.1.2:3773/#token=first");
    blur(address);
    expect([address.value, code.value]).toEqual(["http://192.168.1.2:3773", ""]);
    const submit = container.querySelector<HTMLButtonElement>("[data-submit]")!;
    expect(submit.disabled).toBe(false);
    change(address, "https://example.com");
    expect(code.value).toBe("");
    expect(submit.disabled).toBe(true);
    change(code, "https://machine.example.com/#token=second");
    blur(code);
    expect([address.value, code.value]).toEqual(["https://machine.example.com", ""]);
    change(address, "");
    for (const char of "http://192.168.1.3:3773/pair#token=typed") {
      change(address, address.value + char);
    }
    expect(submit.disabled).toBe(false);
    blur(address);
    expect([address.value, code.value]).toEqual(["http://192.168.1.3:3773", ""]);
    await act(async () => submit.click());
    expect(harness.connectPress).toHaveBeenLastCalledWith(
      "http://192.168.1.3:3773/#token=typed",
      undefined,
    );
    act(() => container.querySelector<HTMLButtonElement>("[data-paste]")!.click());
    expect([address.value, code.value]).toEqual(["http://192.168.1.4:3773", ""]);
    await act(async () => submit.click());
    expect(harness.connectPress).toHaveBeenLastCalledWith(
      "http://192.168.1.4:3773/#token=pasted",
      undefined,
    );
    change(code, "manual");
    await act(async () => submit.click());
    expect(harness.connectPress).toHaveBeenLastCalledWith(
      "http://192.168.1.4:3773/#token=manual",
      undefined,
    );
    change(code, "");
    expect(submit.disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("does not show another feature's error as a pairing failure", () => {
  harness.locale = "en";
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  harness.pendingConnectionError = "Could not send the message.";
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));

  expect(container.textContent).not.toContain("Could not send the message.");
  expect(container.textContent).toContain("Check the address before connecting.");

  act(() => root.unmount());
  // Leaving the form must not wipe an error that belongs to another screen.
  expect(harness.pendingConnectionError).toBe("Could not send the message.");
});

it.each(["en", "zh-CN"] as const)(
  "localizes QR fallbacks and instructions in %s while retaining raw pairing errors and URL inputs",
  async (locale) => {
    harness.locale = locale;
    harness.alert.mockReset();
    harness.connectPress.mockReset();
    harness.scanValue = "";
    harness.scanFailure = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("__DEV__", false);
    vi.useFakeTimers();
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
      expect(container.textContent).toContain(
        locale === "en"
          ? "Check the address before connecting. Use a trusted network and keep Core running on your computer."
          : "连接前请核对电脑地址。请使用可信网络，并保持电脑上的 Core 运行。",
      );
      expect(Array.from(container.querySelectorAll("input")).map((input) => input.value)).toEqual([
        "https://example.com",
        "",
      ]);
      const scan = container.querySelectorAll("button")[1]!;
      for (const [failure, expected] of [
        [
          undefined,
          locale === "en"
            ? "Scanned QR code did not contain a pairing URL."
            : "扫描的二维码中没有配对网址。",
        ],
        [new Error("Settings"), "Settings"],
        [42, locale === "en" ? "Scanned QR code was not recognized." : "无法识别扫描的二维码。"],
      ] as const) {
        harness.scanFailure = failure;
        act(() => scan.click());
        expect(harness.alert.mock.lastCall?.[1]).toBe(expected);
        act(() => vi.advanceTimersByTime(600));
      }
      harness.connectPress.mockResolvedValueOnce({ ok: false, error: "Settings" });
      await act(async () => container.querySelector<HTMLButtonElement>("[data-submit]")!.click());
      expect(harness.connectPress).toHaveBeenCalledExactlyOnceWith(
        "https://example.com/#token=Settings",
        undefined,
      );
      expect(container.querySelector("span[aria-live]")?.textContent).toBe("Settings");
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
      harness.scanFailure = undefined;
    }
  },
);
