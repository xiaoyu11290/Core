import { SettingsDisclosure } from "./SettingsDisclosure";
import { readWebI18n } from "../../i18n/readWebI18n";
import { translateWebSource } from "../../i18n/messages";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useRef, useState } from "react";
import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@t3tools/client-runtime/provider-instance-ids";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ProviderClientDefinition } from "@t3tools/provider-core/client";
import {
  type AcpRegistrySearchAgent,
  AuthProvidersManageScope,
  DEEPSEEK_AGENT_MODELS,
  DOUBAO_AGENT_MODELS,
  ProviderInstanceId,
  ProviderDriverKind,
  type EnvironmentId,
  type ProviderInstanceConfig,
  type ProviderInstanceEnvironmentVariable,
  isManagedDriverAllowed,
} from "@t3tools/contracts";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";

import { cn } from "../../lib/utils";
import { normalizeProviderAccentColor } from "../../providerInstances";
import { useI18n, type WebTranslate } from "../../i18n/WebI18nContext";
import { managedInstanceLocks, useManagedPolicy } from "../../state/managedPolicy";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Badge } from "../ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { harnessDisplayName, harnessInstanceId } from "../../deepSeekHarness";
import { Input } from "../ui/input";
import { RadioGroup } from "../ui/radio-group";
import { toastManager } from "../ui/toast";
import { providerClients, providerConnectionMethod } from "./providerDriverMeta";
import { ProviderAccentColorPicker } from "./ProviderAccentColorPicker";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsRow } from "./settingsLayout";
import { ProviderSettingsForm, deriveProviderSettingsFields } from "./ProviderSettingsForm";
import { WizardPanel, WizardPopup, WizardHeader, WizardFooter } from "../ui/wizard";
import {
  ADD_PROVIDER_WIZARD_STEPS,
  ACP_REGISTRY_WIZARD_STEPS,
  resolveAcpRegistryWizardNavigation,
  resolveWizardNavigation,
  updateProviderIdentityDraft,
  type ProviderIdentityDraft,
  type WizardNavigation,
} from "./AddProviderInstanceDialog.logic";
import { AddProviderInstanceWizardSteps } from "./AddProviderInstanceWizardSteps";
import { AcpRegistrySearchStep, useAcpRegistrySearch } from "./AcpRegistrySearchStep";
import { ProviderWizardAuthenticationStep } from "./ProviderWizardAuthenticationStep";
import { resolveOfficialAcpRegistryIconUrl } from "./AcpRegistryIcon";
import { ChatGptConnectionButton } from "./ChatGptConnectionButton";
import { AddManagedCodexAccountDialog } from "./CodexSetupSection";
import { MultipleAccountsNote } from "./MultipleAccountsNote";
import { ProviderEnvironmentSection } from "./ProviderInstanceCard";
import { useSecretSources } from "./SecretSourceInput";

const INSTANCE_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const DEFAULT_DRIVER_KIND = ProviderDriverKind.make("codex");
const ACP_REGISTRY_DRIVER_KIND = ProviderDriverKind.make("acpRegistry");
const localAgentPresets = [
  { id: "mimo-code", label: "MiMo Code", commandPath: "mimo", commandArgs: ["acp"] },
  { id: "codebuddy", label: "CodeBuddy CLI", commandPath: "codebuddy", commandArgs: ["--acp"] },
  {
    id: harnessInstanceId,
    label: harnessDisplayName,
    commandPath: "dsh",
    commandArgs: ["--profile", "acp"],
  },
  { id: "zcode", label: "ZCode", commandPath: "zcode-acp-server", commandArgs: [] },
] as const;
const gatewayLabels = { deepseek: "DeepSeek API", doubao: "Doubao · Ark Coding Plan" } as const;
const DEFAULT_DRIVER_OPTION = providerClients.definitions[0]!;
const DRIVER_OPTIONS = providerClients.definitions.filter(
  (option) => option.driverKind !== ACP_REGISTRY_DRIVER_KIND,
);
const FEATURED_DRIVER_OPTIONS = DRIVER_OPTIONS.filter((option) => option.featured !== false);
const MORE_DRIVER_OPTIONS = DRIVER_OPTIONS.filter((option) => option.featured === false);
const EMPTY_CONFIG_DRAFT: Record<string, unknown> = {};
function validateInstanceId(
  id: string,
  existing: ReadonlySet<string>,
  t: WebTranslate,
): string | null {
  if (id.length === 0) return t("providers.add.validation.required");
  if (id.length > 64) return t("providers.add.validation.tooLong");
  if (!INSTANCE_ID_PATTERN.test(id)) {
    return t("providers.add.validation.pattern");
  }
  if (existing.has(id)) return t("providers.add.validation.exists", { id });
  return null;
}

