import { modelVendorAvatar } from "@t3tools/client-runtime/model-vendor-avatars";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  ProjectMainContext,
  WorkerCardBoundaries,
  workerCardBoundaries,
  ProjectTaskHistoryContext,
} from "./projectTimelineContext";
import {
  projectBriefItems,
  projectTaskHistory,
  indexProjectAssignments,
} from "@t3tools/client-runtime/coreProjectTimeline";
import { getThemeSnapshot, setAppearanceMode } from "~/hooks/useTheme";
import { WebI18nContext } from "~/i18n/WebI18nContext";
import { translateWebMessage } from "~/i18n/messages";
import { injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { flushSync } from "react-dom";
import { AudioPreview } from "../files/AudioPreview";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import {
  ComposerContextId,
  EnvironmentId,
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  TurnItemId,
  ScheduledTaskId,
  ThreadId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import {
  createRef,
  Profiler,
  StrictMode,
  useState,
  type ComponentProps,
  type ReactElement,
} from "react";
import * as DateTime from "effect/DateTime";
import { Atom, AsyncResult } from "effect/reactivity";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import "~/index.css";

import { environmentThreadDetails } from "../../state/threads";
import { act, fakeTimers, render, stubGlobal } from "../../../test/render";
import { ChangedFilesCard } from "./ChangedFilesTree";
import { MessagesTimeline } from "./MessagesTimeline";
import { createWorkspaceFocusController, workspaceAreaProps } from "../../lib/workspaceFocus";
import { resolveTimelineIsAtEnd } from "./MessagesTimeline.logic";
import { mergeOlderHistoryIntoProjection } from "@t3tools/client-runtime/state/thread-history-merge";
import { makeThreadProjectionFixture, makeStreamingTimelineFixture } from "../../test-fixtures";
import {
  type PendingApproval,
  deriveTimelineEntriesFromVisibleTurnItems,
} from "../../session-logic";
import type { Root } from "mdast";
import { ViewedImagesTimelineRow } from "./TimelineWorkEntryRow";
import { remarkThoughtPreview, THOUGHT_PREVIEW_MAX_LENGTH } from "./TimelineWorkEntryRow.logic";
import { TimelineRowCtx } from "./timelineRowContext";
import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";
import { collectThreadFindRanges } from "./threadFindHighlights";
import { toastManager } from "../ui/toast";
import type { CitedHistory } from "./citationProcedure";
import type { TimelineNavigation } from "./timelineViewport";
import { rememberTimelinePosition } from "./timelineScrollAnchoring";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  decodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
} from "@t3tools/shared/composerContextReferences";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import { projectTaskHref } from "@t3tools/client-runtime/projectTaskHref";
import { useRightPanelStore } from "../../rightPanelStore";

const environmentQuery = vi.hoisted(() => ({
  error: "Pull request not found" as string | null,
  data: null as unknown,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: environmentQuery.data,
    dataUpdatedAt: 0,
    error: environmentQuery.error,
    failure: null,
    isPending: false,
    isSuccess: false,
    refresh: () => {},
  })) as never,
}));

const stubbedAsset = vi.hoisted(() => ({ url: "" }));
vi.mock(import("~/assets/assetUrls"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAssetUrlState: ((...args: Parameters<typeof actual.useAssetUrlState>) =>
      stubbedAsset.url
        ? { _tag: "Success", url: stubbedAsset.url }
        : actual.useAssetUrlState(...args)) as typeof actual.useAssetUrlState,
    useAssetUrls: ((...args: Parameters<typeof actual.useAssetUrls>) =>
      stubbedAsset.url
        ? args[1].map(() => stubbedAsset.url)
        : actual.useAssetUrls(...args)) as typeof actual.useAssetUrls,
  };
});

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const CREATED_AT = "2026-03-17T19:12:28.000Z";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

// The timeline remembers scroll position and open disclosures per thread key,
// so every render gets a fresh thread.
function baseProps(): Omit<TimelineProps, "timelineEntries"> {
  return {
    isWorking: false,
    listRef: createRef<LegendListRef | null>(),
    latestRun: null,
    turnDiffSummaries: [],
    runs: [],
    routeThreadKey: `environment-local:thread-${Math.random().toString(36).slice(2)}`,
    onOpenTurnDiff: () => {},
    onOpenThread: () => {},
    onForkFromRun: async () => {},
    supportsConversationRollback: false,
    onRevertToTurnCount: () => {},
    isRevertingCheckpoint: false,
    onImageExpand: () => {},
    activeThreadEnvironmentId: ENVIRONMENT_ID,
    markdownCwd: undefined,
    resolvedTheme: "light",
    timestampFormat: "locale",
    workspaceRoot: undefined,
    anchorMessageId: null,
    onAnchorReady: () => {},
    onAnchorSizeChanged: () => {},
    contentInsetEndAdjustment: 0,
    emptyPlaceholderInset: 0,
    liveFollowEnabled: true,
    onIsAtEndChange: () => {},
  };
}

function message(
  text: string,
  overrides: Partial<Extract<Entry, { kind: "message" }>["message"]> = {},
  id = "message-1",
): Entry {
  return {
    id: `entry-${id}`,
    kind: "message",
    createdAt: CREATED_AT,
    message: {
      id: MessageId.make(id),
      role: "user",
      text,
      runId: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      streaming: false,
      ...overrides,
    },
  };
}

function work(id: string, entry: Record<string, unknown>): Entry {
  return {
    id,
    kind: "work",
    createdAt: CREATED_AT,
    entry: { id, createdAt: CREATED_AT, ...entry },
  } as Entry;
}

function v2Item(type: string, fields: Record<string, unknown>) {
  const id = (fields.id as string | undefined) ?? type;
  return {
    position: 0,
    visibility: "local",
    sourceThreadId: "thread-1",
    sourceItemId: id,
    item: {
      id,
      threadId: "thread-1",
      runId: "run-1",
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: {},
      type,
      ...fields,
    },
  } as never;
}

async function renderElement(element: ReactElement, options: { router?: false } = {}) {
  const container = document.createElement("div");
  container.style.cssText = "height: 1200px; width: 900px; display: flex; flex-direction: column;";
  const screen = await render(element, { container, ...options });
  const buttons = (name: string | RegExp) =>
    [...container.querySelectorAll<HTMLElement>("button, [role=button]")].filter((button) => {
      const label = button.getAttribute("aria-label") ?? button.textContent ?? "";
      return typeof name === "string" ? label === name : name.test(label);
    });
  return Object.assign(screen, {
    text: () => container.textContent ?? "",
    buttons,
    button: (name: string | RegExp) => {
      const [match] = buttons(name);
      if (!match) throw new Error(`Missing button: ${String(name)}`);
      return match;
    },
  });
}

function renderTimeline(entries: ReadonlyArray<Entry>, props: Partial<TimelineProps> = {}) {
  return renderElement(
    <MessagesTimeline {...baseProps()} timelineEntries={entries as Entry[]} {...props} />,
  );
}

it("shows parallel project reports as individually linked tasks in the main conversation", async () => {
  setup();
  const entries: Entry[] = ["Review figures", "Check references"].map((title, i) => ({
    id: `task-${i}`,
    kind: "event",
    createdAt: CREATED_AT,
    projectedItem: v2Item("subagent", {
      id: `task-${i}`,
      subagentId: `node-${i}`,
      origin: "app_owned",
      childThreadId: `child-${i}`,
      driver: "claudeAgent",
      providerInstanceId: "claudeAgent",
      title,
      prompt:
        i === 1
          ? "本次任务：核对两处图注。\nPrivate checklist for the worker"
          : "Unmarked internal brief",
      status: i === 0 ? "completed" : "running",
      result: i === 0 ? "Two figures verified" : null,
      progress: i === 1 ? "Checking source titles" : undefined,
    }),
  }));
  const runId = RunId.make("run-1");
  const avatar = modelVendorAvatar(
    { instanceId: ProviderInstanceId.make("test"), model: "gemini-pro" },
    undefined,
  );
  entries.push(message("The references are ready.", { role: "assistant", runId }, "references"));
  await using screen = await renderElement(
    <ProjectMainContext value>
      <ProjectTaskHistoryContext
        value={{
          reports: new Map(),
          assignments: new Map([
            [
              NodeId.make("node-0"),
              { taskId: "figures", title: "Prepare figures", continuing: false },
            ],
            [
              NodeId.make("node-1"),
              { taskId: "refs", title: "Audit references", continuing: true },
            ],
          ]),
        }}
      >
        <MessagesTimeline
          {...baseProps()}
          mainChatAvatars={{ current: avatar, forRun: () => avatar }}
          timelineEntries={entries}
        />
      </ProjectTaskHistoryContext>
    </ProjectMainContext>,
  );
  await expect
    .element(screen.getByRole("link", { name: "Prepare figures" }))
    .toHaveAttribute("href", "/environment-local/thread-1?projectTask=task%3Afigures");
  await expect
    .element(screen.getByRole("link", { name: "Audit references" }))
    .toHaveAttribute("href", "/environment-local/thread-1?projectTask=task%3Arefs");
  await expect
    .element(screen.getByText("Two figures verified", { exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("link", { name: /Review figures.*Completed/i }).click();
  expect(screen.router?.state.location.pathname).not.toMatch(/\/child-0$/);
  await expect
    .element(screen.getByText("Checking source titles", { exact: true }))
    .not.toBeInTheDocument();
  const author = screen.getByRole("heading", { name: "Google" });
  await expect.element(author).toBeVisible();
  const assignment = screen.getByRole("link", { name: /Review figures.*Completed/i });
  await expect.element(assignment.getByTestId("project-worker-link-icon")).toBeVisible();
  expect(
    author.element().compareDocumentPosition(assignment.element()) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.text()).not.toContain("I’ve asked");
  expect(screen.text()).toContain("核对两处图注。");
  expect(screen.text()).not.toContain("Private checklist");
  expect(screen.text()).not.toContain("Unmarked internal brief");
  await screen.getByRole("link", { name: /Check references.*In progress/i }).click();
  expect(screen.router?.state.location.pathname).not.toMatch(/\/child-1$/);
});

it("pairs answers by question id in the main chat and preserves multiline text", async () => {
  setup();
  const requestId = RuntimeRequestId.make("two-questions");
  const id = "async-answer:" + requestId;
  const answer = {
    requestId,
    questionTextById: { first: "Which format?", second: "Who reviews?" },
    answers: { second: "Design team", first: "Slides\n\nInclude the appendix." },
    attachmentsByQuestionId: {},
  };
  const reply = message(
    "Which format?\nSlides\n\nInclude the appendix.\n\nWho reviews?\nDesign team",
    {},
    id,
  );
  await using screen = await renderElement(
    <ProjectMainContext value>
      <ProjectTaskHistoryContext
        value={{ reports: new Map(), assignments: new Map(), answers: new Map([[id, answer]]) }}
      >
        <MessagesTimeline {...baseProps()} timelineEntries={[reply]} />
      </ProjectTaskHistoryContext>
    </ProjectMainContext>,
  );
  await expect.element(screen.getByText("Design team")).toBeVisible();
  const answers = screen.container.querySelectorAll("dd");
  expect(answers[0]?.textContent).toContain("Include the appendix.");
  expect(answers[1]?.textContent).toBe("Design team");
});

it("shows the end of a long main-chat reply without a disclosure", async () => {
  setup();
  const report = message(
    "Additional verification details. ".repeat(40) + "\n\nDelivery link follows.",
    {
      role: "assistant",
    },
  );
  await using screen = await renderElement(
    <ProjectMainContext value>
      <MessagesTimeline {...baseProps()} timelineEntries={[report]} />
    </ProjectMainContext>,
  );
  const lastParagraph = screen.getByText("Delivery link follows.", { exact: true });
  await expect.element(lastParagraph).toBeVisible();
  const content = lastParagraph.element().closest<HTMLElement>("[data-thread-find-text]")!;
  expect(content.scrollHeight).toBeLessThanOrEqual(content.clientHeight + 1);
  expect(screen.getByRole("button", { name: "Show full report" }).all()).toHaveLength(0);
});

it("keeps the full main report with a compact direct execution chat link", async () => {
  setup();
  const runId = RunId.make("delivery");
  const title = "Course outline and review checklist ".repeat(4).trim();
  const lead = "The exam usually covers six major topics.";
  const report = message(
    lead +
      "\n\n**Module overview**" +
      Array.from({ length: 6 }, (_, index) => `\n\n## Module ${index + 1}\nDetailed notes.`).join(
        "",
      ) +
      "\n\nAcceptance is pending until the last source is available.",
    { role: "assistant", runId },
  );
  const ref = { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("worker") };
  const history = {
    reports: new Map([
      [
        runId,
        {
          source: { kind: "delegated_task" as const, taskIds: [NodeId.make("assignment")] },
          targets: [{ ref, title, status: "completed" as const }],
        },
      ],
    ]),
    assignments: new Map(),
  };
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 390px; display: flex; flex-direction: column;";
  await using screen = await render(
    <ProjectMainContext value>
      <ProjectTaskHistoryContext value={history}>
        <MessagesTimeline {...baseProps()} timelineEntries={[report]} />
      </ProjectTaskHistoryContext>
    </ProjectMainContext>,
    { container },
  );
  await expect.element(screen.getByText(lead, { exact: true })).toBeVisible();
  const taskLink = screen.getByRole("link", { name: /^Course outline.*Completed$/ });
  await expect.element(taskLink).toHaveAttribute("href", "/local/worker");
  await expect.element(taskLink.getByTestId("project-worker-link-icon")).toBeVisible();
  const link = taskLink.element();
  const icon = taskLink.getByTestId("project-worker-link-icon").element();
  const status = link.querySelector('[data-worker-status="completed"]')!;
  expect(link.getClientRects()).toHaveLength(1);
  expect(getComputedStyle(link).whiteSpace).toBe("nowrap");
  expect(
    Math.abs(icon.getBoundingClientRect().top - status.getBoundingClientRect().top),
  ).toBeLessThan(2);
  expect(taskLink.element().getBoundingClientRect().right).toBeLessThanOrEqual(
    container.getBoundingClientRect().right,
  );
  expect(container.textContent).toContain("Module overview");
  expect(container.textContent).toContain("Module 6");
  expect(container.textContent).toContain(
    "Acceptance is pending until the last source is available.",
  );
  expect(screen.getByRole("button", { name: "Show full report" }).all()).toHaveLength(0);
});

it("keeps one execution link and no automatic file cards in the main report", async () => {
  setup();
  const runId = RunId.make("files-delivered");
  const host = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("main") };
  const worker = { ...host, threadId: ThreadId.make("execution") };
  const reply = message(
    "Verified the implementation.\n\n" +
      `Details in ${formatThreadLink(worker, "Execution chat")}, ` +
      "[report](./out/report.pdf), [Implementation](./src/index.ts#L10). Acceptance pending.",
    { role: "assistant", runId },
  );
  await using screen = await renderElement(
    <ProjectMainContext value>
      <ProjectTaskHistoryContext
        value={{
          reports: new Map([
            [
              runId,
              {
                source: { kind: "delegated_task", taskIds: [NodeId.make("assignment")] },
                targets: [{ ref: worker, title: "Execution chat", status: "completed" }],
              },
            ],
          ]),
          assignments: new Map(),
        }}
      >
        <MessagesTimeline
          {...baseProps()}
          routeThreadKey={scopedThreadKey(host)}
          markdownCwd="/workspace"
          timelineEntries={[reply]}
        />
      </ProjectTaskHistoryContext>
    </ProjectMainContext>,
  );
  await expect.element(screen.getByText("Verified the implementation.")).toBeVisible();
  await expect.element(screen.getByText(/Acceptance pending/)).toBeVisible();
  expect(screen.getByText("report.pdf", { exact: true }).all()).toHaveLength(1);
  const execution = screen.getByRole("link", { name: /Execution chat.*Completed/ });
  await expect.element(execution.getByTestId("project-worker-link-icon")).toBeVisible();
  expect(screen.container.querySelector("[data-project-report-details]")).toBeNull();
  expect(screen.container.querySelectorAll("[data-deliverable-file]")).toHaveLength(0);
});

it("opens an explicitly referenced task separately from the execution chat", async () => {
  setup();
  const runId = RunId.make("task-delivery");
  const host = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("main") };
  const worker = { ...host, threadId: ThreadId.make("execution") };
  const taskId = "task:course-audit";
  const href = projectTaskHref(host, taskId);
  const reply = message(
    `Verified the [course audit](${href}). ${"Evidence. ".repeat(32)}[Slides](./out/demo.pptx) and [Preview](./out/index.html).\n\n## Detailed evidence\n\n- The working transcript.\n\nDetails in ${formatThreadLink(worker, "Execution chat")}`,
    { role: "assistant", runId },
  );
  await using screen = await renderElement(
    <ProjectMainContext value>
      <ProjectTaskHistoryContext
        value={{
          reports: new Map([
            [
              runId,
              {
                source: { kind: "delegated_task", taskIds: [NodeId.make("assignment")] },
                targets: [{ ref: worker, title: "Execution chat", status: "completed" }],
                taskCards: [{ id: taskId, title: "Course audit" }],
              },
            ],
          ]),
          assignments: new Map(),
        }}
      >
        <MessagesTimeline
          {...baseProps()}
          routeThreadKey={scopedThreadKey(host)}
          markdownCwd="/workspace"
          timelineEntries={[reply]}
        />
      </ProjectTaskHistoryContext>
    </ProjectMainContext>,
  );
  const task = screen.getByRole("link", { name: "course audit" });
  await expect.element(task).toHaveAttribute("href", href);
  await expect
    .element(screen.getByRole("link", { name: /Execution chat/ }))
    .toHaveAttribute("href", `/${ENVIRONMENT_ID}/execution`);
  await expect.element(screen.getByText("Detailed evidence")).toBeVisible();
  await expect.element(screen.getByText("demo.pptx", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("index.html", { exact: true })).toBeVisible();
  await task.click();
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(host)]?.taskActivity).toEqual({
    id: taskId,
    offset: 0,
  });
  useRightPanelStore.getState().closeAllSurfaces(host);
});

