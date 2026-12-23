import { DefaultRuntimeModeSetting } from "./ProjectDefaultsSettings";
import { Link } from "@tanstack/react-router";
import { configuredProviderAccounts } from "./ProviderSettingsPanel.logic";
import { ArrowLeftIcon, ChevronUpIcon, PencilIcon, RefreshCwIcon, StarIcon } from "lucide-react";
import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import { useGT } from "gt-react";
import {
  coreAssignmentTopics,
  coreNoteSpecialties,
  coreGuidanceMatches,
  coreGuidancePhrases,
  coreModelVisible,
  coreReasoningDescriptor,
  coreReasoningSelection,
  coreWorkerReasoning,
} from "@t3tools/shared/coreModelGuidance";
import {
  CORE_CONFIRMATION_SECONDS,
  coreConfirmationDelay,
  projectConfirmationOverride,
  projectConfirmationPatch,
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
import { projectModelName } from "../../deepSeekHarness";
import { useState } from "react";
import { ModelAssignmentPreview, type PreviewNote } from "./ModelAssignmentPreview";
import { providerConstraints } from "@t3tools/shared/coreWorkerNotes";
import { ModelNoteDrafts, ModelNoteInput } from "./ModelNoteInput";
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
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SettingsSearchTarget,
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
  instanceId?: ProviderInstanceId | undefined;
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

type CoordinationEditor = {
  target: ScopedSettingsTarget;
  disabled: boolean;
  save: (patch: ServerSettingsPatch) => Promise<boolean>;
  forProject: (patch: ProjectCoordinator) => Promise<boolean>;
};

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
  const { environmentId, projectId } = target;
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const disabled = !writable || saving;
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
  async function forProject(patch: ProjectCoordinator) {
    return projectId !== null && save({ projectCoordinators: { [projectId]: patch } });
  }
  const editor = { target, disabled, save, forProject };
  return (
    <>
      {modelsOnly ? (
        <ModelNoteDrafts>
          <ModelDirectory {...editor} title={title} initialProvider={initialProvider} />
        </ModelNoteDrafts>
      ) : (
        <TaskAssignment {...editor} />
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

function TaskAssignment({ target, disabled, save, forProject }: CoordinationEditor) {
  const gt = useGT();
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const { settings, projectId, environmentId } = target;
  const project = projectId === null ? undefined : settings.projectCoordinators[projectId];
  const policies = [
    { value: "mixed", label: gt("Choose by task") },
    { value: "inherit", label: gt("Prefer the main chat model") },
  ] as const;
  const supportsImmediate = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.coreImmediateDispatch,
  );
  const delayLabel = (seconds: number) =>
    seconds === 0 ? (zh ? "立即开始" : "Start immediately") : gt("{seconds} seconds", { seconds });
  const durations = (
    supportsImmediate ? [0, ...CORE_CONFIRMATION_SECONDS] : CORE_CONFIRMATION_SECONDS
  ).map((seconds) => ({
    value: String(seconds),
    label: delayLabel(seconds),
  }));

  const detailOptions = [
    {
      value: "simple",
      label: zh ? "单人优先" : "Solo first",
      hint: zh
        ? "尽量由一个子对话完成并自查，每轮最多两个。"
        : "One worker usually completes and checks the work. Use at most two per round.",
    },
    {
      value: "normal",
      label: zh ? "按需并行" : "As needed",
      hint: zh
        ? "小任务交给一个子对话。互不依赖的工作可以并行，每轮最多四个。"
        : "One worker for small tasks. Run independent work in parallel with up to four workers per round.",
    },
    {
      value: "detailed",
      label: zh ? "分阶段" : "Staged",
      hint: zh
        ? "复杂任务分阶段验收。有风险时再安排独立复核。"
        : "Check complex work in stages. Add independent review when the risk warrants it.",
    },
  ] as const;
  const defaultDetail = settings.coreDispatchDetail ?? "normal";
  const defaultPolicy = settings.coreDefaultWorkerPolicy ?? "mixed";
  const defaultSeconds = coreConfirmationDelay(settings);
  const defaultPolicyLabel = policies.find((item) => item.value === defaultPolicy)!.label;
  const inherited = detailOptions.find(({ value }) => value === defaultDetail)!;
  const detail = projectId === null ? defaultDetail : (project?.dispatchDetail ?? "default");
  const options =
    projectId === null
      ? detailOptions
      : [
          {
            value: "default" as const,
            label: zh ? "跟随环境" : "Default",
            hint:
              (zh ? "当前为「" + inherited.label + "」。" : inherited.label + ". ") +
              inherited.hint,
          },
          ...detailOptions,
        ];
  const current = options.findIndex((option) => option.value === detail);
  const detailTitle = zh ? "任务拆分" : "Task breakdown";
  return (
    <SettingsSection id="core-main-chat" title={zh ? "任务分配" : "Task assignment"}>
      <SettingsRow
        id="core-dispatch-detail"
        title={detailTitle}
        description={options[current]?.hint}
        control={
          <fieldset
            aria-label={detailTitle}
            disabled={disabled}
            className="min-w-0 rounded-lg bg-muted p-0.5 disabled:opacity-60 w-full @min-[32rem]/settings-row:w-auto"
          >
            <div className="relative grid auto-cols-fr grid-flow-col">
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 start-0 rounded-md bg-background shadow-sm ring-1 ring-border/40 motion-safe:in-data-[panel-animations=true]:transition-transform motion-safe:in-data-[panel-animations=true]:duration-180"
                style={{
                  width: 100 / options.length + "%",
                  transform: "translateX(" + current * 100 + "%)",
                }}
              />
              {options.map((option) => (
                <Tooltip key={option.value}>
                  <TooltipTrigger
                    render={
                      <label className="relative flex min-h-7 min-w-0 cursor-pointer items-center justify-center rounded-md px-2 text-center text-xs font-medium text-muted-foreground has-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-default @min-[32rem]/settings-row:min-w-14" />
                    }
                  >
                    <input
                      className="absolute inset-0 size-full cursor-[inherit] opacity-0"
                      type="radio"
                      name={"dispatch-detail-" + environmentId + "-" + (projectId ?? "environment")}
                      aria-label={
                        option.value === "default"
                          ? (zh ? "跟随环境 · " : "Environment · ") + inherited.label
                          : option.label
                      }
                      aria-description={option.hint}
                      checked={option.value === detail}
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
                  </TooltipTrigger>
                  <TooltipPopup side="top">{option.hint}</TooltipPopup>
                </Tooltip>
              ))}
            </div>
          </fieldset>
        }
      />
      <SettingsRow
        id="core-worker-policy"
        title={gt("Worker model selection")}
        description={
          (project?.workerPolicy ?? defaultPolicy) === "inherit"
            ? zh
              ? "优先沿用主对话的模型。"
              : "Prefer the model used by the main chat."
            : zh
              ? "按工作难度、模型备注和剩余额度选择合适的模型。"
              : "Consider task difficulty, model notes, and remaining quota."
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
          coreConfirmationDelay(settings, project) === 0
            ? zh
              ? "直接用推荐模型开始，操作权限保持不变。"
              : "Start with the recommended model. Action permissions stay the same."
            : zh
              ? "倒计时内可以换模型、取消或立即开始。到时自动开始。"
              : gt("Before the timer ends, you can change the model, cancel or start immediately.")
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
                        value: delayLabel(defaultSeconds),
                      }),
                    },
                    ...durations,
                  ]
            }
            value={
              projectId === null
                ? String(defaultSeconds)
                : String(projectConfirmationOverride(project) ?? "default")
            }
            onChange={(value) => {
              if (projectId !== null)
                return void forProject(projectConfirmationPatch(value, project));
              if (value === "0") return void save({ coreImmediateDispatch: true });
              const seconds = CORE_CONFIRMATION_SECONDS.find((item) => String(item) === value);
              if (seconds)
                void save({
                  coreConfirmationSeconds: seconds,
                  ...(settings.coreImmediateDispatch ? { coreImmediateDispatch: false } : {}),
                });
            }}
          />
        }
      />
    </SettingsSection>
  );
}

