import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { coreModelVisible } from "@t3tools/shared/coreModelGuidance";
import { useRef, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { projectModelName } from "../../deepSeekHarness";
import { completeOnboarding } from "../../onboarding/firstRun";
import { useProjectScans } from "../../onboarding/useProjectScans";
import type { WelcomeImportSelection } from "../../onboarding/welcomeState";
import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { CoreMark } from "../CoreMark";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { AgentsSection, ProjectsSection, useProjectImport } from "./WelcomePage";

type NoteEdit = {
  instanceId: string;
  slug: string;
  text: string;
};

export function CoreWelcomePage({
  environmentId,
  onDone,
}: {
  environmentId: EnvironmentId;
  onDone: () => Promise<void>;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [projectSelection, setProjectSelection] = useState<WelcomeImportSelection | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importWarning, setImportWarning] = useState("");
  const holdPageRef = useRef(false);
  const [mainModelKey, setMainModelKey] = useState("");
  const [agentsChecked, setAgentsChecked] = useState<boolean | null>(null);
  const [agentCheck, setAgentCheck] = useState(0);
  const scans = useProjectScans([environmentId]);
  const scan = scans[0];
  const projectImport = useProjectImport({
    scans,
    selectAllProjects: true,
    importSelection: projectSelection,
    onImportSelectionChange: setProjectSelection,
    isImporting,
    setIsImporting,
    holdPageRef,
    onDone: async (_projectRef, warning) => {
      setImportWarning(warning ?? "");
      setIsImporting(false);
      if (warning) {
        setStep(3);
      } else await finish();
      return true;
    },
  });
  const selectedProjects = projectImport.canWrite ? projectImport.selected : [];
  const scanning = !scan || scan.isPending || (scan.data === null && scan.error === null);
  const [selected, setSelected] = useState("");
  const [edits, setEdits] = useState<Record<string, NoteEdit>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const settings = config?.settings;
  const groups = (providers ?? [])
    .filter((p) => welcomeAgentState(p, settings) === "ready")
    .map((p) => {
      const visible = p.models.filter((m) =>
        coreModelVisible(m, settings?.providerModelPreferences?.[p.instanceId]?.hiddenModels ?? []),
      );
      const specific = visible.filter((model) => model.slug !== "default");
      return {
        provider: p,
        models: (specific.length ? specific : visible).map((model) => ({
          key: JSON.stringify([p.instanceId, model.slug]),
          instanceId: p.instanceId,
          slug: model.slug,
          label:
            model.slug === "default"
              ? agentName(p) + (zh ? " · 默认模型" : " · Default model")
              : projectModelName(model.slug, model.name),
          saved: settings?.coreModelUsageNotes?.[p.instanceId]?.[model.slug] ?? "",
        })),
      };
    })
    .filter((group) => group.models.length > 0);
  const choices = groups.flatMap((group) => group.models);
  const current = choices.find((m) => m.key === selected) ?? choices[0];
  const mainModel =
    choices.find((m) => m.key === mainModelKey) ??
    choices.find(
      (m) =>
        m.instanceId === settings?.defaultModelSelection?.instanceId &&
        m.slug === settings.defaultModelSelection.model,
    ) ??
    choices[0];
  const count = Object.keys(edits).length;

  async function saveModelPreferences() {
    if (saving) return;
    setSaving(true);
    setError(false);
    try {
      if (writable && (count || mainModel)) {
        const notes: Record<string, Record<string, string | null>> = {};
        for (const edit of Object.values(edits)) {
          const providerNotes = notes[edit.instanceId] ?? {};
          providerNotes[edit.slug] = edit.text.trim() || null;
          notes[edit.instanceId] = providerNotes;
        }
        const result = await update({
          environmentId,
          input: {
            patch: {
              ...(count ? { coreModelUsageNotes: notes } : {}),
              ...(mainModel
                ? {
                    defaultModelSelection: {
                      instanceId: mainModel.instanceId,
                      model: mainModel.slug,
                    },
                  }
                : {}),
            },
          },
        });
        if (result._tag === "Failure") {
          setError(true);
          setSaving(false);
          return;
        }
      }
      setSaving(false);
      setStep(3);
    } catch {
      setError(true);
      setSaving(false);
    }
  }

  async function finish() {
    setSaving(true);
    setError(false);
    try {
      await completeOnboarding();
      await onDone();
    } catch {
      setError(true);
      setSaving(false);
    }
  }

  const steps = zh
    ? [
        {
          label: "连接 Agent",
          title: "连接本机 Agent",
          detail: "Core 会检测本机 Agent 和账号额度，并把已有项目的历史记录导入为子对话。",
        },
        {
          label: "导入项目",
          title: "导入已有项目",
          detail: "已有项目的历史记录会作为子对话导入。没有项目归属的对话会跳过。",
        },
        {
          label: "模型",
          title: "选择主对话模型",
          detail:
            "写下你希望什么时候调用这个模型。主会话会在所有项目中参考你的备注，每个项目仍可单独调整。",
        },
      ]
    : [
        {
          label: "Connect agents",
          title: "Connect your local agents",
          detail:
            "Detect local agents and their account quotas, then import project conversations as child threads.",
        },
        {
          label: "Import projects",
          title: "Import existing projects",
          detail:
            "Import conversations as child threads in their projects. Conversations without a project are skipped.",
        },
        {
          label: "Models",
          title: "Choose your main chat model",
          detail:
            "Tell Core when to use each model. Your notes guide all projects, and individual projects can override them.",
        },
      ];
  const orderedSteps = [steps[0]!, steps[2]!, steps[1]!];
  const currentStep = orderedSteps[step - 1]!;
  const nextLabel = zh ? "下一步" : "Next";
  const continueLabel =
    selectedProjects.length === 0
      ? nextLabel
      : zh
        ? `导入 ${selectedProjects.length} 个项目及其会话`
        : `Import ${selectedProjects.length} projects and their conversations`;

  function continueWithProjects() {
    if (selectedProjects.length === 0) {
      void finish();
    } else {
      void projectImport.runImport(selectedProjects);
    }
  }
  return (
    <SidebarInset className="h-dvh min-h-0">
      <WorkspacePageHeader electron />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both px-5">
        <div className="mx-auto my-auto w-full max-w-xl py-10 sm:py-14">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-black text-white">
              <CoreMark className="size-6" />
            </span>
            <span className="text-xl font-semibold tracking-tight">Core</span>
          </div>
          <ol aria-label={zh ? "配置进度" : "Setup progress"} className="mt-8 flex gap-3">
            {orderedSteps.map(({ label }, i) => (
              <li key={label} className="flex-1" aria-current={step === i + 1 ? "step" : undefined}>
                <div
                  className={i < step ? "h-1 rounded-full bg-primary" : "h-1 rounded-full bg-muted"}
                />
                <span
                  className={
                    i + 1 === step
                      ? "mt-2 block text-xs font-medium"
                      : "mt-2 block text-xs text-muted-foreground"
                  }
                >
                  {i + 1} · {label}
                </span>
              </li>
            ))}
          </ol>
          <h1 className="mt-9 text-2xl font-semibold tracking-tight">{currentStep.title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{currentStep.detail}</p>
          <div className="mt-6">
            {step === 1 ? (
              <AgentsSection
                environmentId={environmentId}
                key={agentCheck}
                onChecked={setAgentsChecked}
                onImportSourceEnabled={() => scan?.refresh()}
                label={zh ? "本机" : "this computer"}
              />
            ) : step === 3 ? (
              projectImport.candidates.length === 0 && !scanning && scan?.error === null ? (
                <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                  {zh
                    ? "没有发现可导入的项目或会话。进入 Core 后也可以添加项目文件夹。"
                    : "No projects or conversations were found. You can add a project folder after opening Core."}
                </p>
              ) : (
                <ProjectsSection
                  scan={scan}
                  projectImport={projectImport}
                  isImporting={isImporting}
                />
              )
            ) : current ? (
              <div className="space-y-5 rounded-xl border border-border p-5">
                <div className="grid gap-2">
                  <label className="text-sm font-medium" htmlFor="core-setup-main">
                    {zh ? "主对话默认模型" : "Default main chat model"}
                  </label>
                  <select
                    id="core-setup-main"
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    disabled={!writable || saving}
                    value={mainModel?.key ?? ""}
                    onChange={(e) => setMainModelKey(e.target.value)}
                  >
                    {groups.map(({ provider, models }) => (
                      <optgroup key={provider.instanceId} label={agentName(provider)}>
                        {models.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <div className="grid gap-2">
                  <label className="text-sm font-medium" htmlFor="core-setup-model">
                    {zh ? "选择要备注的模型" : "Model to annotate"}
                  </label>
                  <select
                    id="core-setup-model"
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={current.key}
                    onChange={(e) => setSelected(e.target.value)}
                    disabled={saving}
                  >
                    {groups.map(({ provider, models }) => (
                      <optgroup key={provider.instanceId} label={agentName(provider)}>
                        {models.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <div className="grid gap-2">
                  <label htmlFor="core-setup-note" className="text-sm font-medium">
                    {zh ? "我的备注" : "My note"}
                  </label>
                  <Textarea
                    id="core-setup-note"
                    rows={3}
                    maxLength={240}
                    disabled={!writable || saving}
                    value={edits[current.key]?.text ?? current.saved}
                    placeholder={
                      zh
                        ? "例如：写长文时先用它梳理提纲"
                        : "For example, use this model to outline long documents"
                    }
                    onChange={(e) => {
                      const text = e.target.value;
                      setSelected(current.key);
                      setEdits((previous) => {
                        const next = { ...previous };
                        if (text === current.saved) delete next[current.key];
                        else
                          next[current.key] = {
                            instanceId: current.instanceId,
                            slug: current.slug,
                            text,
                          };
                        return next;
                      });
                    }}
                  />
                  <p className="text-xs text-muted-foreground">
                    {count
                      ? zh
                        ? `已编辑 ${count} 个模型的备注，完成时保存。`
                        : `Notes edited for ${count} model(s). Finish to save.`
                      : zh
                        ? "可留空，也可以切换模型继续填写。"
                        : "Optional. Switch models to add another note."}
                  </p>
                </div>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                {zh
                  ? "暂时没有可备注的模型。你可以返回连接 Agent，或先进入 Core。"
                  : "No models are ready yet. Go back to connect an agent or continue into Core."}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="mt-4 text-sm text-destructive">
              {zh
                ? "配置未能保存，请重试。填写的备注已保留在此页。"
                : "Setup could not be saved. Your edits are still here. Try again."}
            </p>
          )}
          {importWarning && step === 3 && (
            <p role="status" className="mt-4 text-sm text-muted-foreground">
              {importWarning}
            </p>
          )}
          <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
            {step > 1 ? (
              <Button
                variant="ghost-muted"
                disabled={saving || isImporting}
                onClick={() => setStep(step === 3 ? 2 : 1)}
              >
                {zh ? "上一步" : "Back"}
              </Button>
            ) : (
              <span />
            )}
            {step === 3 ? (
              <div className="flex flex-wrap items-center gap-2">
                {(scanning || scan?.error || selectedProjects.length > 0) && (
                  <Button
                    variant="ghost-muted"
                    disabled={isImporting || saving}
                    onClick={() => void finish()}
                  >
                    {zh ? "稍后导入" : "Skip import"}
                  </Button>
                )}
                <Button
                  disabled={isImporting || saving || scanning || Boolean(scan?.error && !scan.data)}
                  onClick={continueWithProjects}
                >
                  {isImporting ? (zh ? "正在导入…" : "Importing…") : continueLabel}
                </Button>
              </div>
            ) : step === 1 ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost-muted"
                  disabled={saving || isImporting}
                  onClick={() => {
                    setStep(2);
                  }}
                >
                  {zh ? "自定义初始化" : "Customize setup"}
                </Button>
                {agentsChecked === false ? (
                  <Button
                    onClick={() => {
                      setAgentsChecked(null);
                      setAgentCheck((previous) => previous + 1);
                    }}
                  >
                    {zh ? "重新检测 Agent" : "Retry agent check"}
                  </Button>
                ) : scan?.error ? (
                  <Button onClick={() => scan.refresh()}>
                    {zh ? "重新扫描项目" : "Retry project scan"}
                  </Button>
                ) : (
                  <Button
                    disabled={
                      saving ||
                      isImporting ||
                      scanning ||
                      agentsChecked !== true ||
                      !projectImport.canWrite
                    }
                    onClick={() => {
                      if (scan?.data?.truncated) {
                        setStep(3);
                        return;
                      }
                      if (selectedProjects.length) void projectImport.runImport(selectedProjects);
                      else void finish();
                    }}
                  >
                    {isImporting
                      ? zh
                        ? "正在导入…"
                        : "Importing…"
                      : agentsChecked === null
                        ? zh
                          ? "正在检测 Agent…"
                          : "Checking agents…"
                        : scanning
                          ? zh
                            ? "正在扫描项目…"
                            : "Scanning projects…"
                          : zh
                            ? "一键完成初始化"
                            : "Complete setup"}
                  </Button>
                )}
              </div>
            ) : (
              <Button disabled={saving} onClick={() => void saveModelPreferences()}>
                {saving ? (zh ? "正在保存…" : "Saving…") : zh ? "下一步" : "Next"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
