import { localizeMobileString } from "../../i18n/mobileStrings";
import { ListRow } from "../../components/ui/ListRow";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAuth } from "@clerk/expo";
import { CameraView, useCameraPermissions } from "expo-camera";
import { ClipboardPasteButton, isPasteButtonAvailable } from "expo-clipboard";
import * as Haptics from "expo-haptics";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import * as Schema from "effect/Schema";
import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { AppText as Text, AppTextInput, type AppTextInputProps } from "../../components/ui/AppText";
import { FrostedCutout } from "../../components/ui/FrostedCutout";
import {
  buildPairingUrl,
  personalRelayOrigin,
  personalRelayPairing,
  extractPairingUrlFromQrPayload,
  PairingQrPayloadEmptyError,
  parsePairingUrl,
} from "./pairing";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { SymbolView } from "../../components/ui/AppSymbol";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { CloudEnvironmentRows } from "./CloudEnvironmentRows";
import { autoConnectReport, devAutoConnectAttemptAtom } from "./devAutoConnect";
import { splitEnvironmentSections } from "./environmentSections";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";

const relayOrigin = () =>
  personalRelayOrigin(
    process.env.EXPO_PUBLIC_CORE_RELAY_ORIGIN,
    process.env.EXPO_PUBLIC_CORE_RELAY_UNTIL,
    Date.now(),
  );
const isPairingQrPayloadEmptyError = Schema.is(PairingQrPayloadEmptyError);

type ConnectionsNewRouteParams = {
  readonly mode?: string;
  readonly pairingUrl?: string;
  readonly autoConnect?: string;
  readonly routeFor?: EnvironmentId;
};

export function ConnectionsNewRouteScreen({
  route,
}: StaticScreenProps<ConnectionsNewRouteParams | undefined>) {
  const params = route.params ?? {};
  // Dev-only prefill prevents production links from supplying an attacker-chosen host and token.
  const routePairingUrl = __DEV__ ? (params.pairingUrl?.trim() ?? "") : "";
  // A new prefill link replaces whatever the form held.
  return (
    <PairingForm
      key={routePairingUrl}
      routePairingUrl={routePairingUrl}
      routeFor={params.routeFor}
    />
  );
}

