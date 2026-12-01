import { DEFAULT_SERVER_SETTINGS, ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { CoreSettings } from "./CoreSettings";

const { update } = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("../../state/use-atom-command", async (original) => ({
  ...(await original<typeof import("../../state/use-atom-command")>()),
  useAtomCommand: () => update,
}));
vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/environments", async (original) => ({
  ...(await original<typeof import("../../state/environments")>()),
  useEnvironmentProviders: () =>
    new Map([
      [
        "local",
        [
          {
            instanceId: "codex",
            driver: "codex",
            displayName: "Codex",
            installed: true,
            enabled: true,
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
        ],
      ],
    ]),
}));
vi.mock("./SettingsScopeContext", async () => {
  const { useState } = await import("react");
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
      const [search, selectScope] = useState<{ project?: string; machine?: string }>({
        project: "research",
        machine: "local",
      });
      return {
        groups: [group],
        search,
        selectScope,
        scope: search.project
          ? { kind: "checkout", group, members: [member] }
          : { kind: "environment", members: [] },
        targets: [
          {
            projectId: search.project ? ProjectId.make("research") : null,
            environmentId: "local",
            settings: DEFAULT_SERVER_SETTINGS,
          },
        ],
      };
    },
  };
});

it("saves the worker confirmation time for the selected project", async () => {
  update.mockReset().mockResolvedValue({ _tag: "Success" });
  await using screen = await render(<CoreSettings />);
  await screen.getByLabelText("Model confirmation time").click();
  await screen.getByRole("option", { name: "20 seconds", exact: true }).click();
  expect(update).toHaveBeenCalledWith({
    environmentId: "local",
    input: { patch: { projectCoordinators: { research: { confirmationSeconds: 20 } } } },
  });
});

it("saves advertised reasoning levels at the selected scope", async () => {
  update.mockReset().mockResolvedValue({ _tag: "Success" });
  await using screen = await render(<CoreSettings />);
  await expect
    .element(screen.getByRole("button", { name: "Research", pressed: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Shared notes" }).click();
  await screen.getByText("Codex · 2").click();
  await expect
    .element(screen.getByRole("textbox", { name: /Sol/ }))
    .toHaveValue(expect.stringContaining("Interactive 3D"));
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
  await screen.getByRole("button", { name: "Research" }).click();
  await screen.getByText("Codex · 2").click();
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