it("restores the script to canvas boundary when paging across the first visible dispatch", async () => {
  setup();
  const projection = makeThreadProjectionFixture();
  const card = (ordinal: number) => ({
    id: RunId.make("run-" + ordinal),
    ordinal,
    userMessageId: MessageId.make("message-" + ordinal),
    projectTaskThreadId: ThreadId.make(ordinal < 9 ? "script" : "canvas"),
    title: ordinal < 9 ? "英文演讲稿打印版Word整理" : "Obsidian 科研画布插件开发与安装",
  });
  const recent = [14, 16, 17].map((ordinal) => ({
    ...card(ordinal),
    threadId: projection.thread.id,
    status: "completed" as const,
    providerInstanceId: projection.thread.providerInstanceId,
    modelSelection: projection.thread.modelSelection,
    providerThreadId: null,
    rootNodeId: null,
    activeAttemptId: null,
    requestedAt: projection.updatedAt,
    startedAt: projection.updatedAt,
    completedAt: projection.updatedAt,
    checkpointId: null,
    contextHandoffId: null,
  }));
  const initial = { ...projection, runs: recent };
  const row = (ordinal: number) =>
    v2Item("user_message", {
      id: "item-" + ordinal,
      messageId: "message-" + ordinal,
      runId: "run-" + ordinal,
      ordinal,
    });
  const first = mergeOlderHistoryIntoProjection(initial, [row(9)], undefined, [card(8), card(9)]);
  const both = mergeOlderHistoryIntoProjection(first, [row(8)], undefined, [card(7), card(8)]);
  const together = mergeOlderHistoryIntoProjection(initial, [row(8), row(9)], undefined, [
    card(7),
    card(8),
    card(9),
  ]);
  const overlap = mergeOlderHistoryIntoProjection(first, [row(9)], undefined, [
    { ...card(14), projectTaskThreadId: ThreadId.make("stale") },
  ]);
  const boundaries = workerCardBoundaries(first.runs, undefined, first.historyCardRuns);
  expect(boundaries.size).toBe(1);
  for (const loaded of [both, together, overlap]) {
    expect(loaded.runs).toBe(recent);
    expect(workerCardBoundaries(loaded.runs, undefined, loaded.historyCardRuns)).toEqual(
      boundaries,
    );
  }
  const entry = {
    ...message(
      "派单说明：已安排 [[worker]] 开发 Obsidian 科研画布主界面",
      { createdBy: "agent", senderThreadId: ThreadId.make("project") },
      "message-9",
    ),
    projectedItem: row(9),
  };
  const locale = "zh-CN";
  await using screen = await render(
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => {},
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      <WorkerCardBoundaries value={boundaries}>
        <MessagesTimeline {...baseProps()} timelineEntries={[entry]} />
      </WorkerCardBoundaries>
    </WebI18nContext>,
  );
  for (const label of [card(8).title, "→", card(9).title, "历史模式未知"])
    await expect.element(screen.getByText(label, { exact: true })).toBeVisible();
});

it("separates card switches, folds dispatch markers and distinguishes same-name deliverables", async () => {
  setup();
  await page.viewport(930, 710);
  const worker = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("execution") };
  const dispatch = (id: string, text: string, historyMode: "fresh" | "continued") => ({
    ...message(
      "派单说明：已安排 [[worker]] " + text + "\n\n核对相关产物。",
      { createdBy: "agent", senderThreadId: ThreadId.make("project") },
      id,
    ),
    projectedItem: v2Item("user_message", {
      id,
      messageId: id,
      freshContext: historyMode === "fresh",
      projectDispatch: {
        previousTaskId: "card-" + id,
        historyMode,
        previousTitle: historyMode === "fresh" ? "英文演讲稿打印版" : "科研画布插件开发",
        title: historyMode === "fresh" ? "科研画布插件开发" : "画布安装与验收",
        reuseReason:
          historyMode === "continued" ? "沿用画布接口约定与未完成的联调步骤。" : undefined,
      },
    }),
  });
  const entries = [
    message(
      "英文讲稿打印版已整理完成。[工作区成品](./artifacts/english-defense-ppt/Defense_Script.docx) · [打印预览](./preview/Defense_Script.pdf) · [桌面副本](./Desktop/英语演讲汇报/Defense_Script.docx) · [再次查看](./Desktop/英语演讲汇报/Defense_Script.docx)",
      { role: "assistant" },
      "script",
    ),
    dispatch("ui", "开发科研画布主界面与交互。", "fresh"),
    message(
      "科研画布主界面已完成，节点拖动、缩放与连线通过验证。",
      { role: "assistant" },
      "canvas",
    ),
    dispatch("install", "整合画布模块并验证安装。", "continued"),
  ];
  const container = document.createElement("div");
  container.style.cssText = "height: 710px; width: 930px; display:flex; flex-direction:column";
  container.className = "bg-background text-foreground";
  const locale = "zh-CN";
  await using screen = await render(
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => {},
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      <MessagesTimeline
        {...baseProps()}
        routeThreadKey={scopedThreadKey(worker)}
        markdownCwd="/workspace"
        timelineEntries={entries}
      />
    </WebI18nContext>,
    { container },
  );
  await expect.element(screen.getByText("新会话", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("延续历史", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("沿用画布接口约定与未完成的联调步骤。")).toBeVisible();
  expect(container.querySelectorAll("[data-deliverable-file]")).toHaveLength(3);
  const files = container.querySelector("[data-deliverable-files]")!.textContent!;
  expect(files).toContain("english-defense-ppt");
  expect(files).toContain("英语演讲汇报");
  expect(files).not.toContain("/workspace");
  expect(files).not.toContain("preview");
  expect(container.textContent).not.toContain("[[worker]]");
  const folded = screen.getByText(/开发科研画布主界面与交互/);
  await expect.element(folded).toBeVisible();
  if (import.meta.env.VITE_CAPTURE_REUSE === "1") {
    await page.screenshot({ path: "node_modules/.cache/task-timeline/reuse-light.png" });
    const original = getThemeSnapshot().appearanceMode;
    using _theme = { [Symbol.dispose]: () => setAppearanceMode(original) };
    setAppearanceMode("dark");
    await document.fonts.ready;
    await page.screenshot({ path: "node_modules/.cache/task-timeline/reuse-dark.png" });
  }
  await folded.click();
  await expect.element(screen.getByText(/\[\[worker\]\]/)).toBeVisible();
});

it("previews delivered images and deduplicates files in the execution chat", async () => {
  setup();
  stubbedAsset.url =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  onTestFinished(() => {
    stubbedAsset.url = "";
  });
  const worker = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("execution") };
  const reply = message(
    "Read [report](./out/report.pdf) or [the PDF again](/workspace/out/report.pdf). " +
      "[Chart](./out/chart.png) and [the chart again](/workspace/out/chart.png).\n\n" +
      "![Existing chart](./out/existing.png)\n\n[Same embedded file](./out/existing.png)",
    { role: "assistant" },
  );
  await using screen = await renderTimeline([reply], {
    routeThreadKey: scopedThreadKey(worker),
    markdownCwd: "/workspace",
  });
  for (const name of ["chart.png", "Existing chart"]) {
    const preview = screen.getByRole("button", { name: `Preview ${name}` });
    await expect.element(preview).toBeVisible();
    await expect
      .poll(() => (preview.element() as HTMLImageElement).naturalWidth)
      .toBeGreaterThan(0);
  }
  expect(screen.getByRole("button", { name: "Preview existing.png" }).all()).toHaveLength(0);
  expect(screen.container.querySelectorAll("[data-deliverable-file]")).toHaveLength(1);
  await expect
    .element(screen.getByRole("button", { name: /file options.*report\.pdf/i }))
    .toBeVisible();
});

it("shows a private working indicator until the project main thread answers or asks for input", async () => {
  setup();
  const entries = [message("Draw a house")];
  const ui = (overrides: Partial<TimelineProps>) => (
    <ProjectMainContext value>
      <MessagesTimeline
        {...baseProps()}
        timelineEntries={entries}
        isWorking
        providerStartingLabel="Private work plan"
        {...overrides}
      />
    </ProjectMainContext>
  );
  await using screen = await renderElement(ui({}));
  await expect.element(screen.getByRole("status").filter({ hasText: "Thinking" })).toBeVisible();
  expect(screen.text()).not.toContain("Private work plan");
  const requestRun = RunId.make("request");
  for (const [status, label] of [
    ["queued", "Request queued"],
    ["starting", "Preparing a response"],
  ] as const) {
    await screen.rerender(
      ui({
        isWorking: status !== "queued",
        runningRunId: requestRun,
        latestRun: { runId: requestRun, status, startedAt: null, completedAt: null },
      }),
    );
    await expect.element(screen.getByRole("status")).toHaveTextContent(label);
  }
  await screen.rerender(ui({ runningRunId: requestRun, projectActivityLabel: "Assigning work" }));
  await expect.element(screen.getByRole("status")).toHaveTextContent("Assigning work");
  await screen.rerender(ui({ awaitingUser: "input" }));
  expect(screen.container.querySelector("[data-project-main-thinking]")).toBeNull();
  await screen.rerender(
    ui({
      timelineEntries: [...entries, message("A public result", { role: "assistant" }, "answer")],
    }),
  );
  expect(screen.container.querySelector("[data-project-main-thinking]")).toBeNull();
  const oldReply = message(
    "Earlier reply",
    { role: "assistant", runId: RunId.make("previous") },
    "previous-answer",
  );
  const reviewRun = RunId.make("review");
  await screen.rerender(ui({ timelineEntries: [oldReply], runningRunId: reviewRun }));
  await expect.element(screen.getByRole("status").filter({ hasText: "Thinking" })).toBeVisible();
  await screen.rerender(
    ui({
      timelineEntries: [oldReply],
      isWorking: false,
      projectReport: { runId: reviewRun, queued: true },
    }),
  );
  await expect
    .element(screen.getByRole("status").filter({ hasText: "Waiting to review" }))
    .toBeVisible();
  await screen.rerender(
    ui({ timelineEntries: [oldReply], projectReport: { runId: reviewRun, queued: false } }),
  );
  await expect
    .element(screen.getByRole("status").filter({ hasText: "Reviewing results" }))
    .toBeVisible();
  await screen.rerender(
    ui({
      timelineEntries: [oldReply],
      awaitingUser: "input",
      projectReport: { runId: reviewRun, queued: false },
    }),
  );
  expect(screen.container.querySelector("[data-project-main-thinking]")).toBeNull();
  await screen.rerender(
    ui({
      timelineEntries: [
        oldReply,
        message("Reviewed", { role: "assistant", runId: reviewRun }, "review-answer"),
      ],
      projectReport: { runId: reviewRun, queued: false },
    }),
  );
  expect(screen.container.querySelector("[data-project-main-thinking]")).toBeNull();
  await screen.rerender(ui({ isWorking: false }));
  expect(screen.container.querySelector("[data-project-main-thinking]")).toBeNull();
});

it("shows one interactive report and the public answer in the main chat", async () => {
  setup();
  const fixture = makeStreamingTimelineFixture("The shorter route is A.");
  const htmlRender = { attachmentId: "acme-report-html", title: "Comparison", height: 150 };
  const items = fixture.visibleTurnItems
    .filter(({ item }) => item.runId === fixture.runId)
    .map((row) =>
      row.item.type === "dynamic_tool"
        ? {
            ...row,
            item: {
              ...row.item,
              toolName: "mcp__t3-code__html_render",
              output: { structuredContent: { htmlRender }, content: [] },
            },
          }
        : row.item.type === "assistant_message"
          ? { ...row, item: { ...row.item, phase: "final_answer" as const } }
          : row,
    );
  const timelineEntries = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: projectBriefItems(items, fixture.runId),
    optimisticMessages: [],
  });
  const html = injectHtmlRenderBootstrap(
    '<label><input name="page" type="radio" checked>Problem</label><label><input id="results" name="page" type="radio">Results</label><article>Verified result</article><style>article{display:none}body:has(#results:checked) article{display:block}</style><script>document.onchange = () => parent.postMessage({selectedView: document.querySelector("article").innerText, display: getComputedStyle(document.querySelector("article")).display}, "*")</script>',
  );
  const src = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  using _url = { [Symbol.dispose]: () => URL.revokeObjectURL(src) };
  await using screen = await renderElement(
    <ProjectMainContext value>
      <MessagesTimeline
        {...baseProps()}
        runningRunId={fixture.runId}
        timelineEntries={timelineEntries}
        renderHtmlRender={({ htmlRender: report }) => (
          <HtmlRenderDocument src={src} title={report.title} />
        )}
      />
    </ProjectMainContext>,
  );
  await expect.element(screen.getByTitle("Comparison")).toBeVisible();
  const iframe = screen.getByTitle("Comparison").element() as HTMLIFrameElement;
  const frame = page.frameLocator(screen.getByTitle("Comparison"));
  const changed = vi.fn();
  const messages = new AbortController();
  using _messages = { [Symbol.dispose]: () => messages.abort() };
  window.addEventListener(
    "message",
    (event) => {
      if (event.source === iframe.contentWindow && event.data?.selectedView) changed(event.data);
    },
    { signal: messages.signal },
  );
  await frame.getByRole("radio", { name: "Results" }).click();
  await vi.waitFor(() =>
    expect(changed).toHaveBeenCalledWith({ selectedView: "Verified result", display: "block" }),
  );
  await expect.element(screen.getByText("The shorter route is A.")).toBeVisible();
  expect(screen.container.querySelectorAll('[data-timeline-row-kind="html-render"]')).toHaveLength(
    1,
  );
  expect(screen.container.querySelectorAll('[data-message-role="user"]')).toHaveLength(1);
});

