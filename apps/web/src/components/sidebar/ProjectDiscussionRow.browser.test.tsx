import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { ProjectDiscussionRow } from "./ProjectDiscussionRow";
import { projectTaskState } from "./projectTaskState";

it("exposes model and status on keyboard focus and keeps the row menu separate from opening the discussion", async () => {
  const thread = makeThreadFixture({ title: "Review the measurements" });
  const open = vi.fn();
  const rest = vi.fn();
  const dates = {
    short: new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }),
    full: new Intl.DateTimeFormat("en", { dateStyle: "long", timeStyle: "short" }),
  };
  await using screen = await render(
    <ul>
      <ProjectDiscussionRow
        discussion={{ thread, state: projectTaskState(thread), forkParentTitle: undefined }}
        provider={undefined}
        dates={dates}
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
        dates={{
          short: new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }),
          full: new Intl.DateTimeFormat("en", { dateStyle: "long", timeStyle: "short" }),
        }}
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
