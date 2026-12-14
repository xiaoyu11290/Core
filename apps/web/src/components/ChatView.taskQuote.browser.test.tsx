import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  dispatchedCommands,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("sends ordinary messages in task chats and preserves optional passage citations", async () => {
  await page.viewport(1440, 900);
  const main = threadWithHistory("quote-main", 1);
  const passage =
    "接入正式校园数据后，仍需复核地标入镜、阴影覆盖和实际设备帧率，并在 Safari 与实体触控设备上复测。".repeat(
      6,
    );
  const child = {
    ...threadWithHistory("quote-worker", 1),
    workerOf: main.id,
    coreTaskRole: "worker" as const,
  };
  using _environment = installFakeEnvironment([main, child], {
    acceptCommands: true,
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${child.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const editor = screen.getByTestId("composer-editor").last();
  await expect.element(editor).toBeVisible();
  await screen.getByRole("button", { name: "Tools and commands" }).last().click();
  await expect.element(page.getByRole("menuitem", { name: /^Plan mode/i })).not.toBeInTheDocument();
  await expect.element(page.getByRole("menuitem", { name: /^Goal/i })).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await editor.fill("/plan Review");
  await expect
    .element(
      screen.getByRole("button", { name: "Use Plan or Goal in the project’s main chat." }).last(),
    )
    .toBeDisabled();
  await editor.fill("Check the quoted result");
  const send = screen.getByRole("button", { name: "Submit message" }).last();
  await expect.element(send).toBeEnabled();
  await editor.click();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        threadId: child.id,
        text: "Check the quoted result",
      }),
    ),
  );
  await editor.fill("Follow up on this passage");
  await screen.getByRole("button", { name: "Quote and comment", exact: true }).last().click();
  await expect.element(send).toBeEnabled();
  await expect.element(page.getByLabelText("Comment on selected text")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByLabelText("Comment on selected text")).not.toBeInTheDocument();
  await expect.element(send).toBeEnabled();
  await screen.getByText("Answer 0 for quote-worker.", { exact: true }).click();
  const source = document.querySelector<HTMLElement>(
    `[data-assistant-citation-source][data-assistant-citation-thread="${child.id}"]`,
  )!;
  const paragraph = source.querySelector("p")!;
  paragraph.textContent = passage;
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  await page.getByRole("button", { name: "Cite selection in composer", exact: true }).click();
  const comment = page.getByLabelText("Comment on selected text");
  await expect.element(comment).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Cancel reply", exact: true }))
    .not.toBeInTheDocument();
  await comment.fill("Please check this claim.");
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  await expect.element(send).toBeEnabled();
  await send.click();
  await vi.waitFor(() => {
    const command = dispatchedCommands().findLast((command) => command.type === "message.dispatch");
    expect(command).not.toHaveProperty("taskChatOnly", true);
    expect(
      command?.type === "message.dispatch" ? command.projectTaskThreadId : undefined,
    ).toBeUndefined();
    expect(command?.type === "message.dispatch" ? command.context?.records : []).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "response",
          citation: expect.objectContaining({
            threadId: child.id,
            text: passage,
            comment: "Please check this claim.",
          }),
        }),
      ]),
    );
  });
});
