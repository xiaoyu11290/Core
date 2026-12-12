import { DefaultRuntimeModeSetting } from "./ProjectDefaultsSettings";
import { Link } from "@tanstack/react-router";
import { BoxesIcon, NotebookPenIcon, PencilIcon, RefreshCwIcon, StarIcon } from "lucide-react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useGT } from "gt-react";
import {
  coreGuidanceMatches,
  coreModelGuidance,
  coreModelVisible,
  coreReasoningDescriptor,
  coreReasoningSelection,
  coreWorkerReasoning,
} from "@t3tools/shared/coreModelGuidance";
import {
  CORE_CONFIRMATION_SECONDS,
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
  isManagedDriverAllowed,
  disallowedProviderMessage,
  projectExcludedModels,
  type EnvironmentId,
  type ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type ProjectCoordinator,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { configuredProviderIcon } from "../../providerInstances";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { duplicateAccountMarkers } from "../chat/ProviderModelPicker.logic";
import { projectModelName, isHarnessConfig } from "../../deepSeekHarness";
import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { useUpdateEnvironmentModelPreferences } from "../../hooks/useSettings";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Checkbox } from "../ui/checkbox";
import { Switch } from "../ui/switch";
import { buildProviderInstanceOverridePatch } from "./ProviderSettingsPanel.logic";
import { EnvironmentProviderSettings } from "./ProviderSettingsPanel";
import { useEnvironmentProviders } from "../../state/environments";
import { Input } from "../ui/input";
import { serverEnvironment } from "../../state/server";
import { useManagedPolicy } from "../../state/managedPolicy";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { useSettingsScope } from "./SettingsScopeContext";
import { CoreWorkProfileSelect } from "../CoreWorkProfileSelect";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  useSettingsSearchTarget,
  useSettingsSearchTargetId,
} from "./settingsLayout";
import type { ScopedSettingsTarget } from "./scopedSettings";

function Choice({
  label,
  value,
  items,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  items: ReadonlyArray<{ value: string; label: string }>;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger className="w-auto" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function RefreshModelList({
  environmentId,
  instanceId,
}: {
  environmentId: EnvironmentId;
  instanceId?: ProviderInstanceId;
}) {
  const { t } = useI18n();
  const canRefresh = useAtomValue(serverEnvironment.refreshProviders.permissionAtom(environmentId));
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: true,
  });
  const [pending, setPending] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={!canRefresh || !canManage || pending}
      aria-busy={pending}
      onClick={async () => {
        setPending(true);
        await refreshProviders({
          environmentId,
          input: { refreshModels: true, ...(instanceId ? { instanceId } : {}) },
        })
          .then((result) => {
            if (result._tag === "Success")
              toastManager.add({ type: "success", title: t("models.refreshed") });
          })
          .finally(() => setPending(false));
      }}
    >
      <RefreshCwIcon aria-hidden className={pending ? "motion-safe:animate-spin" : undefined} />
      {t(pending ? "models.refreshing" : "models.refresh")}
    </Button>
  );
}

