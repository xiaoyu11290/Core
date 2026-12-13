import type { ModelSelection, OrchestrationV2Run, RunId, ServerProvider } from "@t3tools/contracts";
import { getCompanionCatalogModel, resolveCompanionIdentity } from "./composerCompanions.ts";

// Row-major cells in assets/model-vendor-avatars.webp.
export const avatarColumns = 4;
export const avatarRows = 6;
const vendors = {
  qwen: { name: "Alibaba", cell: 0 },
  meta: { name: "Meta", cell: 1 },
  seed: { name: "ByteDance", cell: 2 },
  hunyuan: { name: "Tencent", cell: 3 },
  mimo: { name: "Xiaomi", cell: 4 },
  minimax: { name: "MiniMax", cell: 5 },
  baidu: { name: "Baidu", cell: 6 },
  mistral: { name: "Mistral AI", cell: 7 },
  microsoft: { name: "Microsoft", cell: 8 },
  amazon: { name: "Amazon", cell: 9 },
  nvidia: { name: "NVIDIA", cell: 10 },
  cohere: { name: "Cohere", cell: 11 },
  perplexity: { name: "Perplexity", cell: 12 },
  cursor: { name: "Cursor", cell: 13 },
  stepfun: { name: "StepFun", cell: 14 },
  core: { name: "Core", cell: 15 },
  claude: { name: "Anthropic", cell: 16 },
  grok: { name: "xAI", cell: 17 },
  gpt: { name: "OpenAI", cell: 18 },
  glm: { name: "Z.ai", cell: 19 },
  gemini: { name: "Google", cell: 20 },
  kimi: { name: "Moonshot AI", cell: 21 },
  deepseek: { name: "DeepSeek", cell: 22 },
} as const;
export type ModelVendorAvatar = (typeof vendors)[keyof typeof vendors];

const vendorNames: ReadonlyArray<readonly [keyof typeof vendors, RegExp]> = [
  ["qwen", /^(?:alibaba(?:-cloud)?|aliyun|tongyi|qwen|通义千问|千问|阿里巴巴)/],
  ["meta", /^(?:meta(?:-llama)?|facebook)$/],
  ["seed", /^(?:bytedance(?:-seed)?|字节跳动|豆包)/],
  ["hunyuan", /^(?:tencent|混元|腾讯)/],
  ["mimo", /^(?:xiaomi|小米)/],
  ["minimax", /^(?:minimax(?:ai)?|abab\d|海螺|稀宇)/],
  ["baidu", /^(?:baidu|ernie|文心|百度)/],
  [
    "mistral",
    /^(?:mistral|ministral|mixtral|codestral|devstral|magistral|pixtral|voxtral|le-chat)/,
  ],
  ["microsoft", /^(?:microsoft|phi(?:[-.\d]|$)|mai(?:-|$))/],
  ["amazon", /^(?:(?:[a-z]{2}\.)?amazon(?:[.-]|$)|nova(?:-|$)|titan(?:-|$))/],
  ["nvidia", /^(?:nvidia|nemotron)/],
  ["cohere", /^(?:cohere|command(?:-|$)|aya(?:-|$))/],
  ["perplexity", /^(?:perplexity|sonar(?:-|$)|pplx(?:-|$))/],
  ["cursor", /^(?:cursor|composer)(?:[-.\d]|$)/],
  ["stepfun", /^(?:stepfun|step(?:[-.\d]|$)|阶跃星辰)/],
  ["claude", /^(?:anthropic|克劳德)(?:[: -]|$)/],
  ["grok", /^(?:x-ai|xai)(?:[: -]|$)/],
  ["gpt", /^(?:openai|azure-openai)(?::|$)/],
  ["glm", /^(?:z[.-]?ai|zhipu(?:ai)?|智谱)/],
  ["gemini", /^(?:google(?:-deepmind)?(?::|$)|deepmind|gemma(?:[-.\d]|$))/],
  ["kimi", /^(?:moonshot(?:-?ai)?|月之暗面)/],
  ["deepseek", /^(?:deepseek(?::|$)|深度求索)/],
];

function namedVendor(value: string | undefined) {
  if (!value) return undefined;
  const name = value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  const match = vendorNames.find(([, pattern]) => pattern.test(name));
  return match && vendors[match[0]];
}

function matchVendor(value: string | undefined) {
  if (!value) return undefined;
  const family = resolveCompanionIdentity({ model: value })?.family;
  if (family === "github") return vendors.microsoft;
  if (family && family !== "opencode") return vendors[family];
  return namedVendor(value.split("/").at(-1));
}

type AvatarProviders = ReadonlyArray<Pick<ServerProvider, "driver" | "instanceId" | "models">>;

export function modelVendorAvatar(
  selection: ModelSelection | null | undefined,
  providers: AvatarProviders | undefined,
): ModelVendorAvatar {
  if (!selection) return vendors.core;
  const catalog = getCompanionCatalogModel(selection, providers);
  const slug = catalog?.slug ?? selection.model;
  return (
    matchVendor(slug) ??
    matchVendor(catalog?.name) ??
    matchVendor(catalog?.subProvider) ??
    namedVendor(slug.split("/").at(-2)) ??
    vendors.core
  );
}

export function mainChatAvatars(
  current: ModelSelection | null | undefined,
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "modelSelection">> | undefined,
  providers: AvatarProviders | undefined,
  inherited?: readonly {
    readonly item: { readonly runId: RunId | null };
    readonly inheritedModel?: ModelSelection;
  }[],
) {
  const byModel = new Map<string, ModelVendorAvatar>();
  function avatarFor(selection: ModelSelection) {
    const key = selection.instanceId + "\0" + selection.model;
    const cached = byModel.get(key);
    if (cached) return cached;
    const avatar = modelVendorAvatar(selection, providers);
    byModel.set(key, avatar);
    return avatar;
  }
  const byRun = new Map<RunId, ModelVendorAvatar>();
  for (const row of inherited ?? []) {
    if (row.inheritedModel && row.item.runId)
      byRun.set(row.item.runId, avatarFor(row.inheritedModel));
  }
  for (const run of runs ?? []) byRun.set(run.id, avatarFor(run.modelSelection));
  return {
    current: current ? avatarFor(current) : vendors.core,
    forRun: (id: RunId | null) => (id !== null ? byRun.get(id) : undefined) ?? vendors.core,
  };
}

export type MainChatAvatars = ReturnType<typeof mainChatAvatars>;
