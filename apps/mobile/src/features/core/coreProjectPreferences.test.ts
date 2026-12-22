import { ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { modelNotePatch } from "./coreProjectPreferences";
const project = ProjectId.make("mobile");
const model = { instanceId: ProviderInstanceId.make("route-a"), model: "one" };
const original = { note: "原备注", effort: "medium" };
it("writes the selected model only, distinguishes project notes and shared notes and clears overrides explicitly", () => {
  expect(
    modelNotePatch(project, model, "project", original, { ...original, note: " 原备注 " }),
  ).toBeNull();
  expect(
    modelNotePatch(project, model, "project", original, { note: "   ", effort: "high" }),
  ).toEqual({
    projectCoordinators: {
      mobile: {
        modelUsageNotes: { "route-a": { one: null } },
        modelReasoning: { "route-a": { one: "high" } },
      },
    },
  });
  expect(
    modelNotePatch(project, model, "environment", original, { ...original, note: " 复杂推理 " }),
  ).toEqual({ coreModelUsageNotes: { "route-a": { one: "复杂推理" } } });
});
