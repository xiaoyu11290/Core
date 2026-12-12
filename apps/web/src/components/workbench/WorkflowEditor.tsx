import { useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, PlusIcon, Trash2Icon } from "lucide-react";
import type { CoreWorkflowDefinition } from "@t3tools/contracts";
import { workflowIssue } from "@t3tools/shared/coreWorkflows";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { type WorkflowUi, type Template, WorkflowModelSelect } from "./WorkflowControls";

type Step = CoreWorkflowDefinition["steps"][number];
function emptyStep(dependency?: string): Step {
  return {
    id: randomUUID(),
    title: "",
    goal: "",
    deliverable: "",
    acceptance: "",
    dependsOn: dependency ? [dependency] : [],
    model: null,
    review: true,
  };
}
export function WorkflowEditor({
  ui,
  template,
  copy,
  onDone,
  close,
}: {
  ui: WorkflowUi;
  template?: Template | undefined;
  copy: boolean;
  onDone: (id: string) => void;
  close: () => void;
}) {
  const { zh } = ui;
  const edit = !!template && !copy && !template.builtin;
  const [definition, setDefinition] = useState<CoreWorkflowDefinition>(() => ({
    name: template
      ? edit
        ? template.name
        : template.name.slice(0, 70) + (zh ? " 副本" : " copy")
      : "",
    description: template?.description ?? "",
    steps: template?.steps ?? [emptyStep()],
  }));
  const [expanded, setExpanded] = useState<string | null>(definition.steps[0]!.id);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const change = (fields: Partial<CoreWorkflowDefinition>) => {
    setDefinition({ ...definition, ...fields });
    setDirty(true);
    setDiscard(false);
    setMessage(null);
  };
  const changeStep = (id: string, fields: Partial<Step>) =>
    change({ steps: definition.steps.map((s) => (s.id === id ? { ...s, ...fields } : s)) });
  const move = (i: number, delta: number) => {
    const steps = [...definition.steps];
    const [step] = steps.splice(i, 1);
    steps.splice(i + delta, 0, step!);
    change({ steps });
  };
  const remove = (step: Step) => {
    const consumer = definition.steps.find((s) => s.dependsOn.includes(step.id));
    if (consumer) {
      setMessage(
        zh
          ? `「${consumer.title || "其他步骤"}」仍在使用这个步骤的结果，请先取消该依赖。`
          : "Remove the dependency from the consuming step first.",
      );
      return;
    }
    const steps = definition.steps.filter((s) => s.id !== step.id);
    change({ steps });
    if (step.id === expanded) setExpanded(steps[0]?.id ?? null);
  };
  const cancel = () => {
    if (ui.busy) return;
    if (dirty) setDiscard(true);
    else close();
  };
  const save = async () => {
    const issue = workflowIssue(definition);
    if (issue) {
      setMessage(issue);
      return;
    }
    const result = await ui.submit({
      action: "save",
      definition,
      ...(edit ? { templateId: template.id, revision: template.revision } : { revision: 0 }),
    });
    if (result?.templateId) onDone(result.templateId);
  };
  const fields = [
    ["goal", zh ? "步骤目标" : "Goal"],
    ["deliverable", zh ? "交付物" : "Deliverable"],
    ["acceptance", zh ? "验收条件" : "Acceptance criteria"],
  ] as const;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogPopup className="max-w-2xl" showCloseButton={!ui.busy}>
        <DialogHeader>
          <DialogTitle>
            {edit ? (zh ? "编辑模板" : "Edit template") : zh ? "新建模板" : "New template"}
          </DialogTitle>
          <DialogDescription>
            {zh
              ? "没有前置依赖的步骤可同时执行。指定互不冲突的文件，设置需要人工验收的节点。"
              : "Independent steps can run together. Use separate outputs and choose where review is required."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="grid gap-1.5 text-sm font-medium">
            {zh ? "模板名称" : "Template name"}
            <Input
              value={definition.name}
              maxLength={80}
              disabled={ui.busy}
              onChange={(e) => change({ name: e.currentTarget.value })}
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {zh ? "用途说明" : "Description"}
            <Input
              value={definition.description}
              maxLength={400}
              disabled={ui.busy}
              onChange={(e) => change({ description: e.currentTarget.value })}
            />
          </label>
          <div className="space-y-2">
            {definition.steps.map((step, index) => {
              const label = step.title || `${zh ? "步骤" : "Step"} ${index + 1}`;
              const open = expanded === step.id;
              return (
                <section key={step.id} className="rounded-xl border border-border/80">
                  <div className="flex flex-wrap items-center gap-1 p-2">
                    <button
                      type="button"
                      aria-expanded={open}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-start text-sm font-medium hover:bg-muted"
                      onClick={() => setExpanded(open ? null : step.id)}
                    >
                      <ChevronDownIcon
                        className={`size-3.5 shrink-0 text-muted-foreground ${open ? "" : "-rotate-90"}`}
                      />
                      <span className="truncate">
                        {index + 1}. {label}
                      </span>
                    </button>
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      disabled={ui.busy || index === 0}
                      aria-label={(zh ? "上移 " : "Move up ") + label}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      disabled={ui.busy || index === definition.steps.length - 1}
                      aria-label={(zh ? "下移 " : "Move down ") + label}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      variant="ghost-destructive"
                      size="icon-xs"
                      aria-label={(zh ? "移除 " : "Remove ") + label}
                      disabled={ui.busy || definition.steps.length === 1}
                      onClick={() => remove(step)}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                  {open && (
                    <fieldset
                      disabled={ui.busy}
                      className="grid min-w-0 gap-3 border-t border-border/65 p-3 text-sm"
                    >
                      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                        <label className="grid min-w-0 gap-1.5">
                          {zh ? "步骤名称" : "Step name"}
                          <Input
                            value={step.title}
                            maxLength={80}
                            onChange={(e) => changeStep(step.id, { title: e.currentTarget.value })}
                          />
                        </label>
                        <div className="grid min-w-0 gap-1.5">
                          <span>{zh ? "执行模型" : "Model"}</span>
                          <WorkflowModelSelect
                            automatic
                            ui={ui}
                            label={zh ? "执行模型" : "Model"}
                            model={step.model}
                            change={(model) => changeStep(step.id, { model })}
                          />
                        </div>
                      </div>
                      {fields.map(([key, text]) => (
                        <label key={key} className="grid gap-1.5">
                          {text}
                          <Textarea
                            rows={2}
                            value={step[key]}
                            maxLength={1200}
                            onChange={(e) => changeStep(step.id, { [key]: e.currentTarget.value })}
                          />
                        </label>
                      ))}
                      {definition.steps.length > 1 && (
                        <fieldset className="min-w-0">
                          <legend className="mb-1.5">{zh ? "等待以下步骤完成" : "Wait for"}</legend>
                          <div className="flex flex-wrap gap-x-4 gap-y-2">
                            {definition.steps.map((source, i) =>
                              source.id === step.id ? null : (
                                <label
                                  className="flex min-w-0 items-center gap-1.5 text-xs"
                                  key={source.id}
                                >
                                  <Checkbox
                                    checked={step.dependsOn.includes(source.id)}
                                    onCheckedChange={(checked) =>
                                      changeStep(step.id, {
                                        dependsOn: checked
                                          ? [...step.dependsOn, source.id]
                                          : step.dependsOn.filter((id) => id !== source.id),
                                      })
                                    }
                                  />
                                  <span className="wrap-anywhere">
                                    {i + 1}. {source.title || (zh ? "未命名" : "Untitled")}
                                  </span>
                                </label>
                              ),
                            )}
                          </div>
                        </fieldset>
                      )}
                      <label className="flex items-center gap-2 text-xs">
                        <Checkbox
                          checked={step.review}
                          onCheckedChange={(checked) => changeStep(step.id, { review: checked })}
                        />
                        {zh ? "等我验收通过后再交接" : "Require my approval before handoff"}
                      </label>
                    </fieldset>
                  )}
                </section>
              );
            })}
            <Button
              variant="outline"
              size="sm"
              disabled={ui.busy || definition.steps.length >= 12}
              onClick={() => {
                const step = emptyStep(definition.steps.at(-1)?.id);
                change({ steps: [...definition.steps, step] });
                setExpanded(step.id);
              }}
            >
              <PlusIcon />
              {zh ? "添加步骤" : "Add step"}
            </Button>
          </div>
        </DialogPanel>
        <DialogFooter>
          {discard ? (
            <>
              <div className="flex-1 text-sm">
                {zh ? "放弃未保存的修改？" : "Discard unsaved changes?"}
              </div>
              <Button size="sm" variant="outline" onClick={() => setDiscard(false)}>
                {zh ? "继续编辑" : "Keep editing"}
              </Button>
              <Button size="sm" variant="destructive" onClick={close}>
                {zh ? "放弃修改" : "Discard"}
              </Button>
            </>
          ) : (
            <>
              {(message || ui.error) && (
                <p role="alert" className="flex-1 text-xs text-destructive">
                  {message || ui.error}
                </p>
              )}
              <Button size="sm" variant="outline" disabled={ui.busy} onClick={cancel}>
                {zh ? "取消" : "Cancel"}
              </Button>
              <Button size="sm" disabled={ui.busy || !ui.allowed} onClick={() => void save()}>
                {zh ? "保存模板" : "Save template"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
