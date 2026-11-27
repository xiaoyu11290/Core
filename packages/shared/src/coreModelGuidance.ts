import type { ServerProviderModel } from "@t3tools/contracts";

// Editorial starting points for real tasks. Only exact, advertised routes receive guidance.
// Sources: artificialanalysis.ai/articles/artificial-analysis-intelligence-index-v5/,
// developers.openai.com/api/docs/guides/model-selection, antigravity.google/docs/models,
// anthropic.com/claude-sonnet-5-5 and api-docs.deepseek.com/updates/.
const codex = new Map<string, string>([
  ["gpt-6.2-astra", "研究构思与归因"],
  ["gpt-6.2-sol", "实现功能并补测试"],
  ["gpt-6.1-terra", "图文解读与润色"],
  ["gpt-6.1-sol", "跨文件缺陷修复"],
  ["gpt-6-astra", "长文架构与论证"],
  ["gpt-6-sol", "代码重构与回归"],
  ["gpt-6-luna", "批量字段提取"],
  ["gpt-5.6-sol", "文档交叉核对"],
  ["gpt-5.6-terra", "整理表格与报告"],
  ["gpt-5.6-luna", "批量分类与校验"],
]);
const google = new Map<string, string>([
  ["gemini-4-neon", "大型仓库联调"],
  ["gemini-4-argon", "多步工具自动化"],
  ["gemini-4-hydrogen", "图文资料核验"],
  ["gemini-pro-orchestrator-neon", "长程开发与复核"],
  ["gemini-pro-orchestrator-g1-pro", "拆解多步工程任务"],
  ["gemini-3.8-flash", "界面原型迭代"],
  ["gpt-oss-120b-medium", "结构化数据校验"],
]);
const claude = new Map<string, string>([
  ["claude-opus-5-5", "复杂改动终审"],
  ["claude-sonnet-5-5", "日常缺陷修复"],
]);
const deepSeek = new Map<string, string>();
for (const route of ["deepseek-official", "deepseek-account"]) {
  deepSeek.set(JSON.stringify([route, "deepseek-flash"]), "批量文献摘录");
  deepSeek.set(JSON.stringify([route, "deepseek-v4-pro"]), "数学推导复核");
}
deepSeek.set(JSON.stringify(["deepseek-official", "deepseek-v4-flash"]), "批量文献摘录");

export function coreReasoningDescriptor(model: Pick<ServerProviderModel, "capabilities">) {
  return model.capabilities?.optionDescriptors?.find(
    (d) =>
      d.type === "select" &&
      (d.role === "reasoning" ||
        /^(?:reasoning[_-]?)?effort$|^(?:thought|thinking)[_-]?(?:level|budget)$/i.test(d.id)),
  );
}

export function coreReasoningSelection(
  model: Pick<ServerProviderModel, "capabilities">,
  ...preferences: ReadonlyArray<string | null | undefined>
) {
  const descriptor = coreReasoningDescriptor(model);
  if (descriptor?.type !== "select") return undefined;
  for (const value of preferences) {
    if (value && descriptor.options.some((option) => option.id === value)) {
      return { id: descriptor.id, value };
    }
  }
  return undefined;
}

export function coreWorkerReasoning(
  model: Pick<ServerProviderModel, "capabilities">,
  ...preferences: ReadonlyArray<string | null | undefined>
) {
  return coreReasoningSelection(
    model,
    ...preferences,
    "medium",
    "balanced",
    "standard",
    "normal",
    "low",
    "high",
  );
}

export function coreModelGuidance(
  driver: string,
  model: Pick<ServerProviderModel, "slug">,
  nativeHarness: boolean,
) {
  return driver === "codex"
    ? codex.get(model.slug)
    : driver === "antigravity"
      ? (google.get(model.slug) ?? claude.get(model.slug))
      : driver === "claudeAgent"
        ? claude.get(model.slug)
        : driver === "acpRegistry" && nativeHarness
          ? deepSeek.get(model.slug)
          : undefined;
}

export function coreModelVisible(
  model: Pick<ServerProviderModel, "slug" | "isCustom">,
  hidden?: readonly string[],
) {
  return model.isCustom || !hidden?.includes(model.slug);
}
