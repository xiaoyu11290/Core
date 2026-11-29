import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ModelSelection,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { expect, it } from "vite-plus/test";

import {
  companionRunJustCompleted,
  getCompanionCatalogModel,
  resolveCompanionEffort,
  resolveCompanionIdentity,
  selectProjectCompanionWorkers,
  type CompanionRun,
} from "./composerCompanions.ts";
import { presentThreadShell } from "./state/models.ts";
import { v2ThreadShell } from "./state/orchestrationV2TestFixtures.ts";

it.each([
  ["openai/gpt-6.2-sol", "gpt-sol", null],
  ["openai/gpt-6-luna", "gpt-luna", null],
  ["openai/gpt-6.2-astra", "gpt-astra", null],
  ["openai/gpt-6.1-terra", "gpt-terra", null],
  ["anthropic/claude-opus-5", "claude-opus", null],
  ["us.anthropic.claude-haiku-4-5-20251001-v1:0", "claude-haiku", null],
  ["sonnet-4.6-thinking", "claude-sonnet", null],
  ["claude-fable-5", "claude-fable", null],
  ["claude-mythos-5", "claude-mythos", null],
  ["gemini-pro-orchestrator-neon", "gemini-neon", null],
  ["google/gemini-4-argon", "gemini-argon", null],
  ["gemini-4-hydrogen", "gemini-hydrogen", null],
  ["gemini-pro-orchestrator-g1-pro", "gemini-g1", null],
  ["gemini-3.8-flash", "gemini-flash", null],
  ["gemini-3-pro-preview", "gemini-pro", null],
  ["gemini-2-ultra", "gemini-ultra", null],
  ["opencode-go/deepseek-v4.1-flash", "deepseek-flash", null],
  ["deepseek-v4-pro", "deepseek-pro", null],
  ["qwen3-max", "qwen-max", null],
  ["z-ai/glm-5.2", "glm", null],
  ["opencode/big-pickle", "opencode-pickle", null],
  ["meta-llama/llama-4-scout", "meta-scout", null],
  ["cerebras-llama-4-scout-17b-16e-instruct", "meta-scout", null],
  ["opencode-go/muse-spark-1.3-contributor", "meta-spark", null],
  ["opencode-go/hy3", "hunyuan-hy", null],
  ["tencent/hy4-preview", "hunyuan-hy", "orbit"],
  ["gateway/unrelated-hy3", undefined, undefined],
  ["github-copilot/kimi-k2.7-code", "kimi-code", null],
  ["kimi-k2-thinking-turbo", "kimi-thinking", null],
  ["zai/glm-5v-turbo", "glm-turbo", null],
  ["zai/glm-4.7-flashx", "glm-flash", null],
  ["grok-build-0.1", "grok-build", null],
  ["xai/grok-4.20-multi-agent-0309", "grok-multi", null],
  ["volcengine/doubao-seed-character-260628", "seed-character", null],
  ["copilot", "github-copilot", null],
  ["big-pickle", "opencode-pickle", null],
  ["github-copilot/mai-code-1.1-flash", undefined, undefined],
  ["opencode-go/mimo-v2-pro", "mimo-pro", null],
  ["xiaomi/mimo-v2.6-pro-ultraspeed", "mimo-ultraspeed", null],
  ["xiaomi/mimo-v2.6-flash", "mimo-flash", null],
  ["mimo-v2", "mimo", null],
  ["mimosas", undefined, undefined],
  ["opencode-go/step-5-preview-free", undefined, undefined],
  ['["deepseek-account","deepseek-flash"]', "deepseek-flash", null],
  ['["deepseek-account","deepseek-v4-pro"]', "deepseek-pro", null],
  ['["deepseek-official", "deepseek-v4-flash"]', "deepseek-flash", null],
  ['["deepseek-official","unknown-model"]', undefined, undefined],
  ['["deepseek-official","deepseek-flash",null]', undefined, undefined],
  ["hy4std", "hunyuan-hy", "orbit"],
  ["hy4flash-free", "hunyuan-hy", "bolt"],
  ["opencode/hy4-flash-free", "hunyuan-hy", "bolt"],
  ["hy4flashy", undefined, undefined],
  ["gemini-4-carbon", "gemini", "crystal"],
  ["space-bunny", undefined, undefined],
  ["minimax-m3.1-flash", undefined, undefined],
  ["proxy/vendor/custom-model", undefined, undefined],
])("maps %s using its model, including when a gateway hosts it", (model, atlas, emblem) => {
  const identity = resolveCompanionIdentity({ model });
  expect(identity?.atlas).toBe(atlas);
  expect(identity?.emblem).toBe(emblem);
});

