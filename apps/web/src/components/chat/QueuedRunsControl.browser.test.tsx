import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  formatComposerContextReference,
  toComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, type Atom, AtomRegistry } from "effect/reactivity";
import { Profiler, useState, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  threadState: null as unknown as Atom.Writable<AsyncResult.AsyncResult<EnvironmentThreadState>>,
  workflow: null as unknown,
  commands: { send: async (_name: string, _input: unknown) => undefined },
}));

vi.mock(import("@t3tools/client-runtime/state/thread-workflows"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    deriveThreadQueueWorkflowState: (projection) =>
      (state.workflow as ReturnType<typeof actual.deriveThreadQueueWorkflowState> | null) ??
      actual.deriveThreadQueueWorkflowState(projection),
  };
});

vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  // The linked environment is connected, but its thread is not in the loaded shell.
  useQuietThreadShell: ((target: { readonly environmentId: string } | null) =>
    target === null || target.environmentId === "environment:linked"
      ? null
      : { title: "Release lead" }) as never,
}));

vi.mock(import("../../state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: ((environmentId: string | null) =>
    environmentId === "environment:linked" ? { environmentId } : null) as never,
}));

vi.mock(import("../../state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({
    data: { tasks: [{ id: "task:webhook", title: "PR dispatcher" }] },
  })) as never,
}));

// The thread detail atoms are real, fed by one state atom the test writes.
vi.mock(import("../../state/threads"), async (importOriginal) => {
  const { createEnvironmentThreadDetailAtoms, EMPTY_ENVIRONMENT_THREAD_STATE } =
    await import("@t3tools/client-runtime/state/threads");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const { makeThreadProjectionFixture } = await import("../../test-fixtures");
  state.threadState = Atom.make<AsyncResult.AsyncResult<EnvironmentThreadState>>(
    AsyncResult.success({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some(makeThreadProjectionFixture()),
    }),
  ).pipe(Atom.keepAlive);
  return {
    ...(await importOriginal()),
    environmentThreadDetails: createEnvironmentThreadDetailAtoms(() => state.threadState),
  };
});

vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: ((command: { label: string }) => (input: unknown) =>
    state.commands.send(command.label, input)) as never,
}));

vi.mock(import("../../assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrls: ((_environmentId: never, resources: ReadonlyArray<{ attachmentId: string }>) =>
    resources.map((resource) => `https://assets.test/${resource.attachmentId}`)) as never,
}));

import "~/index.css";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";

import { act, render as renderUi } from "../../../test/render";
import { makeStreamingTimelineFixture, makeThreadProjectionFixture } from "../../test-fixtures";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage, translateWebSource } from "../../i18n/messages";
import { ComposerPrimaryActions } from "./ComposerPrimaryActions";
import { QueuedRunsControl } from "./QueuedRunsControl";
import { ExpandedImageDialog } from "./ExpandedImageDialog";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

function setup() {
  state.workflow = null;
}

const baseProps = {
  environmentId: "environment:test" as never,
  optimisticMessages: [],
  threadId: "thread:test" as never,
  editingRunId: null,
  editBlockedReason: null,
  onEditQueuedRun: () => undefined,
  onCancelEdit: () => undefined,
  timestampFormat: "locale",
  onOpenThread: () => undefined,
  onImageExpand: () => undefined,
} satisfies ComponentProps<typeof QueuedRunsControl>;

async function renderQueue(props: Partial<ComponentProps<typeof QueuedRunsControl>> = {}) {
  return renderUi(<QueuedRunsControl {...baseProps} {...props} />);
}

