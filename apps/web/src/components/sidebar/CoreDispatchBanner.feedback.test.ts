import { CoreProjectError } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { reportCoreDecisionFeedback } from "./CoreDispatchBanner";

it("notifies once for a stale manual choice, never for automatic display or an unrelated RPC failure", () => {
  const notify = vi.fn();
  const queued = AsyncResult.failure(
    Cause.fail(
      new CoreProjectError({
        message: "这个任务有新的用户消息正在排队，旧派单未执行。请先处理新消息，再重新分派。",
      }),
    ),
  );
  const changed = AsyncResult.failure(
    Cause.fail(
      new CoreProjectError({
        message: "派单等待期间收到更新的要求，旧派单未执行。请依据最新消息重新分派。",
      }),
    ),
  );
  reportCoreDecisionFeedback("shown", queued, notify);
  reportCoreDecisionFeedback("cancel", changed, notify);
  reportCoreDecisionFeedback("accept", AsyncResult.success(undefined), notify);
  reportCoreDecisionFeedback(
    "choose",
    AsyncResult.failure(Cause.fail(new CoreProjectError({ message: "internal fixture detail" }))),
    notify,
  );
  expect(notify).not.toHaveBeenCalled();
  reportCoreDecisionFeedback("accept", queued, notify);
  expect(notify.mock.calls).toEqual([["queued"]]);
  reportCoreDecisionFeedback("choose", changed, notify);
  expect(notify.mock.calls).toEqual([["queued"], ["changed"]]);
});

it("explains a lost cancel only for the manual cancel and never reports a successful retry", () => {
  const notify = vi.fn();
  const confirmed = AsyncResult.failure(
    Cause.fail(new CoreProjectError({ message: "这张派单已确认，取消未生效。" })),
  );
  const failed = AsyncResult.failure(
    Cause.fail(new CoreProjectError({ message: "这张派单已标记为失败，无需取消。" })),
  );
  for (const action of ["shown", "accept", "choose"] as const)
    reportCoreDecisionFeedback(action, confirmed, notify);
  reportCoreDecisionFeedback("cancel", AsyncResult.success(undefined), notify);
  reportCoreDecisionFeedback(
    "cancel",
    AsyncResult.failure(Cause.fail(new CoreProjectError({ message: "unexpected backend detail" }))),
    notify,
  );
  expect(notify).not.toHaveBeenCalled();
  reportCoreDecisionFeedback("cancel", confirmed, notify);
  reportCoreDecisionFeedback("cancel", failed, notify);
  expect(notify.mock.calls).toEqual([["cancelConfirmed"], ["cancelFailed"]]);
});
