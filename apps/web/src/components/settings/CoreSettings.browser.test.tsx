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
  useEnvironmentProviders: () => new Map(),
}));
vi.mock("./SettingsScopeContext", () => ({
  useOptionalSettingsScope: () => null,
  useSettingsScope: () => ({
    scope: { kind: "checkout" },
    targets: [
      {
        projectId: ProjectId.make("research"),
        environmentId: "local",
        settings: DEFAULT_SERVER_SETTINGS,
      },
    ],
  }),
}));

it("saves the worker confirmation time for the selected project", async () => {
  update.mockReset().mockResolvedValue({ _tag: "Success" });
  await using screen = await render(<CoreSettings />);
  await screen.getByLabelText("模型确认时间").click();
  await screen.getByRole("option", { name: "20 秒", exact: true }).click();
  expect(update).toHaveBeenCalledWith({
    environmentId: "local",
    input: { patch: { projectCoordinators: { research: { confirmationSeconds: 20 } } } },
  });
});