it.each([false, true])(
  "opens queued images in the existing gallery, pending=%s",
  async (pending) => {
    setup();
    const attachments = ["first.png", "second.png"].map((name) => ({
      type: "image" as const,
      id: name,
      name,
      mimeType: "image/png",
      sizeBytes: 128,
    }));
    state.workflow = {
      activeRun: null,
      queuedRuns: pending
        ? []
        : [
            {
              run: { id: "run:queued", userMessageId: "message:queued" },
              text: "Later",
              attachments,
            },
          ],
    };
    function QueueWithGallery() {
      const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
      return (
        <>
          <QueuedRunsControl
            {...baseProps}
            optimisticMessages={
              pending
                ? [
                    {
                      id: MessageId.make("message:pending"),
                      inputIntent: "queued_turn",
                      text: "Later",
                      attachments: attachments.map((attachment) => ({
                        ...attachment,
                        previewUrl: `https://assets.test/${attachment.id}`,
                      })),
                    },
                  ]
                : []
            }
            onImageExpand={setPreview}
          />
          {preview ? (
            <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />
          ) : null}
        </>
      );
    }
    await using _screen = await renderUi(<QueueWithGallery />);

    await page.getByRole("button", { name: "Preview second.png", exact: true }).click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect.element(page.getByText("second.png (2/2)", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Previous media", exact: true }).click();
    await expect.element(page.getByText("first.png (1/2)", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close image preview", exact: true }).click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(page.getByText("Later", { exact: true })).toBeVisible();
  },
);

it("previews assistant quotes as readable text and preserves the citation when editing", async () => {
  setup();
  const quotedText = "Cache the parsed config per worktree.";
  const quote = serializeAssistantCitation({
    version: 1,
    environmentId: EnvironmentId.make("environment:test"),
    threadId: ThreadId.make("thread:test"),
    messageId: MessageId.make("message:assistant"),
    text: quotedText,
    start: 0,
    end: quotedText.length,
    prefix: "",
    suffix: "",
  });
  const quoteAndText = `${quote}\n\nWhy per worktree?`;
  const inlineImage = formatComposerContextReference({
    kind: "image",
    contextId: toComposerContextId("header"),
    label: "header.png",
  });
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: "run:quote-only", userMessageId: "message:quote-only" },
        text: quote,
        attachments: [],
      },
      {
        run: { id: "run:quote-and-text", userMessageId: "message:quote-and-text" },
        text: quoteAndText,
        attachments: [],
      },
      {
        run: { id: "run:inline-image", userMessageId: "message:inline-image" },
        text: `Make the header look like ${inlineImage} and keep the logo.`,
        attachments: [{ type: "image", id: "attachment:header", name: "header.png" }],
      },
    ],
  };
  const onEditQueuedRun = vi.fn();
  await using _screen = await renderQueue({ onEditQueuedRun });

  await expect.element(page.getByText(quotedText, { exact: true })).toBeVisible();
  await expect
    .element(page.getByText(`${quotedText} Why per worktree?`, { exact: true }))
    .toBeVisible();
  await expect
    .element(
      page.getByText("Make the header look like header.png and keep the logo.", { exact: true }),
    )
    .toBeVisible();

  await page.getByRole("button", { name: "Edit queued message", exact: true }).nth(1).click();
  expect(onEditQueuedRun).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ text: quoteAndText }),
  );
});

it("shows who sent a queued message and folds automation and agent prompts", async () => {
  setup();
  const message = (id: string, fields: Record<string, unknown>) => ({
    id,
    role: "user",
    createdAt: DateTime.makeUnsafe("2026-10-27T12:00:00.000Z"),
    ...fields,
  });
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      [
        "run:automation",
        "GitHub labeled a pull request.\nFollow the runbook.",
        {
          createdBy: "agent",
          scheduledTaskId: "task:webhook",
        },
      ],
      [
        "run:agent",
        "Review finished.",
        {
          createdBy: "agent",
          creationSource: "provider",
          senderThreadId: "thread:lead",
        },
      ],
      [
        "run:linked",
        "Linked review finished.",
        {
          createdBy: "agent",
          creationSource: "mcp",
          linkedSender: {
            environmentId: "environment:linked",
            threadId: "thread:linked-lead",
            title: "Title when sent",
          },
        },
      ],
      [
        "run:server",
        "Continue where you left off.",
        {
          createdBy: "agent",
          creationSource: "server",
        },
      ],
    ].map(([runId, text, fields]) => ({
      run: { id: runId, userMessageId: `${runId}:message` },
      text,
      attachments: [],
      message: message(`${runId}:message`, { text, ...(fields as object) }),
    })),
  };
  const onOpenThread = vi.fn();
  await using _screen = await renderQueue({ onOpenThread });
  // Four rows collapse the queue.
  await page.getByRole("button", { name: "Show all 4 queued" }).click();

  const automation = page.getByRole("button", { name: /PR dispatcher/ });
  await expect.element(automation).toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByText(/Follow the runbook/)).not.toBeInTheDocument();
  await automation.click();
  await expect.element(page.getByText(/Follow the runbook/)).toBeVisible();
  await expect.element(page.getByRole("link", { name: "Open automation" })).toBeInTheDocument();

  await expect.element(page.getByRole("button", { name: /Release lead/ })).toBeVisible();
  await page.getByRole("button", { name: "Open thread" }).nth(0).click({ force: true });
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith("thread:lead", "environment:test");
  // A sender in a connected linked environment keeps the title it sent and opens there.
  await expect.element(page.getByRole("button", { name: /Title when sent/ })).toBeVisible();
  await page.getByRole("button", { name: "Open thread" }).nth(1).click({ force: true });
  expect(onOpenThread).toHaveBeenLastCalledWith("thread:linked-lead", "environment:linked");

  await expect.element(page.getByText("Sent by Core")).toBeVisible();
  await expect.element(page.getByText("Continue where you left off.")).toBeVisible();
});

