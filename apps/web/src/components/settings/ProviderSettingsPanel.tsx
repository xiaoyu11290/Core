import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { AgentConnectionActions } from "./AgentConnectionActions";
import { readWebI18n } from "../../i18n/readWebI18n";
import { translateWebSource } from "../../i18n/messages";
import { SettingsGroup } from "./SettingsGroup";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts";
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import { useAtomValue } from "@effect/atom-react";
import { connectionStatusText } from "@t3tools/client-runtime/connection";
import { safeErrorLogAttributes } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  defaultInstanceIdForDriver,
  isManagedDriverAllowed,
  type EnvironmentId,
  type AcpRegistryUrlAuthAction,
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
  resolveEnvironmentMachineKind,
  resolveProjectProviderInstanceEnabled,
  resolveProviderInstanceEnabled,
} from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@t3tools/contracts/settings";
import {
  getBackgroundActivityPresetSettings,
  resolveServerBackgroundActivitySettings,
} from "@t3tools/shared/backgroundActivitySettings";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Result from "effect/Result";
import { ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, PlusIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { isDesktopLocalConnectionTarget } from "../../connection/desktopLocal";
import { useI18n, type WebTranslate } from "../../i18n/WebI18nContext";
import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
  useUpdateEnvironmentSettings,
  useUpdateEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { ensureLocalApi } from "../../localApi";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { cn } from "../../lib/utils";
import { resolveAppModelSelectionState } from "../../modelSelection";
import {
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../../state/environments";
import {
  EMPTY_SERVER_PROVIDERS,
  providersIgnoringCheckedAtAtom,
  serverEnvironment,
} from "../../state/server";
import { useEnvironmentSessionState } from "../../state/session";
import { useProjects } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import {
  ConnectionStatusDot,
  connectionPhaseDotClassName,
  connectionPhasePingClassName,
} from "../ConnectionStatusDot";
import {
  isProviderSettingsUpdateCandidate,
  isProviderUpdateActive,
  type ProviderSettingsUpdateCandidate,
} from "../ProviderUpdateLaunchNotification.logic";
import { ProviderUpdatesAction } from "../ProviderUpdatesAction";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { ScrollArea } from "../ui/scroll-area";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";
import { managedInstanceLocks, useManagedPolicy } from "~/state/managedPolicy";
import { ExpandableText } from "./ExpandableText";
import { IntervalSecondsField } from "./IntervalSecondsField";
import { duplicateAccountMarkers } from "../chat/ProviderModelPicker.logic";
import { ProviderInstanceCard } from "./ProviderInstanceCard";
import { useSecretSources } from "./SecretSourceInput";
import { ProviderSetupSection, readAntigravityAuthMethod } from "./ProviderSetupSection";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import {
  AddManagedCodexAccountDialog,
  CodexSetupSection,
  CodexManagedRuntimeFields,
} from "./CodexSetupSection";
import { readCodexSetupMode } from "./CodexSetupSection.logic";
import { providerClients } from "./providerDriverMeta";
import { searchableSetting } from "./settingsSearch";
import { CompactIdleThreadsRow } from "./SettingsPanels";
import {
  backgroundActivityOverrideSettings,
  buildProviderInstanceUpdatePatch,
  durationToSeconds,
  PROVIDER_HEALTH_INTERVAL_STEP_SECONDS,
} from "./SettingsPanels.logic";
import {
  PolicyTooltip,
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  useSettingsSearchTargetId,
} from "./settingsLayout";
import {
  buildProviderEnvironmentOptions,
  classifyProviderEnvironmentAccess,
  isProviderSettingsEnvironmentAvailable,
  type ProviderEnvironmentAccess,
  type ProviderOperateAccess,
  resolveRemoteOperateAccess,
  resolveSelectedProviderEnvironmentId,
} from "./ProviderSettingsPanel.logic";

const PROVIDER_PANEL_SOURCE_MESSAGES = {
  "The authentication request expired.": "认证请求已过期。",
  "The settings update failed.": "设置更新失败。",
  "Managed binary cleanup failed.": "清理托管二进制文件失败。",
} as const;

function translateProviderPanelSource(
  locale: string,
  source: keyof typeof PROVIDER_PANEL_SOURCE_MESSAGES,
): string {
  return locale === "zh-CN" ? PROVIDER_PANEL_SOURCE_MESSAGES[source] : source;
}

function providerInstanceName(instance: ProviderInstanceConfig): string {
  return (
    instance.displayName?.trim() ||
    providerClients.get(instance.driver)?.label ||
    String(instance.driver)
  );
}

async function confirmProviderInstanceRemoval(
  t: WebTranslate,
  question: string,
  consequence = "",
): Promise<boolean> {
  const message = `${question}\n${t("settings.v017.providerRemovalConsequence")}${consequence}`;
  const confirmed = await settlePromise(() =>
    ensureLocalApi().dialogs.confirm(message, { variant: "destructive" }),
  );
  return confirmed._tag === "Success" && confirmed.value;
}

function modelListChanges(current: ReadonlyArray<string>, next: ReadonlyArray<string>) {
  const currentSet = new Set(current);
  const nextSet = new Set(next.map((model) => model.trim()).filter(Boolean));
  return [...new Set([...currentSet, ...nextSet])]
    .filter((model) => currentSet.has(model) !== nextSet.has(model))
    .map((model) => ({ model, selected: nextSet.has(model) }));
}

function providerConfigString(config: unknown, key: string): string | null {
  if (config === null || typeof config !== "object") return null;
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

const PROVIDER_SETTINGS = providerClients.definitions.map((definition) => ({
  provider: definition.driverKind,
  hasDefaultInstance: definition.hasDefaultInstance !== false,
}));

function configuredBinaryPath(config: unknown): string {
  if (config === null || typeof config !== "object" || !("binaryPath" in config)) return "";
  return typeof config.binaryPath === "string" ? config.binaryPath.trim() : "";
}

// Subscribe only in the label because every status push restamps all providers' checkedAt.
function ProviderLastChecked({ environmentId }: { environmentId: EnvironmentId }) {
  const { t } = useI18n();
  const serverProviders =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const lastCheckedAt =
    serverProviders.length > 0
      ? serverProviders.reduce(
          (latest, provider) => (provider.checkedAt > latest ? provider.checkedAt : latest),
          serverProviders[0]!.checkedAt,
        )
      : null;
  const lastCheckedRelative = useRelativeTimeState(lastCheckedAt);

  if (lastCheckedRelative.status === "missing") {
    return null;
  }

  if (lastCheckedRelative.status === "invalid") {
    return <span>{t("providers.lastChecked.unavailable")}</span>;
  }

  return (
    <span>
      {lastCheckedRelative.suffix ? (
        <>{t("providers.lastChecked.ago", { time: lastCheckedRelative.value })}</>
      ) : (
        <>{t("providers.lastChecked.justNow")}</>
      )}
    </span>
  );
}

function providerEnvironmentDetail(environment: EnvironmentPresentation, t: WebTranslate): string {
  if (environment.entry.target._tag === "PrimaryConnectionTarget") {
    return t("providers.devices.primary");
  }
  if (environment.relayManaged) return "T3 Connect";
  if (environment.entry.target._tag === "SshConnectionTarget") return "SSH";
  if (isDesktopLocalConnectionTarget(environment.entry.target)) {
    return t("providers.devices.local");
  }
  return environment.displayUrl ?? t("providers.devices.remote");
}

function localizedConnectionStatus(environment: EnvironmentPresentation, t: WebTranslate): string {
  const status = connectionStatusText(environment.connection);
  if (status === "Connecting..." || status === "Connecting…") {
    return t("providers.connection.connecting");
  }
  if (status === "Connected") return t("providers.connection.connected");
  if (status === "Disconnected") return t("providers.connection.disconnected");
  if (status === "Reconnecting..." || status === "Reconnecting…") {
    return t("providers.connection.reconnecting");
  }
  return status;
}

const providerCardHeightClassName =
  "@min-[48rem]/providers:h-[min(44rem,calc(100dvh-11rem))] @min-[48rem]/providers:min-h-[32rem]";

function ProviderSettingsPlaceholder({
  deviceTabs,
  icon,
  title,
  description,
  children,
}: {
  readonly deviceTabs?: ReactNode;
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly children?: ReactNode;
}) {
  return (
    <SettingsSection {...searchableSetting("providers")} variant="plain" hideTitle>
      {deviceTabs ? (
        <div className="flex min-h-11 min-w-0 items-center px-3 sm:px-4">{deviceTabs}</div>
      ) : null}
      <SettingsGroup
        divided={false}
        className={cn(
          providerCardHeightClassName,
          "scrollbar-gutter-both flex overflow-x-hidden overflow-y-auto",
        )}
      >
        <Empty>
          <EmptyMedia variant="icon">{icon}</EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>{title}</EmptyTitle>
            <EmptyDescription>{description}</EmptyDescription>
          </EmptyHeader>
          {children ? <EmptyContent className="max-w-xl">{children}</EmptyContent> : null}
        </Empty>
      </SettingsGroup>
    </SettingsSection>
  );
}

function EnvironmentUnavailablePlaceholder({
  environment,
  access,
  deviceTabs,
}: {
  readonly environment: EnvironmentPresentation;
  readonly access: Exclude<ProviderEnvironmentAccess, { kind: "editable" | "read-only" }>;
  readonly deviceTabs?: ReactNode;
}) {
  const { t } = useI18n();
  const isLoading = access.kind === "loading";
  const title = isLoading
    ? t("providers.unavailable.loading")
    : access.kind === "error"
      ? t("providers.unavailable.connectFailed")
      : t("providers.unavailable.title");
  const description = isLoading
    ? access.reason === "permissions"
      ? t("providers.unavailable.checkingPermissions")
      : t("providers.unavailable.waitingConfiguration", { environment: environment.label })
    : localizedConnectionStatus(environment, t);
  const error = isLoading ? null : environment.connection.error;
  // Wedged devices can remain here indefinitely; a spinner would continuously repaint.
  return (
    <ProviderSettingsPlaceholder
      deviceTabs={deviceTabs}
      icon={
        <EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(environment.serverConfig)} />
      }
      title={title}
      description={description}
    >
      {error ? (
        <ExpandableText
          key={environment.environmentId}
          text={error}
          className="w-full text-left font-mono text-xs leading-relaxed text-muted-foreground"
        />
      ) : null}
    </ProviderSettingsPlaceholder>
  );
}

interface ProviderSettingsTarget {
  readonly environmentId?: EnvironmentId;
  readonly instanceId?: ProviderInstanceId;
  readonly scoped?: boolean;
  readonly environmentIds?: readonly EnvironmentId[];
}

export function ProviderSettingsPanel(target: ProviderSettingsTarget) {
  return (
    <SettingsPageContainer className="@container/providers gap-8">
      <ProviderSettingsPanelContent
        key={`${target.environmentId ?? ""}:${target.instanceId ?? ""}`}
        {...target}
      />
    </SettingsPageContainer>
  );
}

function ProviderSettingsPanelContent(target: ProviderSettingsTarget) {
  const { t } = useI18n();
  const { environments, isReady } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const searchTargetId = useSettingsSearchTargetId();
  const options = buildProviderEnvironmentOptions(
    environments,
    primaryEnvironmentId,
    target.environmentIds,
  );
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    target.environmentId ?? primaryEnvironmentId,
  );
  const targetEnvironmentMissing =
    target.environmentId !== undefined &&
    selectedEnvironmentId === target.environmentId &&
    !options.some((environment) => environment.environmentId === target.environmentId);
  const effectiveEnvironmentId =
    target.scoped || targetEnvironmentMissing
      ? target.environmentId
      : resolveSelectedProviderEnvironmentId(options, selectedEnvironmentId, primaryEnvironmentId);
  const selectedEnvironment =
    options.find((environment) => environment.environmentId === effectiveEnvironmentId) ?? null;
  const selectedEnvironmentCanRenderSettings =
    selectedEnvironment !== null &&
    isProviderSettingsEnvironmentAvailable({
      connectionPhase: selectedEnvironment.connection.phase,
      hasServerConfig: selectedEnvironment.serverConfig !== null,
    });
  const searchableEnvironmentId = options.find((environment) =>
    isProviderSettingsEnvironmentAvailable({
      connectionPhase: environment.connection.phase,
      hasServerConfig: environment.serverConfig !== null,
    }),
  )?.environmentId;
  let searchRedirectEnvironmentId: EnvironmentId | undefined;
  {
    if (
      !target.scoped &&
      searchTargetId !== null &&
      environmentOptionTargets.some((target) => target === searchTargetId) &&
      !selectedEnvironmentCanRenderSettings &&
      searchableEnvironmentId !== undefined
    ) {
      searchRedirectEnvironmentId = searchableEnvironmentId;
    }
  }
  if (
    searchRedirectEnvironmentId !== undefined &&
    searchRedirectEnvironmentId !== selectedEnvironmentId
  ) {
    setSelectedEnvironmentId(searchRedirectEnvironmentId);
  }
  const onlyPrimaryDevice =
    options.length === 1 && options[0]?.entry.target._tag === "PrimaryConnectionTarget";
  const deviceTabs =
    !target.scoped && !onlyPrimaryDevice && options.length > 0 ? (
      <ScrollArea radius="none" hideScrollbars scrollFade className="h-11 min-w-0 flex-1">
        <ToggleGroup
          aria-label={t("providers.devices.title")}
          variant="segmented"
          className="my-2"
          value={effectiveEnvironmentId ? [effectiveEnvironmentId] : []}
          onValueChange={(next) => {
            const environment = options.find((option) => option.environmentId === next[0]);
            if (environment) setSelectedEnvironmentId(environment.environmentId);
          }}
        >
          {options.map((environment) => {
            const machine = resolveEnvironmentMachineKind(environment.serverConfig);
            const detail = providerEnvironmentDetail(environment, t);
            const statusText = localizedConnectionStatus(environment, t);
            return (
              <Tooltip key={environment.environmentId}>
                <TooltipTrigger
                  render={
                    <Toggle value={environment.environmentId}>
                      <EnvironmentMachineIcon
                        kind={machine}
                        className="size-3.5 shrink-0"
                        aria-hidden
                      />
                      <span className="max-w-40 truncate">{environment.label}</span>
                      {environment.connection.phase !== "connected" ? (
                        <ConnectionStatusDot
                          dotClassName={connectionPhaseDotClassName(environment.connection.phase)}
                          pingClassName={connectionPhasePingClassName(environment.connection.phase)}
                        />
                      ) : null}
                      <span className="sr-only">
                        {detail}, {statusText}
                      </span>
                    </Toggle>
                  }
                />
                <TooltipPopup side="top">
                  {detail} · {statusText}
                </TooltipPopup>
              </Tooltip>
            );
          })}
        </ToggleGroup>
      </ScrollArea>
    ) : null;

  return (
    <>
      {targetEnvironmentMissing ? (
        <ProviderSettingsPlaceholder
          deviceTabs={deviceTabs}
          icon={<EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(null)} />}
          title={t("providers.deviceUnavailable.title")}
          description={t("providers.deviceUnavailable.description")}
        />
      ) : null}
      {options.length === 0 && !targetEnvironmentMissing ? (
        <ProviderSettingsPlaceholder
          icon={<EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(null)} />}
          title={isReady ? t("providers.devices.empty") : t("providers.devices.loading")}
          description={
            isReady
              ? t("providers.devices.emptyDescription")
              : t("providers.devices.loadingDescription")
          }
        />
      ) : null}

      {selectedEnvironment ? (
        <RemoteSessionGatedProviderSettings
          key={selectedEnvironment.environmentId}
          environment={selectedEnvironment}
          deviceTabs={deviceTabs}
          targetInstanceId={
            target.environmentId === undefined ||
            selectedEnvironment.environmentId === target.environmentId
              ? target.instanceId
              : undefined
          }
        />
      ) : null}
    </>
  );
}