it("separates a progress update and interim reply from the final message", async () => {
  setup();
  const entries = (
    [
      ["progress", "commentary", "Checking the test reports"],
      ["partial", "partial_answer", "The signed package passed verification"],
      ["reply", "final_answer", "The release is ready"],
    ] as const
  ).map(([id, phase, text]) => ({
    ...message(text, { role: "assistant" }, id),
    projectedItem: v2Item("assistant_message", { id, phase }),
  }));
  await using screen = await renderTimeline(entries);
  await expect.element(screen.getByText("Progress update", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Interim reply", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("The release is ready", { exact: true })).toBeVisible();
});

async function click(element: HTMLElement) {
  await act(async () => element.click());
}

function setup({ scheduledTasks = [] as ReadonlyArray<{ id: string; title: string }> } = {}) {
  environmentQuery.error = "Pull request not found";
  environmentQuery.data = { tasks: scheduledTasks };
}

const TASK_ID = ScheduledTaskId.make("task-1");
const AUTOMATION_PROMPT = "Triage the inbox\n\nLabel every new issue and close duplicates.";

describe("MessagesTimeline work rows", () => {
  it("keeps a tall HTML preview in place when its last accordion opens at the bottom", async () => {
    const props = baseProps();
    const html = injectHtmlRenderBootstrap(`<div style="height:1400px">Earlier preview content</div>
      <details><summary>More rows</summary><div style="height:900px">More rows</div></details>
      <script>addEventListener('message', e => { if(e.data === 'toggle') document.querySelector('details').open = !document.querySelector('details').open; }); parent.postMessage('listening', '*');</script>`);
    const src = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    using _url = { [Symbol.dispose]: () => URL.revokeObjectURL(src) };
    // The frame loads on its own clock, and a toggle posted before its script runs is lost.
    const listening = new Promise<void>((resolve) => {
      const onMessage = (event: MessageEvent) => {
        if (event.data !== "listening") return;
        window.removeEventListener("message", onMessage);
        resolve();
      };
      window.addEventListener("message", onMessage);
    });
    function Preview() {
      const [height, setHeight] = useState(1437);
      return (
        <div style={{ height }}>
          <HtmlRenderDocument
            src={src}
            title="Tall preview"
            className="size-full"
            onContentHeight={setHeight}
          />
        </div>
      );
    }
    const container = document.createElement("div");
    container.style.cssText = "height:600px;width:900px;display:flex;flex-direction:column";
    await using screen = await render(
      <MessagesTimeline
        {...props}
        renderHtmlRender={() => <Preview />}
        timelineEntries={[
          {
            id: "preview",
            kind: "html-render",
            createdAt: CREATED_AT,
            runId: RunId.make("preview-run"),
            htmlRender: { attachmentId: "preview", title: "Tall preview", height: 1450 },
          },
          message("Done", { role: "assistant" }, "preview-done"),
        ]}
      />,
      { container },
    );
    const viewport = props.listRef.current!.getScrollableNode()!;
    const frame = screen.getByTitle("Tall preview").element() as HTMLIFrameElement;
    await vi.waitFor(() => {
      expect(frame.clientHeight).toBe(1437);
      expect(viewport.scrollTop).toBeGreaterThan(0);
      expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeLessThan(2);
    });
    await listening;
    const top = frame.getBoundingClientRect().top;
    frame.focus();
    frame.contentWindow!.postMessage("toggle", "*");
    await vi.waitFor(() => {
      expect(frame.clientHeight).toBe(2337);
      expect(frame.getBoundingClientRect().top).toBeCloseTo(top, 0);
    });
    frame.contentWindow!.postMessage("toggle", "*");
    await vi.waitFor(() => {
      expect(frame.clientHeight).toBe(1437);
      expect(frame.getBoundingClientRect().top).toBeCloseTo(top, 0);
    });
  });

  it("keeps the worked-for heading in place when expanded at the bottom", async () => {
    const props = baseProps();
    const runId = RunId.make("completed-run");
    const container = document.createElement("div");
    // Keep the heading on screen so Playwright does not scroll it before clicking.
    container.style.cssText =
      "height: min(600px, 100vh); width: 900px; display: flex; flex-direction: column;";
    await using screen = await render(
      <MessagesTimeline
        {...props}
        timelineEntries={[
          ...Array.from({ length: 12 }, (_, index) =>
            message(`Earlier context ${index}`, {}, `context-${index}`),
          ),
          message("Progress details\n\n".repeat(50), { role: "assistant", runId }, "progress"),
          message("Done", { role: "assistant", runId }, "final"),
        ]}
      />,
      { container },
    );
    const heading = screen.getByRole("button", { name: /^Worked for/ });
    // LegendList keeps rows click-through until its initial scroll settles on animation
    // frames, which the fake clock below would freeze.
    await expect.element(heading).toHaveStyle({ pointerEvents: "auto" });
    const viewport = props.listRef.current!.getScrollableNode()!;
    // Legend keeps rows transparent and unclickable until its initial scroll settles.
    await vi.waitFor(() => {
      expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeLessThan(2);
      expect(heading.element().checkVisibility({ opacityProperty: true })).toBe(true);
    });
    expect(viewport.scrollTop).toBeGreaterThan(0);
    const top = heading.element().getBoundingClientRect().top;
    const height = viewport.scrollHeight;
    using _timers = fakeTimers();
    await heading.click();
    await act(() => vi.advanceTimersByTime(1000));
    await vi.waitFor(() => {
      expect(viewport.scrollHeight).toBeGreaterThan(height + 500);
      expect(heading.element().getBoundingClientRect().top).toBeCloseTo(top, 0);
      expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeGreaterThan(
        500,
      );
    });
  });

  it("keeps following a streaming turn after a heading is expanded at the bottom", async () => {
    const props = { ...baseProps(), isWorking: true };
    const runId = RunId.make("live-run");
    const container = document.createElement("div");
    container.style.cssText =
      "height: min(600px, 100vh); width: 900px; display: flex; flex-direction: column;";
    const entries = [
      ...Array.from({ length: 12 }, (_, index) =>
        message(`Earlier context ${index}`, {}, `context-${index}`),
      ),
      message("Progress details\n\n".repeat(50), { role: "assistant", runId }, "progress"),
      message("Done", { role: "assistant", runId }, "final"),
    ];
    await using screen = await render(<MessagesTimeline {...props} timelineEntries={entries} />, {
      container,
    });
    const heading = screen.getByRole("button", { name: /^Worked for/ });
    await expect.element(heading).toHaveStyle({ pointerEvents: "auto" });
    const viewport = props.listRef.current!.getScrollableNode()!;
    const distanceFromEnd = () =>
      viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
    await vi.waitFor(() => expect(distanceFromEnd()).toBeLessThan(2));
    await heading.click();
    await screen.rerender(
      <MessagesTimeline
        {...props}
        timelineEntries={[
          ...entries,
          message("Streamed reply\n\n".repeat(40), { role: "assistant", runId }, "streamed"),
        ]}
      />,
    );
    await vi.waitFor(() => expect(distanceFromEnd()).toBeLessThan(2));
  });

  it.each(["delegated", "legacy", "missing"] as const)(
    "uses the reported task for %s completion notifications",
    async (source) => {
      setup();
      const now = DateTime.makeUnsafe(CREATED_AT);
      const childThreadId = ThreadId.make("shared-child");
      const task = (
        id: string,
        status: OrchestrationV2Subagent["status"],
        result: string,
      ): OrchestrationV2Subagent => ({
        id: NodeId.make(id),
        threadId: ThreadId.make("thread-1"),
        runId: null,
        parentNodeId: NodeId.make("parent-root"),
        origin: "app_owned",
        createdBy: "agent",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerThreadId: null,
        childThreadId,
        nativeTaskRef: null,
        prompt: "Simplify delivery",
        title: "Simplify delivery",
        model: null,
        status,
        result,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
      });
      const tasks = [
        task("original", "interrupted", "Old interrupted progress"),
        task("continued", "completed", "Final implementation report"),
        task("follow-up", "completed", "Follow-up explanation"),
      ];
      using _threadAtom = vi.spyOn(environmentThreadDetails, "threadAtom").mockReturnValue(
        Atom.make({
          projection: { subagents: tasks, turnItems: [], visibleTurnItems: [] },
        }) as never,
      );
      const onOpenThread = vi.fn();
      await using screen = await renderTimeline(
        (source === "delegated" ? ["continued", "follow-up"] : [source]).map((id) =>
          work(`notification-${id}`, {
            label: "Notification fallback",
            tone: "info",
            itemType: "notification",
            projectedItem: v2Item("notification", {
              id: `notification-${id}`,
              source:
                source === "legacy"
                  ? { kind: "subagent", childThreadId }
                  : { kind: "delegated_task", childThreadId, taskIds: [NodeId.make(id)] },
              outcome: "completed",
              summary: "Notification fallback",
            }),
          }),
        ),
        { onOpenThread },
      );
      if (source === "delegated") {
        expect(screen.text()).toContain("Final implementation report");
        expect(screen.text()).toContain("Follow-up explanation");
        expect(screen.text()).not.toContain("Old interrupted progress");
        await click(screen.buttons("Open Simplify delivery")[0]!);
        expect(onOpenThread).toHaveBeenCalledWith(childThreadId);
      } else if (source === "legacy") {
        expect(screen.text()).toContain("Old interrupted progress");
      } else {
        expect(screen.text()).toContain("Notification fallback");
        expect(screen.text()).not.toContain("Old interrupted progress");
      }
    },
  );
});

describe("MessagesTimeline messages", () => {
  it("settles when equally long messages have very different rendered heights", async () => {
    const props = baseProps();
    const tall = message("a\n\n".repeat(6000), { role: "assistant" }, "tall");
    const earlier = Array.from({ length: 80 }, (_, index) =>
      message(
        `<details><summary>Reply ${index}</summary>${"compact ".repeat(2250)}</details>`,
        { role: "assistant" },
        `earlier-${index}`,
      ),
    );
    let nestedCommits = 0;
    let maxNestedCommits = 0;
    const onRender = (_id: string, phase: string) => {
      nestedCommits = phase === "nested-update" ? nestedCommits + 1 : 0;
      maxNestedCommits = Math.max(maxNestedCommits, nestedCommits);
    };
    const timeline = (entries: Entry[]) => (
      <Profiler id="timeline" onRender={onRender}>
        <MessagesTimeline {...props} timelineEntries={entries} />
      </Profiler>
    );
    await using screen = await renderElement(timeline([tall]));
    await vi.waitFor(() =>
      expect(props.listRef.current?.getState().sizeAtIndex(0)).toBeGreaterThan(100_000),
    );
    const viewport = props.listRef.current!.getScrollableNode()!;
    await act(() => {
      viewport.scrollTop = 0;
      viewport.dispatchEvent(new Event("scroll"));
    });
    await screen.rerender(timeline([...earlier, tall]));
    await act(() => {
      void props.listRef.current!.scrollToIndex({ index: 0, animated: false });
    });
    await vi.waitFor(async () => {
      await act(() => {
        viewport.scrollTop = 0;
        viewport.dispatchEvent(new Event("scroll"));
      });
      expect(screen.text().includes("Reply 0")).toBe(true);
      expect(props.listRef.current!.getState().sizeAtIndex(0)).toBeGreaterThan(0);
    });
    expect(maxNestedCommits).toBeLessThan(20);
  });

  it("folds a user message only when the fold hides at least as much as it shows", async () => {
    setup();
    const lines = (count: number) =>
      Array.from({ length: count }, (_, index) => `Line ${index}`).join("\n");
    await using screen = await renderTimeline([
      message(lines(12), {}, "medium"),
      message(lines(60), {}, "long"),
    ]);
    await vi.waitFor(() => expect(screen.buttons("Show full message")).toHaveLength(1));
    const [medium, long] = [
      ...screen.container.querySelectorAll<HTMLElement>("[data-user-message-body]"),
    ];
    expect(medium!.dataset.userMessageCollapsible).toBe("false");
    expect(medium!.textContent).toContain("Line 11");
    const foldedHeight = long!.offsetHeight;
    await click(screen.button("Show full message"));
    expect(long!.offsetHeight).toBeGreaterThanOrEqual(foldedHeight * 2);
  });

  it("keeps the first and last message headings reachable from either end", async () => {
    setup();
    const props = baseProps();
    // Folded messages at both ends: their headings must not live inside the fold.
    const entries = Array.from({ length: 120 }, (_, index) =>
      index === 0
        ? message("First turn", { scheduledTaskId: TASK_ID }, "turn-0")
        : index === 119
          ? message(
              "Last turn",
              { createdBy: "agent", senderThreadId: ThreadId.make("thread-sender") },
              "turn-119",
            )
          : message(
              `Turn ${index}:\n\n${"x ".repeat(200)}`,
              { role: index % 2 === 0 ? "user" : "assistant" },
              `turn-${index}`,
            ),
    );
    await using screen = await renderElement(
      <MessagesTimeline {...props} timelineEntries={entries} />,
    );
    const headings = () => [...screen.container.querySelectorAll("h3")];
    const headingFor = (text: string) =>
      headings().find((heading) => heading.parentElement?.textContent?.includes(text));
    const viewport = props.listRef.current!.getScrollableNode()!;
    // A screen reader scrolls the heading it moves to into view.
    const expectHeadingInView = async (text: string, neighbour: string) => {
      await act(() => headingFor(text)!.scrollIntoView({ block: "start" }));
      await vi.waitFor(() => expect(screen.text()).toContain(neighbour));
      const row = headingFor(text)!.parentElement!.getBoundingClientRect();
      const view = viewport.getBoundingClientRect();
      expect(row.top).toBeLessThan(view.bottom);
      expect(row.bottom).toBeGreaterThan(view.top);
    };

    await vi.waitFor(() => expect(screen.text()).toContain("Turn 118:"));
    expect(screen.text()).not.toContain("Turn 60:");
    // Wrapping follows DOM order, so the ends must also sit first and last.
    await vi.waitFor(() => {
      expect(headings()[0]).toBe(headingFor("First turn"));
      expect(headings().at(-1)).toBe(headingFor("Last turn"));
    });

    await expectHeadingInView("First turn", "Turn 1:");
    expect(headingFor("Last turn")).toBeDefined();
    await expectHeadingInView("Last turn", "Turn 118:");
  });

  it("scrolls from the keyboard once F6 moves into the conversation", async () => {
    setup();
    const props = baseProps();
    const entries = Array.from({ length: 40 }, (_, index) =>
      message(`Turn ${index}:\n\n${"x ".repeat(200)}`, {}, `turn-${index}`),
    );
    await using _screen = await renderElement(
      <>
        <div
          {...workspaceAreaProps("conversation", 1, "Conversation")}
          className="relative flex min-h-0 flex-1 flex-col"
        >
          <MessagesTimeline {...props} timelineEntries={entries} />
        </div>
        <div {...workspaceAreaProps("composer", 2, "Message input")}>
          <button type="button">Send</button>
        </div>
      </>,
    );
    const focus = createWorkspaceFocusController(document);
    using _focus = { [Symbol.dispose]: focus.dispose };
    const viewport = props.listRef.current!.getScrollableNode()!;
    await vi.waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(0));
    const atEnd = viewport.scrollTop;
    page.getByRole("button", { name: "Send" }).element().focus();
    await userEvent.keyboard("{F6}");
    focus.move(-1);
    expect(viewport).toHaveAttribute("data-workspace-keyboard-focus");
    await userEvent.keyboard("{PageUp}");
    await vi.waitFor(() => expect(viewport.scrollTop).toBeLessThan(atEnd));
  });

  it("keeps long minimaps legible while keyboard navigation can still reach every turn", async () => {
    setup();
    const entries = Array.from({ length: 500 }, (_, index) =>
      message(`Question ${index}`, {}, `user-${index}`),
    );
    await using screen = await renderTimeline(entries, baseProps());
    const rail = screen.container.querySelector<HTMLButtonElement>(
      "[data-testid=timeline-minimap] button:has([data-minimap-strip])",
    )!;
    const strips = rail.querySelectorAll<HTMLElement>("[data-minimap-strip]");
    await vi.waitFor(() => expect(strips[strips.length - 1]?.dataset.inView).toBe("true"));
    expect(strips.length).toBeLessThanOrEqual(41);
    rail.focus();
    await userEvent.keyboard("{End}{ArrowUp}");
    await vi.waitFor(() => expect(rail.getAttribute("aria-label")).toContain("Question 498"));
    await userEvent.keyboard("{Home}{ArrowDown}");
    await vi.waitFor(() => expect(rail.getAttribute("aria-label")).toContain("Question 1"));
  });

  it("disables the minimap's next turn button at the bottom of the thread", async () => {
    setup();
    const props = baseProps();
    const entries = Array.from({ length: 16 }, (_, index) => [
      message(`Question ${index}`, {}, `user-${index}`),
      message(`Answer ${index}`, { role: "assistant" }, `assistant-${index}`),
    ]).flat();
    await using screen = await renderTimeline(entries, props);
    const viewport = props.listRef.current!.getScrollableNode()!;
    const strips = () => [
      ...screen.container.querySelectorAll<HTMLElement>("[data-minimap-strip]"),
    ];
    // Several final turns share the last screen, so the current turn is not the last one.
    await vi.waitFor(() => {
      expect(viewport.scrollTop).toBeGreaterThan(0);
      expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeLessThan(2);
      expect(strips()[0]?.dataset.inView).toBe("false");
      expect(
        strips()
          .slice(-2)
          .map((strip) => strip.dataset.inView),
      ).toEqual(["true", "true"]);
      expect(screen.button("Previous turn")).not.toBeDisabled();
    });

    expect(screen.button("Next turn")).toBeDisabled();

    viewport.scrollTop -= 30;
    await vi.waitFor(() => expect(screen.button("Next turn")).not.toBeDisabled());
    // Legend keeps its initial end anchor until a scroll leaves the end, and re-pins on resize.
    viewport.scrollTop = 0;
    await vi.waitFor(() => expect(strips()[0]?.dataset.inView).toBe("true"));

    // Shrinking a detached viewport moves the bottom away without a scroll event.
    await screen.rerender(
      <MessagesTimeline {...props} timelineEntries={entries} liveFollowEnabled={false} />,
    );
    viewport.scrollTop = viewport.scrollHeight;
    await vi.waitFor(() => expect(screen.button("Next turn")).toBeDisabled());
    screen.container.style.height = "600px";
    await vi.waitFor(() => {
      expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeGreaterThan(
        500,
      );
      expect(screen.button("Next turn")).not.toBeDisabled();
    });

    // So does a footer that grows below a detached bottom.
    viewport.scrollTop = viewport.scrollHeight;
    await vi.waitFor(() => expect(screen.button("Next turn")).toBeDisabled());
    await screen.rerender(
      <MessagesTimeline
        {...props}
        timelineEntries={entries}
        liveFollowEnabled={false}
        footer={<div style={{ height: 400 }} />}
      />,
    );
    await vi.waitFor(() => {
      expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeGreaterThan(
        300,
      );
      expect(screen.button("Next turn")).not.toBeDisabled();
    });
  });

  it("enables the minimap's next turn button on a thread restored above its bottom", async () => {
    setup();
    const base = baseProps();
    const turns = (prefix: string) =>
      Array.from({ length: 16 }, (_, index) => [
        message(`${prefix} question ${index}`, {}, `${prefix}-user-${index}`),
        message(`${prefix} answer ${index}`, { role: "assistant" }, `${prefix}-assistant-${index}`),
      ]).flat();
    const other = "environment-local:thread-minimap-restored";
    rememberTimelinePosition(
      other,
      { rowId: "entry-b-user-4", offsetWithinRow: 0, scrollOffset: 0, atEnd: false },
      false,
    );
    await using screen = await renderElement(
      <MessagesTimeline {...base} timelineEntries={turns("a")} />,
    );
    const viewport = base.listRef.current!.getScrollableNode()!;
    await vi.waitFor(() => {
      expect(viewport.scrollTop).toBeGreaterThan(0);
      expect(screen.button("Next turn")).toBeDisabled();
    });

    await screen.rerender(
      <MessagesTimeline
        {...base}
        routeThreadKey={other}
        timelineEntries={turns("b")}
        liveFollowEnabled={false}
      />,
    );
    await vi.waitFor(() => {
      const row = screen.container.querySelector('[data-timeline-row-id="entry-b-user-4"]');
      expect(row).not.toBeNull();
      expect(
        Math.abs(row!.getBoundingClientRect().top - viewport.getBoundingClientRect().top),
      ).toBeLessThanOrEqual(2);
      expect(screen.button("Next turn")).not.toBeDisabled();
    });
  });

  it("keeps rows in item order after a reload or thread switch, before any timer runs", async () => {
    setup();
    // NVDA's browse mode keeps the first DOM order it reads, so a timer that sorts rows later is too late.
    using _timers = fakeTimers();
    const thread = (name: string) =>
      Array.from({ length: 120 }, (_, index) =>
        message(
          `${name} turn ${index}:\n\n${"x ".repeat(200)}`,
          { role: index % 2 === 0 ? "user" : "assistant" },
          `${name}-${index}`,
        ),
      );
    const props = baseProps();
    await using screen = await renderElement(
      <MessagesTimeline {...props} timelineEntries={thread("A")} />,
    );
    const turnsInDomOrder = () =>
      [...screen.container.querySelectorAll("h3")].map((heading) =>
        Number(/turn (\d+):/.exec(heading.parentElement?.textContent ?? "")?.[1]),
      );
    const expectItemOrder = () => {
      const turns = turnsInDomOrder();
      expect(turns).toEqual(turns.toSorted((a, b) => a - b));
    };

    expect(screen.text()).toContain("A turn 118:");
    expect(turnsInDomOrder()).toContain(0);
    expectItemOrder();

    await screen.rerender(
      <MessagesTimeline
        {...props}
        routeThreadKey={`${props.routeThreadKey}-other`}
        timelineEntries={thread("B")}
      />,
    );
    expect(screen.text()).toContain("B turn 118:");
    expect(screen.text()).not.toContain("A turn");
    expectItemOrder();
  });

  it("puts rows back in item order soon after a continuous scroll stops", async () => {
    setup();
    const props = baseProps();
    await using screen = await renderElement(
      <MessagesTimeline
        {...props}
        timelineEntries={Array.from({ length: 120 }, (_, index) =>
          message(
            `Turn ${index}:\n\n${"x ".repeat(200)}`,
            { role: index % 2 === 0 ? "user" : "assistant" },
            `turn-${index}`,
          ),
        )}
      />,
    );
    await vi.waitFor(() => expect(screen.text()).toContain("Turn 118:"));
    using _timers = fakeTimers();
    const turnsInDomOrder = () =>
      [...screen.container.querySelectorAll("h3")].map((heading) =>
        Number(/Turn (\d+):/.exec(heading.parentElement?.textContent ?? "")?.[1]),
      );
    const viewport = props.listRef.current!.getScrollableNode()!;

    const scroll = async (by: number) => {
      for (let step = 0; step < 40; step++) {
        await act(() => {
          viewport.scrollTop += by;
          viewport.dispatchEvent(new Event("scroll"));
          vi.advanceTimersByTime(16);
        });
      }
      // Wrapping right after a scroll must still reach the first and last message.
      expect(turnsInDomOrder()[0]).toBe(0);
      expect(turnsInDomOrder().at(-1)).toBe(119);
    };

    await act(() => {
      viewport.scrollTop = 0;
      viewport.dispatchEvent(new Event("scroll"));
      vi.advanceTimersByTime(300);
    });
    await scroll(300);
    expect(turnsInDomOrder().filter((turn) => turn > 0 && turn < 100).length).toBeGreaterThan(0);
    await scroll(-300);

    await act(() => vi.advanceTimersByTime(300));
    const turns = turnsInDomOrder();
    expect(turns).toEqual(turns.toSorted((a, b) => a - b));
  });

  it("steps the minimap's next turn past two adjacent user messages", async () => {
    const props = baseProps();
    const reply = (id: string) => message("Reply.\n\n".repeat(120), { role: "assistant" }, id);
    const userIds = ["turn-0", "turn-1", "turn-2", "pair-a", "pair-b", "turn-3", "turn-4"];
    const entries = [
      ...["turn-0", "turn-1", "turn-2"].flatMap((id) => [message(id, {}, id), reply(`${id}-r`)]),
      message("pair-a", {}, "pair-a"),
      message("pair-b", {}, "pair-b"),
      reply("pair-b-r"),
      ...["turn-3", "turn-4"].flatMap((id) => [message(id, {}, id), reply(`${id}-r`)]),
    ];
    const session = cdp();
    await session.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    try {
      await using screen = await renderTimeline(entries, props);
      const viewport = props.listRef.current!.getScrollableNode()!;
      const strips = () => [...screen.container.querySelectorAll("[data-minimap-strip]")];
      const turnAtTop = () =>
        userIds.find((id) => {
          const row = screen.container.querySelector(`[data-message-id="${id}"]`);
          if (!row) return false;
          const offset = row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
          return offset >= 0 && offset < 100;
        });
      await act(() => {
        void props.listRef.current!.scrollToIndex({ index: 0, animated: false });
      });
      await vi.waitFor(() => expect(strips()[0]?.getAttribute("data-in-view")).toBe("true"));

      // Clicks again while the view has not moved, as a user would.
      for (const id of userIds.slice(1)) {
        const from = turnAtTop();
        await vi.waitFor(async () => {
          if (turnAtTop() === from) await click(screen.button("Next turn"));
          expect(turnAtTop(), "turn at the top after Next turn").toBe(id);
        });
      }
    } finally {
      await session.send("Emulation.setEmulatedMedia", { features: [] });
    }
  });

  it("preserves XML-like tags and comparisons in user messages as text", async () => {
    const source = [
      'Without reading a file, do you have <global-agent-instructions scope="workspace">',
      'Before <nested data-value="a&b">inside</nested> after',
      "</global-agent-instructions> in your context?",
      "Comparison: 2 < 3 and 5 > 4.",
    ];
    await using screen = await renderTimeline([message(source.join("\n"))]);
    for (const line of source) expect(screen.text()).toContain(line);
    expect(screen.container.querySelector("global-agent-instructions, nested")).toBeNull();
  });

  it("renders unsafe user HTML as inert source text", async () => {
    const source =
      '<script>globalThis.__t3Xss = 1</script><img src="x" onerror="globalThis.__t3Xss = 2">';
    await using screen = await renderTimeline([message(source)]);
    expect(screen.text()).toContain(source);
    expect(screen.container.querySelector("script, img")).toBeNull();
    expect((globalThis as { __t3Xss?: number }).__t3Xss).toBeUndefined();
  });

  it("keeps single tildes in user paths literal without changing double tildes or assistant text", async () => {
    const source =
      "Install the skill as ~/folder-a/skills/x, then follow the guide (~/folder-a/guide.md).";
    await using screen = await renderTimeline([
      message(source),
      message("Drop ~~the old plan~~", {}, "message-2"),
      message(source, { role: "assistant" }, "assistant-1"),
    ]);
    const [user, doubleTilde, assistant] = screen.container.querySelectorAll<HTMLElement>(
      "[data-timeline-row-kind=message]",
    );
    expect(user?.textContent).toContain(source);
    expect(user?.querySelector("del")).toBeNull();
    expect(doubleTilde?.querySelector("del")?.textContent).toBe("the old plan");
    expect(assistant?.querySelector("del")?.textContent).toBe(
      "/folder-a/skills/x, then follow the guide (",
    );
  });

  it("renders sanitized raw HTML in assistant messages", async () => {
    await using screen = await renderTimeline([
      message(
        [
          '<details onclick="globalThis.__t3Xss = 1">',
          "<summary>Safe details</summary>",
          "<script>globalThis.__t3Xss = 2</script>",
          '<img src="x" onerror="globalThis.__t3Xss = 3">',
          '<a href="javascript:globalThis.__t3Xss = 4">Unsafe link</a>',
          "</details>",
        ].join(""),
        { role: "assistant" },
      ),
    ]);
    expect(screen.container.querySelector("[data-markdown-details]")?.textContent).toContain(
      "Safe details",
    );
    expect(screen.text()).not.toContain("<details");
    expect(screen.container.querySelector("script, [onclick], [onerror]")).toBeNull();
    expect(screen.container.innerHTML).not.toContain("javascript:");
    await click(screen.button("Safe details"));
    expect((globalThis as { __t3Xss?: number }).__t3Xss).toBeUndefined();
  });

  const revealModes = ["inline", "at-end", "delayed", "grouped-delayed", "grouped-end"];
  it.each(revealModes)("reveals %s output", async (mode) => {
    const inline = mode === "inline" || mode === "at-end";
    setup();
    environmentQuery.data =
      mode === "grouped-end"
        ? {
            output: { text: `${"output line\n".repeat(10)}TOOL_INPUT_END`, truncated: false },
            running: false,
          }
        : null;
    environmentQuery.error = null;
    const props = baseProps();
    const composerOverlayHeight = mode === "grouped-end" ? 140 : 200;
    const tallEntries = Array.from({ length: 12 }, (_, index) =>
      message(
        `Message ${index}\n\n${"Long paragraph. ".repeat(80)}`,
        { role: "assistant" },
        `tall-${index}`,
      ),
    );
    const projectedItem = makeStreamingTimelineFixture().visibleTurnItems[1]!;
    const source = {
      detail: () => Atom.make(AsyncResult.initial()),
      commandOutput: () => Atom.make(AsyncResult.initial()),
    };
    let outerGrowth = false;
    let routeThreadKey = props.routeThreadKey;
    const timeline = () => (
      <MessagesTimeline
        {...props}
        routeThreadKey={routeThreadKey}
        liveFollowEnabled={false}
        {...(inline
          ? {}
          : {
              turnItemSource: {
                detail: () => source.detail(),
                commandOutput: () => source.commandOutput(),
              },
            })}
        contentInsetEndAdjustment={composerOverlayHeight}
        timelineEntries={[
          ...tallEntries.slice(0, 6),
          {
            id: "tool-near-composer",
            kind: "work",
            createdAt: CREATED_AT,
            entry: {
              id: "tool-near-composer",
              createdAt: CREATED_AT,
              label: "Example tool",
              toolTitle: "Example tool",
              tone: "tool",
              itemType: "dynamic_tool",
              toolLifecycleStatus: "completed",
              toolData: { input: { query: `${"x".repeat(1200)} TOOL_INPUT_END` } },
              ...(inline
                ? {}
                : {
                    itemType: "command_execution",
                    projectedItem,
                    structuredPayload: projectedItem.item,
                  }),
            },
          },
          ...(mode.startsWith("grouped-")
            ? [
                {
                  id: "another-tool",
                  kind: "work" as const,
                  createdAt: CREATED_AT,
                  entry: {
                    id: "another-tool",
                    createdAt: CREATED_AT,
                    label: "Other tool",
                    tone: "tool" as const,
                    itemType: "dynamic_tool" as const,
                    toolLifecycleStatus: "completed" as const,
                    toolData: { input: { query: "other" } },
                  },
                },
              ]
            : []),
          ...(mode === "grouped-end"
            ? [message("Completed.", { role: "assistant" }, "final-message")]
            : mode === "at-end"
              ? [message("Done.", { role: "assistant" }, "final-message")]
              : tallEntries.slice(6)),
          ...(outerGrowth
            ? [message("Later output\n\n".repeat(20), { role: "assistant" }, "outer-growth")]
            : []),
        ]}
      />
    );
    await using screen = await renderElement(
      mode === "grouped-delayed" ? (
        <MessagesTimeline {...props} timelineEntries={[message("Previous thread")]} />
      ) : (
        timeline()
      ),
    );
    if (mode === "grouped-end") screen.container.style.height = "648px";
    await vi.waitFor(() => expect(props.listRef.current?.getScrollableNode()).toBeTruthy());
    const viewport = props.listRef.current!.getScrollableNode()!;
    if (mode === "grouped-delayed") {
      routeThreadKey = `${routeThreadKey}-switched`;
      await screen.rerender(timeline());
      await vi.waitFor(() => expect(viewport.scrollHeight).toBeGreaterThan(3000));
      await act(() => viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));
    }
    if (mode.startsWith("grouped-")) {
      await act(() => {
        void props.listRef.current!.scrollToIndex({ index: 6, animated: false });
      });
      await vi.waitFor(() =>
        expect(
          screen.container.querySelector('[data-timeline-row-kind="work-toggle"] button'),
        ).not.toBeNull(),
      );
      const group = () =>
        screen.container.querySelector<HTMLElement>(
          '[data-timeline-row-kind="work-toggle"] button',
        )!;
      await click(group());
      await vi.waitFor(() =>
        expect(
          screen.container.querySelector('[data-work-entry-id="tool-near-composer"]'),
        ).not.toBeNull(),
      );
      if (mode === "grouped-delayed") {
        await click(
          screen.container.querySelector<HTMLElement>('[data-work-entry-id="tool-near-composer"]')!,
        );
        await vi.waitFor(() => expect(screen.text()).toContain("Loading output"));
        await click(group());
      }
    }
    const header = () => {
      if (mode === "grouped-end")
        return screen.container.querySelector<HTMLElement>(
          '[data-work-entry-id="tool-near-composer"]',
        )!;
      if (mode === "grouped-delayed")
        return screen.container.querySelector<HTMLElement>(
          '[data-timeline-row-kind="work-toggle"] button',
        )!;
      const rows = screen.container.querySelectorAll<HTMLElement>(
        '[data-timeline-row-kind="work"] [role="button"]',
      );
      if (!rows[0]) throw new Error(screen.text());
      return rows[0];
    };
    const visibleBottom = () => viewport.getBoundingClientRect().bottom - composerOverlayHeight;
    await act(() => {
      void props.listRef.current!.scrollToIndex({ index: 6, animated: false });
    });
    if (mode === "at-end") {
      await act(() => {
        void props.listRef.current!.scrollToEnd({ animated: false });
      });
      await vi.waitFor(() =>
        expect(resolveTimelineIsAtEnd(props.listRef.current!.getState())).toBe(true),
      );
    } else {
      await vi.waitFor(async () => {
        await act(() => {
          viewport.scrollTop += header().getBoundingClientRect().bottom - (visibleBottom() - 8);
          viewport.dispatchEvent(new Event("scroll"));
        });
        expect(resolveTimelineIsAtEnd(props.listRef.current!.getState())).toBe(false);
        expect(header().getBoundingClientRect().bottom).toBeLessThanOrEqual(visibleBottom());
        expect(header().getBoundingClientRect().top).toBeGreaterThan(
          viewport.getBoundingClientRect().top,
        );
      });
    }

    const collapsedScrollTop = viewport.scrollTop;
    using scrollBy = vi.spyOn(viewport, "scrollBy");
    // The nested row can measure before the outer scroller gains its new range.
    if (mode === "grouped-delayed") scrollBy.mockImplementationOnce(() => {});
    await click(header());
    if (mode === "grouped-delayed") {
      await vi.waitFor(() => expect(scrollBy).toHaveBeenCalled());
      outerGrowth = true;
      await screen.rerender(timeline());
      await vi.waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(collapsedScrollTop));
    }
    if (!inline && mode !== "grouped-end") {
      await vi.waitFor(() =>
        expect(header().getBoundingClientRect().bottom).toBeLessThanOrEqual(visibleBottom() + 1),
      );
      await vi.waitFor(() => expect(screen.text()).toContain("Loading output"));
      environmentQuery.data = {
        output: { text: `${"output line\n".repeat(20)}TOOL_INPUT_END`, truncated: false },
        running: false,
      };
      await screen.rerender(timeline());
    }
    const inputEnd = () =>
      Array.from(screen.container.querySelectorAll<HTMLElement>("*")).findLast((element) =>
        element.textContent?.includes("TOOL_INPUT_END"),
      )!;
    await vi.waitFor(() =>
      expect(inputEnd().getBoundingClientRect().bottom).toBeLessThanOrEqual(visibleBottom() + 1),
    );
    await vi.waitFor(() =>
      expect(header().getBoundingClientRect().top).toBeGreaterThanOrEqual(
        viewport.getBoundingClientRect().top,
      ),
    );
  });
});

