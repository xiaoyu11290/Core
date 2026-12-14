import "~/index.css";
import { page } from "vite-plus/test/browser";
import { setAppearanceMode } from "~/hooks/useTheme";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage } from "../../i18n/messages";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  respond: vi.fn(),
  approvalsAtom: null as unknown,
  allowed: true,
}));

vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => state.allowed,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
vi.mock("../../state/threads", () => ({
  childThreadApprovalsAtom: () => state.approvalsAtom,
  threadEnvironment: { respondToApproval: {} },
}));

import { ChildThreadApprovals } from "./ChildThreadApprovals";

function setup(live = true, script?: string) {
  state.allowed = true;
  state.respond.mockReset();
  state.respond
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Child environment offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  const thread = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("child"),
  };
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    {
      thread,
      title: script ? "赛题附件与现有提交材料核对" : "Compile task",
      approval: {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        detail: script || "Run compiler",
        createdAt: "2026-11-01T00:00:00.000Z",
        responseCapability: live ? "live" : "not_resumable",
      },
    },
  ]);
  return thread;
}

it.each([
  ["Approve", "accept"],
  ["Decline", "decline"],
] as const)(
  "retries a child %s decision from its parent without changing the target",
  async (label, decision) => {
    const thread = setup();
    const parent = { ...thread, threadId: ThreadId.make("parent") };
    await using screen = await render(<ChildThreadApprovals threadRef={parent} />);
    expect(state.respond).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: label, exact: true }).click();
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
    await screen.getByRole("button", { name: label, exact: true }).click();
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
    expect(state.respond).toHaveBeenCalledTimes(2);
    expect(state.respond).toHaveBeenLastCalledWith({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, requestId: RuntimeRequestId.make("approval"), decision },
    });
  },
);

function surface(locale: "en" | "zh-CN", thread: ReturnType<typeof setup>) {
  return (
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => undefined,
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      <ChildThreadApprovals threadRef={thread} />
    </WebI18nContext>
  );
}

it.each(["dark", "light"] as const)(
  "renders visible approval controls in %s, including narrow panes",
  async (theme) => {
    const script = [
      "python3 - <<'PY'",
      "from pathlib import Path",
      "from zipfile import ZipFile",
      "",
      'with ZipFile("附件/赛题要求.zip") as archive:',
      '    submitted = Path("现有提交材料")',
      "    for name in archive.namelist():",
      "        print(name, (submitted / name).exists())",
      "PY",
      "# " + "long-argument-".repeat(30),
    ].join("\n");
    const thread = setup(true, script);
    setAppearanceMode(theme);
    const wide = theme === "dark";
    await page.viewport(wide ? 800 : 320, wide ? 440 : 720);
    await using screen = await render(
      <div className="min-h-screen bg-background p-3">{surface("zh-CN", thread)}</div>,
    );
    const card = screen.container.querySelector("section")!;
    for (const name of ["拒绝", "仅允许一次", "更多审批选项"]) {
      const button = screen.getByRole("button", { name, exact: true });
      await expect.element(button).toBeEnabled();
      const element = button.element();
      const style = getComputedStyle(element);
      expect(element.tagName).toBe("BUTTON");
      expect(parseFloat(style.borderTopWidth)).toBeGreaterThanOrEqual(1);
      expect(style.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(element.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      expect(element.getBoundingClientRect().width).toBeGreaterThanOrEqual(50);
    }
    await expect.element(screen.getByText("需要审批")).toBeVisible();
    const code = card.querySelector<HTMLElement>("[data-approval-detail]")!;
    expect(code.textContent).toBe(script);
    expect(code.scrollHeight).toBeGreaterThan(code.clientHeight);
    expect(code.scrollWidth).toBeLessThanOrEqual(code.clientWidth + 1);
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    const shot = async (name: string) => {
      if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
        await page.screenshot({
          path: `node_modules/.cache/task-timeline/approval-${theme}${name}.png`,
        });
    };
    await shot("");
    await screen.getByRole("button", { name: "更多审批选项" }).click();
    const session = page.getByRole("menuitem", { name: "本次会话始终允许" });
    await expect.element(session).toBeVisible();
    await vi.waitFor(() =>
      expect(session.element().closest('[data-slot="menu-popup"]')?.getAnimations().length).toBe(0),
    );
    await shot("-menu");
    await session.click();
    expect(state.respond).toHaveBeenCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ decision: "acceptForSession" }) }),
    );
  },
);

it("keeps owned approval failure current without repeating a decision", async () => {
  const thread = setup();
  let finish!: (result: ReturnType<typeof AsyncResult.failure>) => void;
  state.respond.mockReset().mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await using screen = await render(surface("en", thread));
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
  await screen.rerender(surface("zh-CN", thread));
  finish(AsyncResult.failure(Cause.fail(null)));
  await expect
    .poll(() => screen.container.querySelector('[role="alert"]')?.textContent)
    .toBe("提交审批决定失败。");
  for (const locale of ["en", "zh-CN", "en"] as const) {
    await screen.rerender(surface(locale, thread));
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent(
        locale === "en" ? "Failed to submit approval decision." : "提交审批决定失败。",
      );
  }
  expect(state.respond).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      threadId: thread.threadId,
      requestId: RuntimeRequestId.make("approval"),
      decision: "accept",
    },
  });
});

it.each(["Failed to submit approval decision.", ""])(
  "preserves raw approval failure %j",
  async (message) => {
    const thread = setup();
    state.respond
      .mockReset()
      .mockResolvedValue(AsyncResult.failure(Cause.fail(new Error(message))));
    await using screen = await render(surface("en", thread));
    await screen.getByRole("button", { name: "Approve", exact: true }).click();
    for (const locale of ["en", "zh-CN", "en"] as const) {
      await screen.rerender(surface(locale, thread));
      await expect.element(screen.getByRole("alert")).toBeInTheDocument();
      await expect
        .poll(() => screen.container.querySelector('[role="alert"]')?.textContent)
        .toBe(message);
    }
    expect(state.respond).toHaveBeenCalledTimes(1);
  },
);

it("keeps interrupted approval silent and allows retry", async () => {
  const thread = setup();
  state.respond.mockReset().mockResolvedValue(AsyncResult.failure(Cause.interrupt()));
  await using screen = await render(surface("en", thread));
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  expect(state.respond).toHaveBeenCalledTimes(1);
});

it.each(["scope", "process"] as const)("does not respond with unavailable %s", async (guard) => {
  const thread = setup(guard !== "process");
  state.allowed = guard !== "scope";
  await using screen = await render(surface("en", thread));
  await expect.element(screen.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
  expect(state.respond).not.toHaveBeenCalled();
});
