import "~/index.css";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { CoreSettings } from "./CoreSettings";

const { update, projectScope, noteSettings } = vi.hoisted(() => ({
  update: vi.fn(),
  projectScope: vi.fn<() => boolean>(),
  noteSettings: {
    read: (): ServerSettings | undefined => undefined,
    duplicateOrder: (): "normal" | "reversed" | null => null,
  },
}));
vi.mock("../../state/use-atom-command", async (original) => ({
  ...(await original<typeof import("../../state/use-atom-command")>()),
  useAtomCommand: () => update,
}));
vi.mock("../../state/server", async (original) => {
  const actual = await original<typeof import("../../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const config = Atom.make({
    environment: {
      capabilities: { coreImmediateDispatch: true, projectProviderInstanceOverrides: true },
    },
  });
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: () => config,
      refreshProviders: {
        ...actual.serverEnvironment.refreshProviders,
        permissionAtom: () => allowed,
      },
    },
  };
});
vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/environments", async (original) => ({
  ...(await original<typeof import("../../state/environments")>()),
  useEnvironmentProviders: () => {
    const duplicateOrder = noteSettings.duplicateOrder();
    const list = [
      {
        instanceId: "codex",
        driver: "codex",
        displayName: duplicateOrder ? "Review desk" : "Codex",
        installed: true,
        enabled: true,
        auth: { status: "authenticated" },
        models: [
          {
            slug: "gpt-6.2-sol",
            name: "Sol",
            capabilities: {
              optionDescriptors: [
                {
                  id: "effort",
                  role: "reasoning",
                  type: "select",
                  options: [
                    { id: "low", label: "Low" },
                    { id: "high", label: "High" },
                  ],
                },
              ],
            },
          },
          { slug: "simple", name: "Simple" },
        ],
      },
      ...(noteSettings.read()
        ? [
            {
              instanceId: "codex-studio",
              driver: "codex",
              displayName: duplicateOrder ? "Review desk" : "Studio Codex",
              installed: true,
              enabled: true,
              auth: { status: "authenticated" },
              models: [{ slug: "gpt-6.2-sol", name: "Sol" }],
            },
          ]
        : []),
    ];
    return new Map([["local", duplicateOrder === "reversed" ? list.toReversed() : list]]);
  },
}));
vi.mock("./SettingsScopeContext", async () => {
  const member = {
    environmentId: "local",
    workspaceRoot: "/research",
    physicalProjectKey: "research-checkout",
  };
  const group = {
    ...member,
    projectKey: "research",
    title: "Research",
    displayName: "Research",
    memberProjects: [member],
  };
  return {
    useOptionalSettingsScope: () => null,
    useSettingsScope: () => {
      const project = projectScope();
      return {
        search: {},
        connectedEnvironments: [],
        scope: project
          ? { kind: "checkout", group, members: [member] }
          : { kind: "environment", members: [] },
        targets: [
          {
            projectId: project ? ProjectId.make("research") : null,
            environmentId: "local",
            settings: noteSettings.read() ?? DEFAULT_SERVER_SETTINGS,
          },
        ],
      };
    },
  };
});

it("saves the worker confirmation time for the selected project", async () => {
  update.mockReset().mockResolvedValue({ _tag: "Success" });
  projectScope.mockReturnValue(true);
  await using screen = await render(<CoreSettings />);
  await expect
    .element(screen.getByRole("radio", { name: /Environment · As needed/ }))
    .toBeChecked();
  await screen.getByRole("radio", { name: "Solo first", exact: true }).click();
  expect(update).toHaveBeenCalledWith({
    environmentId: "local",
    input: { patch: { projectCoordinators: { research: { dispatchDetail: "simple" } } } },
  });
  await expect.element(screen.getByLabelText("Worker model selection")).toBeVisible();
  await screen.getByLabelText("Model confirmation time").click();
  await screen.getByRole("option", { name: "20 seconds", exact: true }).click();
  expect(update).toHaveBeenCalledWith({
    environmentId: "local",
    input: { patch: { projectCoordinators: { research: { confirmationSeconds: 20 } } } },
  });
  await screen.getByLabelText("Model confirmation time").click();
  await screen.getByRole("option", { name: "Start immediately", exact: true }).click();
  expect(update).toHaveBeenCalledWith({
    environmentId: "local",
    input: {
      patch: {
        projectCoordinators: { research: { immediateDispatch: true, confirmationSeconds: null } },
      },
    },
  });
});