function CollaborationSettings({
  modelsOnly = false,
  target,
  title,
  initialProvider,
}: {
  target: ScopedSettingsTarget;
  title: string;
  initialProvider?: string | undefined;
  modelsOnly?: boolean;
}) {
  const gt = useGT();
  const policies = [
    { value: "mixed", label: gt("Choose by task") },
    { value: "inherit", label: gt("Prefer the main chat model") },
  ] as const;
  const durations = CORE_CONFIRMATION_SECONDS.map((seconds) => ({
    value: String(seconds),
    label: gt("{seconds} seconds", { seconds }),
  }));

  const { settings, projectId, environmentId } = target;
  const project = projectId === null ? undefined : settings.projectCoordinators[projectId];
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const editingProjectNotes = projectId !== null;
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<ProviderInstanceId | null>(null);
  const [guidanceOpen, setGuidanceOpen] = useState(true);
  const targetId = useSettingsSearchTargetId();
  const guidanceRef = useSettingsSearchTarget<HTMLElement>("core-default-model-notes");
  const revealGuidance = modelsOnly && targetId === "core-default-model-notes";
  const [lastReveal, setLastReveal] = useState(false);
  if (lastReveal !== revealGuidance) {
    setLastReveal(revealGuidance);
    if (revealGuidance) setGuidanceOpen(true);
  }
  const showNotes = !modelsOnly || guidanceOpen;
  const capabilities = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities,
  );
  const manageModels = useUpdateEnvironmentModelPreferences(environmentId);
  const manageAgents = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const managedPolicy = useManagedPolicy(environmentId);
  const { locale } = useI18n();
  const [search, setSearch] = useState("");
  const [enabledOnly, setEnabledOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const disabled = !writable || saving;
  const detailOptions = [
    { value: "simple", label: locale === "zh-CN" ? "简单" : "Simple" },
    { value: "normal", label: locale === "zh-CN" ? "正常" : "Normal" },
    { value: "detailed", label: locale === "zh-CN" ? "仔细" : "Detailed" },
  ] as const;
  const defaultDetail = settings.coreDispatchDetail ?? "normal";
  const detail = project?.dispatchDetail ?? defaultDetail;
  const defaultPolicy = settings.coreDefaultWorkerPolicy ?? "mixed";
  const defaultSeconds = settings.coreConfirmationSeconds ?? 10;
  async function save(patch: ServerSettingsPatch) {
    setSaving(true);
    setError(false);
    const saved = await update({ environmentId, input: { patch } }).then(
      (result) => result._tag !== "Failure",
      () => false,
    );
    if (!saved) setError(true);
    setSaving(false);
    return saved;
  }
  function forProject(patch: ProjectCoordinator) {
    return projectId !== null && save({ projectCoordinators: { [projectId]: patch } });
  }
  const zh = locale === "zh-CN";
  const needle = search.trim().toLowerCase();
  function routingNote(instanceId: ProviderInstanceId, model: string) {
    const shared = settings.coreModelUsageNotes?.[instanceId]?.[model]?.trim() ?? "";
    const own = project?.modelUsageNotes?.[instanceId]?.[model]?.trim() ?? "";
    return { shared, own, effective: own || shared };
  }
  const accounts = providers
    .filter(
      (provider) =>
        provider.installed || Object.hasOwn(settings.providerInstances, provider.instanceId),
    )
    .map((provider) => ({
      provider,
      instanceId: provider.instanceId,
      displayName: provider.displayName ?? provider.instanceId,
    }));
  // Filtering a note or model must not remove the identity hint from a surviving row.
  const accountMarkers = duplicateAccountMarkers(accounts);
  const matches = accounts
    .flatMap(({ provider, displayName }) => {
      const marker = accountMarkers.get(provider.instanceId);
      const name = marker ? `${displayName} ${marker}` : displayName;
      const nativeHarness = isHarnessConfig(
        settings.providerInstances[provider.instanceId]?.config,
      );
      const displayModel = (model: (typeof provider.models)[number]) =>
        projectModelName(model.slug, model.name);
      const hidden = settings.providerModelPreferences?.[provider.instanceId]?.hiddenModels ?? [];
      const excluded = projectExcludedModels(settings, projectId, provider.instanceId);
      const allowed = isManagedDriverAllowed(managedPolicy, provider.driver);
      const enabled =
        allowed && resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId);
      const checked = (model: (typeof provider.models)[number]) =>
        coreModelVisible(model, hidden) && !excluded.includes(model.slug);
      const models = provider.models.filter((model) => {
        if (showNotes && enabledOnly && (!enabled || !checked(model))) return false;
        if (editingProjectNotes && !coreModelVisible(model, hidden)) return false;
        if ([name, displayModel(model), model.slug].join(" ").toLowerCase().includes(needle))
          return true;
        if (!showNotes) return false;
        const note = routingNote(provider.instanceId, model.slug);
        if (coreGuidanceMatches(note.effective, needle)) return true;
        if (note.own) return false;
        const guidance = coreModelGuidance(
          provider.driver,
          model,
          nativeHarness,
          settings.coreWorkProfile,
        );
        return (
          !!guidance &&
          (coreGuidanceMatches(guidance, needle) ||
            (!zh &&
              coreGuidanceMatches(
                coreModelGuidance(
                  provider.driver,
                  model,
                  nativeHarness,
                  settings.coreWorkProfile,
                  gt,
                ) ?? "",
                needle,
              )))
        );
      });
      return models.length || ((!showNotes || !enabledOnly) && name.toLowerCase().includes(needle))
        ? [
            {
              provider,
              name,
              displayName,
              marker,
              nativeHarness,
              displayModel,
              models,
              checked,
              enabled,
              excluded,
              allowed,
            },
          ]
        : [];
    })
    .sort(
      (a, b) =>
        Number(b.provider.instanceId === initialProvider) -
        Number(a.provider.instanceId === initialProvider),
    );
  function updateAgent(
    instanceId: ProviderInstanceId,
    value: boolean | undefined | readonly string[],
  ) {
    if (projectId)
      void save({
        projectSettingsOverrides: buildProviderInstanceOverridePatch(
          settings,
          [projectId],
          instanceId,
          value,
        ),
      });
  }
  function chooseDefault(instanceId: ProviderInstanceId, model: string) {
    const selected = settings.defaultModelSelection;
    const next =
      selected?.instanceId === instanceId && selected.model === model
        ? null
        : { instanceId, model };
    if (projectId)
      void save({
        projectSettingsOverrides: {
          [projectId]: {
            ...settings.projectSettingsOverrides[projectId],
            defaultModelSelection: next,
          },
        },
      });
    else void save({ defaultModelSelection: next });
  }
  if (catalog)
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost-muted" onClick={() => setCatalog(null)}>
            {zh ? "返回模型列表" : "Back to models"}
          </Button>
          <RefreshModelList
            key={environmentId + catalog}
            environmentId={environmentId}
            instanceId={catalog}
          />
        </div>
        <EnvironmentProviderSettings
          key={catalog}
          environmentId={environmentId}
          environmentLabel={target.label}
          targetInstanceId={catalog}
          modelCatalog
          readOnly={!manageAgents}
        />
      </>
    );
  const defaultPolicyLabel = policies.find((item) => item.value === defaultPolicy)!.label;
  return (
    <>
      {!modelsOnly && (
        <SettingsSection id="core-main-chat" title={zh ? "主对话" : "Main chat"}>
          <SettingsRow
            id="core-dispatch-detail"
            title={zh ? "任务拆分" : "Task breakdown"}
            description={
              detail === "simple"
                ? zh
                  ? "优先一人完成，每轮最多分给两位负责人。"
                  : "Keep work with one owner when possible. Use at most two per round."
                : detail === "detailed"
                  ? zh
                    ? "复杂交付按阶段拆细，明确依赖、产物和验收方式。"
                    : "Break complex work into stages with clear dependencies, outputs and checks."
                  : zh
                    ? "按独立交付分工，通常一至三人，每轮最多四人。"
                    : "Split by deliverable. Usually one to three owners, at most four per round."
            }
            control={
              <fieldset
                aria-label={zh ? "任务拆分" : "Task breakdown"}
                disabled={disabled}
                className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1 disabled:opacity-60"
              >
                {(projectId === null
                  ? detailOptions
                  : [
                      {
                        value: "default" as const,
                        label:
                          (zh ? "跟随环境 · " : "Environment · ") +
                          detailOptions.find((o) => o.value === defaultDetail)!.label,
                      },
                      ...detailOptions,
                    ]
                ).map((option) => (
                  <label
                    key={option.value}
                    className="relative cursor-pointer rounded-md px-3 py-1 text-sm text-muted-foreground has-checked:bg-background has-checked:text-foreground has-checked:shadow-xs has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-default"
                  >
                    <input
                      type="radio"
                      className="absolute inset-0 size-full cursor-[inherit] opacity-0"
                      name={`dispatch-detail-${environmentId}-${projectId ?? "environment"}`}
                      checked={
                        option.value ===
                        (projectId === null
                          ? defaultDetail
                          : (project?.dispatchDetail ?? "default"))
                      }
                      onChange={() => {
                        if (projectId !== null)
                          void forProject({
                            dispatchDetail: option.value === "default" ? null : option.value,
                          });
                        else if (option.value !== "default")
                          void save({ coreDispatchDetail: option.value });
                      }}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>
            }
          />
          <SettingsRow
            id="core-worker-policy"
            title={gt("Worker model selection")}
            description={gt(
              "The main chat assigns work based on the task, model strengths and remaining quota.",
            )}
            control={
              <Choice
                label={gt("Worker model selection")}
                disabled={disabled}
                items={
                  projectId === null
                    ? policies
                    : [
                        {
                          value: "default",
                          label: gt("Default ({value})", { value: defaultPolicyLabel }),
                        },
                        ...policies,
                      ]
                }
                value={projectId === null ? defaultPolicy : (project?.workerPolicy ?? "default")}
                onChange={(value) => {
                  const policy = policies.find((item) => item.value === value)?.value;
                  if (projectId !== null) void forProject({ workerPolicy: policy ?? null });
                  else if (policy) void save({ coreDefaultWorkerPolicy: policy });
                }}
              />
            }
          />
          <SettingsRow
            id="core-confirmation"
            title={gt("Model confirmation time")}
            description={gt(
              "Before the timer ends, you can change the model, cancel or start immediately.",
            )}
            control={
              <Choice
                label={gt("Model confirmation time")}
                disabled={disabled}
                items={
                  projectId === null
                    ? durations
                    : [
                        {
                          value: "default",
                          label: gt("Default ({value})", {
                            value: gt("{seconds} seconds", { seconds: defaultSeconds }),
                          }),
                        },
                        ...durations,
                      ]
                }
                value={
                  projectId === null
                    ? String(defaultSeconds)
                    : String(project?.confirmationSeconds ?? "default")
                }
                onChange={(value) => {
                  const seconds = CORE_CONFIRMATION_SECONDS.find((item) => String(item) === value);
                  if (projectId !== null) void forProject({ confirmationSeconds: seconds ?? null });
                  else if (seconds) void save({ coreConfirmationSeconds: seconds });
                }}
              />
            }
          />
        </SettingsSection>
      )}
      {(modelsOnly || editingProjectNotes) && (
        <SettingsSection
          id={modelsOnly ? "core-enabled-models" : "core-model-notes"}
          title={title}
          icon={modelsOnly ? <BoxesIcon /> : <NotebookPenIcon />}
          headerAction={
            modelsOnly && <RefreshModelList key={environmentId} environmentId={environmentId} />
          }
        >
          <div className="space-y-3 px-4 py-3">
            {modelsOnly && (
              <section id="core-default-model-notes" ref={guidanceRef} tabIndex={-1}>
                <Button
                  size="sm"
                  variant="ghost-muted"
                  aria-expanded={guidanceOpen}
                  aria-controls="default-assignment-options"
                  onClick={() => {
                    setGuidanceOpen(!guidanceOpen);
                    setEditing(null);
                  }}
                >
                  <NotebookPenIcon aria-hidden />
                  {zh ? "分工偏好" : "Assignment preferences"}
                </Button>
                {guidanceOpen && (
                  <div id="default-assignment-options" className="mt-2 max-w-sm">
                    <CoreWorkProfileSelect
                      value={settings.coreWorkProfile ?? "general"}
                      disabled={disabled}
                      onChange={(coreWorkProfile) => void save({ coreWorkProfile })}
                    />
                  </div>
                )}
              </section>
            )}
            <p className="text-sm text-muted-foreground">
              {editingProjectNotes
                ? zh
                  ? "勾选项目可用的模型，星标设为默认。模型的项目分工优先于通用分工。"
                  : "Choose models for this project and star a default. Project notes override shared notes."
                : guidanceOpen
                  ? zh
                    ? "按专长搜索，例如「前端」或「表格」。点铅笔自定义分工和推理强度，项目设置优先。"
                    : "Find a specialty such as frontend or spreadsheets. Edit a note or effort with the pencil. Project preferences take priority."
                  : zh
                    ? "勾选要在对话中使用的模型。"
                    : "Choose which models appear in chat."}
            </p>
            <Input
              aria-label={
                modelsOnly
                  ? gt("Find models")
                  : zh
                    ? "搜索模型或分工备注"
                    : "Find models or routing notes"
              }
              placeholder={
                modelsOnly
                  ? gt("Find a model or provider")
                  : zh
                    ? "搜索模型、接入或备注中的专长"
                    : "Find a model, provider, or specialty in a note"
              }
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {showNotes && accounts.some(({ provider }) => provider.models.length > 0) && (
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  size="xs"
                  variant={enabledOnly ? "secondary" : "ghost-muted"}
                  aria-pressed={enabledOnly}
                  onClick={() => setEnabledOnly(!enabledOnly)}
                >
                  {zh ? "仅已启用" : "Enabled only"}
                </Button>
                <span className="mx-1 h-3 border-l" />
                {(zh
                  ? ["前端", "后端", "表格", "论文", "PPT", "3D", "调试"]
                  : ["Frontend", "Backend", "Spreadsheets", "Research", "Slides", "3D", "Debug"]
                ).map((s) => {
                  const selected = needle === s.toLowerCase();
                  return (
                    <Button
                      key={s}
                      size="xs"
                      variant={selected ? "secondary" : "ghost-muted"}
                      aria-pressed={selected}
                      onClick={() => setSearch(selected ? "" : s)}
                    >
                      {s}
                    </Button>
                  );
                })}
              </div>
            )}
            {!matches.length && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm text-muted-foreground"
              >
                {search.trim() || (showNotes && enabledOnly)
                  ? locale === "zh-CN"
                    ? "没有匹配的模型。"
                    : "No matching models."
                  : locale === "zh-CN"
                    ? "此环境还没有可用的 Agent。"
                    : "No agents are available in this environment."}
                {!search.trim() && !(showNotes && enabledOnly) && (
                  <Button
                    variant="outline"
                    size="sm"
                    render={
                      <Link
                        to="/settings/providers"
                        search={(previous) => ({
                          machine: environmentId,
                          project: previous.project,
                          checkout: previous.checkout,
                        })}
                      />
                    }
                  >
                    {locale === "zh-CN" ? "查看 Agent 接入" : "View agent connections"}
                  </Button>
                )}
              </div>
            )}
            {matches.map((match) => {
              const {
                provider,
                name,
                displayName,
                marker,
                nativeHarness,
                displayModel,
                models,
                checked: isChecked,
                enabled,
                excluded,
                allowed,
              } = match;
              const id = provider.instanceId;
              const ownOverride = projectId
                ? settings.projectSettingsOverrides[projectId]?.providerInstances?.[id]
                : undefined;
              const agentSwitch = zh ? `在此项目启用 ${name}` : `Enable ${name} in this project`;
              const renderNote = (model: (typeof models)[number]) => {
                const key = JSON.stringify([projectId, provider.instanceId, model.slug]);
                const hintId = `note-hint-${encodeURIComponent(key)}`;
                const guidance = coreModelGuidance(
                  provider.driver,
                  model,
                  nativeHarness,
                  settings.coreWorkProfile,
                  zh ? undefined : gt,
                );
                const descriptor = coreReasoningDescriptor(model);
                const sharedEffort = coreReasoningSelection(
                  model,
                  settings.coreModelReasoning?.[provider.instanceId]?.[model.slug],
                );
                const ownEffort = coreReasoningSelection(
                  model,
                  project?.modelReasoning?.[provider.instanceId]?.[model.slug],
                );
                const effort = editingProjectNotes ? ownEffort : sharedEffort;
                const inherited =
                  (editingProjectNotes && sharedEffort) ||
                  coreWorkerReasoning(model, settings.coreWorkProfile);
                const levels =
                  descriptor?.type === "select"
                    ? descriptor.options.map((option) => ({
                        value: option.id,
                        label: gt(option.label),
                      }))
                    : [];
                const defaultLabel = editingProjectNotes
                  ? gt("Use shared setting")
                  : gt("Automatic");
                const inheritedLabel = levels.find(
                  (level) => level.value === inherited?.value,
                )?.label;
                const { shared, own } = routingNote(provider.instanceId, model.slug);
                const saved = editingProjectNotes ? own : shared;
                const value = noteDrafts[key] ?? saved;
                async function saveNote(text: string) {
                  const notes = {
                    [provider.instanceId]: { [model.slug]: text.trim() || null },
                  };
                  const success = editingProjectNotes
                    ? await forProject({ modelUsageNotes: notes })
                    : await save({ coreModelUsageNotes: notes });
                  if (success)
                    setNoteDrafts((old) => {
                      const next = { ...old };
                      delete next[key];
                      return next;
                    });
                }
                return (
                  <div key={key} className="grid gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <label htmlFor={key} className="min-w-0 text-sm">
                        {displayModel(model)}{" "}
                        {editingProjectNotes && (
                          <small className="text-muted-foreground">
                            {own ? gt("Project override") : gt("Use shared setting")}
                          </small>
                        )}{" "}
                        <small className="text-muted-foreground">
                          {!nativeHarness && model.name !== model.slug && model.slug}
                        </small>
                      </label>
                      {levels.length > 0 && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">
                            {gt("Suggested effort")}
                          </span>
                          <Choice
                            label={gt("{model} suggested effort", {
                              model: displayModel(model),
                            })}
                            value={effort?.value ?? ""}
                            disabled={disabled}
                            items={[
                              {
                                value: "",
                                label: inheritedLabel
                                  ? `${defaultLabel} (${inheritedLabel})`
                                  : defaultLabel,
                              },
                              ...levels,
                            ]}
                            onChange={(value) => {
                              const patch = {
                                [provider.instanceId]: { [model.slug]: value || null },
                              };
                              if (editingProjectNotes) void forProject({ modelReasoning: patch });
                              else void save({ coreModelReasoning: patch });
                            }}
                          />
                        </div>
                      )}
                    </div>
                    <div className="grid gap-2">
                      {editingProjectNotes && !own && shared && (
                        <p className="text-xs text-muted-foreground">
                          {zh ? "默认备注 · " : "Default note · "}
                          {shared}
                        </p>
                      )}
                      {editingProjectNotes && own ? (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {zh
                            ? "此项目按这条备注分工。清空后恢复通用备注和内置建议。"
                            : "This project uses your note for assignments. Clear it to restore shared notes and built-in guidance."}
                        </p>
                      ) : (
                        guidance && (
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {zh ? "内置能力参考 · " : "Built-in guidance · "}
                            {guidance}
                          </p>
                        )
                      )}
                      <p
                        id={hintId}
                        className="space-y-1 text-xs leading-relaxed text-muted-foreground"
                      >
                        <span className="block">
                          {zh
                            ? "有权限的项目主对话和任务经理可参考这条备注派单。它不会自动附给执行者。不要填密码或 API 密钥。"
                            : "Authorized project leads and task managers can use this note to assign work. It isn’t automatically sent to workers. Don’t include passwords or API keys."}
                        </span>
                        <span className="block">
                          {zh
                            ? "例如：核对图表数值，返回差异清单；版式另派。具体输入写在任务里。"
                            : "Example: audit chart values and list discrepancies; leave layout to another agent. Put this run’s inputs in the task."}
                        </span>
                      </p>
                      <Textarea
                        rows={2}
                        id={key}
                        aria-describedby={hintId}
                        value={value}
                        maxLength={240}
                        disabled={disabled}
                        placeholder={
                          editingProjectNotes && shared
                            ? zh
                              ? "留空时沿用默认备注"
                              : "Leave empty to inherit the default note"
                            : zh
                              ? "例如：核验图表数据时选它，交付差异清单；不做版式设计。"
                              : "Example: audit chart values and return a discrepancy list; not for layout."
                        }
                        onChange={(event) =>
                          setNoteDrafts({ ...noteDrafts, [key]: event.target.value })
                        }
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={disabled || value.trim() === saved}
                          onClick={() => void saveNote(value)}
                        >
                          {gt("Save")}
                        </Button>
                        {editingProjectNotes && own && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={disabled}
                            onClick={() => void saveNote("")}
                          >
                            {gt("Restore shared setting")}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              };
              return (
                <section
                  key={id}
                  data-collaboration-agent={id}
                  aria-label={name}
                  className="overflow-hidden rounded-xl border border-border/70"
                >
                  <div className="flex min-h-11 items-center gap-2.5 bg-muted/30 px-3 sm:px-4">
                    <ProviderInstanceIcon
                      driverKind={provider.driver}
                      instanceId={id}
                      displayName={displayName}
                      acpRegistryIconUrl={
                        configuredProviderIcon(settings.providerInstances[id]) ?? provider.iconUrl
                      }
                      iconClassName="size-4"
                    />
                    <h3
                      aria-label={name}
                      className="flex min-w-0 flex-1 items-baseline gap-1.5 text-sm font-medium"
                    >
                      <span className="truncate">{displayName}</span>
                      {marker && (
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">
                          {marker}
                        </span>
                      )}
                    </h3>
                    {projectId ? (
                      <>
                        {ownOverride?.enabled !== undefined && (
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            disabled={disabled}
                            onClick={() => updateAgent(id, undefined)}
                          >
                            {zh ? "恢复继承" : "Use device setting"}
                          </Button>
                        )}
                        <Switch
                          aria-label={agentSwitch}
                          disabled={
                            disabled || !allowed || !capabilities?.projectProviderInstanceOverrides
                          }
                          checked={enabled}
                          onCheckedChange={(value) => updateAgent(id, value)}
                        />
                      </>
                    ) : modelsOnly ? (
                      <Button size="xs" variant="ghost-muted" onClick={() => setCatalog(id)}>
                        {zh ? "自定义与排序" : "Customize and sort"}
                      </Button>
                    ) : null}
                  </div>
                  {!allowed && (
                    <p className="px-4 py-2 text-xs text-muted-foreground">
                      {disallowedProviderMessage(managedPolicy?.organization, name)}
                    </p>
                  )}
                  {models.length === 0 && (
                    <p className="px-4 py-3 text-xs text-muted-foreground">
                      {zh ? "这个 Agent 暂未报告模型。" : "This agent has not reported any models."}
                    </p>
                  )}
                  <ul className="divide-y divide-border/55">
                    {models.map((model) => {
                      const key = JSON.stringify([projectId, id, model.slug]);
                      const label = displayModel(model);
                      const note = showNotes ? routingNote(id, model.slug) : undefined;
                      const preset =
                        showNotes && !note?.effective
                          ? coreModelGuidance(
                              provider.driver,
                              model,
                              nativeHarness,
                              settings.coreWorkProfile,
                              zh ? undefined : gt,
                            )
                          : undefined;
                      const descriptor = showNotes && coreReasoningDescriptor(model);
                      const choice =
                        descriptor &&
                        coreWorkerReasoning(
                          model,
                          settings.coreWorkProfile,
                          project?.modelReasoning?.[id]?.[model.slug],
                          settings.coreModelReasoning?.[id]?.[model.slug],
                        );
                      const level =
                        descriptor && descriptor.type === "select" && choice
                          ? descriptor.options.find((option) => option.id === choice.value)
                          : undefined;
                      const checked = isChecked(model);
                      const isDefault =
                        settings.defaultModelSelection?.instanceId === id &&
                        settings.defaultModelSelection.model === model.slug;
                      const preferredLabel = zh
                        ? `将 ${label} 设为默认模型`
                        : `Use ${label} by default`;
                      return (
                        <li key={model.slug} data-model-slug={model.slug}>
                          <div className="flex min-h-10 items-center gap-3 px-3 sm:px-4">
                            <Checkbox
                              aria-label={zh ? `启用模型 ${label}` : `Enable model ${label}`}
                              checked={checked}
                              disabled={
                                disabled ||
                                !enabled ||
                                (projectId ? !capabilities?.projectModelExclusions : model.isCustom)
                              }
                              onCheckedChange={(on) => {
                                if (projectId)
                                  updateAgent(
                                    id,
                                    on
                                      ? excluded.filter((slug) => slug !== model.slug)
                                      : [...excluded, model.slug],
                                  );
                                else
                                  void manageModels({
                                    setModelsHidden: [
                                      { provider: id, model: model.slug, hidden: !on },
                                    ],
                                  });
                              }}
                            />
                            <div className="min-w-0 flex-1 py-2">
                              <div className="flex items-baseline gap-2">
                                <span className="truncate text-sm">{label}</span>
                                {level && (
                                  <span className="shrink-0 text-xs text-muted-foreground">
                                    {zh ? "推理" : "Effort"} · {gt(level.label)}
                                  </span>
                                )}
                              </div>
                              {preset && editing !== key && (
                                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                                  {preset}
                                </p>
                              )}
                              {note?.effective && (
                                <p className="truncate text-xs text-muted-foreground">
                                  <span>
                                    {editingProjectNotes
                                      ? note.own
                                        ? gt("Project override")
                                        : zh
                                          ? "继承默认备注"
                                          : "Inherited default"
                                      : zh
                                        ? "环境默认备注"
                                        : "Environment default"}
                                  </span>
                                  {" · "}
                                  <span>{note.effective}</span>
                                </p>
                              )}
                            </div>
                            {showNotes && (
                              <Button
                                size="icon-xs"
                                variant="ghost-muted"
                                aria-label={
                                  editingProjectNotes
                                    ? zh
                                      ? `${label} 的项目备注`
                                      : `Project note for ${label}`
                                    : zh
                                      ? `${label} 的默认备注`
                                      : `Default note for ${label}`
                                }
                                aria-expanded={editing === key}
                                onClick={() => setEditing(editing === key ? null : key)}
                              >
                                <PencilIcon aria-hidden />
                              </Button>
                            )}
                            {editingProjectNotes && (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <button
                                      type="button"
                                      aria-label={preferredLabel}
                                      aria-pressed={isDefault}
                                      disabled={disabled || !enabled || !checked}
                                      onClick={() => chooseDefault(id, model.slug)}
                                      className="inline-grid size-7 shrink-0 place-content-center rounded text-muted-foreground hover:bg-muted focus-visible:outline-ring disabled:opacity-30"
                                    />
                                  }
                                >
                                  <StarIcon
                                    aria-hidden
                                    className={
                                      isDefault ? "size-3.5 fill-primary text-primary" : "size-3.5"
                                    }
                                  />
                                </TooltipTrigger>
                                <TooltipPopup side="top">
                                  {isDefault
                                    ? zh
                                      ? "恢复自动选择"
                                      : "Use automatic selection"
                                    : preferredLabel}
                                </TooltipPopup>
                              </Tooltip>
                            )}
                          </div>
                          {showNotes && editing === key && (
                            <div className="border-t border-border/50 bg-muted/15 px-4 py-3">
                              {renderNote(model)}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </SettingsSection>
      )}
      {!writable && (
        <p className="text-sm text-muted-foreground">
          {gt("This connection has read-only access to coordination settings.")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {gt("Could not save settings. Check your connection and permissions, then try again.")}
        </p>
      )}
    </>
  );
}

export function CoreSettings({
  initialProvider,
  modelsOnly = false,
}: {
  initialProvider?: string | undefined;
  modelsOnly?: boolean;
}) {
  const gt = useGT();
  const { locale } = useI18n();
  const { targets, scope, environment } = useSettingsScope();
  const selectedTarget = targets[0];
  const target =
    modelsOnly && selectedTarget?.projectId
      ? environment?.serverConfig
        ? { ...selectedTarget, projectId: null, settings: environment.serverConfig.settings }
        : undefined
      : selectedTarget;
  const selected = scope.kind === "checkout" || scope.kind === "project" ? scope.group : null;
  return (
    <SettingsPageContainer>
      {!modelsOnly && scope.kind === "project" && scope.members.length > 1 ? (
        <SettingsScopeNotice inline target="checkout">
          {gt("Choose a project directory.")}
        </SettingsScopeNotice>
      ) : target ? (
        <>
          <CollaborationSettings
            key={JSON.stringify([
              target.environmentId,
              target.projectId,
              initialProvider,
              modelsOnly,
            ])}
            modelsOnly={modelsOnly}
            initialProvider={initialProvider}
            title={
              selected && !modelsOnly
                ? locale === "zh-CN"
                  ? `${selected.displayName}的 Agent 与模型`
                  : `Agents and models for ${selected.displayName}`
                : locale === "zh-CN"
                  ? "可用模型"
                  : "Available models"
            }
            target={target}
          />
          {!modelsOnly && (
            <SettingsSection
              title={locale === "zh-CN" ? "执行权限" : "Execution permissions"}
              localizeTitle={false}
            >
              <DefaultRuntimeModeSetting />
            </SettingsSection>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {gt("Connect to the project environment to edit coordination settings.")}
        </p>
      )}
    </SettingsPageContainer>
  );
}
