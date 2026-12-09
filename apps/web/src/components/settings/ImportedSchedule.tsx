import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { ScheduledTaskId, type EnvironmentId, type NativeDataEntry } from "@t3tools/contracts";
import { readNativeSchedule } from "@t3tools/shared/nativeScheduleImport";
import { useState } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { useProjects } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
export function ImportedSchedule({
  environmentId,
  record,
  body,
}: {
  environmentId: EnvironmentId;
  record: NativeDataEntry;
  body: string;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const parsed = readNativeSchedule(body);
  const projects = useProjects().filter(
    (p) => p.environmentId === environmentId && !p.isScratch && !p.archivedAt,
  );
  const [selected, setSelected] = useState(
    () => projects.find((p) => parsed?.cwds.includes(p.workspaceRoot))?.id,
  );
  const save = useAtomCommand(serverEnvironment.upsertScheduledTask, { reportFailure: true });
  const allowed = useAtomValue(serverEnvironment.upsertScheduledTask.permissionAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const native = providers.find((p) => p.enabled && p.models.some((m) => m.slug === parsed?.model));
  const target =
    native && parsed?.model
      ? { instanceId: native.instanceId, model: parsed.model }
      : config?.settings.defaultModelSelection;
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = ScheduledTaskId.make("imported-" + record.id);
  if (!parsed?.schedule)
    return (
      <p className="text-sm text-muted-foreground">
        {zh
          ? "此时间规则需手动配置，原始任务定义见下方。"
          : "Configure this schedule manually using the original definition below."}{" "}
        <Link to="/settings/scheduled-tasks" search={{ environmentId }} className="underline">
          {zh ? "打开定时任务" : "Open scheduled tasks"}
        </Link>
      </p>
    );
  if (saved)
    return (
      <Link
        to="/settings/scheduled-tasks"
        search={{ environmentId, taskId: id }}
        className="text-sm underline"
      >
        {zh ? "查看已保存的定时任务" : "View saved scheduled task"}
      </Link>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={selected ?? null}
        onValueChange={(value) => setSelected(projects.find((p) => p.id === value)?.id)}
        items={projects.map((p) => ({ value: p.id, label: p.title }))}
      >
        <SelectTrigger size="sm" aria-label={zh ? "目标项目" : "Destination project"}>
          <SelectValue placeholder={zh ? "选择目标项目" : "Choose a project"} />
        </SelectTrigger>
        <SelectPopup>
          {projects.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.title}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <Button
        size="sm"
        variant="outline"
        disabled={!allowed || !target || !selected || busy}
        onClick={async () => {
          if (!parsed.schedule || !target || !selected) return;
          setBusy(true);
          setError("");
          try {
            const r = await save({
              environmentId,
              input: {
                id,
                createOnly: true,
                title: parsed.title,
                prompt: parsed.prompt,
                schedule: parsed.schedule,
                projectId: selected,
                enabled: false,
                workspaceStrategy: { type: "root" },
                modelSelection: target,
                runtimeMode: "approval-required",
                interactionMode: "default",
              },
            });
            if (r._tag === "Success") setSaved(true);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
          }
          setBusy(false);
        }}
      >
        {zh ? "保存为暂停的计划" : "Save paused schedule"}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!target && (
        <Link
          to="/settings/models"
          search={{ machine: environmentId }}
          className="text-xs underline"
        >
          {zh ? "设置默认模型" : "Set a default model"}
        </Link>
      )}
    </div>
  );
}
