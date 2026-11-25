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

it("saves a custom button and a detailed timeline for the selected project", async () => {
  update.mockReset().mockResolvedValue({ _tag: "Success" });
  await using screen = await render(<CoreSettings />);
  await screen.getByRole("button", { name: "添加按钮" }).click();
  await expect.element(screen.getByRole("button", { name: "保存按钮" })).toBeDisabled();
  await screen.getByLabelText("按钮 3 名称").fill("检查资料");
  await screen.getByLabelText("按钮 3 内容").fill("核对本周提交的资料。");
  await screen.getByRole("button", { name: "保存按钮" }).click();
  expect(update).toHaveBeenCalledWith({
    environmentId: "local",
    input: {
      patch: {
        projectCoordinators: {
          research: {
            quickActions: [
              ...DEFAULT_SERVER_SETTINGS.coreQuickActions,
              { id: expect.any(String), label: "检查资料", prompt: "核对本周提交的资料。" },
            ],
          },
        },
      },
    },
  });
  await screen.getByLabelText("过程与反馈").click();
  await screen.getByRole("option", { name: "详细过程" }).click();
  expect(update).toHaveBeenCalledWith({
    environmentId: "local",
    input: { patch: { projectCoordinators: { research: { timelineMode: "detailed" } } } },
  });
});