function usageLimitEntries(resetAt: string) {
  const threadId = ThreadId.make("usage-limit-thread");
  const at = DateTime.makeUnsafe(CREATED_AT);
  return deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: [
      {
        position: 0,
        visibility: "local",
        sourceThreadId: threadId,
        sourceItemId: TurnItemId.make("usage-limit"),
        item: {
          id: TurnItemId.make("usage-limit"),
          threadId,
          runId: RunId.make("usage-limit-run"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 0,
          title: null,
          startedAt: at,
          completedAt: at,
          updatedAt: at,
          type: "error",
          status: "failed",
          failure: {
            class: "usage_limit",
            message: "You've hit your usage limit.",
            code: null,
            retryable: true,
            resetAt,
          },
        },
      },
    ],
    optimisticMessages: [],
  });
}

it("pairs an Antigravity verification notice with its own failed turn", async () => {
  setup();
  const at = DateTime.makeUnsafe(CREATED_AT);
  const notice = v2Item("assistant_message", {
    updatedAt: at,
    startedAt: at,
    messageId: "notice",
    streaming: false,
    text: "\n⚠ Verification Required\n",
  });
  const failure = v2Item("error", {
    updatedAt: at,
    startedAt: at,
    status: "failed",
    title: "Provider error",
    failure: {
      class: "provider_error",
      code: null,
      retryable: null,
      message: "Antigravity stopped this turn because of an error.",
    },
  });
  const entries = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: [notice, failure],
    optimisticMessages: [],
  });
  await using screen = await renderTimeline(entries);
  await expect
    .element(screen.getByRole("alert").getByText("Account verification required"))
    .toBeVisible();
  expect(screen.text()).not.toContain("⚠ Verification Required");
});