function ProviderOptionGrid({
  options,
  value,
  disabled,
  onValueChange,
  ...labelProps
}: {
  readonly options: ReadonlyArray<
    Pick<ProviderClientDefinition, "driverKind" | "label" | "badgeLabel"> & {
      readonly id?: string;
      readonly method?: string;
    }
  >;
  readonly value: string;
  readonly disabled: boolean;
  readonly onValueChange: (value: string) => void;
  readonly "aria-label"?: string;
  readonly "aria-labelledby"?: string;
}) {
  const { locale: translationLocale } = useI18n();
  return (
    <RadioGroup
      {...labelProps}
      disabled={disabled}
      value={value}
      onValueChange={onValueChange}
      className="grid grid-cols-1 sm:grid-cols-2"
    >
      {options.map((option) => (
        <RadioPrimitive.Root
          key={option.id ?? option.driverKind}
          aria-label={translateWebSource(translationLocale, option.label)}
          value={option.id ?? option.driverKind}
          className="relative flex cursor-pointer items-center gap-3 rounded-lg bg-card px-3 py-3 text-left text-muted-foreground outline-none ring-1 ring-black/5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-checked:bg-primary/8 data-checked:text-foreground data-checked:ring-2 data-checked:ring-inset data-checked:ring-primary data-checked:hover:bg-primary/8 dark:bg-white/3 dark:ring-white/5 dark:hover:bg-white/5 dark:data-checked:bg-primary/15 dark:data-checked:ring-primary dark:data-checked:hover:bg-primary/15"
        >
          <ProviderInstanceIcon
            driverKind={option.driverKind}
            instanceId={option.id}
            displayName={option.label}
            iconClassName="size-4"
          />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
            {translateWebSource(translationLocale, option.label)}
            <span className="block truncate text-xs font-normal text-muted-foreground">
              {translateWebSource(
                translationLocale,
                option.method ??
                  providerConnectionMethod(
                    { driver: option.driverKind, enabled: true },
                    option.label,
                  ),
              )}
            </span>
          </span>
          <RadioPrimitive.Indicator
            className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
            aria-hidden
          >
            <CheckIcon className="size-3.5 shrink-0" />
          </RadioPrimitive.Indicator>
          {option.badgeLabel ? (
            <Badge variant="warning" size="sm">
              {translateWebSource(translationLocale, option.badgeLabel)}
            </Badge>
          ) : null}
        </RadioPrimitive.Root>
      ))}
    </RadioGroup>
  );
}

interface AddProviderInstanceDialogProps {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated?: (instanceId: ProviderInstanceId, driver: ProviderDriverKind) => void;
  readonly registryFirst?: boolean;
  readonly guided?: boolean;
}

