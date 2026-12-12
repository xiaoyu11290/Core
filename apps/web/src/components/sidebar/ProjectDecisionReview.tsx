import { CalendarClockIcon, CirclePauseIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import type {
  CoreMemoryBody,
  CoreMemorySummary,
  EnvironmentId,
  ProjectCoordinator,
  ProjectId,
} from "@t3tools/contracts";
import { useI18n } from "~/i18n/WebI18nContext";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";

type Summary = NonNullable<CoreMemorySummary["decision"]>;
type Detail = NonNullable<CoreMemoryBody["decision"]>;

// Store an exclusive boundary so every client stops using the decision at the same instant.
export function decisionDeadline(day: string) {
  if (!day) return null;
  const end = new Date(day + "T00:00:00");
  end.setDate(end.getDate() + 1);
  return Number.isFinite(end.getTime()) && end.getTime() >= 0 ? end.getTime() : null;
}

function localDay(time: number) {
  const date = new Date(time);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function DecisionDeadlineInput({
  day,
  onChange,
  disabled,
}: {
  day: string;
  onChange: (day: string) => void;
  disabled: boolean;
}) {
  const zh = useI18n().locale === "zh-CN";
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {zh ? "有效至" : "Valid through"}
      <input
        type="date"
        min="1970-01-01"
        max="9999-12-31"
        className="min-w-0 rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground tabular-nums focus-visible:outline-ring"
        value={day}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}

export function DecisionBadge({ decision }: { decision: Summary }) {
  const zh = useI18n().locale === "zh-CN";
  if (decision.state === "paused")
    return (
      <span className="inline-flex items-center gap-1">
        <CirclePauseIcon aria-hidden className="size-3.5" />
        {zh ? "已停用" : "Paused"}
      </span>
    );
  if (decision.state === "active" && !decision.reviewDue)
    return decision.expiresAt !== undefined ? (
      <span>
        {zh ? "有效至 " : "Valid through "}
        {localDay(decision.expiresAt - 1)}
      </span>
    ) : null;
  return (
    <span className="inline-flex items-center gap-1 font-medium text-warning-foreground">
      {decision.state === "conflict" ? (
        <TriangleAlertIcon aria-hidden className="size-3.5" />
      ) : (
        <CalendarClockIcon aria-hidden className="size-3.5" />
      )}
      {decision.state === "conflict"
        ? zh
          ? "可能冲突"
          : "Possible conflict"
        : decision.state === "expired"
          ? zh
            ? "已到期"
            : "Expired"
          : zh
            ? "待核对"
            : "Check due"}
    </span>
  );
}

export function DecisionReview({
  decision,
  id,
  projectId,
  environmentId,
  writable,
}: {
  decision: Detail;
  id: string;
  projectId: ProjectId;
  environmentId: EnvironmentId;
  writable: boolean;
}) {
  const zh = useI18n().locale === "zh-CN";
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const [saving, setSaving] = useState(false);
  const savedDay = decision.expiresAt === undefined ? "" : localDay(decision.expiresAt - 1);
  const [day, setDay] = useState(savedDay);
  const paused = decision.state === "paused";
  const expired = decision.state === "expired";
  const { conflicts, conflictRevision } = decision;
  async function apply(reviews: NonNullable<ProjectCoordinator["decisionReviews"]>) {
    if (saving || !writable) return;
    setSaving(true);
    await update({
      environmentId,
      input: { patch: { projectCoordinators: { [projectId]: { decisionReviews: reviews } } } },
    }).finally(() => setSaving(false));
  }
  const due = decision.reviewDue || expired;
  const reviewed = decision.reviewedAt;
  const resolved = decision.state === "active" && !decision.reviewDue;
  return (
    <div className="space-y-2 text-xs leading-relaxed text-muted-foreground">
      {conflicts?.length && conflictRevision ? (
        <div className="space-y-2 rounded-lg border border-warning/25 bg-warning-surface p-3 text-warning-foreground">
          <p className="font-medium">
            {zh
              ? "这些决定可能冲突，核对前暂停引用这组内容。"
              : "Possible conflict. This group is on hold until reviewed."}
          </p>
          <ul className="max-h-44 space-y-1.5 overflow-y-auto">
            {conflicts.map((peer) => (
              <li key={peer.id} className="break-words whitespace-pre-wrap">
                {peer.date && (
                  <time dateTime={peer.date} className="mr-2 tabular-nums">
                    {peer.date.slice(0, 10)}
                  </time>
                )}
                {peer.text}
              </li>
            ))}
          </ul>
          {writable && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="xs"
                variant="outline"
                disabled={saving}
                onClick={() =>
                  void apply({
                    ...Object.fromEntries(
                      conflicts.map((peer) => [peer.id, { paused: true, coexist: null }]),
                    ),
                    [id]: { reviewedAt: Date.now(), coexist: null },
                  })
                }
              >
                {zh ? "只用当前决定" : "Keep only this decision"}
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={saving}
                onClick={() =>
                  void apply(
                    Object.fromEntries(
                      [id, ...conflicts.map((peer) => peer.id)].map((key) => [
                        key,
                        { coexist: conflictRevision, reviewedAt: Date.now() },
                      ]),
                    ),
                  )
                }
              >
                {zh ? "确认可并存" : "Keep together"}
              </Button>
            </div>
          )}
        </div>
      ) : null}
      {paused && (
        <p>
          {zh
            ? "已停止引用，原文和记录仍可查阅。"
            : "Paused. The original decision stays available here."}
        </p>
      )}
      {due && day === savedDay && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-warning-foreground">
            {expired
              ? zh
                ? "到期后已停止引用。可更改有效期或改为长期有效。"
                : "This decision expired. Extend its validity or remove the limit to use it again."
              : zh
                ? "已超过 90 天未核对，决定仍有效。"
                : "Unchecked for 90 days. Still available for recall."}
          </p>
          {writable && (
            <Button
              size="xs"
              variant="outline"
              disabled={saving}
              onClick={() =>
                void apply({
                  [id]: { reviewedAt: Date.now(), ...(expired ? { expiresAt: null } : {}) },
                })
              }
            >
              {expired
                ? zh
                  ? "改为长期有效"
                  : "Remove expiry"
                : zh
                  ? "确认仍适用"
                  : "Confirm still valid"}
            </Button>
          )}
        </div>
      )}
      {resolved && reviewed !== undefined && (
        <p>
          {zh ? "最近核对 · " : "Last checked · "}
          {localDay(reviewed)}
        </p>
      )}
      {writable ? (
        <div className="flex flex-wrap items-center gap-2">
          <DecisionDeadlineInput day={day} onChange={setDay} disabled={saving} />
          {day !== savedDay ? (
            <Button
              size="xs"
              disabled={saving || (!!day && !decisionDeadline(day))}
              onClick={() =>
                void apply({ [id]: { expiresAt: decisionDeadline(day), reviewedAt: Date.now() } })
              }
            >
              {day ? (zh ? "保存有效期" : "Save expiry") : zh ? "改为长期有效" : "Remove expiry"}
            </Button>
          ) : day && !expired ? (
            <Button size="xs" variant="ghost-muted" disabled={saving} onClick={() => setDay("")}>
              {zh ? "清除日期" : "Clear date"}
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            disabled={saving}
            onClick={() => void apply({ [id]: { paused: !paused, coexist: null } })}
          >
            {paused ? (zh ? "重新启用" : "Resume") : zh ? "停用此决定" : "Pause decision"}
          </Button>
        </div>
      ) : (
        decision.expiresAt !== undefined && (
          <p>
            {zh ? "有效至 " : "Valid through "}
            {savedDay}
          </p>
        )
      )}
    </div>
  );
}