it("shows recovery instructions for an Antigravity timeout saved by an older build", async () => {
  setup();
  const at = DateTime.makeUnsafe(CREATED_AT);
  const row = v2Item("error", {
    status: "failed",
    startedAt: at,
    updatedAt: at,
    completedAt: at,
    title: "Provider error",
    failure: {
      class: "provider_error",
      code: null,
      retryable: null,
      message:
        "Antigravity sent nothing for 15 minutes, so T3 Code stopped the turn and restarted the agent. Send a message to continue.",
    },
  });
  const entries = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: [row],
    optimisticMessages: [],
  });
  const locale = "zh-CN";
  await using screen = await renderElement(
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => {},
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      <MessagesTimeline {...baseProps()} timelineEntries={entries} />
    </WebI18nContext>,
  );
  await expect.element(screen.getByText("等待 Agent 进展超时")).toBeVisible();
  await expect.element(screen.getByText(/15 分钟没有收到 Antigravity 的进展更新/)).toBeVisible();
});

describe("MessagesTimeline usage limit notice", () => {
  it("labels the retry time with the viewer's timezone", async () => {
    await using screen = await renderTimeline(usageLimitEntries("2026-03-17T19:30:00.000Z"));
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(screen.text()).not.toContain("Retry after");
    await userEvent.click(screen.getByRole("button", { name: "Turn paused" }));
    expect(screen.text()).toMatch(/Usage limit reached\. Retry after .+\./);
    expect(screen.text()).toContain(`(${timeZone})`);
  });

  it("keeps the retry time in the named zone after the viewer's timezone changes", async () => {
    const resetAt = "2026-07-01T19:30:00.000Z";
    const session = cdp();
    await session.send("Emulation.setTimezoneOverride", { timezoneId: "Europe/Madrid" });
    try {
      {
        await using _madrid = await renderTimeline(usageLimitEntries(resetAt));
      }
      await session.send("Emulation.setTimezoneOverride", { timezoneId: "America/New_York" });
      await using screen = await renderTimeline(usageLimitEntries(resetAt));
      await userEvent.click(screen.getByRole("button", { name: "Turn paused" }));
      const newYorkTime = new Date(resetAt).toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/New_York",
      });
      expect(screen.text()).toContain(`${newYorkTime} (America/New_York)`);
    } finally {
      await session.send("Emulation.setTimezoneOverride", { timezoneId: "" });
    }
  });
});

const CITATION_REQUEST = {
  key: "activation-1",
  citation: {
    version: 1,
    environmentId: ENVIRONMENT_ID,
    threadId: ThreadId.make("thread-cited"),
    messageId: MessageId.make("cited"),
    text: "the cited answer",
    start: 0,
    end: 16,
    prefix: "",
    suffix: "",
  },
} satisfies NonNullable<TimelineProps["citationRequest"]>;