function RemoteSessionGatedProviderSettings({
  environment,
  deviceTabs,
  targetInstanceId,
}: {
  readonly environment: EnvironmentPresentation;
  readonly deviceTabs?: ReactNode;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
}) {
  const sessionState = useEnvironmentSessionState(environment.environmentId);
  const operateAccess = resolveRemoteOperateAccess({
    session: sessionState.data,
    isPending: sessionState.isPending,
    hasError: sessionState.hasError,
  });
  return (
    <AccessGatedProviderSettings
      environment={environment}
      operateAccess={operateAccess}
      deviceTabs={deviceTabs}
      targetInstanceId={targetInstanceId}
    />
  );
}

function AccessGatedProviderSettings({
  environment,
  operateAccess,
  deviceTabs,
  targetInstanceId,
}: {
  readonly environment: EnvironmentPresentation;
  readonly operateAccess: ProviderOperateAccess;
  readonly deviceTabs?: ReactNode;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
}) {
  const access = classifyProviderEnvironmentAccess({
    connectionPhase: environment.connection.phase,
    hasServerConfig: environment.serverConfig !== null,
    operateAccess,
  });
  if (access.kind !== "editable" && access.kind !== "read-only") {
    return (
      <EnvironmentUnavailablePlaceholder
        environment={environment}
        access={access}
        deviceTabs={deviceTabs}
      />
    );
  }
  return (
    <EnvironmentProviderSettings
      environmentId={environment.environmentId}
      environmentLabel={environment.label}
      readOnly={access.kind === "read-only"}
      deviceTabs={deviceTabs}
      targetInstanceId={targetInstanceId}
    />
  );
}

