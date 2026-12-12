import { expect, it } from "vite-plus/test";
import { ProviderInstanceId, type CoreWorkflowDefinition } from "@t3tools/contracts";
import { workflowIssue, workflowOrder, workflowBrief, workflowModels } from "./coreWorkflows.ts";

const task = (id: string, dependsOn: string[] = []) => ({
  id,
  title: id,
  goal: id,
  deliverable: id + ".md",
  acceptance: "checks pass",
  review: false,
  model: null,
  dependsOn,
});
const valid: CoreWorkflowDefinition = {
  name: "Draft",
  description: "",
  steps: [task("final", ["docs", "test"]), task("docs"), task("test")],
};
it("separates ready branches, validates references and leaves an explicit model pinned", () => {
  expect(workflowIssue(valid)).toBeUndefined();
  expect(workflowOrder(valid.steps)).toEqual([["docs", "test"], ["final"]]);
  for (const invalid of [
    [task("a"), task("a")],
    [task("a", ["bad"])],
    [task("a", ["b"]), task("b", ["a"])],
    [task("a", ["a"])],
    [task("a", ["b", "b"]), task("b")],
  ])
    expect(workflowIssue({ ...valid, steps: invalid })).toBeTruthy();
  const models = ["one", "two"].map((model) => ({
    model,
    instanceId: ProviderInstanceId.make("p"),
  }));
  const pinned = { ...valid.steps[2]!, model: models[0]! };
  const plan = workflowModels([valid.steps[0]!, valid.steps[1]!, pinned], models);
  expect(plan[2]).toEqual(models[0]);
  expect(plan[1]).toEqual(models[1]);
  expect(workflowModels([pinned], [models[1]!])[0]).toEqual(models[0]);
});
it("exposes only declared predecessor reports, current brief and review corrections", () => {
  const step = task("review", ["docs"]);
  const result = workflowBrief(
    "Release",
    step,
    [
      { ...task("docs"), result: "First report" },
      { ...task("private"), result: "Hidden report" },
    ],
    "Check links",
  );
  expect(result).toContain("First report");
  expect(result).not.toContain("Hidden report");
  expect(result).toContain("Check links");
  expect(result).toContain("checks pass");
  expect(result).toContain("review.md");
});