describe("MessagesTimeline citations", () => {
  it("offers Cite for text an agent sent with send_to_user", async () => {
    const text = "The draft the next question refers to";
    await using screen = await renderTimeline(
      [
        {
          id: "sent",
          kind: "sent-message",
          createdAt: CREATED_AT,
          runId: RunId.make("run-sent"),
          text,
        },
      ],
      { onCiteAssistantText: () => true },
    );
    await expect.element(screen.getByText(text)).toHaveStyle({ pointerEvents: "auto" });
    await userEvent.tripleClick(screen.getByText(text));
    await expect
      .element(page.getByRole("button", { name: "Cite selection in composer" }))
      .toBeVisible();
  });

  it("lands a citation present at mount under StrictMode", async () => {
    await using _screen = await renderElement(
      <StrictMode>
        <MessagesTimeline
          {...baseProps()}
          timelineEntries={[
            message("A question", {}, "question"),
            message("the cited answer", { role: "assistant" }, "cited"),
          ]}
          citationRequest={CITATION_REQUEST}
          citationHistory={{ _tag: "found" }}
        />
      </StrictMode>,
      // The test router mounts route content without StrictMode's effect replay.
      { router: false },
    );
    // StrictMode replays effect cleanups on mount; the activation must survive them.
    await vi.waitFor(() =>
      expect(document.querySelector("[data-citation-highlighted]")?.textContent).toContain(
        "the cited answer",
      ),
    );
  });

  it("opens the superseded attempt that folds the cited response", async () => {
    const runId = RunId.make("run-steered");
    const attempt = (id: string, ordinal: number, status: "superseded" | "running") => ({
      id: RunAttemptId.make(id),
      runId,
      attemptOrdinal: ordinal,
      rootNodeId: `node-${id}` as never,
      status,
      completedAt: null,
    });
    const superseded = attempt("attempt-1", 1, "superseded");
    const active = attempt("attempt-2", 2, "running");
    const inAttempt = (entry: Entry, entryAttempt: typeof superseded): Entry => ({
      ...entry,
      attempt: entryAttempt,
    });
    await using _screen = await renderTimeline(
      [
        inAttempt(message("Build it", { runId }, "question"), superseded),
        inAttempt(message("the cited answer", { role: "assistant", runId }, "cited"), superseded),
        inAttempt(message("Change direction", { runId }, "steer"), active),
        inAttempt(message("Current response", { role: "assistant", runId }, "current"), active),
      ],
      {
        latestRun: { runId, status: "running", startedAt: CREATED_AT, completedAt: null },
        citationRequest: CITATION_REQUEST,
        citationHistory: { _tag: "found" },
      },
    );
    await vi.waitFor(() =>
      expect(document.querySelector("[data-citation-highlighted]")?.textContent).toContain(
        "the cited answer",
      ),
    );
  });

  it("waits for cited history to load before giving up on a response outside the window", async () => {
    using toast = vi.spyOn(toastManager, "add");
    const props = baseProps();
    const citationRequest = CITATION_REQUEST;
    const recent = message("A recent question", {}, "recent");
    const timeline = (entries: Entry[], citationHistory: CitedHistory) => (
      <MessagesTimeline
        {...props}
        timelineEntries={entries}
        citationRequest={citationRequest}
        citationHistory={citationHistory}
      />
    );
    await using screen = await renderElement(timeline([recent], { _tag: "loading" }));
    await expect.element(screen.getByText("A recent question")).toBeVisible();

    await screen.rerender(
      timeline([message("the cited answer", { role: "assistant" }, "cited"), recent], {
        _tag: "found",
      }),
    );
    await expect.element(screen.getByText("the cited answer")).toBeVisible();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("MessagesTimeline automation prompts", () => {
  it("folds an automation prompt into a bubble titled by its task", async () => {
    setup({ scheduledTasks: [{ id: TASK_ID, title: "Nightly triage" }] });
    await using screen = await renderTimeline([
      message(AUTOMATION_PROMPT, { scheduledTaskId: TASK_ID }),
    ]);
    const row = screen.button(/^Automation/);
    expect(row.textContent).toContain("Nightly triage");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(screen.text()).not.toContain("close duplicates");

    await click(row);
    expect(screen.text()).toContain("Label every new issue and close duplicates.");
    const link = [...screen.container.querySelectorAll("a")].find(
      (anchor) => anchor.textContent === "Open automation",
    );
    expect(link?.getAttribute("href")).toContain(`taskId=${TASK_ID}`);
    expect(screen.buttons(/copy/i)).not.toHaveLength(0);
  });

  it("falls back to the prompt's first line without a task title", async () => {
    setup();
    await using screen = await renderTimeline([
      message(AUTOMATION_PROMPT, { scheduledTaskId: TASK_ID }),
    ]);
    expect(screen.button(/^Automation/).textContent).toContain("Triage the inbox");
  });

  it("leaves ordinary user messages as full bubbles", async () => {
    setup();
    await using screen = await renderTimeline([message(AUTOMATION_PROMPT)]);
    expect(screen.buttons(/^Automation/)).toHaveLength(0);
    expect(screen.text()).toContain("Label every new issue and close duplicates.");
  });

  it("reveals a find match beyond the folded automation prompt's initial viewport", async () => {
    setup();
    const prompt = `${"Inspect the next item.\n\n".repeat(16)}Close duplicates.`;
    await using screen = await renderTimeline([message(prompt, { scheduledTaskId: TASK_ID })], {
      findExpanded: true,
      findQuery: "duplicates",
      activeFindMatch: { entryId: "entry-message-1", runId: null, occurrence: 0 },
    });
    await vi.waitFor(() =>
      expect(screen.button(/^Automation/).getAttribute("aria-expanded")).toBe("true"),
    );
    const { range } = collectThreadFindRanges(screen.container, "duplicates")[0]!;
    const details = screen.container.querySelector("[data-thread-find-text]")!;
    expect(range.getBoundingClientRect().top - details.getBoundingClientRect().top).toBeGreaterThan(
      384,
    );
    expect(range.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      details.getBoundingClientRect().bottom,
    );
  });

  it("shows edit-from-here once an automation prompt is expanded", async () => {
    setup();
    const runId = RunId.make("run-1");
    await using screen = await renderTimeline(
      [
        message(
          AUTOMATION_PROMPT,
          { scheduledTaskId: TASK_ID, runId, inputIntent: "turn_start" },
          "user-1",
        ),
        message("Done", { role: "assistant", runId }, "assistant-1"),
      ],
      {
        supportsConversationRollback: true,
        threadStartCheckpointAvailable: true,
        turnDiffSummaries: [
          {
            runId,
            checkpointTurnCount: 1,
            checkpointRef: "checkpoint-1" as never,
            status: "ready",
            files: [],
            assistantMessageId: MessageId.make("assistant-1"),
            completedAt: CREATED_AT,
          },
        ],
      },
    );
    expect(screen.buttons("Edit from here")).toHaveLength(0);
    await click(screen.button(/^Automation/));
    expect(screen.buttons("Edit from here")).toHaveLength(1);
  });
});

const SENDER_THREAD_ID = ThreadId.make("thread-sender");
const AGENT_MESSAGE = "Review finished\n\nThe migration drops the index before backfilling it.";

describe("MessagesTimeline agent messages", () => {
  it("folds a message from another agent into a one-line preview", async () => {
    setup();
    const onOpenThread = vi.fn();
    await using screen = await renderTimeline(
      [
        message(AGENT_MESSAGE, { createdBy: "agent", senderThreadId: SENDER_THREAD_ID }),
        // Sent from a linked environment this client does not reach.
        message(
          "Linked review finished",
          {
            createdBy: "agent",
            linkedSender: {
              environmentId: EnvironmentId.make("environment-linked"),
              threadId: SENDER_THREAD_ID,
              title: "Release lead",
            },
          },
          "message-linked",
        ),
      ],
      { onOpenThread },
    );
    const row = screen.button(/^Agent/);
    expect(row.textContent).toContain("Review finished");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(screen.text()).not.toContain("drops the index");
    expect(screen.buttons("Open thread")).toHaveLength(0);

    await click(row);
    expect(screen.text()).toContain("The migration drops the index before backfilling it.");
    await click(screen.button("Open thread"));
    expect(onOpenThread).toHaveBeenCalledWith(SENDER_THREAD_ID, ENVIRONMENT_ID);

    await click(screen.button(/^Agent/));
    expect(screen.text()).not.toContain("drops the index");

    // The linked sender shows the title it sent, and its thread cannot be opened from here.
    await click(screen.button(/^Release lead/));
    expect(screen.buttons("Open thread")).toHaveLength(0);
  });

  it("leaves messages sent by T3 Code as full bubbles", async () => {
    setup();
    await using screen = await renderTimeline([
      message(AGENT_MESSAGE, { createdBy: "agent", creationSource: "server" }),
    ]);
    expect(screen.buttons(/^Agent/)).toHaveLength(0);
    expect(screen.text()).toContain("drops the index");
  });

  it("reveals a find match inside a folded agent message", async () => {
    setup();
    const text = `${"Checked the next file.\n\n".repeat(16)}The migration drops the index.`;
    await using screen = await renderTimeline(
      [message(text, { createdBy: "agent", senderThreadId: SENDER_THREAD_ID })],
      {
        findExpanded: true,
        findQuery: "drops the index",
        activeFindMatch: { entryId: "entry-message-1", runId: null, occurrence: 0 },
      },
    );
    await vi.waitFor(() =>
      expect(screen.button(/^Agent/).getAttribute("aria-expanded")).toBe("true"),
    );
    const { range } = collectThreadFindRanges(screen.container, "drops the index")[0]!;
    const body = screen.container.querySelector("[data-user-message-body]")!;
    expect(range.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(range.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      body.getBoundingClientRect().bottom,
    );
  });
});

describe("MessagesTimeline attachments", () => {
  it("shows attached files and images before the user bubble while preserving the message text", async () => {
    setup();
    const file = {
      type: "file" as const,
      id: "brief",
      name: "brief.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
    };
    const record = {
      kind: "file" as const,
      version: 1 as const,
      contextId: ComposerContextId.make("file-brief"),
      label: file.name,
      attachmentId: file.id,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    };
    const image = {
      type: "image" as const,
      id: "figure",
      name: "figure.png",
      mimeType: "image/png",
      sizeBytes: 4096,
      previewUrl:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    };
    const imageRecord = {
      ...record,
      kind: "image" as const,
      contextId: ComposerContextId.make("image-figure"),
      label: image.name,
      attachmentId: image.id,
      name: image.name,
      mimeType: image.mimeType,
      sizeBytes: image.sizeBytes,
    };
    const openFile = vi.fn();
    await using screen = await renderTimeline(
      [
        message(
          `${formatComposerContextReference(record)} ${formatComposerContextReference(imageRecord)} Please review the formulas.`,
          {
            attachments: [file, image],
            context: { version: 1, records: [record, imageRecord] },
          },
        ),
      ],
      { onFileOpen: openFile },
    );
    const card = screen.getByRole("button", { name: /preview brief\.pdf/i });
    await expect.element(card).toBeVisible();
    expect(card.element().closest("[data-message-attachments]")).not.toBeNull();
    const preview = screen.getByRole("img", { name: "figure.png" });
    await expect.element(preview).toBeVisible();
    expect(preview.element().closest("[data-message-attachments]")).not.toBeNull();
    await card.click();
    expect(openFile).toHaveBeenCalledWith(file);
    const bubble = screen.getByText("Please review the formulas.", { exact: true });
    await expect.element(bubble).toBeVisible();
    expect(bubble.element().closest("[data-user-message-bubble]")?.textContent).not.toContain(
      "brief.pdf",
    );
  });

  it.each(["image", "file"] as const)(
    "copies only matching context records for a wordless %s attachment",
    async (kind) => {
      const attachment = {
        type: kind,
        id: "media",
        name: kind === "image" ? "photo.png" : "clip.mp4",
        mimeType: kind === "image" ? "image/png" : "video/mp4",
        sizeBytes: 100,
        downloadable: false,
      };
      const record = {
        version: 1 as const,
        ...(kind === "image" ? { kind: "image" as const } : { kind: "file" as const }),
        contextId: ComposerContextId.make("media-context"),
        label: attachment.name,
        attachmentId: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      };
      await using screen = await renderTimeline([message("", { attachments: [attachment] })]);
      expect(screen.buttons("Copy message")).toHaveLength(0);
      await screen.rerender(
        <MessagesTimeline
          {...baseProps()}
          timelineEntries={[
            message("", {
              attachments: [attachment],
              context: { version: 1, records: [{ ...record, attachmentId: "other" }] },
            }),
          ]}
        />,
      );
      expect(screen.buttons("Copy message")).toHaveLength(0);
      await screen.rerender(
        <MessagesTimeline
          {...baseProps()}
          timelineEntries={[
            message("", {
              attachments: [attachment],
              context: {
                version: 1,
                records: [
                  record,
                  {
                    ...record,
                    contextId: ComposerContextId.make("other-context"),
                    attachmentId: "other",
                  },
                ],
              },
            }),
          ]}
        />,
      );
      using write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue();
      await click(screen.button("Copy message"));
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
      const [item] = write.mock.calls[0]![0];
      const text = await (await item!.getType("text/plain")).text();
      const fragment = await (await item!.getType(COMPOSER_CONTEXT_CLIPBOARD_MIME)).text();
      expect(
        collectComposerContextReferences(text).map((reference) => reference.contextId),
      ).toEqual([record.contextId]);
      expect(decodeComposerContextFragment(fragment)?.records).toEqual([record]);
    },
  );

  it.each(["loadedmetadata", "loadeddata", "canplay"])(
    "plays audio with unknown duration after %s and updates the total later",
    async (readyEvent) => {
      const onOpen = vi.fn();
      const preview = (failed = false) => (
        <AudioPreview
          compact
          src="data:audio/webm;base64,"
          name="recording.webm"
          failed={failed}
          onOpen={onOpen}
        />
      );
      await using screen = await renderElement(<div dir="rtl">{preview()}</div>);
      const audio = screen.container.querySelector("audio")!;
      const duration = vi.spyOn(audio, "duration", "get").mockReturnValue(Infinity);
      const play = vi.spyOn(audio, "play").mockResolvedValue();
      expect(screen.button("Loading recording.webm")).toHaveProperty("disabled", true);
      await act(() => audio.dispatchEvent(new Event(readyEvent)));
      expect(screen.button("Play recording.webm")).toHaveProperty("disabled", false);
      expect(screen.text()).toContain("0:00");
      expect(screen.text()).not.toContain("/");
      await click(screen.button("Play recording.webm"));
      expect(play).toHaveBeenCalledOnce();
      await act(() => {
        vi.spyOn(audio, "currentTime", "get").mockReturnValue(3);
        audio.dispatchEvent(new Event("play"));
        audio.dispatchEvent(new Event("timeupdate"));
      });
      expect(screen.button("Pause recording.webm")).toHaveProperty("disabled", false);
      expect(screen.text()).toContain("0:03");
      const progress = screen.container.querySelector<HTMLElement>("span[aria-hidden]")!;
      expect(progress.style.width).toBe("0%");
      await act(() => {
        duration.mockReturnValue(10);
        audio.dispatchEvent(new Event("durationchange"));
      });
      expect(screen.text()).toContain("0:03 / 0:10");
      expect(
        getComputedStyle(screen.container.querySelector("audio")!.previousElementSibling!)
          .direction,
      ).toBe("ltr");
      expect(progress.style.width).toBe("30%");
      await act(() => {
        duration.mockReturnValue(NaN);
        audio.dispatchEvent(new Event("durationchange"));
      });
      expect(screen.text()).not.toContain("/");
      expect(progress.style.width).toBe("0%");
      expect(screen.button("Pause recording.webm")).toHaveProperty("disabled", false);
      await screen.rerender(preview(true));
      expect(screen.text()).toContain("Unavailable");
      await click(screen.button("Audio unavailable. Open recording.webm"));
      expect(onOpen).toHaveBeenCalledOnce();
    },
  );

  it.each(["pause", "error"])("unpins audio after %s", async (event) => {
    const NativeObserver = IntersectionObserver;
    using _observer = stubGlobal(
      "IntersectionObserver",
      class extends NativeObserver {
        constructor(
          private readonly notify: IntersectionObserverCallback,
          options?: IntersectionObserverInit,
        ) {
          super(notify, options);
        }
        override observe(target: Element) {
          this.notify([{ target, isIntersecting: true } as IntersectionObserverEntry], this);
        }
      },
    );
    const src =
      "data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA";
    stubbedAsset.url = src;
    onTestFinished(() => {
      stubbedAsset.url = "";
    });
    const props = baseProps();
    await using screen = await renderTimeline(
      [
        // The first message row is always mounted, so the recordings go in the second.
        message("Start of the thread.", { role: "user" }, "opening"),
        message(
          "Two recordings.",
          {
            attachments: ["one", "two"].map((name) => ({
              type: "file",
              id: `attachment-${name}`,
              name: `${name}.wav`,
              mimeType: "audio/wav",
              sizeBytes: 45,
              previewUrl: src,
            })),
          },
          "audio",
        ),
        ...Array.from({ length: 40 }, (_, index) =>
          message("Conversation history. ".repeat(40), { role: "user" }, `history-${index}`),
        ),
      ],
      props,
    );
    screen.container.style.height = "600px";
    screen.container.scrollIntoView({ block: "start" });
    await vi.waitFor(
      async () => {
        await act(() => {
          void props.listRef.current?.scrollToIndex({ index: 1, animated: false });
        });
        expect(screen.container.querySelectorAll("audio")).toHaveLength(2);
      },
      { timeout: 5000 },
    );
    const [one, two] = [...screen.container.querySelectorAll("audio")];
    await act(async () => {
      vi.spyOn(one!, "paused", "get").mockReturnValue(false);
      vi.spyOn(two!, "paused", "get").mockReturnValue(false);
      one!.dispatchEvent(new Event("play"));
      two!.dispatchEvent(new Event("play"));
    });
    await vi.waitFor(async () => {
      await act(() => {
        void props.listRef.current!.scrollToEnd({ animated: false });
      });
      const scroll = props.listRef.current!.getScrollableNode()!;
      expect(scroll.scrollTop).toBeGreaterThan(5000);
    });
    expect(one!.isConnected).toBe(true);
    expect(two!.isConnected).toBe(true);
    await act(async () => {
      vi.spyOn(one!, "paused", "get").mockReturnValue(true);
      one!.dispatchEvent(new Event("pause"));
    });
    expect(two!.isConnected).toBe(true);
    await act(async () => {
      if (event === "pause") vi.spyOn(two!, "paused", "get").mockReturnValue(true);
      two!.dispatchEvent(new Event(event));
    });
    await act(() => {
      void props.listRef.current!.scrollToIndex({ index: 20, animated: false });
    });
    await vi.waitFor(() => expect(one!.isConnected).toBe(false));
  });

  it("opens a viewed image as a gallery of the images beside it", async () => {
    stubbedAsset.url =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    onTestFinished(() => {
      stubbedAsset.url = "";
    });
    const onImageExpand = vi.fn<ComponentProps<typeof MessagesTimeline>["onImageExpand"]>();
    await using screen = await renderElement(
      <TimelineRowCtx
        value={
          {
            threadRef: { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("thread-1") },
            workspaceRoot: "/repo",
            onImageExpand,
          } as never
        }
      >
        <ViewedImagesTimelineRow
          row={{
            kind: "viewed-images",
            id: "viewed",
            createdAt: CREATED_AT,
            paths: ["/repo/first.png", "/repo/second.png", "/repo/third.png"],
          }}
        />
      </TimelineRowCtx>,
    );
    await screen.getByRole("button", { name: "Preview second.png" }).click();
    expect(onImageExpand).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        index: 1,
        images: ["first.png", "second.png", "third.png"].map((name) =>
          expect.objectContaining({ name }),
        ),
      }),
    );
  });

  it("opens an image from an expanded tool row as a gallery of the turn's viewed images", async () => {
    stubbedAsset.url =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    onTestFinished(() => {
      stubbedAsset.url = "";
    });
    const onImageExpand = vi.fn<ComponentProps<typeof MessagesTimeline>["onImageExpand"]>();
    const read = (name: string) =>
      work(`read-${name}`, {
        label: `Read ${name}`,
        toolTitle: "Read",
        tone: "tool",
        itemType: "dynamic_tool",
        toolLifecycleStatus: "completed",
        viewedImagePath: `/repo/${name}`,
      });
    await using screen = await renderTimeline(
      [read("first.png"), read("second.png"), read("third.png")],
      { onImageExpand, workspaceRoot: "/repo" },
    );
    await click(screen.button(/^Read 3 files/));
    await vi.waitFor(() => expect(screen.buttons("Read")).toHaveLength(3));
    await click(screen.buttons("Read")[1]!);
    const inRow = await vi.waitFor(() => {
      const image = [...screen.container.querySelectorAll("img")].find(
        (img) => img.alt === "second.png" && !img.closest("[data-image-gallery]"),
      );
      expect(image).toBeTruthy();
      return image!;
    });
    await click(inRow.closest<HTMLElement>("button, [role=button]")!);
    expect(onImageExpand).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        index: 1,
        images: ["first.png", "second.png", "third.png"].map((name) =>
          expect.objectContaining({ name }),
        ),
      }),
    );
  });
});

