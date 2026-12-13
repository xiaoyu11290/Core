import { ProviderDriverKind, ProviderInstanceId, RunId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { mainChatAvatars } from "./modelVendorAvatars.ts";

const instanceId = ProviderInstanceId.make("gateway");
const selection = (model: string) => ({ instanceId, model });

it.each([
  ["us.anthropic.claude-opus-4-6-v1:0", "Anthropic", 16],
  ["x-ai/grok-4", "xAI", 17],
  ["openrouter/openai/gpt-5-codex", "OpenAI", 18],
  ["codebuddy/glm-5.3", "Z.ai", 19],
  ["google/gemini-flash-latest", "Google", 20],
  ["github-copilot/kimi-k3", "Moonshot AI", 21],
  ['["deepseek-account","deepseek-flash"]', "DeepSeek", 22],
  ["qwen3-coder-plus", "Alibaba", 0],
  ["meta-llama/llama-4-scout", "Meta", 1],
  ["volcengine/doubao-seed-2", "ByteDance", 2],
  ["codebuddy/hy4flash-free", "Tencent", 3],
  ["xiaomi/mimo-v2-flash", "Xiaomi", 4],
  ["MiniMax-M2.7", "MiniMax", 5],
  ["文心一言", "Baidu", 6],
  ["codestral-latest", "Mistral AI", 7],
  ["github-copilot/mai-code-1.1-flash", "Microsoft", 8],
  ["us.amazon.nova-pro-v1:0", "Amazon", 9],
  ["nvidia/nemotron-3-ultra", "NVIDIA", 10],
  ["command-r-plus", "Cohere", 11],
  ["sonar-pro", "Perplexity", 12],
  ["composer-2", "Cursor", 13],
  ["opencode-go/step-5-preview-free", "StepFun", 14],
  ["local/custom", "Core", 15],
])("%s uses the maker's portrait", (model, name, cell) => {
  expect(mainChatAvatars(selection(model), [], undefined).current).toEqual({ name, cell });
});

it("keeps each reply with its run and uses the catalog to identify opaque model aliases", () => {
  const first = RunId.make("first");
  const next = RunId.make("next");
  const providers = [
    {
      driver: ProviderDriverKind.make("acpRegistry"),
      instanceId,
      models: [
        {
          slug: "openai/deployment-2",
          name: "Gemini Pro",
          aliases: ["company-model"],
          isCustom: true,
          capabilities: null,
        },
      ],
    },
  ];
  const avatars = mainChatAvatars(
    selection("gemini-flash-latest"),
    [
      { id: first, modelSelection: selection("claude-sonnet-4-6") },
      { id: next, modelSelection: selection("company-model") },
    ],
    providers,
    [{ item: { runId: RunId.make("inherited") }, inheritedModel: selection("gpt-5.4") }],
  );
  expect(avatars.forRun(RunId.make("inherited")).name).toBe("OpenAI");
  expect(avatars.forRun(first).name).toBe("Anthropic");
  expect(avatars.forRun(next)).toBe(avatars.current);
  expect(avatars.forRun(null).name).toBe("Core");
  expect(avatars.forRun(RunId.make("unloaded")).name).toBe("Core");
});
