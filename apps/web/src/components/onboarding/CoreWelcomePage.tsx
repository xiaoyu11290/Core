import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthSettingsWriteScope,
  AuthOrchestrationOperateScope,
  type ProjectId,
  type CoreWorkProfile,
  type ScopedProjectRef,
  type SelectProviderOptionDescriptor,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  coreModelGuidance,
  coreModelVisible,
  coreReasoningDescriptor,
  coreWorkerReasoning,
} from "@t3tools/shared/coreModelGuidance";
import { useId, useRef, useState } from "react";
import { useGT } from "gt-react";
import { isHarnessConfig, projectModelName } from "../../deepSeekHarness";
import { getNewProjectPathPreview } from "@t3tools/client-runtime/operations/projects";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { WelcomeProgress, welcomeProgressKey } from "../../onboarding/welcomeState";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { toastManager, stackedThreadToast } from "../ui/toast";
import { Input } from "../ui/input";
import { completeOnboarding } from "../../onboarding/firstRun";
import { useProjectScans } from "../../onboarding/useProjectScans";
import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { CoreWorkProfileSelect } from "../CoreWorkProfileSelect";
import { CoreMark } from "../CoreMark";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import {
  AgentsSection,
  ProjectsSection,
  useProjectImport,
  useWelcomeImportSelection,
  useWelcomeNavigationGuard,
} from "./WelcomePage";

type NoteEdit = {
  instanceId: string;
  slug: string;
  text: string;
};