describe("MessagesTimeline thread find", () => {
  // Opening find is navigation; on a list already showing the thread the open
  // action navigates, so the list itself releases follow only when it starts
  // showing a thread whose find is already open.
  function renderObserved() {
    const navigations: TimelineNavigation[] = [];
    const base = baseProps();
    const element = (next: Partial<TimelineProps>) => (
      <MessagesTimeline
        {...base}
        timelineEntries={[message("Where is the sidebar fix?")]}
        onViewportAttach={(viewport) =>
          viewport.subscribe((navigation) => navigations.push(navigation))
        }
        {...next}
      />
    );
    return { navigations, element };
  }
  const released = { source: "command", releasesFollow: true };

  it("releases follow once when it starts showing a thread whose find is open", async () => {
    setup();
    const { navigations, element } = renderObserved();
    await using screen = await renderElement(element({}));
    expect(navigations).toEqual([]);

    const other = "environment-local:thread-find-open";
    await screen.rerender(element({ routeThreadKey: other, findOpen: true }));
    expect(navigations).toEqual([released]);
    await screen.rerender(element({ routeThreadKey: other, findOpen: false }));
    await screen.rerender(element({ routeThreadKey: other, findOpen: true }));
    expect(navigations).toEqual([released]);
  });

  it("releases follow once when it mounts on a thread whose find is open", async () => {
    setup();
    const { navigations, element } = renderObserved();
    await using screen = await renderElement(element({ findOpen: true }));
    await screen.rerender(element({ findOpen: true }));
    expect(navigations).toEqual([released]);
  });

  it("still restores the position of a thread it switches to whose find is open", async () => {
    setup();
    const base = baseProps();
    const other = "environment-local:thread-find-open-positioned";
    const replies = Array.from({ length: 40 }, (_, index) =>
      message(`Reply ${index}\n\n${"line\n\n".repeat(8)}`, { role: "assistant" }, `r-${index}`),
    );
    rememberTimelinePosition(
      other,
      { rowId: "entry-r-20", offsetWithinRow: 0, scrollOffset: 0, atEnd: false },
      false,
    );
    await using screen = await renderElement(
      <MessagesTimeline {...base} timelineEntries={[message("Short thread")]} />,
    );
    await screen.rerender(
      <MessagesTimeline
        {...base}
        routeThreadKey={other}
        timelineEntries={replies}
        liveFollowEnabled={false}
        findOpen
      />,
    );
    const viewport = base.listRef.current!.getScrollableNode()!;
    await vi.waitFor(() => {
      const row = screen.container.querySelector('[data-timeline-row-id="entry-r-20"]');
      expect(row).not.toBeNull();
      expect(
        Math.abs(row!.getBoundingClientRect().top - viewport.getBoundingClientRect().top),
      ).toBeLessThanOrEqual(2);
    });
  });
  it("reveals find's match, not the remembered row, on a thread it switches to", async () => {
    setup();
    const base = baseProps();
    const other = "environment-local:thread-find-open-match";
    const replies = Array.from({ length: 40 }, (_, index) =>
      message(
        `${index === 5 ? "Needle here" : `Reply ${index}`}\n\n${"line\n\n".repeat(8)}`,
        { role: "assistant" },
        `r-${index}`,
      ),
    );
    rememberTimelinePosition(
      other,
      { rowId: "entry-r-20", offsetWithinRow: 0, scrollOffset: 0, atEnd: false },
      false,
    );
    await using screen = await renderElement(
      <MessagesTimeline {...base} timelineEntries={[message("Short thread")]} />,
    );
    await screen.rerender(
      <MessagesTimeline
        {...base}
        routeThreadKey={other}
        timelineEntries={replies}
        liveFollowEnabled={false}
        findOpen
        findExpanded
        findQuery="Needle"
        activeFindMatch={{ entryId: "entry-r-5", runId: null, occurrence: 0 }}
      />,
    );
    const viewport = base.listRef.current!.getScrollableNode()!;
    await vi.waitFor(() => {
      const row = screen.container.querySelector('[data-timeline-row-id="entry-r-5"]');
      expect(row).not.toBeNull();
      const bounds = viewport.getBoundingClientRect();
      const top = row!.getBoundingClientRect().top;
      expect(top).toBeGreaterThanOrEqual(bounds.top);
      expect(top).toBeLessThan(bounds.bottom);
    });
  });
});

describe("compact reasoning math", () => {
  it.each([
    [
      "## Reasoning\n\nUse **norm** $|x|$ and \\[x^2\\]",
      [
        ["text", "Reasoning Use norm "],
        ["inlineMath", "|x|"],
        ["text", " and "],
        ["inlineMath", "x^2"],
      ],
    ],
    [
      "  Lead   **bold**\n\n   *em*  `code`  \n\n- one\n-   two\n\n> quote\n> more\n\ntrail   ",
      [["text", "Lead bold em code one two quote more trail"]],
    ],
    [
      "$a$ starts, ends with $b$",
      [
        ["inlineMath", "a"],
        ["text", " starts, ends with "],
        ["inlineMath", "b"],
      ],
    ],
    [
      "before   $x$\n\n$$\ny\n$$\n\n   after",
      [
        ["text", "before "],
        ["inlineMath", "x"],
        ["text", " "],
        ["inlineMath", "y"],
        ["text", " after"],
      ],
    ],
    [
      "a *b*$c$**d** e",
      [
        ["text", "a b"],
        ["inlineMath", "c"],
        ["text", "d e"],
      ],
    ],
    [
      "$a$![](x.png)$b$",
      [
        ["inlineMath", "a"],
        ["text", ""],
        ["inlineMath", "b"],
      ],
    ],
    [
      "| a | b |\n| - | - |\n| $x$ | y  z |",
      [
        ["text", "a b "],
        ["inlineMath", "x"],
        ["text", " y z"],
      ],
    ],
    [
      'See [a  link](https://example.com "t") ![alt   text](img.png) <b>bold</b> <!-- c -->\n\n[ref]: https://example.com\n\n:::note\nbody\n:::',
      [["text", "See a link alt text bold :::note body :::"]],
    ],
    [
      "line one\r\nline two\r\n\r\nnext  nbsp　wide 😀𝑥 end",
      [["text", "line one line two next nbsp wide 😀𝑥 end"]],
    ],
    [
      `${"x".repeat(THOUGHT_PREVIEW_MAX_LENGTH - 1)}😀 tail`,
      [["text", "x".repeat(THOUGHT_PREVIEW_MAX_LENGTH - 1)]],
    ],
    ["\\$5 and \\$6, \\*not em\\*", [["text", "$5 and $6, *not em*"]]],
    ["hard  \nbreak\\\nagain", [["text", "hard break again"]]],
    ["<div>only html</div>", [["text", "Reasoning"]]],
  ])("keeps formulas while flattening compact reasoning previews: %j", (source, expected) => {
    const tree = parseMarkdownWithMath(source);
    remarkThoughtPreview("Reasoning")(tree);
    expect(tree.children.map((node) => [node.type, "value" in node ? node.value : null])).toEqual(
      expected,
    );
  });

  it("stops reading the tree once the preview is full", () => {
    const beyondCap = (): string => {
      throw new Error("read beyond cap");
    };
    const head = "x".repeat(THOUGHT_PREVIEW_MAX_LENGTH - 2);
    const tree: Root = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", value: head },
            { type: "strong", children: [{ type: "text", value: "yz beyond" }] },
            {
              type: "inlineMath",
              get value() {
                return beyondCap();
              },
            },
          ],
        },
        {
          type: "paragraph",
          children: [
            {
              type: "text",
              get value() {
                return beyondCap();
              },
            },
          ],
        },
      ],
    };
    remarkThoughtPreview("Reasoning")(tree);
    expect(tree.children).toEqual([{ type: "text", value: `${head}yz` }]);
  });
});

it("renders automatic compaction as one live divider that finishes with its reason and token delta", async () => {
  setup();
  const fixture = makeStreamingTimelineFixture();
  const prompt = fixture.visibleTurnItems[3]!;
  const assistant = fixture.visibleTurnItems[5]!;
  if (prompt.item.type !== "user_message" || assistant.item.type !== "assistant_message") {
    throw new Error("Expected streaming fixture messages");
  }
  const promptItem = prompt.item;
  const compaction = {
    ...assistant,
    item: {
      ...assistant.item,
      type: "compaction" as const,
      driver: null,
      beforeTokenCount: 899_000,
    },
  };
  const entries = (completed: boolean) =>
    deriveTimelineEntriesFromVisibleTurnItems({
      visibleTurnItems: [
        {
          ...prompt,
          item: { ...promptItem, text: "/compact", idleCompaction: "beforeCacheExpires" },
        },
        {
          ...compaction,
          item: {
            ...compaction.item,
            status: completed ? "completed" : "running",
            afterTokenCount: completed ? 19_000 : undefined,
          },
        },
      ],
      optimisticMessages: [],
    });
  const props = baseProps();
  const ui = (completed: boolean, locale: "en" | "zh-CN" = "en") => (
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => {},
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      <MessagesTimeline
        {...props}
        timelineEntries={entries(completed)}
        isWorking={!completed}
        isCompacting={!completed}
        activeTurnStartedAt={fixture.time(5)}
        latestRun={{
          runId: fixture.runId,
          status: completed ? "completed" : "running",
          startedAt: fixture.time(5),
          completedAt: completed ? fixture.time(9) : null,
        }}
      />
    </WebI18nContext>
  );
  const container = document.createElement("div");
  container.style.cssText = "height: 1200px; width: 900px; display: flex; flex-direction: column;";
  await using screen = await render(ui(false), { container });
  await expect
    .element(screen.getByRole("separator", { name: "Compacting before the cache expires…" }))
    .toBeVisible();
  expect(container.textContent).not.toContain("/compact");
  expect(container.textContent).not.toContain("Thinking");
  expect(container.textContent).not.toContain("Working");
  expect(container.querySelectorAll('[role="separator"]')).toHaveLength(1);
  await screen.rerender(ui(true));
  await expect
    .element(
      screen.getByRole("separator", {
        name: "Context automatically compacted before cache expiry 899K → 19K tokens",
      }),
    )
    .toBeVisible();
  expect(container.querySelectorAll('[role="separator"]')).toHaveLength(1);
  expect(container.textContent).not.toContain("Compacting before");
  await screen.rerender(ui(true, "zh-CN"));
  await expect
    .element(
      screen.getByRole("separator", {
        name: "已在缓存过期前自动压缩上下文 899K → 19K 个 Token",
        exact: true,
      }),
    )
    .toBeVisible();
  expect(container.querySelectorAll('[role="separator"]')).toHaveLength(1);
  await screen.rerender(ui(true, "en"));
  await expect
    .element(
      screen.getByRole("separator", {
        name: "Context automatically compacted before cache expiry 899K → 19K tokens",
        exact: true,
      }),
    )
    .toBeVisible();
});

function TimelineChangedFilesCard() {
  const [expanded, setExpanded] = useState(true);
  return (
    <ChangedFilesCard
      runId={RunId.make("run-1")}
      files={["src/a.ts", "src/b.ts", "src/c.ts"].map((path) => ({
        path,
        kind: "modified",
        additions: 1,
        deletions: 0,
      }))}
      totals={{ count: 3, additions: 3, deletions: 0 }}
      allDirectoriesExpanded={expanded}
      resolvedTheme="light"
      onToggleAllDirectories={() => setExpanded((value) => !value)}
      onOpenTurnDiff={() => {}}
    />
  );
}

function ChangedFilesTimeline() {
  return (
    <LegendList
      data={["files", "after"]}
      keyExtractor={(item) => item}
      estimatedItemSize={100}
      recycleItems={false}
      className="h-[600px]"
      renderItem={({ item }) =>
        item === "files" ? <TimelineChangedFilesCard /> : <div data-testid="after">After</div>
      }
    />
  );
}