function ModelDirectory({
  target,
  title,
  initialProvider,
  disabled,
  save,
  forProject,
}: CoordinationEditor & { title: string; initialProvider?: string | undefined }) {
  const gt = useGT();
  const { settings, projectId, environmentId } = target;
  const project = projectId === null ? undefined : settings.projectCoordinators[projectId];
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const editingProjectNotes = projectId !== null;
  const [editing, setEditing] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<ProviderInstanceId | null>(null);
  const [displayNotes, setDisplayNotes] = useState(true);
  const showNotes = editingProjectNotes || displayNotes;
  const [preview, setPreview] = useState(false);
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
  const zh = locale === "zh-CN";
  const effortLabel = (label: string) =>
    label === "Max" ? label : translateWebSource(locale, gt(label));
  const needle = search.trim().toLowerCase();
  const terms = needle.split(/\s+/);
  const phrases = coreGuidancePhrases(terms);
  const noteId = (instanceId: string, model: string) =>
    JSON.stringify([projectId, instanceId, model]);
  function routingNote(instanceId: ProviderInstanceId, model: string) {
    const shared = settings.coreModelUsageNotes?.[instanceId]?.[model]?.trim() ?? "";
    const own = project?.modelUsageNotes?.[instanceId]?.[model]?.trim() ?? "";
    return { shared, own, effective: own || shared };
  }
  const accounts = configuredProviderAccounts(settings, providers);
  const selectedAccount = accounts.find((account) => account.instanceId === initialProvider);
  const visibleAccounts = selectedAccount ? [selectedAccount] : accounts;
  const previewNotes: PreviewNote[] = [];
  const specialties = new Set<string>();
  const matches = visibleAccounts.flatMap(({ provider, displayName, marker, name }) => {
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
    const preferred = projectId ? override?.defaultModelSelection : settings.defaultModelSelection;
    if (preview && showNotes && enabled && !providerConstraints(provider, true).length) {
      for (const model of provider.models) {
        if (!checked(model)) continue;
        const { effective, shared } = routingNote(id, model.slug);
        previewNotes.push({
          id: noteId(id, model.slug),
          instanceId: id,
          model: model.slug,
          label: displayModel(model) + " · " + name,
          note: effective,
          fallback: editingProjectNotes ? shared : "",
        });
      }
    }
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
      const note = showNotes ? routingNote(id, model.slug).effective : "";
      if (note) {
        for (const group of coreAssignmentTopics(coreNoteSpecialties(note))) {
          for (const term of group) specialties.add(term);
        }
      }
      if (!needle) return true;
      const identity = [name, id, provider.driver, displayModel(model), model.slug]
        .join(" ")
        .toLowerCase();
      const matchesTerm = (word: string) =>
        identity.includes(word) || (!!note && coreGuidanceMatches(note, word));
      return (
        matchesTerm(needle) ||
        (terms.length > 1 && terms.every(matchesTerm)) ||
        (phrases.length > 1 && phrases.length < terms.length && phrases.every(matchesTerm))
      );
    });
    return models.length || (filter === "all" && name.toLowerCase().includes(needle))
      ? [
          {
            provider,
            name,
            displayName,
            marker,
            displayModel,
            models,
            checked,
            enabled,
            excluded,
            allowed,
          },
        ]
      : [];
  });
  const specialtyFilters = (
    zh
      ? ["前端", "后端", "表格", "论文", "PPT", "3D", "调试"]
      : ["Frontend", "Backend", "Spreadsheets", "Research", "Slides", "3D", "Debug"]
  ).filter((term) => specialties.has(term.toLowerCase()));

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
  return (
    <SettingsSection
      id={editingProjectNotes ? "core-model-notes" : "core-enabled-models"}
      title={title}
      localizeTitle={false}
      headerAction={
        !editingProjectNotes && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <SettingsSearchTarget id="core-default-model-notes">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                {zh ? "显示分工备注" : "Show model notes"}
                <Switch
                  aria-label={zh ? "显示分工备注" : "Show model notes"}
                  checked={displayNotes}
                  onCheckedChange={(value) => {
                    setDisplayNotes(value);
                    setPreview(false);
                    setEditing(null);
                  }}
                />
              </label>
            </SettingsSearchTarget>
            <RefreshModelList
              key={environmentId}
              environmentId={environmentId}
              instanceId={selectedAccount?.instanceId}
            />
          </div>
        )
      }
    >
      <div className="space-y-3 px-3 py-3 sm:px-4">
        {initialProvider && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant="ghost-muted"
              render={
                <Link
                  to="/settings/models"
                  search={(previous) => ({
                    machine: environmentId,
                    project: previous.project,
                    checkout: previous.checkout,
                  })}
                />
              }
            >
              <ArrowLeftIcon />
              {zh ? "全部模型" : "All models"}
            </Button>
            {!selectedAccount && (
              <span className="text-sm text-muted-foreground" role="status">
                {zh ? "该账号不可用，已显示全部模型" : "Account unavailable. Showing all models."}
              </span>
            )}
          </div>
        )}
        {editingProjectNotes ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            {zh
              ? "勾选项目可用的模型，点星标设为默认。这里的备注和推理强度只影响当前项目。"
              : "Select allowed models and star a default. Notes and reasoning effort here apply only to this project."}
          </p>
        ) : (
          <p className="text-sm leading-relaxed text-muted-foreground">
            {zh
              ? "可为模型写下擅长的工作。项目备注优先，留空不预设分工。"
              : "Add an optional note about the work you prefer for each model. Project notes take priority."}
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
        {visibleAccounts.some(({ provider }) => provider.models.length > 0) && (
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
            {showNotes && (
              <Button
                size="xs"
                variant={preview ? "secondary" : "ghost-muted"}
                aria-expanded={preview}
                onClick={() => setPreview(!preview)}
              >
                {zh ? "试分工" : "Try a task"}
              </Button>
            )}
            {specialtyFilters.length > 0 && <span className="mx-1 h-3 border-l" />}
            {specialtyFilters.map((s) => {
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
        {showNotes && preview && (
          <ModelAssignmentPreview
            notes={previewNotes}
            onView={({ id, instanceId, model }) => {
              setFilter("all");
              setSearch(instanceId + " " + model);
              setEditing(id);
            }}
          />
        )}
        {!matches.length && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm text-muted-foreground"
          >
            <span>
              {search.trim() || filter !== "all"
                ? locale === "zh-CN"
                  ? "没有匹配的模型。"
                  : "No matching models."
                : locale === "zh-CN"
                  ? "此环境还没有可用的 Agent。"
                  : "No agents are available in this environment."}
            </span>
            {search.trim() || filter !== "all" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setFilter("all");
                }}
              >
                {zh ? "清除筛选" : "Clear filters"}
              </Button>
            ) : (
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
            const key = noteId(provider.instanceId, model.slug);
            const hintId = `note-hint-${encodeURIComponent(key)}`;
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
            const inherited = (editingProjectNotes && sharedEffort) || coreWorkerReasoning(model);
            const levels =
              descriptor?.type === "select"
                ? descriptor.options.map((option) => ({
                    value: option.id,
                    label: effortLabel(option.label),
                  }))
                : [];
            const defaultLabel = editingProjectNotes ? gt("Use shared setting") : gt("Automatic");
            const inheritedLabel = levels.find((level) => level.value === inherited?.value)?.label;
            const { shared, own } = routingNote(provider.instanceId, model.slug);
            const saved = editingProjectNotes ? own : shared;
            function saveNote(text: string) {
              const notes = {
                [provider.instanceId]: { [model.slug]: text.trim() || null },
              };
              return editingProjectNotes
                ? forProject({ modelUsageNotes: notes })
                : save({ coreModelUsageNotes: notes });
            }
            return (
              <div key={key} className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <label htmlFor={key} className="text-sm font-medium">
                    <span className="sr-only">{displayModel(model)} </span>
                    {editingProjectNotes
                      ? zh
                        ? "项目备注"
                        : "Project note"
                      : zh
                        ? "我的备注"
                        : "My note"}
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
                    <p className="text-xs text-muted-foreground wrap-anywhere">
                      {zh ? "通用备注 · " : "Shared note · "}
                      <span>{shared}</span>
                    </p>
                  )}
                  <p id={hintId} className="sr-only">
                    {zh
                      ? "仅供分工参考，请勿填写密码或密钥。"
                      : "For assignments only. Don’t include passwords or API keys."}
                  </p>
                  <ModelNoteInput
                    id={key}
                    hintId={hintId}
                    saved={saved}
                    disabled={disabled}
                    onSave={saveNote}
                    placeholder={
                      editingProjectNotes && shared
                        ? zh
                          ? "留空沿用通用备注"
                          : "Leave empty to use your shared note"
                        : zh
                          ? "希望这个模型负责什么？（选填）"
                          : "What should this model work on? (optional)"
                    }
                    resetLabel={
                      editingProjectNotes && shared
                        ? gt("Restore shared setting")
                        : zh
                          ? "清除备注"
                          : "Clear note"
                    }
                  />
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
              <div className="flex min-h-11 flex-wrap items-center gap-x-1.5 rounded-lg bg-muted/50 px-2 py-1.5 sm:px-3">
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
                  className="flex min-w-20 flex-1 items-baseline gap-1.5 text-sm font-medium"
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
                ) : (
                  <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-1">
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      aria-label={zh ? name + " 账号与连接" : name + " account and connection"}
                      render={
                        <Link
                          to="/settings/providers"
                          search={(previous) => ({
                            machine: environmentId,
                            project: previous.project,
                            checkout: previous.checkout,
                            instanceId: id,
                          })}
                        />
                      }
                    >
                      {zh ? "账号与连接" : "Connection"}
                    </Button>
                    <Button size="xs" variant="ghost-muted" onClick={() => setCatalog(id)}>
                      {zh ? "自定义与排序" : "Customize and sort"}
                    </Button>
                  </div>
                )}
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
                  const key = noteId(id, model.slug);
                  const label = displayModel(model);
                  const note = showNotes ? routingNote(id, model.slug) : undefined;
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
                                setModelsHidden: [{ provider: id, model: model.slug, hidden: !on }],
                              });
                          }}
                        />
                        <div className="min-w-0 flex-1 py-2">
                          <div className="flex items-baseline gap-2">
                            <span className="truncate text-sm">{label}</span>
                            {level && (
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {zh ? "推理" : "Effort"} · {effortLabel(level.label)}
                              </span>
                            )}
                          </div>
                          {note?.effective && editing !== key && (
                            <p className="mt-0.5 text-xs leading-relaxed wrap-anywhere text-muted-foreground">
                              <span>
                                {editingProjectNotes
                                  ? note.own
                                    ? gt("Project override")
                                    : zh
                                      ? "通用备注"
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
                            size="xs"
                            variant={editing === key ? "secondary" : "ghost-muted"}
                            aria-label={
                              editing === key
                                ? zh
                                  ? `收起 ${label} 的备注`
                                  : `Collapse note for ${label}`
                                : editingProjectNotes
                                  ? zh
                                    ? `${label} 的项目备注`
                                    : `Project note for ${label}`
                                  : zh
                                    ? `${label} 的备注`
                                    : `Default note for ${label}`
                            }
                            aria-expanded={editing === key}
                            onClick={() => setEditing(editing === key ? null : key)}
                          >
                            {editing === key ? (
                              <>
                                <ChevronUpIcon aria-hidden />
                                {zh ? "收起" : "Collapse"}
                              </>
                            ) : (
                              <>
                                <PencilIcon aria-hidden />
                                {zh ? "备注" : "Note"}
                              </>
                            )}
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
                        <div
                          className="mx-3 mb-3 rounded-lg bg-muted/40 px-3 py-2.5"
                          onKeyDown={(e) => {
                            if (
                              e.key !== "Escape" ||
                              e.defaultPrevented ||
                              e.nativeEvent.isComposing
                            )
                              return;
                            e.stopPropagation();
                            e.currentTarget.parentElement
                              ?.querySelector<HTMLElement>("button[aria-expanded=true]")
                              ?.focus();
                            setEditing(null);
                          }}
                        >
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
