import { useDeferredValue, useState } from "react";
import { rankCoreWorkerNotes } from "@t3tools/shared/coreWorkerNotes";
import { useI18n } from "../../i18n/WebI18nContext";
import { Textarea } from "../ui/textarea";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { useModelNoteDrafts } from "./ModelNoteInput";

export interface PreviewNote {
  id: string;
  instanceId: string;
  model: string;
  note: string;
  fallback: string;
  label: string;
}

export function ModelAssignmentPreview({
  notes,
  onView,
}: {
  notes: readonly PreviewNote[];
  onView: (item: PreviewNote) => void;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [sample, setSample] = useState("");
  const [includeDrafts, setIncludeDrafts] = useState(true);
  const drafts = useModelNoteDrafts();
  const changes = useDeferredValue(drafts);
  const task = useDeferredValue(sample.trim());
  const pending = task !== sample.trim() || drafts !== changes;
  const edited = notes.map((item) => {
    const draft = changes[item.id];
    if (draft === undefined) return item;
    const note = draft.trim() || item.fallback;
    return note === item.note ? item : { ...item, note };
  });
  const draftLabel = zh ? "包含未保存的修改" : "Include unsaved changes";
  const changed = edited.some((item, i) => item !== notes[i]);
  const candidates = (includeDrafts ? edited : notes).filter((item) => item.note);
  const canTry = changed || candidates.length > 0;
  const { rows } = task ? rankCoreWorkerNotes(candidates, task) : { rows: [] };
  const first = rows[0];
  const matches = first?.reason ? rows.filter((r) => r.score === first.score) : [];
  const reasons = {
    model: zh ? "指定了模型" : "Model named",
    provider: zh ? "指定了接入" : "Provider named",
    action: zh ? "任务类型匹配" : "Requested work",
    topic: zh ? "专长匹配" : "Specialty",
    keyword: zh ? "关键词匹配" : "Keyword",
  };
  return (
    <section
      aria-label={zh ? "分工预览" : "Assignment preview"}
      className="grid min-w-0 gap-2 rounded-lg border border-border/70 p-3"
    >
      <p className="text-xs leading-relaxed text-muted-foreground">
        {!canTry
          ? zh
            ? "先给已启用的模型写一条分工备注，草稿也能试。"
            : "Write a note for an enabled model to try a task. A draft works too."
          : zh
            ? "本地试排，不调用模型。实际派单使用已保存的备注，还会考虑上下文和额度。"
            : "Local preview with no model calls. Assignments use saved notes, context and available quota."}
      </p>
      {changed && (
        <label className="flex w-fit cursor-pointer items-center gap-2 text-xs">
          <Switch
            aria-label={draftLabel}
            checked={includeDrafts}
            onCheckedChange={setIncludeDrafts}
          />
          {draftLabel}
        </label>
      )}
      {canTry && (
        <Textarea
          aria-label={zh ? "测试任务" : "Sample task"}
          placeholder={
            zh ? "例如，把这段报错翻译成中文" : "For example, translate this error message"
          }
          value={sample}
          rows={2}
          spellCheck={false}
          onChange={(event) => setSample(event.target.value)}
        />
      )}
      {task && canTry && (
        <div className="grid gap-2" aria-live="polite" aria-busy={pending}>
          <p className="text-xs font-medium">
            {!matches.length
              ? zh
                ? "没有明确匹配"
                : "No clear match"
              : matches.length > 1
                ? zh
                  ? "并列匹配"
                  : "Tied matches"
                : zh
                  ? "优先匹配"
                  : "Top match"}
          </p>
          {matches.map(({ item, reason }) => (
            <div key={item.id} className="flex items-start gap-2">
              <div className="min-w-0 flex-1 text-sm wrap-anywhere">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span>{item.label}</span>
                  {reason && (
                    <span className="text-xs text-muted-foreground">{reasons[reason]}</span>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{item.note}</p>
              </div>
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={pending}
                aria-label={zh ? `查看 ${item.label} 的备注` : `View note for ${item.label}`}
                onClick={() => onView(item)}
              >
                {zh ? "查看备注" : "View note"}
              </Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