export function AddProviderInstanceDialog({
  open,
  environmentId,
  environmentLabel,
  onOpenChange,
  onCreated,
  registryFirst = false,
  guided = false,
}: AddProviderInstanceDialogProps) {
  const { t, locale: translationLocale } = useI18n();
  const settings = useEnvironmentSettings(environmentId);
  const secretSources = useSecretSources(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);

  const [wizardStep, setWizardStep] = useState(0);
  const [addingChatGptAccount, setAddingChatGptAccount] = useState(false);
  // Drivers the administrator's policy leaves out are not offered at all.
  const managedPolicy = useManagedPolicy(environmentId);
  const featuredDriverOptions = FEATURED_DRIVER_OPTIONS.filter((option) =>
    isManagedDriverAllowed(managedPolicy, option.driverKind),
  );
  const moreDriverOptions = MORE_DRIVER_OPTIONS.filter((option) =>
    isManagedDriverAllowed(managedPolicy, option.driverKind),
  );
  const acpRegistryAllowed = isManagedDriverAllowed(managedPolicy, ACP_REGISTRY_DRIVER_KIND);
  const [driver, setDriver] = useState<ProviderDriverKind>(() =>
    registryFirst && acpRegistryAllowed
      ? ACP_REGISTRY_DRIVER_KIND
      : ((featuredDriverOptions[0] ?? moreDriverOptions[0])?.driverKind ??
        (acpRegistryAllowed ? ACP_REGISTRY_DRIVER_KIND : DEFAULT_DRIVER_KIND)),
  );
  const [gateway, setGateway] = useState<keyof typeof gatewayLabels | null>(null);
  const [localPreset, setLocalPreset] = useState<string | null>(null);
  const [picked, setPicked] = useState(!guided && !registryFirst);
  const [browseRegistry, setBrowseRegistry] = useState(!guided);
  const selectedChoice = picked ? (localPreset ?? gateway ?? driver) : "";
  const [gatewayKey, setGatewayKey] = useState("");
  const identityKey = gateway ?? driver;
  const [identityByDriver, setIdentityByDriver] = useState<Record<string, ProviderIdentityDraft>>(
    {},
  );
  const [selectedAcp, setSelectedAcp] = useState<AcpRegistrySearchAgent | null>(null);
  const [localEnvironment, setLocalEnvironment] = useState<
    ReadonlyArray<ProviderInstanceEnvironmentVariable>
  >([]);
  const [isManualAcpConfiguration, setIsManualAcpConfiguration] = useState(false);
  const [showMoreProviders, setShowMoreProviders] = useState(false);
  const [configByDriver, setConfigByDriver] = useState<Record<string, Record<string, unknown>>>({});
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const savingRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [createdInstanceId, setCreatedInstanceId] = useState<ProviderInstanceId | null>(null);

  // Reserve Codex/Claude default ids because they run before configuration; other unconfigured slots are
  // available.
  const existingIds = new Set([
    "codex",
    "claudeAgent",
    ...Object.keys(settings.providerInstances ?? {}),
  ]);

  const driverOption = providerClients.get(driver) ?? DEFAULT_DRIVER_OPTION;
  const isAcpRegistry = driver === ACP_REGISTRY_DRIVER_KIND;
  const showRegistrySearch =
    acpRegistryAllowed &&
    browseRegistry &&
    !createdInstanceId &&
    !addingChatGptAccount &&
    wizardStep === 0 &&
    !(isAcpRegistry && isManualAcpConfiguration);
  const registry = useAcpRegistrySearch(environmentId, showRegistrySearch);
  const isPreparingRegistryAgent = registry.preparingId !== null;
  const defaultIdentity: ProviderIdentityDraft = {
    label: gateway ? gatewayLabels[gateway] : driverOption.label,
    accentColor: "",
    instanceIdOverride: null,
  };
  const { label, accentColor, instanceIdOverride } =
    identityByDriver[identityKey] ?? defaultIdentity;
  const instanceId =
    instanceIdOverride ??
    deriveAvailableInstanceId(
      (candidateLabel) => {
        if (gateway && candidateLabel === gatewayLabels[gateway]) return gateway;
        if (!candidateLabel.trim() || candidateLabel === driverOption.label) {
          return isAcpRegistry ? `${driver}_custom` : driver;
        }
        return deriveInstanceId(driver, candidateLabel);
      },
      label,
      existingIds,
    );
  const driverSettingsFields = deriveProviderSettingsFields(driverOption);
  const instanceIdError = validateInstanceId(instanceId, existingIds, t);
  const showInstanceIdError = hasAttemptedSubmit && instanceIdError !== null;
  const identityStep = 1;
  const previewLabel = label.trim() || t("providers.add.workspace", { driver: driverOption.label });

  const configDraft = configByDriver[driver] ?? EMPTY_CONFIG_DRAFT;
  const isLocalAcp = isAcpRegistry && isManualAcpConfiguration && configDraft.source === "local";
  const localCommandPath =
    typeof configDraft.commandPath === "string" ? configDraft.commandPath.trim() : "";
  const manualAgentId = typeof configDraft.agentId === "string" ? configDraft.agentId.trim() : "";
  const acpSelectionError = isLocalAcp
    ? localCommandPath.length > 0
      ? null
      : translateWebSource(translationLocale, "Executable is required.")
    : selectedAcp !== null || (isManualAcpConfiguration && manualAgentId.length > 0)
      ? null
      : translateWebSource(translationLocale, "Select an ACP or configure one manually.");
  const wizardStepSummaries = isAcpRegistry
    ? ([
        isLocalAcp
          ? translateWebSource(translationLocale, "Local ACP command")
          : (selectedAcp?.name ?? (manualAgentId || null)),
        previewLabel,
        null,
      ] as const)
    : ([gateway ? gatewayLabels[gateway] : driverOption.label, previewLabel, null] as const);
  const setConfigDraft = (config: Record<string, unknown> | undefined) => {
    setConfigByDriver((existing) => {
      const next = { ...existing };
      if (config === undefined || Object.keys(config).length === 0) {
        delete next[driver];
      } else {
        next[driver] = config;
      }
      return next;
    });
  };
  const selectDriver = (value: string) => {
    setPicked(true);
    if (guided && value !== ACP_REGISTRY_DRIVER_KIND) setBrowseRegistry(false);
    setLocalPreset(null);
    setGateway(null);
    setGatewayKey("");
    setDriver(ProviderDriverKind.make(value));
    setIsManualAcpConfiguration(false);
    setHasAttemptedSubmit(false);
  };
  const setIdentityDraft = (update: Partial<ProviderIdentityDraft>) => {
    setIdentityByDriver((existing) => ({
      ...existing,
      [identityKey]: { ...(existing[identityKey] ?? defaultIdentity), ...update },
    }));
  };

  const applyWizardNavigation = (navigation: WizardNavigation) => {
    if (isSaving || isPreparingRegistryAgent || createdInstanceId) return;
    if (navigation.kind === "blocked") {
      setHasAttemptedSubmit(true);
    }
    if (isAcpRegistry && navigation.kind === "navigate" && navigation.step === 2) {
      void handleSave();
      return;
    }
    setWizardStep(navigation.step);
  };

  const navigateToStep = (requestedStep: number) => {
    applyWizardNavigation(
      isAcpRegistry
        ? resolveAcpRegistryWizardNavigation(wizardStep, requestedStep, {
            instanceIdError,
            selectionError: acpSelectionError,
          })
        : resolveWizardNavigation(wizardStep, requestedStep, ADD_PROVIDER_WIZARD_STEPS.length, {
            instanceIdError,
          }),
    );
  };

  const handleAcpPrepared = (agent: AcpRegistrySearchAgent) => {
    selectDriver(ACP_REGISTRY_DRIVER_KIND);
    const nextLabel = agent.name;
    const registryIconUrl = resolveOfficialAcpRegistryIconUrl(agent.icon);
    const nextInstanceId = deriveAvailableInstanceId(
      (candidateLabel) => deriveInstanceId(ACP_REGISTRY_DRIVER_KIND, candidateLabel),
      nextLabel,
      existingIds,
    );
    setSelectedAcp(agent);
    setIsManualAcpConfiguration(false);
    setIdentityByDriver((existing) =>
      updateProviderIdentityDraft(existing, ACP_REGISTRY_DRIVER_KIND, {
        label: nextLabel,
        instanceIdOverride: nextInstanceId,
      }),
    );
    setConfigByDriver((existing) => ({
      ...existing,
      [ACP_REGISTRY_DRIVER_KIND]: {
        agentId: agent.id,
        distribution: "auto",
        ...(registryIconUrl ? { registryIconUrl } : {}),
      },
    }));
    setHasAttemptedSubmit(false);
    setWizardStep(1);
  };

  const handleManualAcpConfiguration = () => {
    selectDriver(ACP_REGISTRY_DRIVER_KIND);
    setSelectedAcp(null);
    setIsManualAcpConfiguration(true);
    setConfigByDriver((existing) => {
      const next = { ...existing };
      delete next[ACP_REGISTRY_DRIVER_KIND];
      return next;
    });
    setIdentityByDriver((existing) =>
      updateProviderIdentityDraft(existing, ACP_REGISTRY_DRIVER_KIND, {
        label: "",
        instanceIdOverride: null,
      }),
    );
    setHasAttemptedSubmit(false);
  };

  const handleLocalAcpConfiguration = () => {
    selectDriver(ACP_REGISTRY_DRIVER_KIND);
    setSelectedAcp(null);
    setIsManualAcpConfiguration(true);
    setConfigByDriver((existing) => ({
      ...existing,
      [ACP_REGISTRY_DRIVER_KIND]: { source: "local", commandArgs: [] },
    }));
    setIdentityByDriver((existing) =>
      updateProviderIdentityDraft(existing, ACP_REGISTRY_DRIVER_KIND, {
        label: "Local ACP",
        instanceIdOverride: null,
      }),
    );
    setLocalEnvironment([]);
    setHasAttemptedSubmit(false);
  };

  // A policy that owns this driver's launch settings also rules out ChatGPT's own runtime.
  const driverLocks = managedInstanceLocks(managedPolicy, driver, t);

  const claudeDriver = ProviderDriverKind.make("claudeAgent");
  const gatewayLocks = managedInstanceLocks(managedPolicy, claudeDriver, t);
  const allowGateway =
    isManagedDriverAllowed(managedPolicy, claudeDriver) &&
    !gatewayLocks?.wholeEnvironment &&
    !gatewayLocks?.environmentNames.has("ANTHROPIC_AUTH_TOKEN") &&
    !gatewayLocks?.configKeys.has("gateway") &&
    !gatewayLocks?.configKeys.has("customModels");

  const localLocks = managedInstanceLocks(managedPolicy, ACP_REGISTRY_DRIVER_KIND, t);
  const availablePresets = acpRegistryAllowed
    ? localAgentPresets.filter(
        (preset) =>
          ![
            "source",
            "commandPath",
            "commandArgs",
            ...("customModels" in preset ? ["customModels"] : []),
          ].some((key) => localLocks?.configKeys.has(key)),
      )
    : [];
  const extraChoices = [
    ...moreDriverOptions,
    ...availablePresets.map((preset) => ({
      ...preset,
      driverKind: ACP_REGISTRY_DRIVER_KIND,
      method:
        preset.id === "zcode"
          ? "ZCode CLI · community ACP bridge"
          : [preset.commandPath, ...preset.commandArgs].join(" "),
    })),
    ...(allowGateway
      ? (["deepseek", "doubao"] as const).map((id) => ({
          id,
          label: gatewayLabels[id],
          driverKind: claudeDriver,
          method: "API key via Claude Code",
        }))
      : []),
  ];

  async function createInstance(
    brandedId: ProviderInstanceId,
    nextInstance: ProviderInstanceConfig,
  ) {
    if (savingRef.current || !readEnvironmentScope(environmentId, AuthProvidersManageScope))
      return false;
    savingRef.current = true;
    setIsSaving(true);
    const result = await persistProviderInstance({
      operation: "create",
      instanceId: brandedId,
      instance: nextInstance,
    });
    if (result._tag === "Success") return true;
    const error = squashAtomCommandFailure(result);
    const { t } = readWebI18n();
    savingRef.current = false;
    setIsSaving(false);
    toastManager.add({
      type: "error",
      title: t("providers.add.toast.failed"),
      description: error instanceof Error ? error.message : t("providers.add.toast.updateFailed"),
    });
    return false;
  }

  function configureLocalPreset(preset: (typeof localAgentPresets)[number]) {
    handleLocalAcpConfiguration();
    setLocalPreset(preset.id);
    setConfigByDriver((existing) => ({
      ...existing,
      [ACP_REGISTRY_DRIVER_KIND]: {
        source: "local",
        commandPath: preset.commandPath,
        commandArgs: [...preset.commandArgs],
        ...("customModels" in preset ? { customModels: preset.customModels } : {}),
      },
    }));
    setIdentityByDriver((existing) =>
      updateProviderIdentityDraft(existing, ACP_REGISTRY_DRIVER_KIND, {
        label: preset.label,
        instanceIdOverride: deriveAvailableInstanceId(() => preset.id, "", existingIds),
      }),
    );
  }

  const handleSave = async () => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    if (isSaving || createdInstanceId) return;
    setHasAttemptedSubmit(true);
    if (instanceIdError !== null || (isAcpRegistry && acpSelectionError !== null)) return;

    if (gateway && (!gatewayKey.trim() || !allowGateway)) return;
    const config = gateway
      ? {
          gateway,
          customModels: gateway === "doubao" ? DOUBAO_AGENT_MODELS : DEEPSEEK_AGENT_MODELS,
        }
      : driver === "codex"
        ? { ...configByDriver[driver], setupMode: "existing" }
        : (configByDriver[driver] ?? {});
    const hasConfig = Object.keys(config).length > 0;
    const normalizedAccentColor = normalizeProviderAccentColor(accentColor);

    const nextInstance: ProviderInstanceConfig = {
      driver,
      enabled: true,
      ...(label.trim().length > 0 ? { displayName: label.trim() } : {}),
      ...(normalizedAccentColor ? { accentColor: normalizedAccentColor } : {}),
      ...(hasConfig ? { config } : {}),
      ...(gateway
        ? {
            environment: [
              { name: "ANTHROPIC_AUTH_TOKEN", sensitive: true, value: gatewayKey.trim() },
            ],
          }
        : {}),
      ...(isLocalAcp && localEnvironment.length > 0 ? { environment: localEnvironment } : {}),
    };
    const brandedId = ProviderInstanceId.make(instanceId);
    if (!(await createInstance(brandedId, nextInstance))) return;
    setGatewayKey("");
    onCreated?.(brandedId, driver);
    if (isAcpRegistry) {
      setCreatedInstanceId(brandedId);
      setIsSaving(false);
      setWizardStep(2);
      return;
    }
    const { locale: currentLocale, t: currentT } = readWebI18n();
    toastManager.add({
      type: "success",
      title: translateWebSource(currentLocale, "Provider instance added"),
      description: currentT("providers.add.toast.addedDescription", {
        provider: driverOption.label,
        id: instanceId,
      }),
    });
    onOpenChange(false);
  };

  if (addingChatGptAccount) {
    return (
      <AddManagedCodexAccountDialog
        environmentId={environmentId}
        onClose={() => onOpenChange(false)}
        onAccountCreated={(instanceId) => onCreated?.(instanceId, ProviderDriverKind.make("codex"))}
      />
    );
  }

  const providerChoices = (
    <>
      {wizardStep === 0 && (!registryFirst || showMoreProviders) && (
        <div className="grid gap-2">
          <div id="add-instance-driver-label" className="text-sm font-medium text-foreground">
            {translateWebSource(translationLocale, "Configure a provider")}
          </div>
          <ProviderOptionGrid
            options={featuredDriverOptions}
            value={selectedChoice}
            disabled={isPreparingRegistryAgent}
            onValueChange={selectDriver}
            aria-labelledby="add-instance-driver-label"
          />
          {picked && <MultipleAccountsNote environmentId={environmentId} driver={driver} />}
        </div>
      )}

      {wizardStep === 0 &&
      (extraChoices.length > 0 || (registryFirst && featuredDriverOptions.length > 0)) ? (
        <Collapsible open={showMoreProviders} onOpenChange={setShowMoreProviders}>
          <div className="flex pt-2">
            <CollapsibleTrigger render={<Button variant="ghost-muted" size="xs" />}>
              {showMoreProviders
                ? translateWebSource(translationLocale, "Show less")
                : translateWebSource(translationLocale, "Show more")}
              <ChevronDownIcon
                aria-hidden
                className={cn("transition-transform", showMoreProviders && "rotate-180")}
              />
            </CollapsibleTrigger>
          </div>
          {/* WizardPanel already animates its height, so the fold opens without its own. */}
          <CollapsiblePanel animate={false}>
            <div className="space-y-4 pt-4">
              <ProviderOptionGrid
                options={extraChoices}
                value={selectedChoice}
                disabled={isPreparingRegistryAgent}
                onValueChange={(id) => {
                  const preset = availablePresets.find((candidate) => candidate.id === id);
                  if (preset) configureLocalPreset(preset);
                  else if (id === "doubao" || id === "deepseek") {
                    selectDriver("claudeAgent");
                    setGateway(id);
                  } else selectDriver(id);
                }}
                aria-label={translateWebSource(translationLocale, "More providers")}
              />
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </>
  );

  const identityFields = (
    <SettingsGroup variant="plain">
      <SettingsRow
        title={
          <label htmlFor="add-provider-label">
            {translateWebSource(translationLocale, "Label")}
          </label>
        }
        description={
          <span id="add-provider-label-description">
            {translateWebSource(translationLocale, "Shown in the provider list.")}
          </span>
        }
        control={
          <Input
            id="add-provider-label"
            aria-describedby="add-provider-label-description"
            size="sm"
            className="w-full @min-[32rem]/settings-row:w-56"
            placeholder={t("providers.add.labelPlaceholder")}
            value={label}
            onChange={(event) => setIdentityDraft({ label: event.target.value })}
          />
        }
      />
      <SettingsRow
        title={
          <label htmlFor="add-provider-instance-id">
            {translateWebSource(translationLocale, "Instance ID")}
          </label>
        }
        description={
          <span id="add-provider-instance-id-description">
            {translateWebSource(translationLocale, "Letters, digits, '-', or '_'.")}
          </span>
        }
        status={
          showInstanceIdError ? (
            <span id="add-provider-instance-id-error" role="alert" className="text-destructive">
              {instanceIdError}
            </span>
          ) : undefined
        }
        control={
          <Input
            id="add-provider-instance-id"
            aria-describedby={
              showInstanceIdError
                ? "add-provider-instance-id-description add-provider-instance-id-error"
                : "add-provider-instance-id-description"
            }
            size="sm"
            className="w-full @min-[32rem]/settings-row:w-56"
            placeholder={`${driver}_work`}
            value={instanceId}
            onChange={(event) => {
              setIdentityDraft({ instanceIdOverride: event.target.value });
            }}
            aria-invalid={showInstanceIdError}
          />
        }
      />
      <SettingsRow
        title={translateWebSource(translationLocale, "Accent color")}
        description={translateWebSource(translationLocale, "Optional marker shown in the picker.")}
        control={
          <ProviderAccentColorPicker
            displayName={label || driverOption.label}
            value={accentColor || undefined}
            onCommit={(value) => setIdentityDraft({ accentColor: value })}
            layout="inline"
          />
        }
      />
    </SettingsGroup>
  );
  const runtimeFields = (
    <SettingsGroup variant="plain">
      <ProviderSettingsForm
        definition={driverOption}
        value={configDraft}
        idPrefix={`add-provider-${driver}`}
        variant="settings"
        onChange={setConfigDraft}
        managed={driverLocks && { keys: driverLocks.configKeys, reason: driverLocks.reason }}
        environmentId={environmentId}
      />
    </SettingsGroup>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <WizardPopup size="wide" fixedActions>
        <WizardHeader
          title={
            guided && picked && wizardStep > 0
              ? translationLocale === "zh-CN"
                ? `接入 ${previewLabel}`
                : `Connect ${previewLabel}`
              : t("providers.add.title")
          }
          description={t("providers.add.accountDescription", { environment: environmentLabel })}
        >
          {guided || (registryFirst && !picked) ? null : isAcpRegistry ? (
            <AddProviderInstanceWizardSteps
              currentStep={wizardStep}
              summaries={wizardStepSummaries}
              instanceIdError={instanceIdError}
              steps={ACP_REGISTRY_WIZARD_STEPS}
              disabled={isSaving || isPreparingRegistryAgent || createdInstanceId !== null}
              identityStep={1}
              prerequisite={{ step: 0, error: acpSelectionError }}
              onNavigation={applyWizardNavigation}
            />
          ) : (
            <AddProviderInstanceWizardSteps
              currentStep={wizardStep}
              summaries={wizardStepSummaries}
              instanceIdError={instanceIdError}
              disabled={isSaving || isPreparingRegistryAgent}
              onNavigation={applyWizardNavigation}
            />
          )}
        </WizardHeader>

        {createdInstanceId ? (
          <ProviderWizardAuthenticationStep
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={createdInstanceId}
            onFinish={() => onOpenChange(false)}
          />
        ) : (
          <>
            <WizardPanel className={cn(isAcpRegistry && wizardStep === identityStep && "min-h-72")}>
              {!registryFirst && providerChoices}
              {wizardStep === 0 &&
                acpRegistryAllowed &&
                (!guided || showMoreProviders || registryFirst) && (
                  <div className={cn("space-y-3", !registryFirst && "mt-3 border-t pt-4")}>
                    {guided ? (
                      <Button
                        size="sm"
                        variant="ghost-muted"
                        aria-expanded={browseRegistry}
                        onClick={() => {
                          if (!browseRegistry) setPicked(false);
                          setBrowseRegistry(!browseRegistry);
                        }}
                      >
                        {translateWebSource(translationLocale, "Download an ACP adapter")}
                      </Button>
                    ) : (
                      <h3 className="text-sm font-medium">
                        {translateWebSource(translationLocale, "Download an ACP adapter")}
                      </h3>
                    )}
                    {isAcpRegistry && isManualAcpConfiguration ? (
                      <div className="grid gap-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h3 className="text-sm font-medium text-foreground">
                              {isLocalAcp
                                ? translateWebSource(translationLocale, "Local ACP command")
                                : translateWebSource(translationLocale, "Enter manually")}
                            </h3>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {isLocalAcp
                                ? t("providers.add.localAcpDescription", {
                                    environment: environmentLabel,
                                  })
                                : translateWebSource(
                                    translationLocale,
                                    "Enter an official registry ID and any local executable or auth override.",
                                  )}
                            </p>
                          </div>
                          <Button
                            onClick={() => {
                              setIsManualAcpConfiguration(false);
                              setBrowseRegistry(true);
                              setHasAttemptedSubmit(false);
                            }}
                            size="xs"
                            variant="ghost"
                          >
                            {translateWebSource(translationLocale, "Search registry")}
                          </Button>
                        </div>
                        <SettingsGroup variant="plain">
                          <ProviderSettingsForm
                            definition={driverOption}
                            value={configDraft}
                            idPrefix="add-provider-acpRegistry-manual"
                            variant="settings"
                            onChange={setConfigDraft}
                            environmentId={environmentId}
                          />
                          {isLocalAcp ? (
                            <ProviderEnvironmentSection
                              environment={localEnvironment}
                              onChange={setLocalEnvironment}
                              secretSources={secretSources}
                              environmentId={environmentId}
                            />
                          ) : null}
                        </SettingsGroup>
                        {isAcpRegistry && hasAttemptedSubmit && acpSelectionError ? (
                          <p className="text-2xs text-destructive">{acpSelectionError}</p>
                        ) : null}
                      </div>
                    ) : (
                      <>
                        {browseRegistry && (
                          <AcpRegistrySearchStep
                            environmentId={environmentId}
                            registry={registry}
                            providerInstances={settings.providerInstances}
                            onPrepared={handleAcpPrepared}
                            onManualConfiguration={handleManualAcpConfiguration}
                            onLocalConfiguration={handleLocalAcpConfiguration}
                          />
                        )}
                        {isAcpRegistry && hasAttemptedSubmit && acpSelectionError ? (
                          <p className="mt-2 text-2xs text-destructive">{acpSelectionError}</p>
                        ) : null}
                      </>
                    )}
                  </div>
                )}

              {registryFirst && providerChoices}

              {isAcpRegistry && wizardStep === 1 && selectedAcp ? (
                <div className="mb-4 flex items-start justify-between gap-3 border-b border-border/70 pb-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {selectedAcp.name}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      v{selectedAcp.version} · {selectedAcp.distribution}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2 text-2xs">
                    {selectedAcp.website ? (
                      <a
                        aria-label={t("providers.add.openDocumentation", {
                          name: selectedAcp.name,
                          id: selectedAcp.id,
                        })}
                        className="text-muted-foreground hover:text-foreground"
                        href={selectedAcp.website}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {translateWebSource(translationLocale, "Docs")}
                      </a>
                    ) : null}
                    {selectedAcp.repository ? (
                      <a
                        aria-label={t("providers.add.openSource", {
                          name: selectedAcp.name,
                          id: selectedAcp.id,
                        })}
                        className="text-muted-foreground hover:text-foreground"
                        href={selectedAcp.repository}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {translateWebSource(translationLocale, "Source")}
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {wizardStep === identityStep && identityFields}
              {guided && !isAcpRegistry && wizardStep === 2 && (
                <SettingsDisclosure
                  className="rounded-lg border px-3 py-2"
                  label={translationLocale === "zh-CN" ? "可选配置" : "Optional configuration"}
                >
                  <div className="mt-2">
                    {identityFields}
                    {!gateway && driverSettingsFields.length > 0 && runtimeFields}
                  </div>
                </SettingsDisclosure>
              )}

              {gateway ? (
                wizardStep === 2 && (
                  <div className="grid gap-2">
                    <label htmlFor="gateway-agent-key">
                      {gateway === "doubao" ? "Ark Coding Plan API Key" : "DeepSeek API Key"}
                    </label>
                    <Input
                      id="gateway-agent-key"
                      type="password"
                      autoComplete="off"
                      value={gatewayKey}
                      onChange={(event) => setGatewayKey(event.target.value)}
                    />
                  </div>
                )
              ) : !guided &&
                !isAcpRegistry &&
                driverSettingsFields.length > 0 &&
                wizardStep === 2 ? (
                runtimeFields
              ) : !isAcpRegistry && wizardStep === 2 && !guided ? (
                <div className="grid gap-2">
                  <p className="text-sm text-muted-foreground">
                    {translateWebSource(
                      translationLocale,
                      "This driver has no required configuration. You can add the instance now.",
                    )}
                  </p>
                </div>
              ) : null}
            </WizardPanel>

            <WizardFooter>
              <Button
                variant={wizardStep === 0 ? "ghost-muted" : "outline"}
                size="sm"
                disabled={isSaving || isPreparingRegistryAgent}
                onClick={() => {
                  if (wizardStep === 0) {
                    onOpenChange(false);
                    return;
                  }
                  setWizardStep((step) =>
                    guided && !isAcpRegistry && step === 2 ? 0 : Math.max(0, step - 1),
                  );
                }}
              >
                {wizardStep === 0
                  ? translateWebSource(translationLocale, "Cancel")
                  : translateWebSource(translationLocale, "Back")}
              </Button>
              {wizardStep === 0 && !picked ? null : wizardStep === 0 && driver === "codex" ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigateToStep(guided ? 2 : 1)}
                  >
                    {translateWebSource(translationLocale, "Configure manually")}
                  </Button>
                  {driverLocks?.configKeys.has("setupMode") ? null : (
                    <ChatGptConnectionButton
                      size="sm"
                      onClick={() => setAddingChatGptAccount(true)}
                    />
                  )}
                </>
              ) : wizardStep < (isAcpRegistry ? 1 : 2) ? (
                <Button
                  size="sm"
                  disabled={isPreparingRegistryAgent}
                  onClick={() =>
                    navigateToStep(
                      guided && !isAcpRegistry && wizardStep === 0 ? 2 : wizardStep + 1,
                    )
                  }
                >
                  {translateWebSource(translationLocale, "Next")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={
                    isSaving || !canManageProviders || (gateway !== null && !gatewayKey.trim())
                  }
                  onClick={() => void handleSave()}
                >
                  {isSaving
                    ? translateWebSource(translationLocale, "Adding...")
                    : isAcpRegistry
                      ? translateWebSource(translationLocale, "Continue to sign-in")
                      : translateWebSource(translationLocale, "Add instance")}
                </Button>
              )}
            </WizardFooter>
          </>
        )}
      </WizardPopup>
    </Dialog>
  );
}
