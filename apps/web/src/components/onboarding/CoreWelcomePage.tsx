import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthSettingsWriteScope,
  type CoreWorkProfile,
  type ScopedProjectRef,
  type SelectProviderOptionDescriptor,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  coreModelGuidance,
  coreModelVisible,
  coreReasoningDescriptor,
} from "@t3tools/shared/coreModelGuidance";
import { useId, useState } from "react";
import { useGT } from "gt-react";
import { isHarnessConfig, projectModelName } from "../../deepSeekHarness";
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
  value,
  disabled,
  onChange,
}: {
  label: string;
  descriptor: SelectProviderOptionDescriptor;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const gt = useGT();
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
        <option value="">{gt("Automatic")}</option>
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
  onDone: (project?: ScopedProjectRef) => Promise<void>;
}) {
  const gt = useGT();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [projectSelection, setProjectSelection] = useWelcomeImportSelection(environmentId);
  const [isImporting, setIsImporting] = useState(false);
  const [customSetup, setCustomSetup] = useState(false);
  const [importWarning, setImportWarning] = useState("");
  const holdPageRef = useWelcomeNavigationGuard();
  const [chosenProfile, setChosenProfile] = useState<CoreWorkProfile | null>(null);
  const [mainModelKey, setMainModelKey] = useState("");
  const [mainEfforts, setMainEfforts] = useState<Record<string, string>>({});
  const [workerEfforts, setWorkerEfforts] = useState<Record<string, string>>({});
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
          label:
            model.slug === "default"
              ? `${agentName(p)} · ${gt("Default model")}`
              : projectModelName(model.slug, model.name),
          saved:
            configured?.[model.slug] === undefined
              ? (coreModelGuidance(p.driver, model, harness, profile, gt) ?? "")
              : (configured[model.slug] ?? ""),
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

  async function saveModelPreferences(custom: boolean) {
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
      custom &&
      mainModel &&
      (!existingMain || (mainModel.key === mainModelKey && !sameMain) || changedMainEffort)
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
    if (custom)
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
    if (!writable || (!changedProfile && !selectedMain && !changedWorkers && !(custom && count)))
      return true;
    setSaving(true);
    setError(false);
    holdPageRef.current = true;
    const notes: Record<string, Record<string, string | null>> = {};
    if (custom)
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
          ...(custom && count ? { coreModelUsageNotes: notes } : {}),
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

  async function finish(project?: ScopedProjectRef) {
    holdPageRef.current = true;
    setSaving(true);
    setError(false);
    try {
      await completeOnboarding();
      holdPageRef.current = false;
      await onDone(project);
      setProjectSelection(null);
      return true;
    } catch {
      holdPageRef.current = false;
      setError(true);
      setSaving(false);
      return false;
    }
  }

  const steps = [
    {
      label: gt("Connect agents"),
      title: gt("Connect your local agents"),
      detail: gt(
        "Check your local agents, then choose which projects and conversations to import.",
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
      label: gt("Models"),
      title: gt("Choose your main chat model"),
      detail: gt(
        "Choose a model and reasoning effort for your main chat. You can also suggest an effort and describe suitable tasks for each worker model.",
      ),
    },
  ];
  const orderedSteps = [steps[0]!, steps[2]!, steps[1]!];
  const currentStep = orderedSteps[step - 1]!;
  const nextLabel = gt("Open Core");
  const continueLabel =
    selectedProjects.length === 0
      ? nextLabel
      : selectedProjects.length === 1
        ? gt("Import 1 project and its conversations")
        : gt("Import {count} projects and their conversations", { count: selectedProjects.length });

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
          <ol aria-label={gt("Setup progress")} className="mt-8 flex gap-3">
            {orderedSteps.map(({ label }, i) => (
              <li key={label} className="flex-1" aria-current={step === i + 1 ? "step" : undefined}>
                <div
                  className={`h-1 rounded-full motion-safe:transition-colors ${i < step ? "bg-primary" : "bg-muted"}`}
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
              <div className="space-y-5" aria-busy={isImporting || saving}>
                <AgentsSection
                  environmentId={environmentId}
                  key={agentCheck}
                  onChecked={setAgentsChecked}
                  onImportSourceEnabled={() => scan?.refresh()}
                  label={gt("this computer")}
                />
                <div className="grid gap-1.5">
                  <CoreWorkProfileSelect
                    value={profile}
                    onChange={setChosenProfile}
                    disabled={!writable || saving || isImporting}
                  />
                  <p className="text-xs text-muted-foreground">
                    {gt(
                      "Add notes about each model now with Customize setup, or later in Settings → Project coordination. The main chat uses them when assigning work.",
                    )}
                  </p>
                </div>
              </div>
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
              <Button
                variant="ghost-muted"
                disabled={saving || isImporting}
                onClick={() => setStep(step === 3 && customSetup ? 2 : 1)}
              >
                {gt("Back")}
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
            ) : step === 1 ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost-muted"
                  disabled={saving || isImporting}
                  onClick={() => {
                    setCustomSetup(true);
                    setStep(2);
                  }}
                >
                  {gt("Customize setup")}
                </Button>
                {!projectImport.canWrite ? (
                  <Button
                    disabled={saving || isImporting}
                    onClick={async () => {
                      if (await saveModelPreferences(false)) await finish();
                    }}
                  >
                    {gt("Open Core without importing")}
                  </Button>
                ) : (
                  <>
                    {agentsChecked === false && (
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
                    <Button
                      disabled={saving || isImporting}
                      onClick={async () => {
                        if (await saveModelPreferences(false)) {
                          setCustomSetup(false);
                          setStep(3);
                        }
                      }}
                    >
                      {gt("Review projects")}
                    </Button>
                  </>
                )}
              </div>
            ) : (
              <Button
                disabled={saving}
                onClick={async () => {
                  if (await saveModelPreferences(true)) setStep(3);
                }}
              >
                {saving ? gt("Saving…") : gt("Next")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