function PairingForm({
  routePairingUrl,
  routeFor,
}: {
  readonly routePairingUrl: string;
  readonly routeFor: EnvironmentId | undefined;
}) {
  const { connectionPairingUrl, onChangeConnectionPairingUrl, onConnectPress } =
    useRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [initialPairing] = useState(() => parsePairingUrl(routePairingUrl || connectionPairingUrl));
  const [hostInput, setHostInput] = useState(initialPairing.host);
  // iOS offers to save a password if a scanned or pasted token populates a secure text field.
  const [linkCode, setLinkCode] = useState(initialPairing.code);
  const [codeInput, setCodeInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The user's own edit or submit dismisses the dev auto-connect report.
  const [ownAttempt, setOwnAttempt] = useState(false);
  const autoConnect = autoConnectReport(
    useAtomValue(devAutoConnectAttemptAtom),
    routePairingUrl,
    ownAttempt,
  );
  const connecting = isSubmitting || autoConnect.connecting;
  const pairingConnectionError = submitError ?? autoConnect.error;
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const screenFocused = useIsFocused();
  const [scannerLocked, setScannerLocked] = useState(false);
  // A good scan parks the camera so it can't re-read the code over later edits.
  const [scanComplete, setScanComplete] = useState(false);

  // A keyboard can deliver a URL in multiple edits. Replacing the focused value drops its suffix.
  const linkInput = codeInput.includes("://")
    ? codeInput
    : /[?#&](token|pairingUrl)=/.test(hostInput)
      ? hostInput
      : null;
  const fields = linkInput
    ? parsePairingUrl(linkInput)
    : { host: hostInput, code: linkCode || codeInput };
  const origin = relayOrigin();
  const relay = personalRelayPairing(origin, fields.host, fields.code);
  const connectDisabled =
    connecting || !fields.host.trim() || !fields.code.trim() || relay?.valid === false;

  const changeHost = (value: string) => {
    clearError();
    setCodeInput("");
    setLinkCode("");
    setHostInput(value);
    setScanComplete(false);
    onChangeConnectionPairingUrl("");
  };

  const clearError = () => {
    setSubmitError(null);
    setOwnAttempt(true);
  };

  const applyLink = (link: ReturnType<typeof parsePairingUrl>) => {
    clearError();
    setHostInput(link.host);
    setLinkCode(link.code);
    setCodeInput("");
    setScanComplete(true);
  };

  const finishLinkEdit = () => {
    if (linkInput && fields.code) applyLink(fields);
  };

  const handleInputChange = (field: "host" | "code", value: string) => {
    clearError();
    if (field === "host") {
      // Never send a scanned credential to a different address after an edit.
      if (value.trim() !== hostInput.trim()) {
        setLinkCode("");
        if (origin && (relay || personalRelayPairing(origin, value, ""))) setCodeInput("");
      }
      setHostInput(value);
    } else {
      setLinkCode("");
      setCodeInput(value);
    }
  };

  const handleScanPress = async () => {
    const permission = await requestCameraPermission();
    if (permission.granted) {
      setScanComplete(false);
      return;
    }
    if (permission.canAskAgain) return;
    Dialog.alert(
      "Camera access needed",
      "Camera access was denied for this app. Open Settings to enable it.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Open Settings", onPress: () => void Linking.openSettings() },
      ],
    );
  };

  const handleQrScan = ({ data }: { readonly data: string }) => {
    if (scannerLocked || connecting || scanComplete) {
      return;
    }

    setScannerLocked(true);

    try {
      const pairingUrl = extractPairingUrlFromQrPayload(data);
      applyLink(parsePairingUrl(pairingUrl));
      onChangeConnectionPairingUrl(pairingUrl);
      setScannerLocked(false);
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Dialog.alertWithLiteralMessage(
        "Invalid QR code",
        isPairingQrPayloadEmptyError(error)
          ? localizeMobileString("Scanned QR code did not contain a pairing URL.")
          : error instanceof Error
            ? error.message
            : localizeMobileString("Scanned QR code was not recognized."),
      );
      setTimeout(() => {
        setScannerLocked(false);
      }, 600);
    }
  };

  const handleSubmit = async () => {
    if (connectDisabled) return;
    finishLinkEdit();
    if (relay && relayOrigin() !== relay.host) {
      setSubmitError("外网配对地址已到期。请使用 Mac 上新生成的配对链接。");
      return;
    }
    const pairingUrl = buildPairingUrl(relay?.host ?? fields.host, relay?.code ?? fields.code);
    setOwnAttempt(true);
    setSubmitError(null);
    setIsSubmitting(true);
    onChangeConnectionPairingUrl(pairingUrl);
    const outcome = await onConnectPress(pairingUrl, routeFor);
    setIsSubmitting(false);
    setSubmitError(outcome.error);
    void Haptics.notificationAsync(
      outcome.ok
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Error,
    );
    if (outcome.ok) {
      // Replacing with Home would nest it inside any sheet below; return to the opener.
      if (!navigation.canGoBack()) {
        navigation.dispatch(StackActions.replace("Home"));
      } else {
        // Added from the Settings list, the new environment shows on Environments.
        leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
      }
    }
  };

  return (
    <SettingsScreen
      title="Add environment"
      actions={[
        {
          accessibilityLabel: connecting ? "Connecting" : "Connect",
          loading: connecting,
          icon: "checkmark",
          disabled: connectDisabled,
          onPress: () => {
            void handleSubmit();
          },
        },
      ]}
    >
      <ScrollView
        nestedScrollEnabled
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentInset={{ bottom: Math.max(insets.bottom, 18) + 18 }}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 4,
        }}
      >
        <View collapsable={false} className="gap-6.5">
          {origin ? (
            <View className="gap-2">
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <Button
                    label="同一 Wi-Fi"
                    tone={relay ? "secondary" : "primary"}
                    disabled={connecting}
                    onPress={() => {
                      if (relay) changeHost("");
                    }}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    label="外网连接"
                    tone={relay ? "primary" : "secondary"}
                    disabled={connecting}
                    onPress={() => {
                      if (!relay) changeHost(origin);
                    }}
                  />
                </View>
              </View>
              <Text localize={false} className="px-2 text-sm leading-normal text-foreground-muted">
                {relay
                  ? "在 Mac 的 Core 中打开「设置 → 设备共享与访问 → 外网配对」，在这里扫码。"
                  : "在电脑 Core 的「设备共享与访问」里创建链接，扫描二维码。离开家里或办公室后，请用外网连接。"}
              </Text>
            </View>
          ) : null}
          <PairingScanCard
            relay={Boolean(relay)}
            cameraActive={
              cameraPermission?.granted === true && screenFocused && !scanComplete && !connecting
            }
            complete={scanComplete && !connectDisabled}
            onScan={handleQrScan}
            onScanPress={() => {
              void handleScanPress();
            }}
          />

          <View collapsable={false} className="gap-2">
            <View className="flex-row items-center gap-2 px-4">
              <Text className="flex-1 text-sm font-t3-medium text-foreground-muted">
                {relay
                  ? "也可以粘贴完整的外网链接"
                  : "Paste a pairing link or enter the address and code"}
              </Text>
              {isPasteButtonAvailable && !connecting ? (
                <ClipboardPasteButton
                  acceptedContentTypes={["plain-text", "url"]}
                  style={{ width: 88, height: 34 }}
                  onPress={(data) => {
                    if (data.type !== "text") return;
                    const link = parsePairingUrl(data.text);
                    if (link.code) applyLink(link);
                    else
                      setSubmitError(
                        localizeMobileString("Copy the complete pairing link from Core."),
                      );
                  }}
                />
              ) : null}
            </View>
            <View
              collapsable={false}
              className={cn(
                "overflow-hidden rounded-[26px] border-continuous border bg-grouped-card",
                pairingConnectionError ? "border-danger-foreground" : "border-transparent",
              )}
            >
              <PairingInputRow
                label="Address"
                keyboardType="url"
                autoComplete="off"
                placeholder={relay ? relay.host : "192.168.1.100:3773"}
                value={hostInput}
                editable={!connecting}
                onBlur={finishLinkEdit}
                onChangeText={(value) => handleInputChange("host", value)}
              />
              <View className="ml-4 border-t border-border-subtle" />
              <PairingInputRow
                label="Pairing code"
                placeholder={
                  linkCode
                    ? "Code added from link"
                    : relay
                      ? "请扫码或粘贴完整外网链接"
                      : "One-time code"
                }
                returnKeyType="go"
                secureTextEntry
                textContentType="oneTimeCode"
                editable={!connecting}
                value={codeInput}
                onBlur={finishLinkEdit}
                onChangeText={(value) => handleInputChange("code", value)}
                onSubmitEditing={() => void handleSubmit()}
              />
            </View>
            <Button
              fullWidth
              label={connecting ? "Connecting" : "Connect"}
              tone="primary"
              disabled={connectDisabled}
              loading={connecting}
              onPress={() => void handleSubmit()}
            />
            <Text
              localize={false}
              accessibilityLiveRegion="polite"
              className={cn(
                "px-4 text-sm leading-normal",
                pairingConnectionError ? "text-danger-foreground" : "text-foreground-muted",
              )}
            >
              {pairingConnectionError ??
                (relay
                  ? fields.code && !relay.valid
                    ? "请扫描「外网配对」生成的二维码。手机无法用局域网配对码直接连接外网。"
                    : "外网连接会经过你的 Google 服务器。请核对上方地址。"
                  : localizeMobileString(
                      "Check the address before connecting. Use a trusted network and keep Core running on your computer.",
                    ))}
            </Text>
          </View>

          {hasCloudPublicConfig() ? <T3ConnectSection /> : null}
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

