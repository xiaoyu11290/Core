import "~/index.css";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { PendingUserInput } from "../../session-logic";
import { Select, SelectTrigger } from "../ui/select";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("question-shortcuts"),
  createdAt: "2026-10-31T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: "question",
      header: "Rollout",
      question: "How should this ship?",
      options: [{ label: "Incremental", description: "One module at a time" }],
      multiSelect: true,
    },
  ],
};

it("shows outlined, responsive user decision options", async () => {
  await page.viewport(340, 420);
  const onToggleOption = vi.fn();
  await using screen = await render(
    <div className="min-h-screen bg-background p-3">
      <ComposerPendingUserInputPanel
        dialog={{ customReplyOpen: false, onOpenCustomReply: vi.fn() }}
        pendingUserInputs={[prompt]}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={onToggleOption}
        onAdvance={vi.fn()}
        onDismiss={vi.fn()}
      />
    </div>,
  );
  const option = screen.getByRole("button", { name: /Incremental/ });
  for (const button of [option, screen.getByRole("button", { name: "Write your own answer" })]) {
    await expect.element(button).toBeEnabled();
    expect(getComputedStyle(button.element()).borderTopWidth).toBe("1px");
    expect(button.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(32);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
    await page.screenshot({ path: "node_modules/.cache/task-timeline/question.png" });
  await option.click();
  expect(onToggleOption).toHaveBeenCalledOnce();
});

it.each<{ focus: string; control: ReactNode; toggles: boolean }>([
  { focus: "a page button", control: <button type="button" aria-label="Focused" />, toggles: true },
  {
    focus: "a dialog",
    control: (
      <div role="dialog">
        <button type="button" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a popup",
    control: (
      <div data-slot="menu-popup">
        <button type="button" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a menu",
    control: (
      <div role="menu">
        <button type="button" role="menuitem" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a select",
    control: (
      <select aria-label="Focused">
        <option>One</option>
      </select>
    ),
    toggles: false,
  },
  {
    focus: "a closed select menu",
    control: (
      <Select>
        <SelectTrigger aria-label="Focused" />
      </Select>
    ),
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus toggles an option: $toggles",
  async ({ control, toggles }) => {
    const onToggleOption = vi.fn();
    await using screen = await render(
      <>
        {control}
        <ComposerPendingUserInputPanel
          pendingUserInputs={[prompt]}
          cwd={undefined}
          threadRef={threadRef}
          respondingRequestIds={[]}
          answers={{}}
          questionIndex={0}
          onToggleOption={onToggleOption}
          onAdvance={vi.fn()}
          onDismiss={vi.fn()}
        />
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    screen.getByLabelText("Focused").element().focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
  },
);

it("wraps the question and scrolls to the last choice in a narrow pane", async () => {
  const question = {
    ...prompt.questions[0]!,
    header: "A long question header ".repeat(6),
    options: Array.from({ length: 10 }, (_, index) => ({
      label: `Choice ${index + 1}`,
      description: "long-description".repeat(7),
    })),
  };
  const choose = vi.fn();
  await using screen = await render(
    <div style={{ width: 280 }}>
      <ComposerPendingUserInputPanel
        pendingUserInputs={[{ ...prompt, questions: [question] }]}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={choose}
        onAdvance={vi.fn()}
        onDismiss={vi.fn()}
      />
    </div>,
  );
  const region = screen.container.querySelector<HTMLElement>("[data-question-scroll]")!;
  expect(region.scrollWidth).toBeLessThanOrEqual(region.clientWidth + 1);
  expect(region.scrollHeight).toBeGreaterThan(region.clientHeight);
  await screen.getByRole("button", { name: /Choice 10/ }).click();
  expect(choose).toHaveBeenCalledWith("question", "Choice 10");
  expect(region.scrollTop).toBeGreaterThan(0);
});