it("stays inside the timeline scroller instead of growing the chat column", async () => {
  setup();
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: "run:queued", userMessageId: "message:queued" },
        text: "Later",
        attachments: [],
      },
    ],
  };
  // Mirrors ChatView: a scrollable column, a positioned wrapper, then a non-positioned scroller.
  await using screen = await renderUi(
    <div data-testid="column" style={{ height: 200, overflowY: "auto" }}>
      <div style={{ position: "relative", height: "100%" }}>
        <div style={{ height: "100%", overflowY: "auto" }}>
          <div style={{ height: 1000 }} />
          <QueuedRunsControl {...baseProps} />
        </div>
      </div>
    </div>,
  );
  await expect.element(page.getByText("Later", { exact: true })).toBeInTheDocument();
  const column = screen.getByTestId("column").element();
  expect(column.scrollHeight).toBe(column.clientHeight);
});

it("does not re-render while assistant text streams into the thread", async () => {
  setup();
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    canReorder: true,
    queuedRuns: [
      {
        run: { id: "run:queued", userMessageId: "message:queued" },
        text: "Run the tests next",
        attachments: [],
      },
    ],
  };
  const base = makeThreadProjectionFixture();
  // Each delta replaces only the streaming reply; every other item keeps its identity.
  const timeline = makeStreamingTimelineFixture().visibleTurnItems;
  const thread = (text: string, done = false) => {
    const items = timeline.map((entry) =>
      entry.item.type === "assistant_message" && entry.item.streaming
        ? {
            ...entry,
            item: done
              ? { ...entry.item, text, streaming: false, status: "completed" as const }
              : { ...entry.item, text },
          }
        : entry,
    );
    return AsyncResult.success<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some({
        ...base,
        turnItems: items.map(({ item }) => item),
        visibleTurnItems: items,
      }),
    });
  };
  const registry = AtomRegistry.make();
  await using stack = new AsyncDisposableStack();
  stack.defer(() => registry.dispose());
  registry.set(state.threadState, thread("Hel"));
  let renders = 0;
  await using _screen = await renderUi(
    <RegistryContext.Provider value={registry}>
      <Profiler id="queue" onRender={() => (renders += 1)}>
        <QueuedRunsControl {...baseProps} />
      </Profiler>
    </RegistryContext.Provider>,
  );
  await expect.element(page.getByText("Run the tests next", { exact: true })).toBeVisible();
  const settled = renders;

  await act(() => registry.set(state.threadState, thread("Hello")));
  await act(() => registry.set(state.threadState, thread("Hello there")));
  expect(renders).toBe(settled);

  await act(() => registry.set(state.threadState, thread("Hello there", true)));
  expect(renders).toBeGreaterThan(settled);
});

