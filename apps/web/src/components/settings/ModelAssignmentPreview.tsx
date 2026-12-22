import { useDeferredValue, useState } from "react";
import { rankCoreWorkerNotes } from "@t3tools/shared/coreWorkerNotes";
import { useI18n } from "../../i18n/WebI18nContext";
import { Textarea } from "../ui/textarea";
import { Button } from "../ui/button";

export interface PreviewNote {
  instanceId: string;
  model: string;
  note: string;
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
  const task = useDeferredValue(sample.trim());
  const pending = task !== sample.trim();
  const { rows } = task && !pending ? rankCoreWorkerNotes(notes, task) : { rows: [] };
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
        {!notes.length
          ? zh
            ? "先给已启用的模型保存一条分工备注，再来试试。"
            : "Save a note for an enabled model to try a task."
          : zh
            ? "在本地匹配已启用模型的已保存备注，不调用模型。实际派单还会考虑上下文和额度。"
            : "Matches saved notes for enabled models locally. No model calls. Real assignments also consider context and quota."}
      </p>
      {notes.length > 0 && (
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
      {task && !pending && notes.length > 0 && (
        <div className="grid gap-2" aria-live="polite">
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
            <div
              key={JSON.stringify([item.instanceId, item.model])}
              className="flex items-start gap-2"
            >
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
