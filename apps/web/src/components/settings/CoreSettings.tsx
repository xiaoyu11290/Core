import { DefaultRuntimeModeSetting } from "./ProjectDefaultsSettings";
import { Link } from "@tanstack/react-router";
import { PencilIcon, RefreshCwIcon, StarIcon } from "lucide-react";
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
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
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
  const [displayNotes, setDisplayNotes] = useState(true);
  const showNotes = editingProjectNotes || displayNotes;
  const capabilities = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities,
  );
  const manageModels = useUpdateEnvironmentModelPreferences(environmentId);
  const manageAgents = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const managedPolicy = useManagedPolicy(environmentId);
  const { locale } = useI18n();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "enabled" | "customized">("all");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const disabled = !writable || saving;
  const zh = locale === "zh-CN";
  const detailOptions = [
    {
      value: "simple",
      label: zh ? "简单" : "Simple",
      hint: zh
        ? "尽量交给一个子对话。只有工作相互独立时才开第二个。"
        : "Keep work in one discussion. Add a second only for independent work.",
    },
    {
      value: "normal",
      label: zh ? "正常" : "Normal",
      hint: zh
        ? "按交付物分工。通常用一至三个子对话，每轮最多四个。"
        : "Split by deliverable. Use one to three discussions, at most four per round.",
    },
    {
      value: "detailed",
      label: zh ? "仔细" : "Detailed",
      hint: zh
        ? "复杂任务按阶段验收，逐项说明产物、依赖和检查方法。"
        : "Plan complex work in stages with outputs, dependencies and checks for each.",
    },
  ] as const;
  const defaultDetail = settings.coreDispatchDetail ?? "normal";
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
  const matches = (modelsOnly ? accounts : [])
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
      const id = provider.instanceId;
      const override = projectId ? settings.projectSettingsOverrides[projectId] : undefined;
      const preferred = projectId
        ? override?.defaultModelSelection
        : settings.defaultModelSelection;
      const models = provider.models.filter((model) => {
        if (filter === "enabled" && (!enabled || !checked(model))) return false;
        if (filter === "customized") {
          const presetChanged = projectId
            ? project?.modelUsageNotes?.[id]?.[model.slug] ||
              project?.modelReasoning?.[id]?.[model.slug] ||
              excluded.includes(model.slug) ||
              override?.providerInstances?.[id]?.enabled !== undefined
            : settings.coreModelUsageNotes?.[id]?.[model.slug] ||
              settings.coreModelReasoning?.[id]?.[model.slug] ||
              hidden.includes(model.slug) ||
              model.isCustom;
          if (!presetChanged && !(preferred?.instanceId === id && preferred.model === model.slug))
            return false;
        }
        if (editingProjectNotes && !coreModelVisible(model, hidden)) return false;
        if ([name, displayModel(model), model.slug].join(" ").toLowerCase().includes(needle))
          return true;
        if (!showNotes) return false;
        const note = routingNote(provider.instanceId, model.slug);
        if (coreGuidanceMatches(note.effective, needle)) return true;
        if (note.effective) return false;
        const guidance = coreModelGuidance(provider.driver, model, nativeHarness);
        return (
          !!guidance &&
          (coreGuidanceMatches(guidance, needle) ||
            (!zh &&
              coreGuidanceMatches(
                coreModelGuidance(provider.driver, model, nativeHarness, gt) ?? "",
                needle,
              )))
        );
      });
      return models.length || (filter === "all" && name.toLowerCase().includes(needle))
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
  if (catalog && !editingProjectNotes)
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
        <SettingsSection id="core-main-chat" title={zh ? "任务分配" : "Task assignment"}>
          <SettingsRow id="core-dispatch-detail" title={zh ? "任务拆分" : "Task breakdown"}>
            <fieldset
              aria-label={zh ? "任务拆分" : "Task breakdown"}
              disabled={disabled}
              className={
                projectId
                  ? "mt-3 grid gap-2 disabled:opacity-60 @md/settings-row:grid-cols-2 @2xl/settings-row:grid-cols-4"
                  : "mt-3 grid gap-2 disabled:opacity-60 @lg/settings-row:grid-cols-3"
              }
            >
              {(projectId === null
                ? detailOptions
                : [
                    {
                      value: "default" as const,
                      label:
                        (zh ? "跟随环境 · " : "Environment · ") +
                        detailOptions.find((o) => o.value === defaultDetail)!.label,
                      hint: zh
                        ? "环境默认值变化时，这个项目也会跟着调整。"
                        : "Follow changes to this environment’s default.",
                    },
                    ...detailOptions,
                  ]
              ).map((option) => (
                <label
                  key={option.value}
                  className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/80 px-3 py-3 hover:bg-muted/50 has-checked:border-ring/60 has-checked:bg-muted/45 has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-default"
                >
                  <input
                    type="radio"
                    className="mt-1 size-3.5 shrink-0 cursor-[inherit] accent-primary"
                    name={`dispatch-detail-${environmentId}-${projectId ?? "environment"}`}
                    aria-label={option.label}
                    aria-description={option.hint}
                    checked={
                      option.value ===
                      (projectId === null ? defaultDetail : (project?.dispatchDetail ?? "default"))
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
                  <span className="min-w-0 text-sm">
                    <span className="block font-medium">{option.label}</span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                      {option.hint}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          </SettingsRow>
          <SettingsRow
            id="core-worker-policy"
            title={gt("Worker model selection")}
            description={
              (project?.workerPolicy ?? defaultPolicy) === "inherit"
                ? zh
                  ? "优先沿用主对话的模型。"
                  : "Prefer the model used by the main chat."
                : zh
                  ? "主对话会结合任务、模型备注和剩余额度选择负责人。"
                  : gt(
                      "The main chat assigns work based on the task, model strengths and remaining quota.",
                    )
            }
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
            description={
              zh
                ? "倒计时结束后自动开始。等待期间可以换模型、取消或立即开始。"
                : gt(
                    "Before the timer ends, you can change the model, cancel or start immediately.",
                  )
            }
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
      {modelsOnly && !editingProjectNotes && (
        <SettingsSection
          id="core-default-model-notes"
          title={zh ? "通用协作" : "General collaboration"}
          localizeTitle={false}
        >
          <SettingsRow
            title={zh ? "显示分工备注" : "Show model notes"}
            description={
              zh
                ? "每个模型有自己的推荐分工。项目备注优先，其次是我的备注。隐藏备注不影响派工。"
                : "Each model has a suggested role. Project notes override your shared notes. Hiding notes here does not affect assignments."
            }
            control={
              <Switch
                aria-label={zh ? "显示分工备注" : "Show model notes"}
                checked={displayNotes}
                onCheckedChange={(value) => {
                  setDisplayNotes(value);
                  setEditing(null);
                }}
              />
            }
          />
        </SettingsSection>
      )}
      {modelsOnly && (
        <SettingsSection
          id={editingProjectNotes ? "core-model-notes" : "core-enabled-models"}
          title={title}
          localizeTitle={false}
          headerAction={
            !editingProjectNotes && (
              <RefreshModelList key={environmentId} environmentId={environmentId} />
            )
          }
        >
          <div className="space-y-3 pt-3">
            {editingProjectNotes && (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {zh
                  ? "勾选项目可用的模型，点星标设为默认。这里的备注和推理强度只影响当前项目。"
                  : "Select allowed models and star a default. Notes and reasoning effort here apply only to this project."}
              </p>
            )}
            <Input
              aria-label={
                !editingProjectNotes
                  ? gt("Find models")
                  : zh
                    ? "搜索模型或分工备注"
                    : "Find models or routing notes"
              }
              placeholder={
                !showNotes
                  ? gt("Find a model or provider")
                  : zh
                    ? "搜索模型、接入或备注中的专长"
                    : "Find a model, provider, or specialty in a note"
              }
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {accounts.some(({ provider }) => provider.models.length > 0) && (
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ["enabled", zh ? "仅已启用" : "Enabled only"],
                    ["customized", zh ? "已调整" : "Customized"],
                  ] as const
                ).map(([id, label]) => (
                  <Button
                    key={id}
                    size="xs"
                    variant={filter === id ? "secondary" : "ghost-muted"}
                    aria-pressed={filter === id}
                    onClick={() => setFilter(filter === id ? "all" : id)}
                  >
                    {label}
                  </Button>
                ))}
                {showNotes && <span className="mx-1 h-3 border-l" />}
                {showNotes &&
                  (zh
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
                {search.trim() || filter !== "all"
                  ? locale === "zh-CN"
                    ? "没有匹配的模型。"
                    : "No matching models."
                  : locale === "zh-CN"
                    ? "此环境还没有可用的 Agent。"
                    : "No agents are available in this environment."}
                {!search.trim() && filter === "all" && (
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
                    {locale === "zh-CN" ? "查看 Agent 与账号" : "View agent connections"}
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
                  (editingProjectNotes && sharedEffort) || coreWorkerReasoning(model);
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
                            ? "此项目只使用这条备注。清空后沿用环境备注，未设置时使用内置分工。"
                            : "This project uses your note. Clear it to use the shared note or, if empty, the built-in role."}
                        </p>
                      ) : (
                        !(editingProjectNotes && shared) &&
                        guidance && (
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {zh ? "内置分工 · " : "Built-in guidance · "}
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
                            ? "主对话和任务经理用它选人，执行者不会自动收到。请勿填写密码或密钥。"
                            : "Authorized project leads and task managers can use this note to assign work. It isn’t automatically sent to workers. Don’t include passwords or API keys."}
                        </span>
                        <span className="block">
                          {zh
                            ? "写明希望它负责的工作。具体要求留在任务里。"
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
                              ? "例如，核对图表中的数值并列出差异"
                              : "For example, audit chart values and list discrepancies."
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
                        {saved && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={disabled}
                            onClick={() => void saveNote("")}
                          >
                            {editingProjectNotes
                              ? gt("Restore shared setting")
                              : guidance
                                ? zh
                                  ? "恢复内置分工"
                                  : "Restore built-in role"
                                : zh
                                  ? "清除备注"
                                  : "Clear note"}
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
                  className="border-b border-border/60"
                >
                  <div className="flex min-h-11 items-center gap-2.5 rounded-lg bg-muted/50 px-3">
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
                      {!enabled && allowed && (
                        <span className="shrink-0 text-xs font-normal text-muted-foreground">
                          {zh ? "未启用" : "Disabled"}
                        </span>
                      )}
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
                              zh ? undefined : gt,
                            )
                          : undefined;
                      const descriptor = showNotes && coreReasoningDescriptor(model);
                      const choice =
                        descriptor &&
                        coreWorkerReasoning(
                          model,
                          project?.modelReasoning?.[id]?.[model.slug],
                          settings.coreModelReasoning?.[id]?.[model.slug],
                        );
                      const level =
                        descriptor && descriptor.type === "select" && choice
                          ? descriptor.options.find((option) => option.id === choice.value)
                          : undefined;
                      const checked = enabled && isChecked(model);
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
                                <p className="mt-0.5 text-xs leading-relaxed wrap-anywhere text-muted-foreground">
                                  <span>
                                    {editingProjectNotes
                                      ? note.own
                                        ? gt("Project override")
                                        : zh
                                          ? "继承默认备注"
                                          : "Inherited default"
                                      : zh
                                        ? "我的备注"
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
                                      disabled={disabled || !checked}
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
  const { targets, scope } = useSettingsScope();
  const target = targets[0];
  const selected = scope.kind === "checkout" || scope.kind === "project" ? scope.group : null;
  return (
    <SettingsPageContainer
      searchTargetFallbacks={{
        "core-enabled-models": target?.projectId ? "core-model-notes" : undefined,
      }}
    >
      {scope.kind === "project" && scope.members.length > 1 ? (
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
              selected && modelsOnly
                ? locale === "zh-CN"
                  ? `${selected.displayName}的 Agent 与模型`
                  : `Agents and models for ${selected.displayName}`
                : locale === "zh-CN"
                  ? "模型列表"
                  : "Model list"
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