function correctionFixture(scope: "child" | "parent") {
  const base = makeThreadProjectionFixture();
  const text = "Use the verified table for the chart.";
  const id = MessageId.make("correction:one");
  const parent = base.thread.id;
  const thread =
    scope === "parent"
      ? base.thread
      : {
          ...base.thread,
          id: ThreadId.make("thread:child"),
          lineage: {
            rootThreadId: parent,
            parentThreadId: parent,
            relationshipToParent: "subagent" as const,
          },
        };
  const run = {
    id: RunId.make("run:correction"),
    threadId: thread.id,
    userMessageId: id,
    ordinal: 2,
    modelSelection: thread.modelSelection,
    providerInstanceId: thread.modelSelection.instanceId,
    requestedAt: base.updatedAt,
    startedAt: null,
    completedAt: null,
    providerThreadId: null,
    rootNodeId: null,
    activeAttemptId: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const active = {
    ...run,
    id: RunId.make("run:active"),
    userMessageId: MessageId.make("previous"),
    ordinal: 1,
    status: "running" as const,
  };
  const message = {
    id,
    text,
    threadId: thread.id,
    runId: run.id,
    nodeId: null,
    role: "user" as const,
    createdBy: "user" as const,
    creationSource: "web" as const,
    attachments: [],
    streaming: false,
    createdAt: base.updatedAt,
    updatedAt: base.updatedAt,
  };
  return { base, text, id, thread, run, active, message };
}

it("keeps one visibly unsent child correction on acknowledgement and a fresh mount", async () => {
  setup();
  using command = vi.spyOn(state.commands, "send");
  const { base, text, id, thread, run, active, message } = correctionFixture("child");
  const data = (status: "optimistic" | "queued" | "starting") =>
    AsyncResult.success<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some({
        ...base,
        thread,
        runs:
          status === "optimistic"
            ? [active]
            : [
                { ...active, status: status === "starting" ? "completed" : "running" },
                { ...run, status },
              ],
        messages: status === "optimistic" ? [] : [message],
      }),
    });
  const queue = (registry: AtomRegistry.AtomRegistry, optimistic = false) => (
    <RegistryContext.Provider value={registry}>
      <QueuedRunsControl
        {...baseProps}
        threadId={thread.id}
        optimisticMessages={optimistic ? [{ id, text, inputIntent: "queued_turn" }] : []}
      />
    </RegistryContext.Provider>
  );
  const check = async (screen: Awaited<ReturnType<typeof renderUi>>) => {
    await expect.element(screen.getByText(text, { exact: true })).toBeVisible();
    expect(screen.container.querySelectorAll("[data-thread-queue] li")).toHaveLength(1);
    const label = screen.getByText("1 queued · Not sent to the agent", { exact: true });
    await expect.element(label).toBeVisible();
    // An sr-only element can still pass toBeVisible despite occupying just one clipped pixel.
    expect(label.element().getBoundingClientRect().height).toBeGreaterThan(1);
  };
  await using stack = new AsyncDisposableStack();
  const registry = AtomRegistry.make();
  stack.defer(() => registry.dispose());
  registry.set(state.threadState, data("optimistic"));
  await using first = await renderUi(queue(registry, true));
  await check(first);
  await act(() => registry.set(state.threadState, data("queued")));
  await check(first);
  await expect.element(first.getByText("Saving", { exact: true })).not.toBeInTheDocument();
  await first.unmount();

  const reopened = AtomRegistry.make();
  stack.defer(() => reopened.dispose());
  reopened.set(state.threadState, data("queued"));
  await using fresh = await renderUi(queue(reopened));
  await check(fresh);
  await act(() => reopened.set(state.threadState, data("starting")));
  await expect
    .element(fresh.getByRole("region", { name: /queued message/i }))
    .not.toBeInTheDocument();
  expect(command).not.toHaveBeenCalled();
});