it("reveals only shared assignment controls when landing from settings search", async () => {
  update.mockReset();
  projectScope.mockReturnValue(false);
  await using screen = await render(<CoreSettings modelsOnly />, {
    router: "/#core-default-model-notes",
  });
  const preferences = screen.getByRole("switch", { name: "Show model notes" });
  await expect.element(preferences).toBeChecked();
  await expect
    .element(screen.getByRole("button", { name: "Default note for Sol", exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Project note for Sol", exact: true }))
    .not.toBeInTheDocument();
  await preferences.click();
  await expect.element(preferences).not.toBeChecked();
  await expect.element(screen.getByRole("button", { name: "Try a task" })).not.toBeInTheDocument();
  await preferences.click();
  await screen.getByRole("button", { name: "Try a task" }).click();
  const preview = screen.getByRole("region", { name: "Assignment preview" });
  await expect.element(preview.getByRole("textbox")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Default note for Sol", exact: true }).click();
  const examples = screen.getByRole("button", { name: "Use example" });
  await examples.click();
  await screen.getByRole("menuitem", { name: "Writing and translation" }).click();
  const task = preview.getByRole("textbox", { name: "Sample task" });
  await task.fill("Translate the article");
  await expect.element(preview.getByText("Top match")).toBeVisible();
  await examples.click();
  await screen.getByRole("menuitem", { name: "Code and reasoning" }).click();
  await expect.element(preview.getByText("No clear match")).toBeVisible();
  await task.fill("Debug the Python function");
  await expect.element(preview.getByText("Top match")).toBeVisible();
  await screen.getByRole("textbox", { name: /Sol My note/ }).fill("Reconcile receipts");
  await expect.element(examples).not.toBeInTheDocument();
  await task.fill("receipts");
  await expect.element(preview.getByText("Reconcile receipts")).toBeVisible();
  await screen.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect.element(task).not.toBeInTheDocument();
  expect(update).not.toHaveBeenCalled();
});

it("saves advertised reasoning levels at the selected scope", async () => {
  update.mockReset().mockResolvedValue({ _tag: "Success" });
  projectScope.mockReturnValue(false);
  await using screen = await render(<CoreSettings modelsOnly />);
  await expect.element(screen.getByRole("checkbox", { name: "Enable model Sol" })).toBeVisible();
  await screen.getByRole("button", { name: "Default note for Sol", exact: true }).click();
  await expect.element(screen.getByRole("textbox", { name: /Sol/ })).toHaveValue("");
  await expect.element(screen.getByText(/Built-in guidance/)).not.toBeInTheDocument();
  const draft = screen.getByRole("textbox", { name: /Sol/ });
  await draft.fill("Check the figures");
  await screen.getByRole("button", { name: "Collapse note for Sol" }).click();
  await expect.element(draft).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Default note for Sol", exact: true }).click();
  await expect.element(draft).toHaveValue("Check the figures");
  const effort = screen.getByRole("combobox", { name: /Sol suggested effort/i });
  await expect
    .element(screen.getByRole("combobox", { name: /Simple suggested effort/ }))
    .not.toBeInTheDocument();
  await effort.click();
  await screen.getByRole("option", { name: "Low", exact: true }).click();
  expect(update).toHaveBeenLastCalledWith({
    environmentId: "local",
    input: { patch: { coreModelReasoning: { codex: { "gpt-6.2-sol": "low" } } } },
  });
  projectScope.mockReturnValue(true);
  await screen.rerender(<CoreSettings modelsOnly />);
  await screen.getByRole("button", { name: "Project note for Sol", exact: true }).click();
  await effort.click();
  await screen.getByRole("option", { name: "High", exact: true }).click();
  expect(update).toHaveBeenLastCalledWith({
    environmentId: "local",
    input: {
      patch: {
        projectCoordinators: { research: { modelReasoning: { codex: { "gpt-6.2-sol": "high" } } } },
      },
    },
  });
  const editor = screen.getByRole("textbox", { name: /Sol/ });
  await editor.fill("Review diagrams for this project");
  await screen.getByRole("button", { name: "Save", exact: true }).first().click();
  expect(update).toHaveBeenLastCalledWith({
    environmentId: "local",
    input: {
      patch: {
        projectCoordinators: {
          research: {
            modelUsageNotes: { codex: { "gpt-6.2-sol": "Review diagrams for this project" } },
          },
        },
      },
    },
  });
});

it("rediscovers models on the environment shown in the Models tab", async () => {
  update.mockReset();
  projectScope.mockReturnValue(false);
  let finish!: () => void;
  update.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ _tag: "Success" });
    }),
  );
  await using screen = await render(<CoreSettings modelsOnly />);
  await screen.getByRole("button", { name: "Refresh model list" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Refreshing model list…" }))
    .toBeDisabled();
  expect(update).toHaveBeenCalledExactlyOnceWith({
    environmentId: "local",
    input: { refreshModels: true },
  });
  finish();
  await expect.element(screen.getByRole("button", { name: "Refresh model list" })).toBeEnabled();
});

function routingFixture() {
  return applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    coreModelUsageNotes: {
      codex: { "gpt-6.2-sol": "Reconcile receipts for finance" },
      "codex-studio": {
        "gpt-6.2-sol": "Review React frontend layout for print. Avoid backend work.",
      },
    },
    projectCoordinators: {
      [ProjectId.make("research")]: {
        modelUsageNotes: { codex: { "gpt-6.2-sol": "Review charts for accessibility" } },
      },
      [ProjectId.make("other")]: {
        modelUsageNotes: { codex: { "gpt-6.2-sol": "Separate private project note" } },
      },
    },
  });
}

