import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { coreModelVisible } from "@t3tools/shared/coreModelGuidance";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { projectModelName } from "../../deepSeekHarness";
import { completeOnboarding } from "../../onboarding/firstRun";
import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { CoreMark } from "../CoreMark";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { AgentsSection } from "./WelcomePage";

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
  const [step, setStep] = useState<1 | 2>(1);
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
  const count = Object.keys(edits).length;

  async function finish() {
    if (saving) return;
    setSaving(true);
    setError(false);
    try {
      if (count) {
        const notes: Record<string, Record<string, string | null>> = {};
        for (const edit of Object.values(edits)) {
          (notes[edit.instanceId] ??= {})[edit.slug] = edit.text.trim() || null;
        }
        const result = await update({
          environmentId,
          input: { patch: { coreModelUsageNotes: notes } },
        });
        if (result._tag === "Failure") throw new Error("notes");
      }
      await completeOnboarding();
      await onDone();
    } catch {
      setError(true);
      setSaving(false);
    }
  }

  const labels = zh ? ["连接 Agent", "模型备注"] : ["Connect agents", "Model notes"];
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
            {labels.map((label, i) => (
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
          <h1 className="mt-9 text-2xl font-semibold tracking-tight">
            {step === 1
              ? zh
                ? "连接本机 Agent"
                : "Connect your local agents"
              : zh
                ? "给常用模型加备注"
                : "Add notes to your go-to models"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {step === 1
              ? zh
                ? "Core 会检测这台 Mac 上的 Agent。使用已有账号，也可以稍后在设置中连接。"
                : "Core checks this Mac for agents. Use an existing account or connect one later in Settings."
              : zh
                ? "写下你希望什么时候调用这个模型。主会话会在所有项目中参考你的备注，每个项目仍可单独调整。"
                : "Tell Core when to use each model. Your notes guide all projects, and individual projects can override them."}
          </p>
          <div className="mt-6">
            {step === 1 ? (
              <AgentsSection environmentId={environmentId} label={zh ? "这台 Mac" : "this Mac"} />
            ) : current ? (
              <div className="space-y-5 rounded-xl border border-border p-5">
                <div className="grid gap-2">
                  <label className="text-sm font-medium" htmlFor="core-setup-model">
                    {zh ? "常用模型" : "Model"}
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
          <div className="mt-7 flex items-center justify-between gap-3">
            {step === 2 ? (
              <Button variant="ghost-muted" disabled={saving} onClick={() => setStep(1)}>
                {zh ? "上一步" : "Back"}
              </Button>
            ) : (
              <span />
            )}
            <Button disabled={saving} onClick={step === 1 ? () => setStep(2) : () => void finish()}>
              {step === 1
                ? zh
                  ? "下一步"
                  : "Next"
                : saving
                  ? zh
                    ? "正在保存…"
                    : "Saving…"
                  : zh
                    ? "完成，进入 Core"
                    : "Finish and open Core"}
            </Button>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