function EffortSelect({
  label,
  descriptor,
  suggested,
  value,
  disabled,
  onChange,
}: {
  label: string;
  descriptor: SelectProviderOptionDescriptor;
  suggested?: string | undefined;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const gt = useGT();
  const recommendation = descriptor.options.find((option) => option.id === suggested);
  return (
    <div className="grid gap-2">
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="h-10 rounded-md border border-input bg-background px-3 text-sm"
        disabled={disabled}
        value={descriptor.options.some((option) => option.id === value) ? value : ""}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">
          {gt("Automatic")}
          {recommendation ? " (" + gt(recommendation.label) + ")" : ""}
        </option>
        {descriptor.options.map((option) => (
          <option key={option.id} value={option.id}>
            {gt(option.label)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function CoreWelcomePage({
  environmentId,
  onDone,
}: {
  environmentId: EnvironmentId;
  onDone: (project?: ScopedProjectRef | "standalone") => Promise<void | false>;
}) {
  const gt = useGT();
  const { locale, t } = useI18n();
  const tx = (source: string) => translateWebSource(locale, source);
  const zh = locale === "zh-CN";
  const [storedProgress, storeProgress] = useLocalStorage(
    welcomeProgressKey(environmentId),
    { step: 1, name: "" },
    WelcomeProgress,
  );
  const [progress, setProgress] = useState<WelcomeProgress>(storedProgress);
  const changeProgress = (next: WelcomeProgress) => {
    setProgress(next);
    storeProgress(next);
  };
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const step = progress.step === 3 && !canOperate ? 1 : progress.step;
  const submittingProject = useRef(false);
  const [instructions, setInstructions] = useState("");
  const [projectError, setProjectError] = useState("");
  const requestedHeading = useRef<WelcomeProgress["step"] | null>(null);
  const setStep = (next: WelcomeProgress["step"], focusHeading = false) => {
    requestedHeading.current = focusHeading && next !== step ? next : null;
    setProjectError("");
    changeProgress({ ...progress, step: next });
  };
  const [busyCreating, setBusyCreating] = useState(false);
  const createNew = useAtomCommand(projectEnvironment.createNew, { reportFailure: false });
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environmentLabel = environments.find((env) => env.environmentId === environmentId)?.label;
  const remote = primaryEnvironmentId !== environmentId;
  const [existing, setExisting] = useState<ProjectId | null>(null);
  const [projectSelection, setProjectSelection] = useWelcomeImportSelection(environmentId);
  const [isImporting, setIsImporting] = useState(false);
  const [importWarning, setImportWarning] = useState("");
  const holdPageRef = useWelcomeNavigationGuard();
  const [chosenProfile, setChosenProfile] = useState<CoreWorkProfile | null>(null);
  const [mainModelKey, setMainModelKey] = useState("");
  const [mainEfforts, setMainEfforts] = useState<Record<string, string>>({});
  const [workerEfforts, setWorkerEfforts] = useState<Record<string, string>>({});
  const [agentsChecked, setAgentsChecked] = useState<boolean | null>(null);
  const [agentCheck, setAgentCheck] = useState(0);
  const [reviewedHistory, setReviewedHistory] = useState(storedProgress.step === 3);
  const scans = useProjectScans(reviewedHistory && canOperate ? [environmentId] : []);
  const scan = scans[0];
  const projectImport = useProjectImport({
    scans,
    selectAllProjects: true,
    importSelection: projectSelection,
    onImportSelectionChange: setProjectSelection,
    isImporting,
    setIsImporting,
    holdPageRef,
    onDone: async (projectRef, warning) => {
      setImportWarning(warning ?? "");
      if (warning) {
        holdPageRef.current = false;
        setStep(3);
        return false;
      }
      return finish(projectRef);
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
  const ownProjects = projects.filter(
    (p) =>
      p.environmentId === environmentId &&
      p.archivedAt == null &&
      !isScratchProject(p, config?.scratchWorkspaceRoot),
  );
  const projectsRoot = config?.newProjectsRoot;
  const supportsInstructions =
    config?.environment.capabilities?.projectCreationInstructions === true;
  const readyToChat = (providers ?? []).some(
    (provider) => welcomeAgentState(provider, settings) === "ready",
  );
  const canStartProject = canOperate && Boolean(projectsRoot || ownProjects.length);
  const chosenExisting = ownProjects.find((project) => project.id === existing);
  const projectBusy = saving || isImporting || busyCreating;
  const profile = chosenProfile ?? settings?.coreWorkProfile ?? "general";
  const groups = (providers ?? [])
    .filter((p) => welcomeAgentState(p, settings) === "ready")
    .map((p) => {
      const visible = p.models.filter((m) =>
        coreModelVisible(m, settings?.providerModelPreferences?.[p.instanceId]?.hiddenModels ?? []),
      );
      const configured = settings?.coreModelUsageNotes?.[p.instanceId];
      const harness = isHarnessConfig(settings?.providerInstances?.[p.instanceId]?.config);
      const specific = visible.filter((model) => model.slug !== "default");
      return {
        provider: p,
        models: (specific.length ? specific : visible).map((model) => ({
          key: JSON.stringify([p.instanceId, model.slug]),
          instanceId: p.instanceId,
          slug: model.slug,
          effort: coreReasoningDescriptor(model),
          suggested: coreWorkerReasoning(model, profile)?.value,
          label:
            model.slug === "default"
              ? `${agentName(p)} · ${gt("Default model")}`
              : projectModelName(model.slug, model.name),
          saved:
            configured?.[model.slug]?.trim() ||
            coreModelGuidance(p.driver, model, harness, profile, zh ? undefined : gt) ||
            "",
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

  const existingMain = settings?.defaultModelSelection;
  const sameMain =
    mainModel?.instanceId === existingMain?.instanceId && mainModel?.slug === existingMain?.model;
  const savedMainEffort =
    sameMain && mainModel?.effort
      ? existingMain?.options?.find((o) => o.id === mainModel.effort?.id)?.value
      : undefined;

  async function saveModelPreferences() {
    const changedProfile =
      chosenProfile !== null && chosenProfile !== (settings?.coreWorkProfile ?? "general");
    const mainDraft = mainModel && mainEfforts[mainModel.key];
    const mainDescriptor = mainModel?.effort;
    const changedMainEffort =
      mainDescriptor?.type === "select" &&
      mainDraft !== undefined &&
      mainDraft !== (savedMainEffort ?? "") &&
      (mainDraft === "" || mainDescriptor.options.some((o) => o.id === mainDraft));
    const selectedMain =
      mainModel && ((mainModel.key === mainModelKey && !sameMain) || changedMainEffort)
        ? mainModel
        : undefined;
    const mainOptions = sameMain ? (existingMain?.options ?? []) : [];
    const options = changedMainEffort
      ? [
          ...mainOptions.filter((o) => o.id !== mainDescriptor.id),
          ...(mainDraft ? [{ id: mainDescriptor.id, value: mainDraft }] : []),
        ]
      : mainOptions;
    const reasoning: Record<string, Record<string, string | null>> = {};
    for (const choice of choices) {
      const value = workerEfforts[choice.key];
      if (
        value === undefined ||
        choice.effort?.type !== "select" ||
        value === (settings?.coreModelReasoning?.[choice.instanceId]?.[choice.slug] ?? "") ||
        (value !== "" && !choice.effort.options.some((o) => o.id === value))
      )
        continue;
      const instance = reasoning[choice.instanceId] ?? {};
      instance[choice.slug] = value || null;
      reasoning[choice.instanceId] = instance;
    }
    const changedWorkers = Object.keys(reasoning).length > 0;
    if (!writable || (!changedProfile && !selectedMain && !changedWorkers && !count)) return true;
    setSaving(true);
    setError(false);
    holdPageRef.current = true;
    const notes: Record<string, Record<string, string | null>> = {};
    for (const edit of Object.values(edits)) {
      const instance = notes[edit.instanceId] ?? {};
      instance[edit.slug] = edit.text.trim() || null;
      notes[edit.instanceId] = instance;
    }
    const ok = await update({
      environmentId,
      input: {
        patch: {
          ...(changedWorkers ? { coreModelReasoning: reasoning } : {}),
          ...(changedProfile ? { coreWorkProfile: profile } : {}),
          ...(count ? { coreModelUsageNotes: notes } : {}),
          ...(selectedMain
            ? {
                defaultModelSelection: {
                  instanceId: selectedMain.instanceId,
                  model: selectedMain.slug,
                  ...(options.length ? { options } : {}),
                },
              }
            : {}),
        },
      },
    }).then(
      (result) => result._tag === "Success",
      () => false,
    );
    holdPageRef.current = false;
    setSaving(false);
    setError(!ok);
    return ok;
  }

  async function finish(project?: ScopedProjectRef | "standalone") {
    setProjectError("");
    holdPageRef.current = true;
    setSaving(true);
    setError(false);
    try {
      await completeOnboarding();
      holdPageRef.current = false;
      if ((await onDone(project)) === false) {
        setProjectError(
          project === "standalone"
            ? zh
              ? "未能打开新聊天。请检查环境连接后重试。"
              : "Could not open the new chat. Check the environment connection and try again."
            : zh
              ? "未能打开主对话。请检查环境连接后重试。"
              : "Could not open the main chat. Check the environment connection and try again.",
        );
        setSaving(false);
        return false;
      }
      setProjectSelection(null);
      storeProgress({ step: 1, name: "" });
      return true;
    } catch {
      holdPageRef.current = false;
      setError(true);
      setSaving(false);
      return false;
    }
  }

  async function getOrCreateProject() {
    const existingId = progress.created ?? chosenExisting?.id;
    if (existingId) return existingId;
    const name = progress.name.trim();
    if (!projectsRoot || !name) return;
    const result = await createNew({
      environmentId,
      input: {
        name,
        ...(supportsInstructions && instructions.trim()
          ? { initialInstructions: instructions.trim() }
          : {}),
      },
    });
    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      setProjectError(
        error instanceof Error && error.message ? error.message : t("newProject.createError"),
      );
      return;
    }
    if (result.value.commitError)
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: t("newProject.createdWithoutCommit", { name }),
          description: t("newProject.commitErrorDescription", {
            error: result.value.commitError,
            path: result.value.workspaceRoot,
          }),
        }),
      );
    changeProgress({ ...progress, created: result.value.projectId });
    return result.value.projectId;
  }

  async function openFirstProject() {
    if (submittingProject.current || !canOperate) return;
    submittingProject.current = true;
    setBusyCreating(true);
    setProjectError("");
    holdPageRef.current = true;
    try {
      const projectId = await getOrCreateProject();
      if (projectId) await finish({ environmentId, projectId });
    } catch (error) {
      setProjectError(
        error instanceof Error && error.message ? error.message : t("newProject.createError"),
      );
    }
    holdPageRef.current = false;
    submittingProject.current = false;
    setBusyCreating(false);
  }
  const steps = [
    {
      label: gt("Connect agents"),
      title: remote
        ? zh
          ? "连接环境中的 Agent"
          : "Connect agents on your environment"
        : gt("Connect your local agents"),
      detail: zh
        ? "先连接一个 Agent。直接问答用「新聊天」，需要多人分工时再打开项目。"
        : "Connect an agent. Use New chat to work directly with it or open a project to delegate tasks.",
    },
    {
      label: tx("Models and notes"),
      title: tx("Choose models and add notes"),
      detail: gt(
        "Choose a model and reasoning effort for your main chat. You can also suggest an effort and describe suitable tasks for each worker model.",
      ),
    },
    {
      label: gt("Import projects"),
      title: gt("Import existing projects"),
      detail: gt(
        "Import conversations as child threads in their projects. Conversations without a project are skipped.",
      ),
    },
    {
      label: zh ? "项目" : "Project",
      title: zh ? "打开项目主对话" : "Open your project chat",
      detail: zh
        ? "主对话负责分工和验收。在右侧任务栏查看执行进度，点进任务就能跟执行者讨论。"
        : "The main chat delegates and reviews work. Open a task on the right to track progress or talk to the person handling it.",
    },
  ];
  const currentStep = steps[step - 1]!;
  const nextLabel = gt("Open Core");
  const continueLabel =
    selectedProjects.length === 0
      ? nextLabel
      : selectedProjects.length === 1
        ? gt("Import 1 project and its conversations")
        : gt("Import {count} projects and their conversations", { count: selectedProjects.length });

  async function continueAfterSetup(nextStep: 3 | 4 = 3) {
    const origin = document.activeElement;
    if (!(await saveModelPreferences())) return;
    if (!canOperate) {
      await finish();
      return;
    }
    if (nextStep === 3) setReviewedHistory(true);
    // A pending save can disable its button. Don't pull focus back if the user moved elsewhere.
    const canMoveFocus =
      document.activeElement === origin ||
      (document.activeElement === document.body &&
        origin instanceof HTMLButtonElement &&
        origin.disabled);
    setStep(nextStep, canMoveFocus);
  }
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
            <span className="grid size-10 place-items-center rounded-xl bg-foreground text-background">
              <CoreMark className="size-6" />
            </span>
            <span className="flex-1 text-xl font-semibold tracking-tight">Core</span>
            <Button
              variant="ghost-muted"
              size="sm"
              disabled={projectBusy}
              onClick={() => void finish()}
            >
              {zh ? "跳过引导" : "Skip setup"}
            </Button>
          </div>
          <ol aria-label={gt("Setup progress")} className="mt-8 flex gap-3">
            {[zh ? "连接 Agent" : "Connect an agent", zh ? "打开项目" : "Open a project"].map(
              (label, i) => {
                const stage = step === 3 || step === 4 ? 1 : 0;
                return (
                  <li
                    key={label}
                    className="flex-1"
                    aria-current={stage === i ? "step" : undefined}
                  >
                    <div
                      className={`h-1 rounded-full motion-safe:transition-colors ${i <= stage ? "bg-primary" : "bg-muted"}`}
                    />
                    <span
                      className={`mt-2 block text-xs ${stage === i ? "font-medium" : "text-muted-foreground"}`}
                    >
                      {label}
                    </span>
                  </li>
                );
              },
            )}
          </ol>
          <h1
            ref={(heading) => {
              if (heading && requestedHeading.current === step) {
                requestedHeading.current = null;
                heading.focus();
              }
            }}
            tabIndex={-1}
            className="mt-9 rounded-sm text-2xl font-semibold tracking-tight focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            {currentStep.title}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{currentStep.detail}</p>
          <div key={step} className="surface-reveal mt-6">
            {step === 1 ? (
              <div className="space-y-5" aria-busy={isImporting || saving}>
                <AgentsSection
                  environmentId={environmentId}
                  key={agentCheck}
                  onChecked={setAgentsChecked}
                  onImportSourceEnabled={() => scan?.refresh()}
                  label={environmentLabel ?? gt("this computer")}
                />
                <div className="grid gap-1.5">
                  <CoreWorkProfileSelect
                    value={profile}
                    onChange={setChosenProfile}
                    disabled={!writable || saving || isImporting}
                  />
                </div>
              </div>
            ) : step === 4 ? (
              <form
                id="welcome-project"
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void openFirstProject();
                }}
              >
                {ownProjects.length > 0 && !progress.created && (
                  <label className="grid gap-1.5 text-sm font-medium">
                    {zh ? "选择项目" : "Choose a project"}
                    <select
                      className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                      value={chosenExisting?.id ?? ""}
                      disabled={projectBusy}
                      onChange={(event) =>
                        setExisting(
                          ownProjects.find((p) => p.id === event.target.value)?.id ?? null,
                        )
                      }
                    >
                      <option value="">
                        {projectsRoot
                          ? zh
                            ? "新建项目"
                            : "Create a project"
                          : zh
                            ? "请选择项目"
                            : "Select a project"}
                      </option>
                      {ownProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title ?? p.workspaceRoot}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!chosenExisting && projectsRoot && (
                  <label className="grid gap-1.5 text-sm font-medium">
                    {zh ? "项目名称" : "Project name"}
                    <Input
                      aria-label={zh ? "项目名称" : "Project name"}
                      autoComplete="off"
                      maxLength={200}
                      value={progress.name}
                      disabled={projectBusy || Boolean(progress.created)}
                      onChange={(event) =>
                        changeProgress({ ...progress, name: event.target.value })
                      }
                      placeholder={zh ? "例如：我的第一个项目" : "My first project"}
                    />
                    <span className="break-all text-xs font-normal text-muted-foreground">
                      {progress.name.trim()
                        ? getNewProjectPathPreview(projectsRoot, progress.name.trim())
                        : projectsRoot}
                    </span>
                  </label>
                )}
                {!chosenExisting && projectsRoot && supportsInstructions && (
                  <label className="grid gap-1.5 text-sm font-medium">
                    {zh ? "项目备注（选填）" : "Project instructions (optional)"}
                    <Textarea
                      aria-label={zh ? "项目备注" : "Project instructions"}
                      rows={2}
                      maxLength={4000}
                      value={instructions}
                      onChange={(event) => setInstructions(event.target.value)}
                      disabled={projectBusy || Boolean(progress.created)}
                      placeholder={
                        zh
                          ? "写给主对话和执行者，例如「报告用中文，附资料来源」"
                          : "Shared with the main chat and its workers. For example, cite sources in reports."
                      }
                    />
                  </label>
                )}
                <div className="rounded-lg bg-muted/45 px-4 py-3 text-sm">
                  <p className="font-medium">
                    {readyToChat
                      ? zh
                        ? "第一条消息怎么写"
                        : "Your first message"
                      : zh
                        ? "还没有可用的 Agent"
                        : "No agent connected yet"}
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    {readyToChat
                      ? zh
                        ? "告诉主对话你想完成什么。例如「整理这个项目的文件，列出下一步需要我决定的事」。"
                        : "Tell the main chat what you want done. Try “Review the project files and list the next decisions I need to make.”"
                      : zh
                        ? "可以先打开项目，稍后从「设置 → Agent 接入」连接 Agent，再发送第一条消息。"
                        : "You can open a project now. Connect an agent in Settings → Agent connections when you are ready to send your first message."}
                  </p>
                </div>
                {progress.created && (
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="sm"
                    disabled={projectBusy}
                    onClick={() => {
                      setInstructions("");
                      changeProgress({ step: 4, name: "" });
                      setExisting(null);
                      setProjectError("");
                    }}
                  >
                    {zh ? "选择其他项目" : "Choose another project"}
                  </Button>
                )}
              </form>
            ) : step === 3 ? (
              projectImport.candidates.length === 0 &&
              !scan?.data?.truncated &&
              !scanning &&
              scan?.error === null ? (
                <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                  {gt(
                    "No projects or conversations were found. You can add a project folder after opening Core.",
                  )}
                </p>
              ) : (
                <ProjectsSection
                  reviewOnOpen
                  scan={scan}
                  projectImport={projectImport}
                  isImporting={isImporting}
                />
              )
            ) : current ? (
              <div className="space-y-5 rounded-xl border border-border p-5">
                <div className="grid gap-2">
                  <label className="text-sm font-medium" htmlFor="core-setup-main">
                    {gt("Default main chat model")}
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
                {mainModel?.effort?.type === "select" && mainModel.effort.options.length > 0 && (
                  <EffortSelect
                    label={gt("Main chat reasoning effort")}
                    descriptor={mainModel.effort}
                    value={
                      mainEfforts[mainModel.key] ??
                      (typeof savedMainEffort === "string" ? savedMainEffort : "")
                    }
                    disabled={!writable || saving}
                    onChange={(value) =>
                      setMainEfforts((prev) => ({ ...prev, [mainModel.key]: value }))
                    }
                  />
                )}
                <div className="grid gap-2">
                  <label className="text-sm font-medium" htmlFor="core-setup-model">
                    {gt("Model to annotate")}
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
                {current.effort?.type === "select" && current.effort.options.length > 0 && (
                  <EffortSelect
                    label={gt("Worker reasoning effort")}
                    descriptor={current.effort}
                    suggested={current.suggested}
                    value={
                      workerEfforts[current.key] ??
                      settings?.coreModelReasoning?.[current.instanceId]?.[current.slug] ??
                      ""
                    }
                    disabled={!writable || saving}
                    onChange={(value) =>
                      setWorkerEfforts((prev) => ({ ...prev, [current.key]: value }))
                    }
                  />
                )}
                <div className="grid gap-2">
                  <label htmlFor="core-setup-note" className="text-sm font-medium">
                    {gt("My note")}
                  </label>
                  <Textarea
                    id="core-setup-note"
                    rows={3}
                    maxLength={240}
                    disabled={!writable || saving}
                    value={edits[current.key]?.text ?? current.saved}
                    placeholder={gt(
                      "For example, polish research abstracts while keeping terminology and numbers intact",
                    )}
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
                      ? gt("Notes edited for {count} model(s). Finish to save.", { count })
                      : gt("Optional. Switch models to add another note.")}
                  </p>
                </div>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                {gt("No models are ready yet. Go back to connect an agent or continue into Core.")}
              </p>
            )}
          </div>
          {projectError && (
            <p role="alert" className="mt-4 text-sm text-destructive">
              {projectError}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-4 text-sm text-destructive">
              {gt("Setup could not be saved. Your edits are still here. Try again.")}
            </p>
          )}
          {importWarning && step === 3 && (
            <p role="status" className="mt-4 text-sm text-muted-foreground">
              {importWarning}
            </p>
          )}
          <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
            {step > 1 ? (
              <Button variant="ghost-muted" disabled={projectBusy} onClick={() => setStep(1, true)}>
                {gt("Back")}
              </Button>
            ) : null}
            {step === 4 ? (
              <Button
                type="submit"
                form="welcome-project"
                disabled={
                  projectBusy ||
                  !canOperate ||
                  !(progress.created || chosenExisting || (projectsRoot && progress.name.trim()))
                }
              >
                {projectBusy
                  ? zh
                    ? "正在打开…"
                    : "Opening…"
                  : progress.created || chosenExisting
                    ? zh
                      ? "打开主对话"
                      : "Open main chat"
                    : zh
                      ? "创建并打开主对话"
                      : "Create and open chat"}
              </Button>
            ) : step === 3 ? (
              <div className="flex flex-wrap items-center gap-2">
                {(scanning || scan?.error || selectedProjects.length > 0) && (
                  <Button
                    variant="ghost-muted"
                    disabled={isImporting || saving}
                    onClick={() => void finish()}
                  >
                    {gt("Skip import")}
                  </Button>
                )}
                <Button
                  disabled={isImporting || saving || scanning || Boolean(scan?.error && !scan.data)}
                  onClick={continueWithProjects}
                >
                  {isImporting ? gt("Importing…") : continueLabel}
                </Button>
              </div>
            ) : (
              <div className="ms-auto flex flex-wrap justify-end gap-2">
                {step === 1 && agentsChecked === false && (
                  <Button
                    variant="ghost-muted"
                    onClick={() => {
                      setAgentsChecked(null);
                      setAgentCheck((previous) => previous + 1);
                    }}
                  >
                    {gt("Retry agent check")}
                  </Button>
                )}
                {step === 1 && choices.length > 0 && (
                  <Button
                    variant="ghost-muted"
                    disabled={saving || isImporting}
                    onClick={() => setStep(2, true)}
                  >
                    {tx("Models and notes")}
                  </Button>
                )}
                <Button
                  variant={canStartProject ? "outline" : "default"}
                  disabled={projectBusy}
                  onClick={() => void continueAfterSetup()}
                >
                  {saving
                    ? gt("Saving…")
                    : canOperate
                      ? gt("Review projects")
                      : gt("Open Core without importing")}
                </Button>
                {readyToChat && canOperate && config?.scratchWorkspaceRoot && (
                  <Button
                    variant="ghost-muted"
                    disabled={projectBusy}
                    onClick={async () => {
                      if (await saveModelPreferences()) await finish("standalone");
                    }}
                  >
                    {zh ? "直接进入聊天" : "Continue without a project"}
                  </Button>
                )}
                {canStartProject && (
                  <Button disabled={projectBusy} onClick={() => void continueAfterSetup(4)}>
                    {zh ? "开始使用项目" : "Start with a project"}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
