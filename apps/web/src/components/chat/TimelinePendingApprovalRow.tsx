import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
} from "@t3tools/client-runtime/state/thread-requests";
import { memo, use } from "react";
import { type PendingApproval } from "../../session-logic";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { RuntimeApprovalCard } from "./RuntimeApprovalCard";
import { TimelineRowCtx } from "./timelineRowContext";

export const TimelinePendingApprovalRow = memo(function TimelinePendingApprovalRow({
  approval,
}: {
  approval: PendingApproval;
}) {
  const { locale } = useI18n();
  const { respondingRequestIds, canOperateThread, onRespondToApproval } = use(TimelineRowCtx);
  const canRespond = approval.responseCapability === "live";
  return (
    <RuntimeApprovalCard approval={approval}>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canRespond ? (
          onRespondToApproval ? (
            <ComposerPendingApprovalActions
              requestId={approval.requestId}
              disabled={!canOperateThread}
              isResponding={respondingRequestIds.includes(approval.requestId)}
              canRespond={canRespond}
              options={approval.options}
              onRespondToApproval={onRespondToApproval}
            />
          ) : null
        ) : (
          <span className="text-warning">
            {translateWebSource(
              locale,
              "Provider process is gone. Interrupt or restart the run to respond.",
            )}
          </span>
        )}
        {approval.fullAccessOverride ? (
          <Popover>
            <PopoverTrigger
              openOnHover
              render={<Button size="sm-multiline" variant="outline" className="max-w-full" />}
            >
              {translateWebSource(locale, FULL_ACCESS_OVERRIDE_QUESTION)}
            </PopoverTrigger>
            <PopoverPopup
              aria-label={translateWebSource(locale, FULL_ACCESS_OVERRIDE_QUESTION)}
              tooltipStyle
              side="top"
              className="max-w-[min(22rem,calc(100vw-2rem))] whitespace-normal"
            >
              {translateWebSource(
                locale,
                fullAccessOverrideExplanation(approval.fullAccessOverride),
              )}
            </PopoverPopup>
          </Popover>
        ) : null}
      </div>
    </RuntimeApprovalCard>
  );
});
