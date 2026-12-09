import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ContextHandoffBudgetError,
  makeProviderFailure,
} from "@t3tools/provider-core/server/failure";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage } from "../../i18n/messages";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../../session-logic";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { presentTimelineWorkEntry } from "./timelineOwnedPresentation";
import { describe, expect, it } from "vite-plus/test";

import {
  ThreadErrorBanner,
  dismissThreadErrorBannerForSession,
  getThreadErrorBannerKey,
  getThreadErrorBannerMessage,
  isThreadErrorBannerDismissedForSession,
  shouldShowThreadErrorBanner,
} from "./ThreadErrorBanner";

describe("getThreadErrorBannerMessage", () => {
  it("extracts a readable nested message without trimming its whitespace", () => {
    const message =
      "  This model is not supported with a ChatGPT account.\nChoose another model.  ";
    const error = ` \n${JSON.stringify({ error: { message, code: "unsupported_model" } })}\t `;

    expect(getThreadErrorBannerMessage(error)).toBe(message);
  });

  it("keeps the diagnostics when the nested message is blank", () => {
    const error = JSON.stringify({ error: { message: " \n\t ", code: "unsupported_model" } });

    expect(getThreadErrorBannerMessage(error)).toBe(error);
  });
});

describe("ThreadErrorBanner", () => {
  it("reappears for different diagnostics with the same headline on the same thread", () => {
    const firstError = JSON.stringify({ error: { message: "Turn failed", code: "first" } });
    const secondError = JSON.stringify({ error: { message: "Turn failed", code: "second" } });
    const dismissedKey = getThreadErrorBannerKey("env:thread-b", firstError);
    dismissThreadErrorBannerForSession(dismissedKey);
    const newErrorKey = getThreadErrorBannerKey("env:thread-b", secondError);

    expect(isThreadErrorBannerDismissedForSession(dismissedKey)).toBe(true);
    expect(isThreadErrorBannerDismissedForSession(newErrorKey)).toBe(false);
    expect(
      shouldShowThreadErrorBanner(
        "env:thread-b",
        secondError,
        isThreadErrorBannerDismissedForSession(newErrorKey),
      ),
    ).toBe(true);
  });
});

function renderFailureBanner(failure: OrchestrationV2ProviderFailure, locale: "en" | "zh-CN") {
  return renderToStaticMarkup(
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => undefined,
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      <ThreadErrorBanner
        error={failure.message}
        errorCode={failure.code}
        errorClass={failure.class}
      />
    </WebI18nContext>,
  );
}

describe("blocked context transfer in chat", () => {
  it.each([
    {
      legacy: false,
      code: "core_handoff_context_limit",
      english: /larger.context/i,
      chinese: "上下文窗口",
    },
    {
      legacy: true,
      code: "core_handoff_summary_unavailable",
      english: /earlier summary/i,
      chinese: "先前的摘要",
    },
  ])(
    "shows the same actionable, owned reason on the timeline and banner: $code",
    ({ legacy, code, english, chinese }) => {
      const guard = legacy
        ? new ContextHandoffBudgetError({ reason: "unreadable_summary" })
        : new ContextHandoffBudgetError();
      const failure = makeProviderFailure({
        cause: Cause.fail(new Error("private wrapper", { cause: guard })),
        class: "provider_error",
      });
      expect(failure.code).toBe(code);
      const fixture = makeStreamingTimelineFixture();
      const user = fixture.visibleTurnItems[3]!;
      const error = {
        ...fixture.base("budget-error", fixture.runId, 6),
        type: "error" as const,
        status: "failed" as const,
        title: "Provider error",
        failure,
      };
      const rows = deriveTimelineEntriesFromVisibleTurnItems({
        visibleTurnItems: [user, { ...user, position: 1, item: error, sourceItemId: error.id }],
        optimisticMessages: [],
      });
      expect(rows[0]).toMatchObject({
        kind: "message",
        message: { role: "user", text: "Continue" },
      });
      const row = rows[1];
      if (row?.kind !== "work") throw new Error("Expected the terminal error row");
      for (const locale of ["en", "zh-CN"] as const) {
        const visible = presentTimelineWorkEntry(row.entry, locale);
        const html = renderFailureBanner(failure, locale);
        expect(html).not.toContain("private wrapper");
        if (locale === "en") {
          expect(visible.detail).toMatch(english);
          expect(html).toMatch(english);
        } else {
          expect(visible.detail).toContain(chinese);
          expect(visible.detail).toContain("缩短");
          expect(html).toContain(visible.detail);
        }
      }
      const upstream = [
        { message: failure.message },
        { message: failure.message, code },
        { cause: { _tag: "ContextHandoffBudgetError", reason: "unreadable_summary", code } },
      ].map((input) => makeProviderFailure({ ...input, class: "provider_error" }));
      expect(upstream.every((foreign) => foreign.code !== code)).toBe(true);
      for (const foreign of [
        ...upstream,
        { ...failure, class: "transport_error" as const },
        { ...failure, message: "Upstream diagnostic: " + failure.message },
        {
          ...failure,
          code: null,
          message:
            "The request leaves too little context for a provider handoff. Shorten the request or use a larger-context model; the current request has not been truncated.",
        },
      ]) {
        const item = { ...error, failure: foreign };
        const untouched = presentTimelineWorkEntry(
          { ...row.entry, projectedItem: { ...user, item } },
          "zh-CN",
        );
        expect(untouched.detail).toBe(foreign.message);
        expect(renderFailureBanner(foreign, "zh-CN")).toContain(foreign.message);
      }
    },
  );
});