it.each([
  { scope: "child", locale: "zh-CN", multiple: false },
  { scope: "parent", locale: "en", multiple: true },
  { scope: "child", locale: "zh-CN", multiple: true },
  { scope: "parent", locale: "en", multiple: false },
] as const)(
  "reopens a held $scope queue without sending the saved correction or the draft",
  async ({ scope, locale, multiple }) => {
    setup();
    using command = vi.spyOn(state.commands, "send");
    const { base, thread, run, active, message } = correctionFixture(scope);
    const held = { ...run, status: "queued" as const, queueHeld: true };
    const earlier = {
      ...held,
      id: RunId.make("run:earlier"),
      userMessageId: MessageId.make("msg:earlier"),
      ordinal: 0,
    };
    const registry = AtomRegistry.make();
    await using stack = new AsyncDisposableStack();
    stack.defer(() => registry.dispose());
    registry.set(
      state.threadState,
      AsyncResult.success<EnvironmentThreadState>({
        ...EMPTY_ENVIRONMENT_THREAD_STATE,
        data: Option.some({
          ...base,
          thread,
          runs: [{ ...active, status: "cancelled" }, ...(multiple ? [earlier] : []), held],
          messages: [
            ...(multiple
              ? [
                  {
                    ...message,
                    id: earlier.userMessageId,
                    runId: earlier.id,
                    text: "Review the figures.",
                  },
                ]
              : []),
            message,
          ],
        }),
      }),
    );
    const draft = "Still writing a different instruction";
    const onSubmit = vi.fn();
    const onResumeComposer = vi.fn();
    await using screen = await renderUi(
      <WebI18nContext
        value={{
          locale,
          appLocale: locale,
          setAppLocale: () => {},
          t: (key, values) => translateWebMessage(locale, key, values),
        }}
      >
        <RegistryContext.Provider value={registry}>
          <QueuedRunsControl {...baseProps} threadId={thread.id} />
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            <textarea aria-label="Draft" defaultValue={draft} />
            <ComposerPrimaryActions
              compact
              canOperateThread
              canResume
              hasSendableContent
              pendingAction={null}
              isRunning={false}
              canInterrupt={false}
              isSendBusy={false}
              sendDisabledReason={null}
              isEnvironmentUnavailable={false}
              isPreparingWorktree={false}
              onInterrupt={() => {}}
              onPreviousPendingQuestion={() => {}}
              onResume={onResumeComposer}
            />
          </form>
        </RegistryContext.Provider>
      </WebI18nContext>,
    );
    const label =
      locale === "en"
        ? `${multiple ? 2 : 1} paused · Not sent to the agent`
        : `${multiple ? 2 : 1} 条已暂停 · 尚未交给 Agent`;
    await expect.element(screen.getByText(label, { exact: true })).toBeVisible();
    await expect
      .element(
        screen.getByRole("button", {
          name: translateWebSource(locale, "Submit message"),
          exact: true,
        }),
      )
      .toBeVisible();
    await expect
      .element(
        screen.getByRole("button", {
          name: translateWebSource(locale, "Resume thread"),
          exact: true,
        }),
      )
      .not.toBeInTheDocument();
    const action = screen
      .getByRole("listitem")
      .last()
      .getByRole("button", {
        name: multiple
          ? locale === "en"
            ? "Resume with this message"
            : "从这条恢复"
          : locale === "en"
            ? "Resume queue"
            : "恢复队列",
        exact: true,
      });
    await expect.element(action).toBeVisible();
    if (multiple) {
      const order =
        locale === "en"
          ? "The message you choose goes first. The rest of the queue can then continue."
          : "先发送你选的这条消息，其余消息可按队列顺序继续。";
      await expect.element(screen.getByText(order)).toBeVisible();
      await expect.element(action).toHaveAccessibleDescription(order);
    }
    expect(command).not.toHaveBeenCalled();
    await action.click();
    expect(command).toHaveBeenCalledExactlyOnceWith(
      "environment-data:commands:thread:resume-queue",
      {
        environmentId: baseProps.environmentId,
        input: { threadId: thread.id, runId: held.id },
      },
    );
    await expect.element(screen.getByRole("textbox", { name: "Draft" })).toHaveValue(draft);
    expect(onResumeComposer).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  },
);

it("marks only held rows in a mixed queue and does not offer Resume over an active turn", async () => {
  setup();
  using command = vi.spyOn(state.commands, "send");
  const { base, thread, run, active, message } = correctionFixture("child");
  const queued = { ...run, status: "queued" as const };
  const registry = AtomRegistry.make();
  await using stack = new AsyncDisposableStack();
  stack.defer(() => registry.dispose());
  registry.set(
    state.threadState,
    AsyncResult.success<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some({
        ...base,
        thread,
        runs: [
          active,
          { ...queued, queueHeld: true },
          {
            ...queued,
            id: RunId.make("run:waiting"),
            userMessageId: MessageId.make("msg:waiting"),
            ordinal: 3,
          },
        ],
        messages: [
          message,
          {
            ...message,
            id: MessageId.make("msg:waiting"),
            runId: RunId.make("run:waiting"),
            text: "Normal follow-up",
          },
        ],
      }),
    }),
  );
  await using screen = await renderUi(
    <RegistryContext.Provider value={registry}>
      <QueuedRunsControl {...baseProps} threadId={thread.id} />
    </RegistryContext.Provider>,
  );
  await expect
    .element(screen.getByText("2 queued · 1 paused · Not sent to the agent"))
    .toBeVisible();
  await expect
    .element(screen.getByRole("listitem").first().getByText("Paused", { exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("listitem").last().getByText("Paused", { exact: true }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /resume/i })).not.toBeInTheDocument();
  expect(command).not.toHaveBeenCalled();
});
