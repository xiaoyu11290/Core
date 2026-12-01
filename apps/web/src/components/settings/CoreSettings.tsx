import { CheckIcon, LayersIcon } from "lucide-react";
import { useI18n } from "../../i18n/WebI18nContext";
import { ProjectFavicon } from "../ProjectFavicon";
import { projectScopeMenuGroups, settingsScopeCheckoutLabel } from "./settingsScopeAxis";
import { useGT } from "gt-react";
import {
  coreModelGuidance,
  coreModelVisible,
  coreReasoningDescriptor,
  coreReasoningSelection,
  coreWorkerReasoning,
} from "@t3tools/shared/coreModelGuidance";
import {
  CORE_CONFIRMATION_SECONDS,
  AuthSettingsWriteScope,
  resolveProjectProviderInstanceEnabled,
  type ProjectCoordinator,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { configuredProviderIcon } from "../../providerInstances";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { projectModelName, isHarnessConfig } from "../../deepSeekHarness";
import { useState } from "react";
import { useEnvironmentProviders } from "../../state/environments";
import { Input } from "../ui/input";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { useSettingsScope } from "./SettingsScopeContext";
import { CoreWorkProfileSelect } from "../CoreWorkProfileSelect";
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

function CollaborationSettings({ target, title }: { target: ScopedSettingsTarget; title: string }) {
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
  const [draft, setDraft] = useState<string | null>(null);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const editingProjectNotes = projectId !== null;
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const disabled = !writable || saving;
  const savedInstructions = project?.instructions ?? "";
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
  const defaultPolicyLabel = policies.find((item) => item.value === defaultPolicy)!.label;
  return (
    <>
      <SettingsSection id="core-model-notes" title={title}>
        <div className="space-y-3 px-4 py-3">
          {!editingProjectNotes && (
            <CoreWorkProfileSelect
              value={settings.coreWorkProfile ?? "general"}
              disabled={disabled}
              onChange={(coreWorkProfile) => void save({ coreWorkProfile })}
            />
          )}
          <p className="text-sm text-muted-foreground">
            {editingProjectNotes
              ? gt("This project can override shared reasoning preferences and model notes.")
              : gt("The main chat uses these preferences for all projects in this environment.")}
          </p>
          <Input
            aria-label={gt("Find models")}
            placeholder={gt("Find a model or provider")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {providers
            .filter(
              (provider) =>
                (provider.installed ||
                  Object.hasOwn(settings.providerInstances, provider.instanceId)) &&
                resolveProjectProviderInstanceEnabled(
                  settings,
                  editingProjectNotes ? projectId : null,
                  provider.instanceId,
                ),
            )
            .map((provider) => {
              const name = provider.displayName ?? provider.instanceId;
              const nativeHarness = isHarnessConfig(
                settings.providerInstances[provider.instanceId]?.config,
              );
              const displayModel = (model: (typeof provider.models)[number]) =>
                projectModelName(model.slug, model.name);
              const hidden =
                settings.providerModelPreferences?.[provider.instanceId]?.hiddenModels ?? [];
              const models = provider.models.filter(
                (model) =>
                  coreModelVisible(model, hidden) &&
                  [name, displayModel(model), model.slug]
                    .join(" ")
                    .toLowerCase()
                    .includes(search.trim().toLowerCase()),
              );
              if (!models.length) return null;
              return (
                <details
                  key={provider.instanceId}
                  open={!!expanded[provider.instanceId]}
                  onToggle={(event) => {
                    const open = event.currentTarget.open;
                    setExpanded((previous) =>
                      previous[provider.instanceId] === open
                        ? previous
                        : { ...previous, [provider.instanceId]: open },
                    );
                  }}
                  className="border-b pb-2"
                >
                  <summary className="cursor-pointer py-1 text-sm font-medium">
                    <ProviderInstanceIcon
                      driverKind={provider.driver}
                      instanceId={provider.instanceId}
                      displayName={name}
                      acpRegistryIconUrl={
                        configuredProviderIcon(settings.providerInstances[provider.instanceId]) ??
                        provider.iconUrl
                      }
                      className="mr-1.5 align-text-bottom"
                      iconClassName="size-4"
                    />
                    {name} · {models.length}
                  </summary>
                  {expanded[provider.instanceId] &&
                    models.map((model) => {
                      const key = JSON.stringify([projectId, provider.instanceId, model.slug]);
                      const guidance = coreModelGuidance(
                        provider.driver,
                        model,
                        nativeHarness,
                        settings.coreWorkProfile,
                        gt,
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
                      const configured =
                        settings.coreModelUsageNotes?.[provider.instanceId]?.[model.slug];
                      const shared =
                        configured === undefined ? (guidance ?? "") : (configured ?? "");
                      const own =
                        project?.modelUsageNotes?.[provider.instanceId]?.[model.slug] ?? "";
                      const saved = editingProjectNotes && own ? own : shared;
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
                        <div key={key} className="grid gap-1 py-2">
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
                                    if (editingProjectNotes)
                                      void forProject({ modelReasoning: patch });
                                    else void save({ coreModelReasoning: patch });
                                  }}
                                />
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <Input
                              id={key}
                              value={value}
                              maxLength={240}
                              disabled={disabled}
                              placeholder={gt("For example, use for literature reviews")}
                              onChange={(event) =>
                                setNoteDrafts({ ...noteDrafts, [key]: event.target.value })
                              }
                            />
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
                      );
                    })}
                </details>
              );
            })}
        </div>
      </SettingsSection>
      <SettingsSection
        title={
          projectId === null ? gt("Default assignment settings") : gt("Project assignment settings")
        }
      >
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
      {projectId !== null && (
        <SettingsSection id="core-instructions" title={gt("Project instructions")}>
          <div className="space-y-3 px-4 py-3">
            <label
              htmlFor="core-project-instructions"
              className="block text-sm text-muted-foreground"
            >
              {gt(
                "The main chat keeps these instructions and shares relevant details with workers.",
              )}
            </label>
            <Textarea
              id="core-project-instructions"
              aria-label={gt("Project instructions")}
              rows={3}
              maxLength={4000}
              placeholder={gt("For example, cite the file name and page number.")}
              disabled={disabled}
              value={draft ?? savedInstructions}
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="outline"
                disabled={disabled || draft === null || draft.trim() === savedInstructions}
                onClick={async () => {
                  if (draft !== null && (await forProject({ instructions: draft.trim() })))
                    setDraft(null);
                }}
              >
                {gt("Save instructions")}
              </Button>
            </div>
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

export function CoreSettings() {
  const gt = useGT();
  const { t } = useI18n();
  const { targets, scope, groups, search, selectScope } = useSettingsScope();
  const target = targets[0];
  const selected = scope.kind === "checkout" || scope.kind === "project" ? scope.group : null;
  const shared = !search.project;
  return (
    <SettingsPageContainer>
      <SettingsSection title={t("coordination.notes")}>
        <div className="space-y-3 p-4">
          <p className="text-sm text-muted-foreground">{t("coordination.chooseNotesProject")}</p>
          <div
            role="group"
            aria-label={t("coordination.notes")}
            className="flex max-h-48 flex-wrap gap-2 overflow-y-auto p-1"
          >
            <Button
              size="sm"
              variant={shared ? "default" : "outline"}
              aria-pressed={shared}
              onClick={() => selectScope({ machine: search.machine })}
            >
              {shared ? <CheckIcon /> : <LayersIcon />}
              {t("coordination.sharedNotes")}
            </Button>
            {projectScopeMenuGroups(groups, search).flatMap((group) => {
              const members = group.memberProjects.filter(
                (member) => !search.machine || member.environmentId === search.machine,
              );
              return members.map((member) => {
                const active =
                  selected?.projectKey === group.projectKey &&
                  scope.members.length === 1 &&
                  scope.members[0]?.physicalProjectKey === member.physicalProjectKey;
                return (
                  <Button
                    key={member.physicalProjectKey}
                    variant={active ? "default" : "outline"}
                    size="sm"
                    aria-pressed={active}
                    title={member.workspaceRoot}
                    onClick={() =>
                      selectScope({
                        project: group.projectKey,
                        machine: member.environmentId,
                        checkout: member.physicalProjectKey,
                      })
                    }
                  >
                    {active ? (
                      <CheckIcon />
                    ) : (
                      <ProjectFavicon project={group} className="size-4 shrink-0" />
                    )}
                    <span className="truncate">
                      {group.displayName}
                      {members.length > 1
                        ? ` · ${settingsScopeCheckoutLabel(member, members)}`
                        : ""}
                    </span>
                  </Button>
                );
              });
            })}
          </div>
        </div>
      </SettingsSection>
      {scope.kind === "project" && scope.members.length > 1 ? (
        <SettingsScopeNotice target="checkout">
          {gt("Choose a project directory.")}
        </SettingsScopeNotice>
      ) : target ? (
        <CollaborationSettings
          key={JSON.stringify([target.environmentId, target.projectId])}
          title={
            selected
              ? t("coordination.projectNotes", { project: selected.displayName })
              : t("coordination.sharedNotes")
          }
          target={target}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          {gt("Connect to the project environment to edit coordination settings.")}
        </p>
      )}
    </SettingsPageContainer>
  );
}