it("resolves a saved model alias or an opaque model id from the selected account's catalogue", () => {
  const instanceId = ProviderInstanceId.make("gateway-a");
  const driver = ProviderDriverKind.make("acpRegistry");
  const opaque = {
    slug: "slot-2",
    name: "DeepSeek V4.1 Flash",
    aliases: ["current"],
    isCustom: false,
    capabilities: null,
  };
  const providers = [
    {
      instanceId: ProviderInstanceId.make("gateway-b"),
      driver,
      models: [{ ...opaque, name: "Claude Opus 5" }],
    },
    { instanceId, driver, models: [opaque] },
  ];
  for (const model of ["slot-2", "current", "DeepSeek V4.1 Flash"]) {
    const selected = { instanceId, model };
    expect(
      resolveCompanionIdentity(selected, getCompanionCatalogModel(selected, providers))?.atlas,
    ).toBe("deepseek-flash");
  }
  const other = { instanceId: ProviderInstanceId.make("unregistered"), model: "current" };
  expect(resolveCompanionIdentity(other, getCompanionCatalogModel(other, providers))).toBeNull();
});

it("uses the reasoning control and ignores unrelated provider options", () => {
  const selection: ModelSelection = {
    instanceId: ProviderInstanceId.make("provider"),
    model: "gemini-3.8-pro",
    options: [{ id: "speed", value: "max" }],
  };
  const models = [
    {
      slug: selection.model,
      name: "Gemini Pro",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            type: "select",
            id: "thought_level",
            role: "reasoning",
            label: "Thinking",
            options: [
              { id: "medium", label: "Medium", isDefault: true },
              { id: "xhigh", label: "Extra high" },
            ],
          },
        ],
      }),
    },
  ];
  const reported = { ...selection, options: [{ id: "thought_level", value: "xhigh" }] };
  expect(resolveCompanionEffort(selection, models[0])).toBe("balanced");
  expect(resolveCompanionEffort(selection, models[0], reported)).toBe("expert");
  expect(
    resolveCompanionEffort(
      { ...selection, options: [{ id: "thought_level", value: "low" }] },
      models[0],
      reported,
    ),
  ).toBe("light");
  expect(
    resolveCompanionEffort(selection, undefined, { ...reported, model: "gemini-3-flash" }),
  ).toBe("base");
});

it("drops a finished worker while retaining active local and linked workers", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const root = presentThreadShell(local, v2ThreadShell);
  const runId = RunId.make("run");
  const child = presentThreadShell(local, {
    ...v2ThreadShell,
    id: ThreadId.make("child"),
    lineage: { rootThreadId: root.id, parentThreadId: root.id, relationshipToParent: "subagent" },
    status: "running",
    latestRunId: runId,
    activeRunId: runId,
  });
  const linked = {
    ...child,
    environmentId: remote,
    id: ThreadId.make("linked"),
    delegatedFrom: { environmentId: local, threadId: root.id, title: root.title },
  };
  const ordinary = { ...child, id: ThreadId.make("ordinary"), lineage: root.lineage };
  expect(selectProjectCompanionWorkers(root, [root, ordinary, child, linked])).toEqual([
    child,
    linked,
  ]);
  const completed = { ...child, runtime: null };
  expect(selectProjectCompanionWorkers(root, [root, ordinary, completed, linked])).toEqual([
    linked,
  ]);
  const activeRun: CompanionRun = {
    id: runId,
    status: "running",
    modelSelection: child.modelSelection,
  };
  const finishedRun = { ...activeRun, status: "completed" as const };
  expect(companionRunJustCompleted(activeRun, finishedRun)).toBe(true);
  expect(companionRunJustCompleted(null, finishedRun)).toBe(false);
  expect(companionRunJustCompleted(activeRun, { ...finishedRun, id: RunId.make("other") })).toBe(
    false,
  );
});
