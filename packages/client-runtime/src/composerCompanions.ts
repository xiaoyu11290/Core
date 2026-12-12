import {
  isProjectTaskBranch,
  isProjectWorker,
  type ModelSelection,
  type OrchestrationV2Run,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import {
  getProviderOptionCurrentValue,
  getProviderOptionStatedValue,
  resolveSelectableModel,
} from "@t3tools/shared/model";

import { isReasoningControl } from "./modelTraits.ts";
import type { EnvironmentThreadShell } from "./state/models.ts";
import { REASONING_EFFORT_OPTION_IDS } from "./state/threadExecution.ts";

// characters.png follows the original design sheets IMG_2057.PNG through IMG_2069.PNG.
export const companionCharacters = {
  claude: { name: "Claude", row: 0, anchor: 43, accent: "#ffad55" },
  deepseek: { name: "DeepSeek", row: 1, anchor: 36, accent: "#66d5ff" },
  kimi: { name: "Kimi", row: 2, anchor: 37, accent: "#d3dcff" },
  qwen: { name: "Qwen", row: 3, anchor: 44, accent: "#b1a0ff" },
  glm: { name: "Z.ai GLM", row: 4, anchor: 42, accent: "#e3e5f2" },
  gemini: { name: "Gemini", row: 5, anchor: 44, accent: "#dda0ff" },
  grok: { name: "Grok", row: 6, anchor: 42, accent: "#fa7580" },
  meta: { name: "Meta", row: 7, anchor: 40, accent: "#9addf5" },
  seed: { name: "Seed", row: 8, anchor: 37, accent: "#7cf6ed" },
  github: { name: "GitHub", row: 9, anchor: 40, accent: "#a4dc70" },
  hunyuan: { name: "Hunyuan", row: 10, anchor: 43, accent: "#ff816a" },
  opencode: { name: "OpenCode", row: 11, anchor: 36, accent: "#a9adbe" },
  mimo: { name: "MiMo", row: 13, anchor: 44, accent: "#ef9241" },
  gpt: { name: "GPT", row: 12, anchor: 32, accent: "#c9a9ff" },
} as const;

export const companionCharacterRows = Object.keys(companionCharacters).length;
export type CompanionFamily = keyof typeof companionCharacters;
const modelAccessories = {
  "mimo-pro": "#4fbea1",
  "mimo-flash": "#ffac52",
  "mimo-ultraspeed": "#62d9e1",
  "gpt-sol": "#e68a28",
  "gpt-luna": "#93b7f6",
  "gpt-astra": "#b285e9",
  "gpt-terra": "#68ba9c",
  "gemini-neon": "#13dadc",
  "gemini-argon": "#a788d9",
  "gemini-hydrogen": "#91dded",
  "gemini-flash": "#eeb74d",
  "gemini-g1": "#a5c564",
  "gemini-pro": "#928df1",
  "gemini-ultra": "#8875e0",
  "claude-haiku": "#b4a76a",
  "claude-sonnet": "#d18b59",
  "claude-opus": "#c36b70",
  "claude-fable": "#94ad84",
  "claude-mythos": "#b89c72",
  "deepseek-flash": "#6cd8ee",
  "deepseek-pro": "#5288d6",
  "qwen-max": "#b39bdf",
  "kimi-code": "#adbce4",
  "kimi-thinking": "#c5c4e9",
  "glm-turbo": "#b29898",
  "glm-flash": "#b7c0d3",
  "grok-build": "#cf7679",
  "grok-multi": "#c78c96",
  "meta-spark": "#80d9f0",
  "meta-scout": "#7ac9cb",
  "hunyuan-hy": "#df8878",
  "seed-character": "#78e3df",
  "github-copilot": "#8dc282",
  "opencode-pickle": "#97bc73",
} as const;
type ModelAccessory = keyof typeof modelAccessories;
export type CompanionAtlas = CompanionFamily | ModelAccessory;
const companionFrameSize = 48;
export const companionDisplaySize = { primary: 72, worker: 48 } as const;

export function companionPerchOffset(anchor: number) {
  return Math.round((1 - anchor / companionFrameSize) * companionDisplaySize.primary);
}
export const companionFrames = { idle: 0, hover: 1, tap: 2, working: 3, waiting: 4, done: 5 };
export const companionPoseCount = Object.keys(companionFrames).length;
export type CompanionFrame = keyof typeof companionFrames;
export const companionEfforts = ["base", "light", "balanced", "deep", "expert", "max"] as const;
export type CompanionEffort = (typeof companionEfforts)[number];
export type CompanionRun = Pick<OrchestrationV2Run, "id" | "status" | "modelSelection">;

export const companionEmblems = {
  sun: { x: 0.95, y: 0.04, color: "#ffc15f" },
  moon: { x: 0, y: 0.12, color: "#cbdcff" },
  star: { x: 1, y: 0.12, color: "#dbaeeb" },
  crystal: { x: 0.95, y: 0.71, color: "#79d7a8" },
  leaf: { x: 0.08, y: 0.11, color: "#a3e6ae" },
  quill: { x: 0.89, y: 0.35, color: "#ffbe92" },
  book: { x: 0.94, y: 0.7, color: "#ffcb76" },
  crown: { x: 0.92, y: 0, color: "#ffe2a2" },
  tide: { x: 0.05, y: 0.62, color: "#75d8ff" },
  bolt: { x: 1, y: 0.16, color: "#a4eeff" },
  orbit: { x: 0.92, y: 0.39, color: "#9ab5ff" },
  fan: { x: 0.91, y: 0.61, color: "#d6b6ff" },
  terminal: { x: 0.04, y: 0.71, color: "#c1e4d2" },
  fox: { x: 0.08, y: 0.01, color: "#ecedfa" },
  bat: { x: 0.92, y: 0.04, color: "#f1899c" },
  flame: { x: 0.9, y: 0.61, color: "#ff8d80" },
  flower: { x: 0.18, y: 0.1, color: "#ffc4d8" },
  capsule: { x: 0.98, y: 0.55, color: "#7fece7" },
  branch: { x: 0.08, y: 0.63, color: "#b6eb83" },
} as const;

export type CompanionEmblem = keyof typeof companionEmblems;

export function companionAccessoryLayout(
  size: number,
  effort: CompanionEffort,
  emblem: CompanionEmblem | null,
) {
  // Equipment cells are 128 × 96. The original 96 × 96 character stays centered over them.
  const width = (size * 4) / 3;
  const left = (size - width) / 2;
  const pinSize = Math.round(((13 + companionEfforts.indexOf(effort)) * size) / companionFrameSize);
  const pin = emblem ? companionEmblems[emblem] : null;
  return {
    width,
    left,
    pin: pin && {
      size: pinSize,
      left: Math.round(left + pin.x * (width - pinSize)),
      top: Math.round(pin.y * (size - pinSize)),
    },
  };
}

interface CompanionIdentity {
  family: CompanionFamily;
  variant: string;
  emblem: CompanionEmblem | null;
  atlas: CompanionAtlas;
  accent: string;
  anchor: number;
}

const modelFamilies: ReadonlyArray<readonly [CompanionFamily, RegExp]> = [
  [
    "claude",
    /^(?:(?:[a-z]{2}\.)?anthropic\.)?claude(?:[-.:_]|$)|^(?:haiku|sonnet|opus|fable|mythos)(?:[-.:_]\d|$)/,
  ],
  ["mimo", /^(?:xiaomi[-.])?mimo(?:[-.:_]|$)/],
  ["deepseek", /^deepseek(?:[-.:_]|$)/],
  ["kimi", /^(?:kimi|moonshot)(?:[-.:_]|$)/],
  ["qwen", /^(?:qwen\d*|qwq|qvq)(?:[-.:_]|$)/],
  ["glm", /^(?:glm\d*|chatglm\d*|zcode)(?:[-.:_]|$)/],
  ["gemini", /^gemini(?:[-.:_]|$)/],
  ["grok", /^grok(?:[-.:_]|$)/],
  [
    "meta",
    /^(?:(?:(?:[a-z]{2}\.)?meta[-.]|cerebras-|groq-)?llama(?:\d|[-.:_]|$)|muse-spark(?:-|$))/,
  ],
  ["seed", /^(?:doubao|seed|seedance|seedream)(?:\d|[-.:_]|$)/],
  ["hunyuan", /^(?:hunyuan|hy[34])(?:[-.:_]|$)/],
  ["opencode", /^big-pickle(?:-free)?$/],
  ["github", /^(?:github|copilot)(?:[-.:_]|$)/],
  ["gpt", /^(?:gpt\d*|chatgpt|codex|o[134])(?:[-.:_]|$)/],
];

const variants: Record<
  CompanionFamily,
  ReadonlyArray<readonly [RegExp, string, CompanionEmblem | ModelAccessory, CompanionEmblem?]>
> = {
  gpt: [
    [/\bsol\b/, "Sol", "gpt-sol"],
    [/\bluna\b/, "Luna", "gpt-luna"],
    [/\bastr[ao]\b|\bastar\b/, "Astra", "gpt-astra"],
    [/\bterra\b/, "Terra", "gpt-terra"],
    [/\bcodex\b/, "Codex", "terminal"],
    [/\bmini\b|\bnano\b/, "Mini", "leaf"],
    [/\bpro\b/, "Pro", "crown"],
  ],
  claude: [
    [/\bhaiku\b/, "Haiku", "claude-haiku"],
    [/\bsonnet\b/, "Sonnet", "claude-sonnet"],
    [/\bopus\b/, "Opus", "claude-opus"],
    [/\bfable\b/, "Fable", "claude-fable"],
    [/\bmythos\b/, "Mythos", "claude-mythos"],
  ],
  mimo: [
    [/\bultraspeed\b/, "Pro Ultraspeed", "mimo-ultraspeed"],
    [/\bflash\b/, "Flash", "mimo-flash"],
    [/\bpro\b/, "Pro", "mimo-pro"],
  ],
  deepseek: [
    [/\bflash\b|\blite\b/, "Flash", "deepseek-flash"],
    [/\bpro\b/, "Pro", "deepseek-pro"],
    [/\br\d+\b|\breasoner\b/, "R", "orbit"],
    [/\bcoder\b/, "Coder", "terminal"],
  ],
  kimi: [
    [/\bcode\b/, "Code", "kimi-code"],
    [/\bthinking\b/, "Thinking", "kimi-thinking"],
    [/\bk3\b/, "K3", "star"],
    [/\bturbo\b/, "Turbo", "bolt"],
    [/\bk2\b/, "K2", "moon"],
  ],
  qwen: [
    [/\bcoder?\b/, "Code", "terminal"],
    [/\bmax\b/, "Max", "qwen-max"],
    [/\bplus\b/, "Plus", "fan"],
    [/\bflash\b/, "Flash", "bolt"],
  ],
  glm: [
    [/\bturbo\b/, "Turbo", "glm-turbo"],
    [/\bflashx?\b/, "Flash", "glm-flash"],
    [/\bcoder?\b|\bzcode\b/, "Code", "terminal"],
    [/\bair\b/, "Air", "quill"],
    [/\bplus\b/, "Plus", "fox"],
  ],
  gemini: [
    [/\bcarbon\b|^gemini-pro-orchestrator$/, "Carbon", "crystal"],
    [/\bneon\b/, "Neon", "gemini-neon"],
    [/\bargon\b/, "Argon", "gemini-argon"],
    [/\bhydrogen\b/, "Hydrogen", "gemini-hydrogen"],
    [/\bg1\b/, "G1 Pro", "gemini-g1"],
    [/\bflash\b/, "Flash", "gemini-flash"],
    [/\bultra\b/, "Ultra", "gemini-ultra"],
    [/\bpro\b/, "Pro", "gemini-pro"],
  ],
  grok: [
    [/\bbuild\b/, "Build", "grok-build"],
    [/\bmulti-agent\b/, "Multi-Agent", "grok-multi"],
    [/\bcode\b/, "Code", "terminal"],
    [/\bfast\b|\bmini\b/, "Fast", "bolt"],
    [/\bheavy\b/, "Heavy", "bat"],
  ],
  meta: [
    [/\bmuse-spark\b/, "Muse Spark", "meta-spark"],
    [/\bscout\b/, "Scout", "meta-scout"],
    [/\bmaverick\b/, "Maverick", "orbit"],
    [/\bbehemoth\b/, "Behemoth", "crown"],
  ],
  seed: [
    [/\bcharacter\b/, "Character", "seed-character"],
    [/\bturbo\b/, "Turbo", "orbit"],
    [/\bmini\b/, "Mini", "leaf"],
    [/\bcode\b/, "Code", "terminal"],
    [/\blite\b|\bflash\b/, "Lite", "bolt"],
    [/\bpro\b/, "Pro", "capsule"],
  ],
  github: [[/\bcopilot\b/, "Copilot", "github-copilot"]],
  hunyuan: [
    [/\bhy4-flash\b/, "HY4 Flash", "hunyuan-hy", "bolt"],
    [/\bhy4\b/, "HY4", "hunyuan-hy", "orbit"],
    [/\bhy3\b/, "HY3", "hunyuan-hy"],
    [/\bcode\b/, "Code", "terminal"],
    [/\bturbos?\b|\bflash\b/, "Turbo", "flame"],
    [/\bthink\b|\bthinking\b/, "Thinking", "orbit"],
  ],
  opencode: [
    [/\bbig-pickle\b/, "Big Pickle", "opencode-pickle"],
    [/\bzen\b/, "Zen", "moon"],
    [/\bgo\b/, "Go", "bolt"],
  ],
};

const isModelAccessory = (visual: CompanionEmblem | ModelAccessory): visual is ModelAccessory =>
  Object.hasOwn(modelAccessories, visual);

export function getCompanionCatalogModel(
  selection: ModelSelection | null,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">> | undefined,
) {
  if (!selection) return undefined;
  const provider = providers?.find((entry) => entry.instanceId === selection.instanceId);
  if (!provider) return undefined;
  const slug = resolveSelectableModel(provider.driver, selection.model, provider.models);
  return provider.models.find((entry) => entry.slug === slug);
}

function identityFromModel(value: string): CompanionIdentity | null {
  let slug = value.trim().toLowerCase();
  if (slug.startsWith("[")) {
    try {
      const route: unknown = JSON.parse(slug);
      if (
        !Array.isArray(route) ||
        route.length !== 2 ||
        (route[0] !== "deepseek-account" && route[0] !== "deepseek-official") ||
        typeof route[1] !== "string"
      )
        return null;
      slug = route[1].trim();
    } catch {
      return null;
    }
  }
  slug = slug.replace(/[\s_]+/g, "-");
  const model = (slug.split("/").at(-1) ?? slug).replace(
    /^hy([34])(flash|std)(?=[-.:]|$)/,
    "hy$1-$2",
  );
  const family =
    modelFamilies.find(([, pattern]) => pattern.test(model))?.[0] ??
    (/^opencode\/(?:zen|go)(?:[-.:]|$)/.test(slug) ? "opencode" : null);
  if (!family) return null;
  const match = variants[family].find(([pattern]) => pattern.test(model));
  const variant = match?.[1] ?? "";
  const visual = match?.[2];
  const { anchor, accent } = companionCharacters[family];
  if (visual && isModelAccessory(visual)) {
    return {
      family,
      variant,
      emblem: match?.[3] ?? null,
      atlas: visual,
      accent: modelAccessories[visual],
      anchor,
    };
  }
  return { family, variant, emblem: visual ?? null, atlas: family, anchor, accent };
}

export function resolveCompanionIdentity(
  selection: Pick<ModelSelection, "model"> | null | undefined,
  catalogModel?: Pick<ServerProviderModel, "slug" | "name">,
): CompanionIdentity | null {
  if (!selection) return null;
  return (
    identityFromModel(catalogModel?.slug ?? selection.model) ??
    (catalogModel ? identityFromModel(catalogModel.name) : null)
  );
}

function effortLevel(value: string | boolean | undefined): CompanionEffort | undefined {
  switch (typeof value === "string" ? value.trim().toLowerCase().replace(/[-_ ]/g, "") : value) {
    case false:
    case "false":
    case "none":
    case "off":
    case "disabled":
      return "base";
    case "minimal":
    case "low":
    case "light":
    case "quick":
      return "light";
    case true:
    case "true":
    case "on":
    case "enabled":
    case "medium":
    case "balanced":
    case "standard":
      return "balanced";
    case "high":
    case "deep":
    case "extended":
      return "deep";
    case "xhigh":
    case "extrahigh":
    case "veryhigh":
    case "expert":
      return "expert";
    case "max":
    case "maximum":
    case "persistent":
    case "ultra":
    case "ultrathink":
    case "ultracode":
      return "max";
    default:
      return undefined;
  }
}

const effortIds = [...REASONING_EFFORT_OPTION_IDS, "thinking"];

export function resolveCompanionEffort(
  selection: ModelSelection,
  catalogModel: ServerProviderModel | undefined,
  reported?: ModelSelection | null,
): CompanionEffort {
  const descriptors = catalogModel?.capabilities?.optionDescriptors;
  const reasoning = descriptors?.find(isReasoningControl);
  if (reasoning) {
    const value =
      getProviderOptionStatedValue(reasoning.id, selection, reported) ??
      getProviderOptionCurrentValue(reasoning, selection, reported);
    return effortLevel(value) ?? "base";
  }
  for (const id of effortIds) {
    const level = effortLevel(getProviderOptionStatedValue(id, selection, reported));
    if (level !== undefined) return level;
  }
  return "base";
}

export function companionRunIsActive(status: CompanionRun["status"] | "idle" | undefined) {
  return (
    status === "preparing" || status === "starting" || status === "running" || status === "waiting"
  );
}

export function companionRunJustCompleted(
  previous: CompanionRun | null,
  next: CompanionRun | null,
) {
  return (
    next?.status === "completed" &&
    next.id === previous?.id &&
    companionRunIsActive(previous.status)
  );
}

export function selectProjectCompanionWorkers(
  root: Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "id">,
  threads: ReadonlyArray<EnvironmentThreadShell>,
) {
  const byId = new Map(
    threads
      .filter(
        (thread) =>
          thread.environmentId === root.environmentId && thread.projectId === root.projectId,
      )
      .map((thread) => [thread.id, thread]),
  );
  return threads.filter((thread) => {
    if (
      thread.archivedAt ||
      thread.deletedAt ||
      thread.lineage.sideChat ||
      (!companionRunIsActive(thread.runtime?.status) &&
        !thread.hasPendingApprovals &&
        !thread.hasPendingUserInput &&
        !thread.pendingSubagentRequest)
    )
      return false;
    if (
      thread.delegatedFrom?.threadId === root.id &&
      thread.delegatedFrom.environmentId === root.environmentId
    )
      return true;
    if (
      thread.projectId !== root.projectId ||
      thread.environmentId !== root.environmentId ||
      thread.id === root.id
    )
      return false;
    return (
      isProjectWorker(root.id, thread) ||
      isProjectTaskBranch(
        root.id,
        thread.lineage,
        thread.lineage.parentThreadId ? byId.get(thread.lineage.parentThreadId) : null,
      ) ||
      (thread.lineage.relationshipToParent === "subagent" &&
        thread.lineage.rootThreadId === root.id)
    );
  });
}
