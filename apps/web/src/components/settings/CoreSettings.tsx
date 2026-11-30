import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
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

const policies = [
  { value: "mixed", label: "由主会话按任务选择" },
  { value: "inherit", label: "优先沿用主会话模型" },
] as const;
const durations = CORE_CONFIRMATION_SECONDS.map((seconds) => ({
  value: String(seconds),
  label: `${seconds} 秒`,
}));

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

function CollaborationSettings({ target }: { target: ScopedSettingsTarget }) {
  const { locale } = useI18n();
  const { settings, projectId, environmentId } = target;
  const project = projectId === null ? undefined : settings.projectCoordinators[projectId];
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const [draft, setDraft] = useState<string | null>(null);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const [noteScope, setNoteScope] = useState<"shared" | "project">("shared");
  const editingProjectNotes = projectId !== null && noteScope === "project";
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const disabled = !writable || saving;
  const savedInstructions = project?.instructions ?? "";
  const defaultPolicy = settings.coreDefaultWorkerPolicy ?? "mixed";
  const defaultSeconds = settings.coreConfirmationSeconds ?? 10;
  async function save(patch: ServerSettingsPatch) {
    setSaving(true);
    setError("");
    const saved = await update({ environmentId, input: { patch } }).then(
      (result) => result._tag !== "Failure",
      () => false,
    );
    if (!saved) setError("设置未保存，请检查环境连接和设置权限后重试。");
    setSaving(false);
    return saved;
  }
  function forProject(patch: ProjectCoordinator) {
    return projectId !== null && save({ projectCoordinators: { [projectId]: patch } });
  }
  const defaultPolicyLabel = policies.find((item) => item.value === defaultPolicy)!.label;
  return (
    <>
      <SettingsSection title={projectId === null ? "默认派单设置" : "项目派单设置"}>
        <SettingsRow
          id="core-worker-policy"
          title="子对话模型选择"
          description="主会话按任务、模型专长和渠道剩余额度选择模型与思考强度。复杂交付可分阶段协作。"
          control={
            <Choice
              label="子对话模型选择"
              disabled={disabled}
              items={
                projectId === null
                  ? policies
                  : [{ value: "default", label: `跟随默认（${defaultPolicyLabel}）` }, ...policies]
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
          title="模型确认时间"
          description="主会话派单时开始计时，到时自动执行。倒计时内可更换模型、取消或立即开始。"
          control={
            <Choice
              label="模型确认时间"
              disabled={disabled}
              items={
                projectId === null
                  ? durations
                  : [{ value: "default", label: `跟随默认（${defaultSeconds} 秒）` }, ...durations]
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
      {projectId === null ? (
        <p className="px-3 text-sm text-muted-foreground sm:px-4">
          在上方选择一个项目，可为它单独设置派单规则和长期要求。
        </p>
      ) : (
        <SettingsSection id="core-instructions" title="长期项目要求">
          <div className="space-y-3 px-4 py-3">
            <label
              htmlFor="core-project-instructions"
              className="block text-sm text-muted-foreground"
            >
              主会话会在后续轮次中读取这些要求，并将相关内容交代给子对话。
            </label>
            <Textarea
              id="core-project-instructions"
              aria-label="长期项目要求"
              rows={3}
              maxLength={4000}
              placeholder="例如：引用项目资料时，附上文件名和页码。"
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
                保存项目要求
              </Button>
            </div>
          </div>
        </SettingsSection>
      )}
      <SettingsSection title="子模型建议与备注">
        <div className="space-y-3 px-4 py-3">
          {projectId !== null && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">设置范围</span>
              <Choice
                label="设置范围"
                value={noteScope}
                disabled={saving}
                items={[
                  { value: "shared", label: "所有项目通用" },
                  { value: "project", label: "仅当前项目" },
                ]}
                onChange={(value) => setNoteScope(value === "project" ? "project" : "shared")}
              />
            </div>
          )}
          {!editingProjectNotes && (
            <CoreWorkProfileSelect
              value={settings.coreWorkProfile ?? "general"}
              disabled={disabled}
              onChange={(coreWorkProfile) => void save({ coreWorkProfile })}
            />
          )}
          <p className="text-sm text-muted-foreground">
            {editingProjectNotes
              ? "本项目可以单独设置建议强度和调用备注，默认跟随通用设置。"
              : "此环境中的所有项目共用这些设置，主会话派单时会参考它们。"}
          </p>
          <Input
            aria-label="查找模型"
            placeholder="查找模型或提供方"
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
                      const key = JSON.stringify([noteScope, provider.instanceId, model.slug]);
                      const guidance = coreModelGuidance(
                        provider.driver,
                        model,
                        nativeHarness,
                        settings.coreWorkProfile,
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
                              label: translateWebSource(locale, option.label),
                            }))
                          : [];
                      const defaultLabel = editingProjectNotes ? "跟随通用" : "自动";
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
                                  {own ? "项目专用" : "跟随通用"}
                                </small>
                              )}{" "}
                              <small className="text-muted-foreground">
                                {!nativeHarness && model.name !== model.slug && model.slug}
                              </small>
                            </label>
                            {levels.length > 0 && (
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-muted-foreground">建议强度</span>
                                <Choice
                                  label={`${displayModel(model)} 建议强度`}
                                  value={effort?.value ?? ""}
                                  disabled={disabled}
                                  items={[
                                    {
                                      value: "",
                                      label: inheritedLabel
                                        ? `${defaultLabel}（${inheritedLabel}）`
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
                              placeholder="例如：整理多篇文献时优先考虑"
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
                              保存
                            </Button>
                            {editingProjectNotes && own && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={disabled}
                                onClick={() => void saveNote("")}
                              >
                                恢复通用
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
      {!writable && <p className="text-sm text-muted-foreground">当前连接仅可查看协作设置。</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

export function CoreSettings() {
  const { targets, scope } = useSettingsScope();
  if (scope.kind === "project" && scope.members.length > 1) {
    return <SettingsScopeNotice target="checkout">选择要设置的项目目录。</SettingsScopeNotice>;
  }
  const target = targets[0];
  return (
    <SettingsPageContainer>
      {target ? (
        <CollaborationSettings
          key={JSON.stringify([target.environmentId, target.projectId])}
          target={target}
        />
      ) : (
        <p className="text-sm text-muted-foreground">连接项目所在的环境后，即可修改协作设置。</p>
      )}
    </SettingsPageContainer>
  );
}