const environmentOptionTargets = [
  searchableSetting("usage-providers").id,
  searchableSetting("provider-health-check-interval").id,
  searchableSetting("compact-idle-threads").id,
];
const NO_FAVORITES: UnifiedSettings["favorites"] = [];

export function EnvironmentProviderSettings({
  environmentId,
  environmentLabel,
  readOnly = false,
  deviceTabs,
  targetInstanceId,
  modelCatalog = false,
}: {
  readonly modelCatalog?: boolean;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly deviceTabs?: ReactNode;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
  readonly readOnly?: boolean;
}) {
  const { locale: translationLocale, t } = useI18n();
  const settings = useEnvironmentSettings(environmentId);
  const managedPolicy = useManagedPolicy(environmentId);
  // A policy that allows no provider leaves nothing to add.
  const canAddProvider =
    !readOnly && managedPolicy?.limits?.providers?.allowedDrivers?.length !== 0;
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canRefreshProviders = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const updateModelPreferences = useUpdateEnvironmentModelPreferences(environmentId);
  const toggleModelFavorite = useToggleEnvironmentModelFavorite(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const serverProviders = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const refreshServerProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider, {
    reportFailure: false,
  });
  const uninstallAcpRegistryManagedBinary = useAtomCommand(
    serverEnvironment.uninstallAcpRegistryManagedBinary,
    { reportFailure: false },
  );
  const acceptAcpRegistryUrlAuth = useAtomCommand(serverEnvironment.acceptAcpRegistryUrlAuth, {
    reportFailure: false,
  });
  const [installationFilter, setInstallationFilter] = useState("all");
  const [providerView, setProviderView] = useState<"connections" | "applications">("connections");
  const [scanFailed, setScanFailed] = useState(false);
  const [isRefreshingProviders, setIsRefreshingProviders] = useState(false);
  const [addingCodexAccount, setAddingCodexAccount] = useState(false);
  const [isAddInstanceDialogOpen, setIsAddInstanceDialogOpen] = useState(false);
  const [selectedInstanceId, setSelectedInstanceId] = useState<ProviderInstanceId | null>(
    targetInstanceId ?? null,
  );
  const [updatingProviderInstanceIds, setUpdatingProviderInstanceIds] = useState<
    ReadonlySet<ProviderInstanceId>
  >(() => new Set());
  const refreshingRef = useRef(false);
  const updatingInstanceIdsRef = useRef<Set<ProviderInstanceId>>(new Set());

  const acceptUrlAuthentication = useStableCallback(
    (instanceId: ProviderInstanceId, action: AcpRegistryUrlAuthAction) => {
      void acceptAcpRegistryUrlAuth({
        environmentId,
        input: { instanceId, elicitationId: action.elicitationId },
      }).then((result) => {
        if (result._tag === "Success" && !result.value.accepted) {
          const { locale: translationLocale } = readWebI18n();
          toastManager.add({
            type: "warning",
            title: translateWebSource(translationLocale, "Authentication request expired"),
            description: translateWebSource(
              translationLocale,
              "Refresh the provider and start the authentication flow again.",
            ),
          });
          return;
        }
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          const { locale: translationLocale } = readWebI18n();
          const error = squashAtomCommandFailure(result);
          toastManager.add({
            type: "error",
            title: translateWebSource(translationLocale, "Could not continue authentication"),
            description:
              error instanceof Error
                ? error.message
                : translateProviderPanelSource(
                    translationLocale,
                    "The authentication request expired.",
                  ),
          });
        }
      });
    },
  );

  const visibleProviderSettings = PROVIDER_SETTINGS.filter(
    (providerSettings) =>
      providerSettings.provider !== "cursor" ||
      serverProviders.some(
        (provider) =>
          provider.instanceId === defaultInstanceIdForDriver(ProviderDriverKind.make("cursor")),
      ),
  );
  const resolvedBackgroundActivity = resolveServerBackgroundActivitySettings(settings);
  const providerHealthPreset = getBackgroundActivityPresetSettings(
    resolvedBackgroundActivity.profile,
  ).providerHealthRefreshInterval;
  const providerHealthRefreshIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.providerHealthRefreshInterval,
  );
  const defaultProviderHealthRefreshIntervalSeconds = durationToSeconds(providerHealthPreset);

  const refreshProviders = () => {
    if (refreshingRef.current || !readEnvironmentScope(environmentId, AuthOrchestrationReadScope))
      return;
    refreshingRef.current = true;
    setIsRefreshingProviders(true);
    setScanFailed(false);
    void (async () => {
      const result = await refreshServerProviders({
        environmentId,
        input: { discoverAgents: canManageProviders && !readOnly, reloadSecrets: true },
      });
      refreshingRef.current = false;
      setIsRefreshingProviders(false);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        setScanFailed(true);
        console.warn("Failed to refresh providers", {
          operation: "refresh-providers",
          environmentId,
          ...safeErrorLogAttributes(squashAtomCommandFailure(result)),
        });
      }
    })();
  };

  const runProviderUpdate = useStableCallback(
    async (
      candidate: Pick<ProviderSettingsUpdateCandidate, "driver" | "instanceId">,
      targetVersion?: string,
    ) => {
      if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
      // Guard re-entry with a ref; deferred state updates cannot gate dispatch.
      if (updatingInstanceIdsRef.current.has(candidate.instanceId)) {
        return;
      }
      updatingInstanceIdsRef.current.add(candidate.instanceId);
      setUpdatingProviderInstanceIds((previous) => new Set(previous).add(candidate.instanceId));

      const result = await updateProvider({
        environmentId,
        input: {
          provider: candidate.driver,
          instanceId: candidate.instanceId,
          ...(targetVersion ? { targetVersion } : {}),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const { t } = readWebI18n();
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: t("providers.update.failedTitle", {
              provider: PROVIDER_DISPLAY_NAMES[candidate.driver] ?? candidate.driver,
            }),
            description:
              error instanceof Error ? error.message : t("providers.update.failedDescription"),
          }),
        );
      }
      updatingInstanceIdsRef.current.delete(candidate.instanceId);
      setUpdatingProviderInstanceIds((previous) => {
        if (!previous.has(candidate.instanceId)) {
          return previous;
        }
        const next = new Set(previous);
        next.delete(candidate.instanceId);
        return next;
      });
    },
  );

  interface InstanceRow {
    readonly instanceId: ProviderInstanceId;
    /** Undefined for a default slot the user never configured. */
    readonly explicitInstance: ProviderInstanceConfig | undefined;
    readonly driver: ProviderDriverKind;
    readonly isDefault: boolean;
    readonly isDirty?: boolean;
  }

  const instancesByDriver = new Map<
    ProviderDriverKind,
    Array<[ProviderInstanceId, ProviderInstanceConfig]>
  >();
  for (const [rawId, instance] of Object.entries(settings.providerInstances ?? {})) {
    const driver = instance.driver;
    const list = instancesByDriver.get(driver) ?? [];
    list.push([rawId as ProviderInstanceId, instance]);
    instancesByDriver.set(driver, list);
  }

  const defaultSlotIdsBySource = new Set<string>(
    visibleProviderSettings.map((providerSettings) =>
      String(defaultInstanceIdForDriver(providerSettings.provider)),
    ),
  );

  const rows: InstanceRow[] = [];
  const visibleDriverKinds = new Set<ProviderDriverKind>(
    visibleProviderSettings.map((providerSettings) => providerSettings.provider),
  );

  for (const providerSettings of visibleProviderSettings) {
    const driver = providerSettings.provider;
    const defaultInstanceId = defaultInstanceIdForDriver(driver);
    const explicitInstance = settings.providerInstances?.[defaultInstanceId];
    const isDirty = explicitInstance !== undefined;
    const hasDefaultSlot = providerSettings.hasDefaultInstance || explicitInstance !== undefined;
    if (hasDefaultSlot && !settings.removedDefaultProviderInstances?.includes(defaultInstanceId)) {
      rows.push({
        instanceId: defaultInstanceId,
        explicitInstance,
        driver,
        isDefault: true,
        isDirty,
      });
    }
    for (const [id, instance] of instancesByDriver.get(providerSettings.provider) ?? []) {
      if (id === defaultInstanceId) continue;
      rows.push({
        instanceId: id,
        explicitInstance: instance,
        driver: instance.driver,
        isDefault: false,
      });
    }
  }
  for (const [driver, list] of instancesByDriver) {
    if (visibleDriverKinds.has(driver)) continue;
    for (const [id, instance] of list) {
      rows.push({
        instanceId: id,
        explicitInstance: instance,
        driver: instance.driver,
        isDefault: defaultSlotIdsBySource.has(String(id)),
      });
    }
  }

  const ranks = new Map((settings.providerInstanceOrder ?? []).map((id, index) => [id, index]));
  rows.sort(
    (a, b) =>
      (ranks.get(a.instanceId) ?? Number.MAX_SAFE_INTEGER) -
      (ranks.get(b.instanceId) ?? Number.MAX_SAFE_INTEGER),
  );
  function moveInstance(index: number, direction: number) {
    const order = rows.map((row) => row.instanceId);
    const destination = index + direction;
    if (!canWriteSettings || readOnly || destination < 0 || destination >= order.length) return;
    [order[index], order[destination]] = [order[destination]!, order[index]!];
    updateSettings({ providerInstanceOrder: order });
  }
  const targetInstanceMissing =
    targetInstanceId !== undefined &&
    selectedInstanceId === targetInstanceId &&
    !rows.some((row) => row.instanceId === targetInstanceId);
  const reported = new Map(serverProviders.map((provider) => [provider.instanceId, provider]));
  const zh = translationLocale === "zh-CN";
  const installationState = (row: InstanceRow) => {
    const provider = reported.get(row.instanceId);
    if (provider?.installed) return "installed";
    return provider?.enabled ? "missing" : "unknown";
  };
  const filterLabels =
    translationLocale === "zh-CN"
      ? { all: "全部 Agent", installed: "已安装", missing: "未检测到安装", unknown: "未确认" }
      : {
          all: "All agents",
          installed: "Installed",
          missing: "Installation not detected",
          unknown: "Unverified",
        };
  const connected: InstanceRow[] = [];
  const unfinished: InstanceRow[] = [];
  const available: InstanceRow[] = [];
  for (const row of rows) {
    const provider = reported.get(row.instanceId);
    const enabled = resolveProjectProviderInstanceEnabled(settings, null, row.instanceId);
    if (enabled && provider && welcomeAgentState(provider, null) === "ready") {
      connected.push(row);
    } else if (provider?.installed || (enabled && row.explicitInstance)) {
      unfinished.push(row);
    } else if (row.explicitInstance || isManagedDriverAllowed(managedPolicy, row.driver)) {
      available.push(row);
    }
  }
  const codexDriver = ProviderDriverKind.make("codex");
  const canAddCodexAccount =
    canAddProvider &&
    canManageProviders &&
    connected.some((row) => row.driver === codexDriver) &&
    isManagedDriverAllowed(managedPolicy, codexDriver) &&
    !managedInstanceLocks(managedPolicy, codexDriver, t)?.configKeys.has("setupMode");
  const selectedRow = rows.find((row) => row.instanceId === selectedInstanceId);
  const availablePreview = available
    .slice(0, 3)
    .map((row) => providerInstanceName(row.explicitInstance ?? { driver: row.driver }))
    .join(zh ? "、" : ", ");

  const persistInstance = async (
    instanceId: ProviderInstanceId,
    next: ProviderInstanceConfig,
    textGenerationModelSelection?: Parameters<
      typeof buildProviderInstanceUpdatePatch
    >[0]["textGenerationModelSelection"],
  ) => {
    const { providerInstances: _providerInstances, ...patch } = buildProviderInstanceUpdatePatch({
      settings,
      instanceId,
      instance: next,
      textGenerationModelSelection,
    });
    const result = await persistProviderInstance(
      { operation: "upsert", instanceId, instance: next },
      patch,
    );
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const { locale: translationLocale } = readWebI18n();
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: translateWebSource(translationLocale, "Could not update provider instance"),
        description:
          error instanceof Error
            ? error.message
            : translateProviderPanelSource(translationLocale, "The settings update failed."),
      });
    }
    return result._tag !== "Failure";
  };

  const updateInstance = useStableCallback(
    (
      instanceId: ProviderInstanceId,
      previous: ProviderInstanceConfig,
      next: ProviderInstanceConfig,
    ) => {
      const isDisabling = next.enabled === false && resolveProviderInstanceEnabled(previous);
      const shouldClearTextGen =
        isDisabling &&
        resolveAppModelSelectionState(settings, serverProviders).instanceId === instanceId &&
        readEnvironmentScope(environmentId, AuthSettingsWriteScope);
      return persistInstance(
        instanceId,
        next,
        shouldClearTextGen ? DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection : undefined,
      );
    },
  );

  const enableInstance = useStableCallback(
    (instanceId: ProviderInstanceId, next: ProviderInstanceConfig) =>
      persistInstance(instanceId, next),
  );

  const deleteInstance = useStableCallback(
    async (instanceId: ProviderInstanceId, instance: ProviderInstanceConfig) => {
      const confirmed = await confirmProviderInstanceRemoval(
        t,
        t("settings.v017.removeProviderInstance", { provider: providerInstanceName(instance) }),
      );
      if (!confirmed) return;
      const updateResult = await persistProviderInstance({
        operation: "remove",
        ...(instanceId === defaultInstanceIdForDriver(instance.driver)
          ? { suppressDefault: true }
          : {}),
        instanceId,
      });
      if (updateResult._tag === "Failure") {
        const { locale: translationLocale } = readWebI18n();
        const error = squashAtomCommandFailure(updateResult);
        toastManager.add({
          type: "error",
          title: translateWebSource(translationLocale, "Could not delete provider instance"),
          description:
            error instanceof Error
              ? error.message
              : translateProviderPanelSource(translationLocale, "The settings update failed."),
        });
        return;
      }

      if (instance.driver !== ProviderDriverKind.make("acpRegistry")) return;
      if (providerConfigString(instance.config, "source") === "local") return;
      const agentId = providerConfigString(instance.config, "agentId");
      if (agentId === null) return;

      // Concurrent removals race client snapshots; let the server decide whether the agent remains in use.
      const uninstallResult = await uninstallAcpRegistryManagedBinary({
        environmentId,
        input: { agentId },
      });
      if (uninstallResult._tag === "Failure" && !isAtomCommandInterrupted(uninstallResult)) {
        const { locale: translationLocale } = readWebI18n();
        const error = squashAtomCommandFailure(uninstallResult);
        toastManager.add({
          type: "warning",
          title: translateWebSource(
            translationLocale,
            "Provider deleted, but managed files remain",
          ),
          description:
            error instanceof Error
              ? error.message
              : translateProviderPanelSource(translationLocale, "Managed binary cleanup failed."),
        });
      }
    },
  );

  const resetDefaultInstance = useStableCallback(async (driverKind: ProviderDriverKind) => {
    const instanceId = defaultInstanceIdForDriver(driverKind);
    const instance = settings.providerInstances?.[instanceId] ?? { driver: driverKind };
    const turnsOff =
      resolveProviderInstanceEnabled(instance) &&
      !resolveProviderInstanceEnabled({ driver: driverKind });
    const confirmed = await confirmProviderInstanceRemoval(
      t,
      t("settings.v017.resetProviderInstance", { provider: providerInstanceName(instance) }),
      turnsOff ? ` ${t("settings.v017.providerWillBeTurnedOff")}` : "",
    );
    if (!confirmed) return;
    const result = await persistProviderInstance({ operation: "remove", instanceId });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const { locale: translationLocale } = readWebI18n();
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: translateWebSource(translationLocale, "Could not reset provider instance"),
        description:
          error instanceof Error
            ? error.message
            : translateProviderPanelSource(translationLocale, "The settings update failed."),
      });
    }
  });

  const stableUpdateModelPreferences = useStableCallback(updateModelPreferences);
  const stableToggleModelFavorite = useStableCallback(toggleModelFavorite);
  const actions: ProviderInstanceRowActions = {
    acceptUrlAuthentication,
    runProviderUpdate,
    updateInstance,
    enableInstance,
    deleteInstance,
    resetDefaultInstance,
    updateModelPreferences: stableUpdateModelPreferences,
    toggleModelFavorite: stableToggleModelFavorite,
    selectInstance: setSelectedInstanceId,
  };
  // resolveModelPreferences falls back to a fresh `[]`; keep it stable for the rows.
  const favorites = settings.favorites.length > 0 ? settings.favorites : NO_FAVORITES;

  const labeledAccounts = rows.map((row) => ({
    instanceId: row.instanceId,
    displayName: providerInstanceName(row.explicitInstance ?? { driver: row.driver }),
  }));
  const accountMarkers = duplicateAccountMarkers(labeledAccounts);
  const renderProviderInstance = (row: InstanceRow, mode: "list" | "editor" | "models") => {
    const card = (
      <ProviderInstanceRow
        key={row.instanceId}
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        instanceId={row.instanceId}
        driver={row.driver}
        explicitInstance={row.explicitInstance}
        isDefault={row.isDefault}
        isDirty={row.isDirty === true}
        mode={mode}
        selected={mode === "list" && selectedRow?.instanceId === row.instanceId}
        readOnly={readOnly}
        canWriteSettings={canWriteSettings}
        liveProvider={serverProviders.find((candidate) => candidate.instanceId === row.instanceId)}
        isUpdateDispatching={updatingProviderInstanceIds.has(row.instanceId)}
        modelPreferences={settings.providerModelPreferences?.[row.instanceId]}
        favorites={favorites}
        actions={actions}
      />
    );
    const marker = accountMarkers.get(row.instanceId);
    if (!marker) return card;
    const label = providerInstanceName(row.explicitInstance ?? { driver: row.driver });
    return (
      <div key={row.instanceId} role="group" aria-label={`${label} ${marker}`}>
        <div className="px-4 pt-2 font-mono text-xs text-muted-foreground">
          <span>{marker}</span>
        </div>
        {card}
      </div>
    );
  };

  if (modelCatalog) {
    const catalogRow = rows.find((row) => row.instanceId === targetInstanceId);
    return catalogRow ? renderProviderInstance(catalogRow, "models") : null;
  }

  return (
    <>
      <SettingsSection {...searchableSetting("providers")} variant="plain" hideTitle>
        {deviceTabs ? (
          <div className="flex min-h-11 min-w-0 items-center gap-2 px-3 sm:px-4">{deviceTabs}</div>
        ) : null}
        {readOnly ? (
          <SettingsGroup divided={false} className="overflow-hidden">
            <SettingsRow
              title={t("providers.permissions.limited")}
              description={t("providers.permissions.limitedDescription", {
                environment: environmentLabel,
              })}
            />
          </SettingsGroup>
        ) : null}
        <ToggleGroup
          aria-label={translationLocale === "zh-CN" ? "Agent 接入视图" : "Agent connection views"}
          variant="segmented"
          value={[providerView]}
          onValueChange={([value]) => {
            if (value === "connections" || value === "applications") setProviderView(value);
          }}
        >
          <Toggle value="connections">
            {translationLocale === "zh-CN" ? "连接与模型" : "Connections and models"}
          </Toggle>
          <Toggle value="applications">
            {translationLocale === "zh-CN" ? "Agent 应用" : "Agent applications"}
          </Toggle>
        </ToggleGroup>
        {providerView === "connections" && (
          <>
            {selectedRow ? (
              <div data-provider-detail={selectedRow.instanceId} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <Button
                    variant="ghost-muted"
                    size="sm"
                    onClick={() => setSelectedInstanceId(null)}
                  >
                    <ArrowLeftIcon />
                    {zh ? "全部 Agent" : "All agents"}
                  </Button>
                </div>
                {selectedRow && !readOnly && canWriteSettings && rows.length > 1 && (
                  <div className="flex items-center justify-end gap-2 border-t border-border/50 px-3 py-1 text-xs text-muted-foreground">
                    <span>{translateWebSource(translationLocale, "List order")}</span>
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={translateWebSource(translationLocale, "Move up")}
                      disabled={selectedRow === rows[0]}
                      onClick={() => moveInstance(rows.indexOf(selectedRow), -1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={translateWebSource(translationLocale, "Move down")}
                      disabled={selectedRow === rows.at(-1)}
                      onClick={() => moveInstance(rows.indexOf(selectedRow), 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                  </div>
                )}
                {renderProviderInstance(selectedRow, "editor")}
              </div>
            ) : (
              <div className="space-y-5">
                {targetInstanceMissing && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t("providers.instance.missing")}
                  </p>
                )}
                <section aria-labelledby="agent-connected-title">
                  <div className="mb-2 flex min-h-8 items-center justify-between gap-2">
                    <h2 id="agent-connected-title" className="text-sm font-semibold">
                      {zh ? "已接入" : "Connected agents"}{" "}
                      <span className="font-normal text-muted-foreground">{connected.length}</span>
                    </h2>
                    <div className="flex items-center gap-2">
                      <span
                        className="hidden text-xs text-muted-foreground sm:inline"
                        role="status"
                      >
                        {scanFailed ? (
                          zh ? (
                            "检测失败，请重试"
                          ) : (
                            "Check failed. Try again."
                          )
                        ) : (
                          <ProviderLastChecked environmentId={environmentId} />
                        )}
                      </span>
                      {canAddCodexAccount && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setAddingCodexAccount(true)}
                        >
                          <PlusIcon />
                          {translateWebSource(translationLocale, "Add ChatGPT account")}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isRefreshingProviders || !canRefreshProviders}
                        aria-busy={isRefreshingProviders}
                        onClick={refreshProviders}
                      >
                        <RefreshIcon refreshing={isRefreshingProviders} />
                        {isRefreshingProviders
                          ? zh
                            ? "正在检测"
                            : "Checking"
                          : zh
                            ? "检测 Agent"
                            : "Detect agents"}
                      </Button>
                    </div>
                  </div>
                  <SettingsGroup>
                    {connected.length ? (
                      connected.map((row) => renderProviderInstance(row, "list"))
                    ) : (
                      <p className="px-4 py-4 text-sm text-muted-foreground">
                        {zh
                          ? "接入第一个 Agent 后，就可以在项目里开始对话。"
                          : "Connect your first agent to start a chat in a project."}
                      </p>
                    )}
                  </SettingsGroup>
                </section>
                {unfinished.length > 0 && (
                  <section aria-labelledby="agent-incomplete-title">
                    <h2 id="agent-incomplete-title" className="mb-2 text-sm font-semibold">
                      {zh ? "待接入" : "Available to connect"}
                    </h2>
                    <SettingsGroup>
                      {unfinished.map((row) => renderProviderInstance(row, "list"))}
                    </SettingsGroup>
                  </section>
                )}
                {(available.length > 0 || canAddProvider) && (
                  <FoldedSettingsSection
                    id="agent-connection-choices"
                    title={
                      readOnly
                        ? zh
                          ? "可接入的 Agent"
                          : "Available agents"
                        : zh
                          ? "添加 Agent"
                          : "Add agent"
                    }
                    summary={availablePreview || null}
                  >
                    <div className="grid divide-y divide-border/50 @min-[38rem]/providers:grid-cols-2">
                      {available.map((row) => renderProviderInstance(row, "list"))}
                    </div>
                    {canAddProvider && canManageProviders && (
                      <div className="border-t border-border/50 p-2">
                        <Button
                          variant="ghost-muted"
                          size="sm"
                          onClick={() => setIsAddInstanceDialogOpen(true)}
                        >
                          <PlusIcon />
                          {zh
                            ? "更多 AI、其他账户与自定义接入"
                            : "More AI, additional accounts and custom agents"}
                        </Button>
                      </div>
                    )}
                  </FoldedSettingsSection>
                )}
              </div>
            )}
          </>
        )}
        {providerView === "applications" && (
          <div>
            <label className="mb-3 inline-flex items-center gap-2 text-sm">
              {zh ? "按安装状态筛选" : "Filter by installation status"}
              <select
                className="rounded border bg-background p-1"
                value={installationFilter}
                onChange={(e) => setInstallationFilter(e.target.value)}
              >
                {Object.entries(filterLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {(["installed", "missing", "unknown"] as const).map((status) => {
              const members = rows.filter((row) => installationState(row) === status);
              if (
                !members.length ||
                (installationFilter !== "all" && installationFilter !== status)
              )
                return null;
              const zh = translationLocale === "zh-CN";
              return (
                <div key={status} className="mb-4">
                  <h3 className="mb-2 px-1 text-sm font-medium text-muted-foreground">
                    {filterLabels[status]} · {members.length}
                  </h3>
                  <SettingsGroup>
                    {members.map((row) => {
                      const provider = reported.get(row.instanceId);
                      const instance = row.explicitInstance ?? { driver: row.driver };
                      const path =
                        providerConfigString(instance.config, "commandPath") ??
                        configuredBinaryPath(instance.config);
                      const version = provider?.installedVersion ?? provider?.version;
                      const candidate =
                        provider && isProviderSettingsUpdateCandidate(provider) ? provider : null;
                      const updating =
                        updatingProviderInstanceIds.has(row.instanceId) ||
                        (provider && isProviderUpdateActive(provider));
                      const nextVersion = candidate?.versionAdvisory.latestVersion;
                      return (
                        <SettingsRow
                          key={row.instanceId}
                          title={providerInstanceName(instance)}
                          description={
                            <span className="flex flex-wrap gap-x-2">
                              <span>
                                {row.driver === "acpRegistry"
                                  ? "ACP"
                                  : zh
                                    ? "原生接入"
                                    : "Native integration"}
                              </span>
                              {version && <span className="font-mono">{version}</span>}
                              {nextVersion && nextVersion !== version && (
                                <span>
                                  {zh ? "可更新至" : "Update available"} {nextVersion}
                                </span>
                              )}
                              {path && <code className="break-all">{path}</code>}
                            </span>
                          }
                          control={
                            <div className="flex flex-wrap justify-end gap-2">
                              {candidate && canManageProviders && !readOnly && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={Boolean(updating)}
                                  onClick={() => void runProviderUpdate(candidate)}
                                >
                                  {updating
                                    ? zh
                                      ? "正在升级"
                                      : "Updating"
                                    : zh
                                      ? "升级"
                                      : "Update"}
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setInstallationFilter("all");
                                  setSelectedInstanceId(row.instanceId);
                                  setProviderView("connections");
                                }}
                              >
                                {status === "installed" || readOnly
                                  ? zh
                                    ? "管理连接"
                                    : "Manage connection"
                                  : zh
                                    ? "查看接入选项"
                                    : "View setup options"}
                              </Button>
                            </div>
                          }
                        />
                      );
                    })}
                  </SettingsGroup>
                </div>
              );
            })}
            {!rows.length && (
              <p className="p-4 text-sm text-muted-foreground">{t("providers.models.empty")}</p>
            )}
          </div>
        )}
      </SettingsSection>

      <FoldedSettingsSection
        id="provider-environment-options"
        title={zh ? "高级接入设置" : "Advanced connection settings"}
        headerPlacement="outside"
        revealTargets={environmentOptionTargets}
      >
        <div className="space-y-5 px-3 py-4 sm:px-4">
          <ProviderUpdatesAction />
          <SettingsSection title="Advanced">
            <SettingsRow
              id={searchableSetting("provider-health-check-interval").id}
              title={
                <span className="inline-flex items-center gap-1.5">
                  {translateWebSource(
                    translationLocale,
                    searchableSetting("provider-health-check-interval").title,
                  )}
                  <PolicyTooltip>
                    {translateWebSource(
                      translationLocale,
                      "This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in Maintenance settings.",
                    )}
                  </PolicyTooltip>
                </span>
              }
              description="Refresh provider status, versions, and models in the background. Set to 0 to disable."
              resetAction={
                providerHealthRefreshIntervalSeconds !==
                defaultProviderHealthRefreshIntervalSeconds ? (
                  <span
                    inert={!canWriteSettings}
                    className={!canWriteSettings ? "opacity-50" : undefined}
                  >
                    <SettingResetButton
                      label="provider health check interval"
                      onClick={() =>
                        updateSettings(
                          backgroundActivityOverrideSettings(
                            settings.backgroundActivity,
                            resolvedBackgroundActivity,
                            { providerHealthRefreshInterval: undefined },
                          ),
                        )
                      }
                    />
                  </span>
                ) : null
              }
              control={
                <div
                  inert={!canWriteSettings}
                  aria-disabled={!canWriteSettings || undefined}
                  className={cn(
                    "flex shrink-0 items-center gap-2",
                    !canWriteSettings && "opacity-50 select-none",
                  )}
                >
                  <IntervalSecondsField
                    label="provider health check interval"
                    value={providerHealthRefreshIntervalSeconds}
                    min={0}
                    step={PROVIDER_HEALTH_INTERVAL_STEP_SECONDS}
                    onCommit={(seconds, options) =>
                      updateSettings(
                        backgroundActivityOverrideSettings(
                          settings.backgroundActivity,
                          resolvedBackgroundActivity,
                          { providerHealthRefreshInterval: Duration.seconds(seconds) },
                        ),
                        options,
                      )
                    }
                  />
                  <span className="text-xs text-muted-foreground">
                    {t("providers.healthCheck.seconds")}
                  </span>
                </div>
              }
            />
            <CompactIdleThreadsRow />
          </SettingsSection>
        </div>
      </FoldedSettingsSection>

      {addingCodexAccount && canAddCodexAccount && (
        <AddManagedCodexAccountDialog
          key={environmentId}
          environmentId={environmentId}
          onClose={() => setAddingCodexAccount(false)}
          onAccountCreated={(id) => setSelectedInstanceId(id)}
        />
      )}
      {isAddInstanceDialogOpen && !readOnly ? (
        <AddProviderInstanceDialog
          guided
          open
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          onOpenChange={setIsAddInstanceDialogOpen}
          onCreated={(id) => {
            setSelectedInstanceId(id);
          }}
        />
      ) : null}
    </>
  );
}

interface ProviderInstanceRowActions {
  readonly acceptUrlAuthentication: (
    instanceId: ProviderInstanceId,
    action: AcpRegistryUrlAuthAction,
  ) => void;
  readonly runProviderUpdate: (
    candidate: Pick<ProviderSettingsUpdateCandidate, "driver" | "instanceId">,
    targetVersion?: string,
  ) => Promise<void>;
  readonly updateInstance: (
    instanceId: ProviderInstanceId,
    previous: ProviderInstanceConfig,
    next: ProviderInstanceConfig,
  ) => Promise<boolean>;
  readonly enableInstance: (
    instanceId: ProviderInstanceId,
    next: ProviderInstanceConfig,
  ) => Promise<boolean>;
  readonly deleteInstance: (
    instanceId: ProviderInstanceId,
    instance: ProviderInstanceConfig,
  ) => Promise<void>;
  readonly resetDefaultInstance: (driverKind: ProviderDriverKind) => Promise<void>;
  readonly updateModelPreferences: ReturnType<typeof useUpdateEnvironmentModelPreferences>;
  readonly toggleModelFavorite: ReturnType<typeof useToggleEnvironmentModelFavorite>;
  readonly selectInstance: (instanceId: ProviderInstanceId) => void;
}

const NO_MODELS: ReadonlyArray<string> = [];

/** Stable props let this boundary return cached cards even when settings rebuild parent row elements. */
function ProviderInstanceRow({
  environmentId,
  environmentLabel,
  instanceId,
  driver,
  explicitInstance,
  isDefault,
  isDirty,
  mode,
  selected,
  readOnly,
  canWriteSettings,
  liveProvider,
  isUpdateDispatching,
  modelPreferences,
  favorites,
  actions,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly explicitInstance: ProviderInstanceConfig | undefined;
  readonly isDefault: boolean;
  readonly isDirty: boolean;
  readonly mode: "list" | "editor" | "models";
  readonly selected: boolean;
  readonly readOnly: boolean;
  readonly canWriteSettings: boolean;
  readonly liveProvider: ServerProvider | undefined;
  readonly isUpdateDispatching: boolean;
  readonly modelPreferences:
    | { readonly hiddenModels: ReadonlyArray<string>; readonly modelOrder: ReadonlyArray<string> }
    | undefined;
  readonly favorites: UnifiedSettings["favorites"];
  readonly actions: ProviderInstanceRowActions;
}) {
  const { t } = useI18n();
  const allProjects = useProjects();
  const secretSources = useSecretSources(environmentId);
  const acpProjects =
    mode === "editor" && liveProvider?.driver === "acpRegistry"
      ? allProjects.filter((project) => project.environmentId === environmentId)
      : undefined;
  const instance = explicitInstance ?? { driver };
  const driverOption = providerClients.get(driver);
  const updateCandidate =
    liveProvider !== undefined && isProviderSettingsUpdateCandidate(liveProvider)
      ? liveProvider
      : undefined;
  const isInstanceUpdateRunning =
    isUpdateDispatching || (liveProvider !== undefined && isProviderUpdateActive(liveProvider));
  const hiddenModels = modelPreferences?.hiddenModels ?? NO_MODELS;
  const modelOrder = modelPreferences?.modelOrder ?? NO_MODELS;
  const favoriteModels = Arr.filterMap(favorites, (favorite) =>
    favorite.provider === instanceId ? Result.succeed(favorite.model) : Result.failVoid,
  );
  const resetLabel = driverOption?.label ?? String(driver);
  const codexSetupMode = driver === "codex" ? readCodexSetupMode(instance.config) : null;
  const recommendedVersion = liveProvider?.compatibilityAdvisory?.recommendedVersion;
  const canInstallRecommended =
    !readOnly &&
    liveProvider !== undefined &&
    Boolean(liveProvider.compatibilityAdvisory?.message) &&
    Boolean(recommendedVersion) &&
    liveProvider.versionAdvisory?.canInstallVersion === true;

  return (
    <ProviderInstanceCard
      environmentId={environmentId}
      secretSources={secretSources}
      acpProjects={acpProjects}
      onAcceptUrlAuth={
        readOnly ? undefined : (action) => actions.acceptUrlAuthentication(instanceId, action)
      }
      instanceId={instanceId}
      instance={instance}
      driverOption={driverOption}
      liveProvider={liveProvider}
      mode={mode}
      selected={selected}
      onSelect={mode === "list" ? () => actions.selectInstance(instanceId) : undefined}
      readOnly={readOnly}
      runtime={
        mode === "editor" && codexSetupMode === "managed" ? (
          <CodexManagedRuntimeFields
            environmentId={environmentId}
            instanceId={instanceId}
            provider={liveProvider}
          />
        ) : undefined
      }
      canWriteSettings={canWriteSettings}
      setup={
        mode === "editor" && driver === "antigravity" ? (
          <ProviderSetupSection
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={instanceId}
            provider={liveProvider}
            binaryPath={configuredBinaryPath(instance.config)}
            authMethod={readAntigravityAuthMethod(instance.config)}
            enabled={resolveProviderInstanceEnabled(instance)}
            readOnly={readOnly}
            onEnable={() => actions.enableInstance(instanceId, { ...instance, enabled: true })}
          />
        ) : mode === "editor" && codexSetupMode === "managed" ? (
          <CodexSetupSection
            environmentId={environmentId}
            instanceId={instanceId}
            provider={liveProvider}
            mode={codexSetupMode}
            enabled={resolveProviderInstanceEnabled(instance)}
            readOnly={readOnly}
            onModeChange={(setupMode) =>
              actions.enableInstance(instanceId, {
                ...instance,
                enabled: true,
                config: {
                  ...(instance.config !== null && typeof instance.config === "object"
                    ? instance.config
                    : {}),
                  enabled: true,
                  setupMode,
                },
              })
            }
          />
        ) : mode === "editor" && !readOnly && liveProvider ? (
          <>
            {liveProvider.installed &&
            (liveProvider.setup?.canAuthenticate || liveProvider.driver === "acpRegistry") ? (
              <>
                <ProviderAuthenticationSection
                  key={`${environmentId}:${instanceId}`}
                  environmentId={environmentId}
                  environmentLabel={environmentLabel}
                  instanceId={instanceId}
                  provider={liveProvider}
                  readOnly={readOnly}
                />
                {liveProvider.auth.status !== "authenticated" &&
                  liveProvider.status !== "ready" && (
                    <AgentConnectionActions environmentId={environmentId} provider={liveProvider} />
                  )}
              </>
            ) : (
              <>
                <AgentConnectionActions environmentId={environmentId} provider={liveProvider} />
                {driver === "cursor" && liveProvider?.setup?.canAuthenticate === false ? (
                  <SettingsRow
                    title="Cursor account"
                    description="Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in."
                  />
                ) : null}
              </>
            )}
          </>
        ) : null
      }
      onUpdate={(next) => actions.updateInstance(instanceId, instance, next)}
      onDelete={
        mode === "editor" && (!isDefault || driver === "claudeAgent")
          ? () => actions.deleteInstance(instanceId, instance)
          : undefined
      }
      headerAction={
        mode === "editor" && isDefault && isDirty ? (
          <SettingResetButton
            label={t("providers.instance.resetSettingsLabel", { provider: resetLabel })}
            onClick={() => actions.resetDefaultInstance(driver)}
          />
        ) : null
      }
      hiddenModels={hiddenModels}
      favoriteModels={favoriteModels}
      modelOrder={modelOrder}
      onHiddenModelsChange={(next, affectedModels) => {
        const hidden = new Set(next);
        void actions.updateModelPreferences({
          setModelsHidden: affectedModels.map((model) => ({
            provider: instanceId,
            model,
            hidden: hidden.has(model),
          })),
        });
      }}
      onToggleFavorite={(model) => {
        void actions.toggleModelFavorite(instanceId, model);
      }}
      onFavoriteModelsChange={(next) => {
        void actions.updateModelPreferences({
          setModelFavorites: modelListChanges(favoriteModels, next).map(({ model, selected }) => ({
            provider: instanceId,
            model,
            favorite: selected,
          })),
        });
      }}
      onModelOrderChange={(nextOrder) => {
        void actions.updateModelPreferences({
          setProviderModelOrder: { provider: instanceId, modelOrder: nextOrder },
        });
      }}
      onInstallRecommended={
        canInstallRecommended
          ? () => {
              void actions.runProviderUpdate(liveProvider, recommendedVersion ?? undefined);
            }
          : undefined
      }
      onRunUpdate={
        !readOnly && updateCandidate
          ? () => {
              if (!isInstanceUpdateRunning) void actions.runProviderUpdate(updateCandidate);
            }
          : undefined
      }
      isUpdating={isInstanceUpdateRunning}
    />
  );
}