const SCAN_CARD_HEIGHT = 250;
const SCAN_RETICLE_SIZE = 150;
const SCAN_RETICLE_TOP = 36;
const SCAN_RETICLE_RADIUS = 28;

function PairingScanCard(props: {
  readonly relay: boolean;
  readonly cameraActive: boolean;
  readonly complete: boolean;
  readonly onScan: (result: { readonly data: string }) => void;
  readonly onScanPress: () => void;
}) {
  const light = useAppearancePreferences().themeAppearance === "light";
  return (
    <Pressable
      accessibilityRole={props.cameraActive ? undefined : "button"}
      accessibilityLabel={props.cameraActive ? undefined : localizeMobileString("Scan QR code")}
      disabled={props.cameraActive}
      onPress={props.onScanPress}
      className={cn(
        "overflow-hidden rounded-[26px] border-continuous",
        light ? "bg-white" : "bg-black",
      )}
      style={{ height: SCAN_CARD_HEIGHT }}
    >
      <Svg accessibilityElementsHidden height="100%" style={StyleSheet.absoluteFill} width="100%">
        <Defs>
          <RadialGradient id="pairing-scan-backdrop" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={light ? "#f4f4f5" : "#2e2e2e"} />
            <Stop offset="100%" stopColor={light ? "#d9d9dc" : "#0e0e0e"} />
          </RadialGradient>
        </Defs>
        <Rect fill="url(#pairing-scan-backdrop)" height="100%" width="100%" />
      </Svg>

      {props.cameraActive ? (
        <>
          <CameraView
            active
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={props.onScan}
            style={StyleSheet.absoluteFill}
          />
          <FrostedCutout
            cutoutTop={SCAN_RETICLE_TOP}
            cutoutWidth={SCAN_RETICLE_SIZE}
            cutoutHeight={SCAN_RETICLE_SIZE}
            cutoutRadius={SCAN_RETICLE_RADIUS}
            appearance={light ? "light" : "dark"}
          />
        </>
      ) : null}

      <View
        pointerEvents="none"
        className="absolute inset-x-0 items-center gap-3.5"
        style={{ top: SCAN_RETICLE_TOP }}
      >
        <View
          className={cn(
            "items-center justify-center gap-2 border-continuous border-[3px]",
            light ? "border-black/70" : "border-white/80",
          )}
          style={{
            borderRadius: SCAN_RETICLE_RADIUS,
            height: SCAN_RETICLE_SIZE,
            width: SCAN_RETICLE_SIZE,
          }}
        >
          {props.cameraActive ? null : (
            <>
              <SymbolView
                name={props.complete ? "checkmark.circle" : "qrcode.viewfinder"}
                size={44}
                tintColorClassName={light ? "accent-black/60" : "accent-white/70"}
                type="monochrome"
                weight="light"
              />
              <Text
                className={cn("font-t3-medium text-sm", light ? "text-black/70" : "text-white/80")}
              >
                {props.complete ? "Scan again" : "Tap to scan"}
              </Text>
            </>
          )}
        </View>
        <Text className={cn("text-center text-sm", light ? "text-black/70" : "text-white/80")}>
          {props.relay
            ? "Core → 设备共享与访问 → 外网配对"
            : "Scan a link from Settings → Sharing & access in Core"}
        </Text>
      </View>
    </Pressable>
  );
}