describe("ChangedFilesCard", () => {
  it("opens a presentation in the workspace and omits empty line counters", async () => {
    const open = vi.fn(),
      diff = vi.fn();
    const card = (kind: string) => (
      <ChangedFilesCard
        runId={RunId.make("slides")}
        files={[{ path: "intro.pptx", kind, additions: 0, deletions: 0 }]}
        totals={{ count: 1, additions: 0, deletions: 0 }}
        allDirectoriesExpanded
        resolvedTheme="light"
        resolvePreviewPath={() => "intro.pptx"}
        onOpenFile={open}
        onOpenTurnDiff={diff}
        onToggleAllDirectories={() => {}}
      />
    );
    await using screen = await render(card("created"));
    await screen.getByRole("button", { name: "Open file", exact: true }).click();
    await screen.getByRole("button", { name: "intro.pptx" }).click();
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith("intro.pptx");
    expect(screen.container.textContent).not.toMatch(/[+−-]0/);
    await screen.rerender(card("deleted"));
    await screen.getByRole("button", { name: "Open diff", exact: true }).click();
    expect(diff).toHaveBeenCalledWith("slides", "intro.pptx");
  });
  it.each(["folder", "all folders"])(
    "measures %s collapse and expansion in the same commit",
    async (toggle) => {
      await using screen = await render(<ChangedFilesTimeline />);
      const after = () =>
        screen.container.querySelector('[data-testid="after"]')!.getBoundingClientRect().top;
      const cardBottom = () =>
        screen.container.querySelector("[data-changed-files-state]")!.getBoundingClientRect()
          .bottom;
      await vi.waitFor(() => expect(after()).toBe(cardBottom()));
      const topBefore = after();
      const button = () =>
        screen.container.querySelector<HTMLButtonElement>(
          toggle === "folder"
            ? '[data-changed-file-row="src"] button'
            : 'button[aria-label$="all folders"]',
        )!;
      await act(() => {
        flushSync(() => button().click());
        expect(screen.container.textContent).not.toContain("a.ts");
        expect(after()).toBe(topBefore - 3 * 28);
      });
      await act(() => {
        flushSync(() => button().click());
        expect(screen.container.textContent).toContain("a.ts");
        expect(after()).toBe(topBefore);
      });
    },
  );
});

it("keeps concurrent approvals actionable outside collapsed work and restores settled rows", async () => {
  setup();
  const fixture = makeStreamingTimelineFixture();
  const source = fixture.visibleTurnItems[4]!;
  if (source.item.type !== "dynamic_tool") throw new Error("Expected fixture tool");
  const sourceItem = source.item;
  const commandRequest = RuntimeRequestId.make("command-approval");
  const appRequest = RuntimeRequestId.make("app-approval");
  const approvals: PendingApproval[] = [
    {
      requestId: commandRequest,
      requestKind: "command",
      createdAt: fixture.time(6),
      detail: "printf '" + "long-command ".repeat(80) + "'",
      reason: "Needs permission to run the command",
      fullAccessOverride: "ask_rule",
      responseCapability: "live",
    },
    {
      requestId: appRequest,
      requestKind: "permission",
      createdAt: fixture.time(6),
      detail: "Open the current tab",
      appName: "Safari",
      options: [
        { decision: "decline", label: "Deny" },
        { decision: "accept", label: "Allow once" },
        {
          decision: "acceptAlways",
          label: "Always allow Safari",
          warning: "Applies to future requests",
        },
      ],
      responseCapability: "live",
    },
  ];
  const entries = (completed = false) =>
    deriveTimelineEntriesFromVisibleTurnItems({
      visibleTurnItems: [
        { ...source, item: { ...sourceItem, status: completed ? "completed" : sourceItem.status } },
        ...approvals.map((approval, index) => ({
          ...source,
          position: source.position + index + 1,
          sourceItemId: TurnItemId.make(`approval-${index}`),
          item: {
            ...sourceItem,
            id: TurnItemId.make(`approval-${index}`),
            type: "approval_request" as const,
            status: completed ? ("completed" as const) : ("waiting" as const),
            requestId: approval.requestId,
            requestKind: approval.requestKind,
            prompt: approval.detail,
          },
        })),
      ],
      optimisticMessages: [],
    });
  const props = baseProps();
  const onRespondToApproval = vi.fn(async () => {});
  const ui = (overrides: Partial<TimelineProps> = {}) => (
    <MessagesTimeline
      {...props}
      timelineEntries={entries()}
      pendingApprovals={approvals}
      canOperateThread
      onRespondToApproval={onRespondToApproval}
      isWorking
      runningRunId={fixture.runId}
      {...overrides}
    />
  );
  await using screen = await renderElement(ui());
  await expect.element(screen.getByRole("group", { name: "Command approval" })).toBeVisible();
  await expect
    .element(screen.getByRole("group", { name: "App permission approval" }))
    .toBeVisible();
  await expect.element(screen.getByText(approvals[0]!.detail!, { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Needs permission to run the command")).toBeVisible();
  await vi.waitFor(() => {
    expect(
      getComputedStyle(screen.getByLabelText("Command", { exact: true }).element()).userSelect,
    ).toBe("text");
    expect(
      getComputedStyle(screen.getByText("Needs permission to run the command").element())
        .userSelect,
    ).toBe("text");
  });
  await expect.element(screen.getByText("Safari", { exact: true })).toBeVisible();
  await click(screen.button("Why am I being asked this?"));
  await expect.element(page.getByText(/an ask rule in the agent's own settings/)).toBeVisible();
  await click(screen.button("Why am I being asked this?"));
  await click(screen.buttons("More approval options")[1]!);
  await expect.element(page.getByRole("menuitem", { name: "Always allow Safari" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Always allow Safari" }).click();
  expect(onRespondToApproval).toHaveBeenLastCalledWith(appRequest, "acceptAlways");
  await click(screen.buttons("More approval options")[0]!);
  await expect.element(page.getByRole("menuitem", { name: "Cancel", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Always allow this session" }).click();
  expect(onRespondToApproval).toHaveBeenLastCalledWith(commandRequest, "acceptForSession");
  await click(screen.button("Decline"));
  expect(onRespondToApproval).toHaveBeenLastCalledWith(commandRequest, "decline");
  await click(screen.button("Allow once"));
  expect(onRespondToApproval).toHaveBeenLastCalledWith(appRequest, "accept");
  for (const timelineEntries of [entries(), []]) {
    await screen.rerender(
      ui({ timelineEntries, heldApprovalRequestIds: new Set([commandRequest]) }),
    );
    await expect
      .element(screen.getByRole("group", { name: "Command approval" }))
      .not.toBeInTheDocument();
    await vi.waitFor(() => expect(screen.buttons("Approve")).toHaveLength(0));
    await expect
      .element(screen.getByRole("button", { name: "Allow once", exact: true }))
      .toBeVisible();
    await screen.rerender(ui({ timelineEntries }));
    await expect.element(screen.getByRole("group", { name: "Command approval" })).toBeVisible();
    await vi.waitFor(() => expect(screen.buttons("Approve")).toHaveLength(1));
  }
  await screen.rerender(ui({ timelineEntries: [], isWorking: false }));
  await expect.element(screen.getByRole("group", { name: "Command approval" })).toBeVisible();
  await click(screen.button("Approve"));
  expect(onRespondToApproval).toHaveBeenLastCalledWith(commandRequest, "accept");
  await click(screen.button("Deny"));
  expect(onRespondToApproval).toHaveBeenLastCalledWith(appRequest, "decline");
  await screen.rerender(
    ui({
      timelineEntries: [],
      isWorking: false,
      pendingApprovals: [{ ...approvals[0]!, detail: "" }],
    }),
  );
  await expect
    .element(screen.getByLabelText("Command", { exact: true }))
    .toHaveTextContent("Command approval");
  await screen.rerender(ui({ canOperateThread: false }));
  await expect.element(screen.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
  await vi.waitFor(() =>
    expect(
      screen.buttons("More approval options").every((button) => button.hasAttribute("disabled")),
    ).toBe(true),
  );
  await screen.rerender(ui({ respondingRequestIds: [commandRequest] }));
  await expect.element(screen.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Allow once", exact: true }))
    .toBeEnabled();
  await screen.rerender(
    ui({ pendingApprovals: [{ ...approvals[0]!, responseCapability: "not_resumable" }] }),
  );
  await expect
    .element(screen.getByText("Provider process is gone. Interrupt or restart the run to respond."))
    .toBeVisible();
  await vi.waitFor(() => expect(screen.buttons("Approve")).toHaveLength(0));
  await screen.rerender(
    ui({ pendingApprovals: [], timelineEntries: entries(true), isWorking: false }),
  );
  await expect
    .element(screen.getByRole("group", { name: "Command approval" }))
    .not.toBeInTheDocument();
  await vi.waitFor(() => expect(screen.text()).not.toContain("Waiting for approval"));
  await screen.getByRole("button", { expanded: false }).click();
  await expect
    .element(screen.getByRole("button", { name: approvals[0]!.detail!, exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Open the current tab", exact: true }))
    .toBeVisible();
});

it.each([
  [
    "interrupted",
    "已完成源端清单，正在核算备份所需空间。",
    "已中断",
    "请确认",
    "[[core:acknowledged]]",
  ],
  ["failed", "连接目标服务器超时。", "执行失败", "重试", ""],
  [
    "completed",
    "两份文件已核对。[日程](./artifacts/agenda.md) 和 [名单](./artifacts/items.csv)。",
    "两份文件已核对",
    "items.csv",
    "[[core:acknowledged]]",
  ],
  [
    "completed",
    "48 份文件校验通过，未清理源端。",
    "48 份文件",
    "待确认",
    [
      "**备份已完成，源端文件全部保留。** [执行](#core-worker-1) 已将资料从 3090 复制到 2080Ti，完整记录见 [记录](#core-task-1)。",
      "**交付与校验**",
      "- 核对了 48 份文件，共 12.6 GiB。逐份比对 SHA-256，48 份一致，缺失 0 份。",
      "- 备份目录为 `/data/backup/b02/`，`SHA256SUMS` 记录校验值，`inventory.csv` 列出路径和大小。",
      "**如何复验**",
      "在 2080Ti 上进入备份目录，执行 `sha256sum -c SHA256SUMS`。每份文件应显示 `OK`。",
      "**待确认**",
      "本次只验证了文件内容，尚未做整机恢复演练。确认备份可用后，再决定是否清理 3090 上的重复文件。",
    ].join("\n\n"),
  ],
] as const)(
  "weaves the exact %s assignment into the main reply (%s)",
  async (status, result, state, action, text) => {
    setup();
    await page.viewport(930, 640);
    const host = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("thread-1") };
    const runId = RunId.make("delivery");
    const id = NodeId.make("backup");
    const title = status === "completed" ? "比赛资料备份与校验" : "官方提交入口与截止时间核实";
    const card = "3090 比赛资料备份至 2080Ti 并清理重复内容";
    const childThreadId = ThreadId.make("execution");
    const task = {
      id,
      threadId: host.threadId,
      runId: RunId.make("dispatch"),
      childThreadId,
      title,
      origin: "app_owned",
      driver: "codex",
      providerInstanceId: "codex",
      status,
      projectTaskThreadId: ThreadId.make("backup"),
      projectTaskTitle: card,
      prompt: "派单说明：请 [[worker]] 盘点 3090 上的比赛资料并校验备份。\nPrivate checklist",
      result,
      startedAt: null,
    } as OrchestrationV2Subagent;
    const source = { kind: "delegated_task" as const, taskIds: [id] };
    const rows: Parameters<typeof projectBriefItems>[0] = [
      v2Item("subagent", { ...task, id: "task", subagentId: id }),
      v2Item("notification", {
        id: "notice",
        runId,
        source,
        outcome: status === "interrupted" ? "cancelled" : status,
      }),
      v2Item("assistant_message", {
        runId,
        text,
        phase: "final_answer",
        streaming: false,
      }),
    ];
    const history = projectTaskHistory(
      rows,
      undefined,
      indexProjectAssignments([task]),
      ENVIRONMENT_ID,
    );
    const entries: Entry[] = projectBriefItems(
      rows,
      null,
      ENVIRONMENT_ID,
      "zh-CN",
      history.reports,
    ).map(({ item }) =>
      item.type === "assistant_message"
        ? message(item.text, { role: "assistant", runId }, item.id)
        : {
            id: item.id,
            kind: "event",
            createdAt: CREATED_AT,
            projectedItem: v2Item(item.type, item),
          },
    );
    const container = document.createElement("div");
    container.style.cssText = "height: 580px; width: 900px; display: flex; flex-direction: column;";
    const locale = "zh-CN";
    await using screen = await render(
      <WebI18nContext
        value={{
          locale,
          appLocale: locale,
          setAppLocale: () => {},
          t: (key, values) => translateWebMessage(locale, key, values),
        }}
      >
        <ProjectMainContext value>
          <ProjectTaskHistoryContext value={history}>
            <MessagesTimeline
              {...baseProps()}
              routeThreadKey={scopedThreadKey(host)}
              markdownCwd="/workspace"
              timelineEntries={entries}
            />
          </ProjectTaskHistoryContext>
        </ProjectMainContext>
      </WebI18nContext>,
      { container },
    );
    using _panels = {
      [Symbol.dispose]: () => useRightPanelStore.getState().closeAllSurfaces(host),
    };
    const panel = () => useRightPanelStore.getState().byThreadKey[scopedThreadKey(host)];
    await expect.element(screen.getByRole("link", { name: card }).first()).toBeVisible();
    if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
      await page.screenshot({ path: `node_modules/.cache/task-timeline/report-${status}.png` });
    const reply = container.querySelector('[data-assistant-stage="reply"]')!;
    if (status !== "completed") expect(reply.textContent).toContain(result);
    const opensFile = status === "completed" && text === "[[core:acknowledged]]";
    if (opensFile) {
      for (const file of ["items.csv", "agenda.md"]) {
        await screen.getByText(file, { exact: true }).click();
        await vi.waitFor(() => expect(panel()?.activeSurfaceId).toBe(`file:artifacts/${file}`));
      }
      expect(container.querySelectorAll("[data-deliverable-file]")).toHaveLength(0);
    } else if (status === "completed") {
      expect(reply.querySelectorAll("li")).toHaveLength(2);
      expect(reply.textContent).toContain("sha256sum -c SHA256SUMS");
      expect(reply.textContent).toContain("尚未做整机恢复演练");
      expect(reply.textContent).toContain("/data/backup/b02/");
      expect(container.querySelector(".core-project-dispatch")?.textContent).not.toContain(
        "SHA256SUMS",
      );
      expect(reply.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        container.getBoundingClientRect().bottom,
      );
    }
    expect(reply.textContent).toContain(state);
    expect(reply.textContent).toContain(action);
    expect(reply.querySelector(`[data-worker-status="${status}"]`)).toBeVisible();
    expect(reply.textContent).not.toContain("#core-");
    expect(reply.querySelectorAll(".project-chat-thread-link")).toHaveLength(1);
    expect(reply.querySelectorAll("[data-project-task-link]")).toHaveLength(1);
    const worker = reply.querySelector(".project-chat-thread-link")!;
    expect(worker.closest("p")).toBe(reply.querySelector("[data-project-task-link]")!.closest("p"));
    await page.elementLocator(worker).click();
    expect(opensFile ? panel()?.pairedDiscussionId : panel()?.activeSurfaceId).toBe(
      `side-chat:${childThreadId}`,
    );
    if (opensFile) expect(panel()?.activeSurfaceId).toBe("file:artifacts/agenda.md");
    expect(panel()?.surfaces).toContainEqual(
      expect.objectContaining({ threadId: childThreadId, task: { id: "backup", title: card } }),
    );
    await page.elementLocator(reply.querySelector("[data-project-task-link]")!).click();
    expect(panel()?.taskActivity?.id).toBe("task:backup");
  },
);
