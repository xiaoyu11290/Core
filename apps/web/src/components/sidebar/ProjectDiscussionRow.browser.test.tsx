import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { ThreadId } from "@t3tools/contracts";

import "~/index.css";
import { act, render } from "../../../test/render";
import { useSidebarPendingFileDropStore } from "../../sidebarPendingFileDropStore";
import { makeThreadFixture } from "../../test-fixtures";
import { ProjectDiscussionRow } from "./ProjectDiscussionRow";
import { projectTaskState } from "./projectTaskState";

it("exposes model and status on keyboard focus and keeps the row menu separate from opening the discussion", async () => {
  const thread = makeThreadFixture({ title: "Review the measurements" });
  const open = vi.fn();
  const rest = vi.fn();
  await using screen = await render(
    <ul>
      <ProjectDiscussionRow
        discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
        provider={undefined}
        onOpen={open}
        onRest={rest}
      />
    </ul>,
  );
  const row = screen.getByRole("link", { name: thread.title });
  await expect.element(row).toHaveAccessibleDescription(/Not started · Codex · gpt-5\.4/);
  expect(row.element().querySelector('[data-worker-status="idle"]')).toBeTruthy();
  await userEvent.tab();
  await expect.element(row).toHaveFocus();
  await expect
    .element(page.getByRole("tooltip").getByText("Not started · Codex · gpt-5.4"))
    .toBeVisible();
  await userEvent.tab();
  const menu = screen.getByRole("button", { name: `Discussion actions · ${thread.title}` });
  await expect.element(menu).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await userEvent.click(page.getByRole("menuitem", { name: "Put discussion to rest" }));
  expect(rest).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  await userEvent.click(row);
  expect(open).toHaveBeenCalledOnce();
});

it("identifies the center conversation without reopening it from the right-hand list", async () => {
  const thread = makeThreadFixture({ title: "Review the measurements" });
  const open = vi.fn();
  await using screen = await render(
    <ul>
      <ProjectDiscussionRow
        discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
        provider={undefined}
        inCenter
        onOpen={open}
      />
    </ul>,
  );
  const row = screen.getByRole("button", { name: thread.title });
  await expect.element(row).toHaveAttribute("aria-disabled", "true");
  await expect.element(row).toHaveAttribute("aria-current", "page");
  await expect.element(row).toHaveAccessibleDescription(/Current conversation/);
  await userEvent.tab();
  await expect.element(row).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(open).not.toHaveBeenCalled();
});

it("offers a direct link to the full approval interface on compact discussion rows", async () => {
  const thread = makeThreadFixture({ title: "Review", hasPendingApprovals: true });
  await using screen = await render(
    <ul>
      <ProjectDiscussionRow
        compact
        discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
        provider={undefined}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  await expect
    .element(screen.getByRole("link", { name: "Review request" }))
    .toHaveAttribute("href", `/${thread.environmentId}/${thread.id}`);
});

it("drops a discussion into another discussion's input queue", async () => {
  const source = makeThreadFixture({ id: ThreadId.make("source"), title: "Measurements" });
  const target = makeThreadFixture({ id: ThreadId.make("target"), title: "Report" });
  await using screen = await render(
    <ul>
      {[source, target].map((thread) => (
        <ProjectDiscussionRow
          key={thread.id}
          discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
          provider={undefined}
          onOpen={vi.fn()}
        />
      ))}
    </ul>,
    { router: `/${target.environmentId}/${target.id}` },
  );
  const dataTransfer = new DataTransfer();
  await act(() => {
    for (const [type, thread] of [
      ["dragstart", source],
      ["drop", target],
    ] as const) {
      screen
        .getByRole("link", { name: thread.title })
        .element()
        .dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    }
  });
  const store = useSidebarPendingFileDropStore.getState();
  expect(
    store.consumePendingFileDrop({ environmentId: target.environmentId, threadId: target.id }),
  ).toEqual({
    files: [],
    references: [{ environmentId: source.environmentId, threadId: source.id, title: source.title }],
  });
});