function T3ConnectSection() {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const navigation = useNavigation();
  const { connectedEnvironments, onSetEnvironmentEnabled, onRemoveEnvironmentPress } =
    useRemoteConnections();
  const { connectedCloudEnvironments } = splitEnvironmentSections({
    connectedEnvironments,
    cloudEnvironments: null,
  });

  return (
    <View collapsable={false} className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">
        Or use the managed relay
      </Text>
      {isSignedIn ? (
        <CloudEnvironmentRows
          connectedCloudEnvironments={connectedCloudEnvironments}
          onSetEnvironmentEnabled={onSetEnvironmentEnabled}
          onRemoveEnvironment={onRemoveEnvironmentPress}
          showHeader={false}
        />
      ) : (
        <ListRow
          label="Sign in to T3 Connect"
          description="Reach your machines from anywhere, no network setup."
          disabled={!isLoaded}
          onPress={() => navigation.navigate("SettingsAuth")}
        />
      )}
    </View>
  );
}

function PairingInputRow({
  label,
  ...inputProps
}: Omit<AppTextInputProps, "accessibilityLabel" | "className"> & {
  readonly label: string;
}) {
  return (
    <View collapsable={false} className="h-13 flex-row items-center gap-3 px-4">
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="w-24 text-base leading-[23px] text-foreground-muted"
      >
        {label}
      </Text>
      <AppTextInput
        {...inputProps}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        className="min-h-0 flex-1 rounded-none border-0 bg-transparent p-0 text-base leading-[23px]"
      />
    </View>
  );
}