it("tries a task locally against enabled project notes and can open a match without changing settings", async () => {
  const settings = applyServerSettingsPatch(routingFixture(), {
    coreModelUsageNotes: { codex: { simple: "Translate books and review charts" } },
  });
  using _noteFixture = vi.spyOn(noteSettings, "read").mockReturnValue(settings);
  update.mockReset();
  projectScope.mockReturnValue(true);
  await using screen = await render(<CoreSettings modelsOnly />);
  const toggle = screen.getByRole("button", { name: "Try a task" });
  await toggle.click();
  const preview = screen.getByRole("region", { name: "Assignment preview" });
  const task = preview.getByRole("textbox", { name: "Sample task" });
  for (const text of ["receipts", "frontend", "private"]) {
    await task.fill(text);
    await expect.element(preview.getByText("No clear match")).toBeVisible();
  }
  await task.fill("charts");
  await expect.element(preview.getByText("Tied matches")).toBeVisible();
  await task.fill("Translate a chart for this book");
  await expect.element(preview.getByText("Translate books and review charts")).toBeVisible();
  await expect
    .element(preview.getByText("Review charts for accessibility"))
    .not.toBeInTheDocument();
  await task.fill("gpt-6.2-sol translate");
  await preview.getByRole("button", { name: "View note for Sol · Codex" }).click();
  const editor = screen.getByRole("textbox", { name: /Sol Project note/ });
  await expect.element(editor).toHaveValue("Review charts for accessibility");
  await screen.getByRole("button", { name: "Use example" }).click();
  await screen.getByRole("menuitem", { name: "Research and data" }).click();
  await task.fill("Extract fields from the records");
  await expect
    .element(preview.getByRole("button", { name: "View note for Sol · Codex" }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect.element(editor).toHaveValue("Review charts for accessibility");
  await task.fill("receipts");
  await editor.fill("Validate bank receipts");
  const drafts = preview.getByRole("switch", { name: "Include unsaved changes" });
  await expect.element(drafts).toBeChecked();
  await expect.element(preview.getByText("Validate bank receipts")).toBeVisible();
  await drafts.click();
  await expect.element(preview.getByText("No clear match")).toBeVisible();
  await expect.element(task).toHaveValue("receipts");
  await drafts.click();
  await editor.fill("");
  await expect.element(preview.getByText("Reconcile receipts for finance")).toBeVisible();
  await screen.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect.element(drafts).not.toBeInTheDocument();
  await expect.element(editor).toHaveValue("Review charts for accessibility");
  await expect.element(preview.getByText("No clear match")).toBeVisible();
  await toggle.click();
  await expect.element(preview).not.toBeInTheDocument();
  expect(update).not.toHaveBeenCalled();
});

it("finds an effective routing note without opening editors and restores inherited search after clearing an override", async () => {
  let settings = routingFixture();
  using _noteFixture = vi.spyOn(noteSettings, "read").mockImplementation(() => settings);
  update
    .mockReset()
    .mockImplementation(async ({ input }: { input: { patch: ServerSettingsPatch } }) => {
      settings = applyServerSettingsPatch(settings, input.patch);
      return { _tag: "Success" };
    });
  projectScope.mockReturnValue(true);
  await using screen = await render(<CoreSettings modelsOnly />);
  const studio = screen.getByRole("region", { name: "Studio Codex", exact: true });
  await expect
    .element(studio.getByRole("checkbox", { name: "Enable model Sol" }))
    .not.toBeChecked();
  const enabled = screen.getByRole("button", { name: "Enabled only" });
  await enabled.click();
  await expect.element(studio).not.toBeInTheDocument();
  await enabled.click();
  const changed = screen.getByRole("button", { name: "Customized", exact: true });
  await changed.click();
  await expect
    .element(screen.getByRole("region", { name: "Studio Codex", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("region", { name: "Codex", exact: true })).toBeVisible();
  await changed.click();
  const search = screen.getByRole("textbox", { name: /Find models/i });
  await search.fill("codex-studio Sol front end");
  await expect.element(studio).toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: "Codex", exact: true }))
    .not.toBeInTheDocument();
  await search.fill("codex-studio Sol backend");
  await expect.element(screen.getByText("No matching models.", { exact: true })).toBeVisible();
  await search.fill("Codex  Sol 图表");
  await expect.element(studio).not.toBeInTheDocument();
  await expect
    .element(screen.getByText("Review charts for accessibility", { exact: true }))
    .toBeVisible();
  await search.fill("前端");
  await expect
    .element(screen.getByRole("region", { name: "Codex", exact: true }))
    .not.toBeInTheDocument();
  await search.fill("图表");
  await expect
    .element(screen.getByText("Review charts for accessibility", { exact: true }))
    .toBeVisible();
  await search.fill("ACCESSIBILITY");
  expect(screen.container.querySelectorAll("section[data-collaboration-agent]")).toHaveLength(1);
  await expect.element(screen.getByRole("region", { name: "Codex", exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("Review charts for accessibility", { exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText("Project override", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: /Sol/ })).not.toBeInTheDocument();
  await search.fill("receipts");
  await expect
    .element(screen.getByRole("region", { name: "Codex", exact: true }))
    .not.toBeInTheDocument();
  await search.fill("Separate private project note");
  await expect.element(screen.getByText("No matching models.", { exact: true })).toBeVisible();
  await enabled.click();
  await screen.getByRole("button", { name: "Clear filters" }).click();
  await expect.element(search).toHaveValue("");
  await expect.element(enabled).toHaveAttribute("aria-pressed", "false");
  await expect.element(studio).toBeVisible();
  await search.fill("layout");
  await expect
    .element(screen.getByRole("region", { name: "Studio Codex", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText("Inherited default", { exact: true })).toBeVisible();
  await search.fill("accessibility");
  await screen.getByRole("button", { name: "Project note for Sol", exact: true }).click();
  await expect.element(screen.getByText(/Reconcile receipts for finance/)).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("textbox", { name: /Sol/ }))
    .toHaveAccessibleDescription(/passwords or API keys/);
  await screen.getByRole("button", { name: "Restore shared setting", exact: true }).click();
  expect(update).toHaveBeenCalledExactlyOnceWith({
    environmentId: "local",
    input: {
      patch: {
        projectCoordinators: { research: { modelUsageNotes: { codex: { "gpt-6.2-sol": null } } } },
      },
    },
  });
  await screen.rerender(<CoreSettings modelsOnly />);
  await expect.element(screen.getByText("No matching models.", { exact: true })).toBeVisible();
  await search.fill("receipts");
  await expect.element(screen.getByRole("region", { name: "Codex", exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("Reconcile receipts for finance", { exact: true }))
    .toBeVisible();
});

it("searches only environment notes in default notes and never exposes notes in the ordinary model list", async () => {
  using _noteFixture = vi.spyOn(noteSettings, "read").mockReturnValue(routingFixture());
  projectScope.mockReturnValue(false);
  await using screen = await render(<CoreSettings modelsOnly />);
  const preferences = screen.getByRole("switch", { name: "Show model notes" });
  const search = screen.getByRole("textbox", { name: /Find models/i });
  update.mockReset().mockResolvedValue({ _tag: "Success" });
  const edit = screen
    .getByRole("region", { name: "Codex", exact: true })
    .getByRole("button", { name: "Default note for Sol", exact: true });
  await edit.click();
  await screen.getByRole("button", { name: "Clear note" }).click();
  expect(update).toHaveBeenCalledExactlyOnceWith({
    environmentId: "local",
    input: { patch: { coreModelUsageNotes: { codex: { "gpt-6.2-sol": null } } } },
  });
  await screen.getByRole("button", { name: "Collapse note for Sol" }).click();
  await search.fill("receipts");
  await expect.element(screen.getByRole("region", { name: "Codex", exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("Reconcile receipts for finance", { exact: true }))
    .toBeVisible();
  await search.fill("accessibility");
  await expect.element(screen.getByText("No matching models.", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Backend", exact: true }))
    .not.toBeInTheDocument();
  const specialty = screen.getByRole("button", { name: "Frontend", exact: true });
  await specialty.click();
  await expect.element(search).toHaveValue("Frontend");
  await specialty.click();
  await expect.element(search).toHaveValue("");
  await search.fill("frontend");
  await expect
    .element(
      screen.getByText("Review React frontend layout for print. Avoid backend work.", {
        exact: true,
      }),
    )
    .toBeVisible();
  await search.fill("receipts");
  await expect
    .element(screen.getByRole("button", { name: "Default note for Sol", exact: true }))
    .toBeVisible();
  await preferences.click();
  await expect
    .element(screen.getByText("Reconcile receipts for finance", { exact: true }))
    .not.toBeInTheDocument();
  await search.fill("receipts");
  await expect.element(screen.getByText("No matching models.", { exact: true })).toBeVisible();
  await search.fill("Sol");
  await expect
    .element(screen.getByRole("region", { name: "Studio Codex", exact: true }))
    .toBeVisible();
});

it("keeps same-name account tags stable through filtering and reordering and edits only the chosen account", async () => {
  let settings = routingFixture();
  using _settings = vi.spyOn(noteSettings, "read").mockImplementation(() => settings);
  using order = vi.spyOn(noteSettings, "duplicateOrder").mockReturnValue("normal");
  projectScope.mockReturnValue(true);
  update
    .mockReset()
    .mockImplementation(async ({ input }: { input: { patch: ServerSettingsPatch } }) => {
      settings = applyServerSettingsPatch(settings, input.patch);
      return { _tag: "Success" };
    });
  await using screen = await render(<CoreSettings modelsOnly />);
  const first = screen.getByRole("region", { name: "Review desk #N3VO", exact: true });
  const second = screen.getByRole("region", { name: "Review desk #WPVL", exact: true });
  await expect.element(first.getByRole("heading", { name: "Review desk #N3VO" })).toBeVisible();
  await expect.element(second.getByRole("heading", { name: "Review desk #WPVL" })).toBeVisible();
  const search = screen.getByRole("textbox", { name: /Find models/i });
  order.mockReturnValue("reversed");
  await screen.rerender(<CoreSettings modelsOnly />);
  expect(
    screen.container.querySelector("section[data-collaboration-agent]")?.getAttribute("aria-label"),
  ).toBe("Review desk #WPVL");
  await search.fill("print");
  await expect.element(first).not.toBeInTheDocument();
  await expect.element(second.getByText("#WPVL", { exact: true })).toBeVisible();
  await search.fill("#wpvl");
  await second.getByRole("button", { name: "Project note for Sol", exact: true }).click();
  const editor = second.getByRole("textbox", { name: /Sol/ });
  await editor.fill("Review footnotes for print");
  await search.fill("accessibility");
  await expect.element(second).not.toBeInTheDocument();
  await search.fill("#wpvl");
  await expect.element(editor).toHaveValue("Review footnotes for print");
  await second.getByRole("button", { name: "Save", exact: true }).click();
  expect(update).toHaveBeenCalledExactlyOnceWith({
    environmentId: "local",
    input: {
      patch: {
        projectCoordinators: {
          research: {
            modelUsageNotes: { "codex-studio": { "gpt-6.2-sol": "Review footnotes for print" } },
          },
        },
      },
    },
  });
  await screen.rerender(<CoreSettings modelsOnly />);
  await second.getByRole("button", { name: "Collapse note for Sol", exact: true }).click();
  await expect
    .element(second.getByText("Review footnotes for print", { exact: true }))
    .toBeVisible();
  await search.fill("accessibility");
  await expect
    .element(first.getByText("Review charts for accessibility", { exact: true }))
    .toBeVisible();
  await expect.element(second).not.toBeInTheDocument();
});
