import type { CoreWorkProfile, ServerProviderModel } from "@t3tools/contracts";

// Keys are model IDs advertised by providers. Work-specific assignments supplement these strengths.
const codex = new Map<string, string>([
  ["gpt-6.2-astra", "复杂工程与科研推理，擅长架构取舍、算法排查和多约束论证"],
  ["gpt-6.2-sol", "日常全栈主力，适合实现功能并补测试，单文件 HTML 和交互 3D 也很强"],
  ["gpt-6.1-terra", "细读截图、操作桌面和文字润色，适合图文核对与视觉验收"],
  ["gpt-6.1-sol", "低成本完成跨文件功能与缺陷修复，也擅长 HTML 页面"],
  ["gpt-6-astra", "数据库迁移、跨模块工程和交互式数据看板"],
  ["gpt-6-sol", "业务功能与回归测试，适合连续迭代代码"],
  ["gpt-6-luna", "低延迟处理短任务，适合解释报错、识别图表字段与批量提取"],
  ["gpt-5.6-sol", "接入搜索工具时擅长联网查证、比对来源，也适合多步编码"],
  ["gpt-5.6-terra", "兼顾成本与推理，适合梳理业务规则和补充边界测试"],
  ["gpt-5.6-luna", "快速批量分类、格式转换与标题生成"],
]);
const google = new Map<string, string>([
  [
    "gemini-4-neon",
    "前端设计与仓库联调，也擅长中英文原稿润色：保留原意、语气、数据与限定语，改善措辞和衔接",
  ],
  ["gemini-4-carbon", "深入诊断难复现的缺陷，反复检验复杂科学假设"],
  ["gemini-4-argon", "常规软件工程和长流程知识工作，适合读系统设计并实现跨文件需求"],
  ["gemini-4-hydrogen", "快速解读图表、PDF 与演示材料，适合跨材料核验和视觉验收"],
  ["gemini-pro-orchestrator-neon", "由 Neon 规划并复核，适合界面设计与工程并重的多步任务"],
  ["gemini-pro-orchestrator", "由 Carbon 规划并复核，适合疑难诊断与多轮验证"],
  ["gemini-pro-orchestrator-argon", "由 Argon 规划并复核，适合常规多步工程"],
  ["gemini-pro-orchestrator-g1-pro", "拆解多步工程任务"],
  ["gemini-3.8-flash", "快速低成本试做交互原型，适合多轮调试小功能"],
  ["gpt-oss-120b-medium", "开放权重的文本推理模型，支持自部署和工具调用"],
]);
const claude = new Map<string, string>([
  ["claude-fable-5-2", "从零构建 React 和浏览器 3D 成品，擅长高难度仓库补丁"],
  ["claude-fable-5-1", "跨仓库模块持续开发，适合大改动审阅和性能优化"],
  ["claude-fable-5", "读懂陌生系统后完成成套修改，适合系统原型和代码审阅"],
  ["claude-opus-5-5", "参照设计稿还原页面和数据看板，适合需要精细视觉判断的前端"],
  ["claude-opus-5", "推演复杂业务与财务规则，适合实现退款、折扣和续费逻辑"],
  ["claude-opus-4-8", "持续调用工具修改、构建和测试，适合长流程工程"],
  ["claude-opus-4-7", "高分辨率读图与复杂软件工程，适合排查截图中的界面问题"],
  ["claude-opus-4-6", "配合搜索工具查证版本、追溯原始出处与综合多方资料"],
  ["claude-opus-4-5", "多语言仓库修复和含公式的表格自动化"],
  ["claude-sonnet-5-5", "日常 React 界面设计与修复，兼顾文档、幻灯片和表格排版"],
  ["claude-sonnet-5", "中等推理强度下兼顾成本，适合接口实现和终端回归"],
  ["claude-sonnet-4-6", "根据界面操作桌面软件，擅长表单流程与仓库修复"],
  ["claude-haiku-5-5", "低延迟分类、路由和字段提取，适合高频短任务"],
  ["claude-haiku-4-5", "轻量读代码、解释局部报错和生成简单测试"],
]);
const flashNote = "低成本读图和批量处理，也擅长制作交互网页、3D 场景和小游戏";
const proNote = "长文本推理、数学推导和算法复核，适合对照规格检查实现";
const deepSeek = new Map<string, string>([
  ["deepseek-v4.1-flash", flashNote],
  ["deepseek-v4-pro", proNote],
  ["deepseek-v3-2-volc", "长文本推理配合多步工具调用，适合资料核对与问答"],
]);
const harnessNotes = new Map<string, string>();
for (const route of ["deepseek-official", "deepseek-account"]) {
  harnessNotes.set(JSON.stringify([route, "deepseek-flash"]), flashNote);
  harnessNotes.set(JSON.stringify([route, "deepseek-v4-pro"]), proNote);
}
harnessNotes.set(JSON.stringify(["deepseek-official", "deepseek-v4-flash"]), flashNote);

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
  const descriptor = coreReasoningDescriptor(model);
  if (descriptor?.type !== "select") return undefined;
  return coreReasoningSelection(
    model,
    ...preferences,
    "medium",
    "balanced",
    "standard",
    "normal",
    descriptor.options.find((option) => option.isDefault)?.id,
    descriptor.currentValue,
    "low",
    "high",
  );
}

// Profession-specific examples and the evaluations behind them are listed in docs/user/welcome-page.md.
const workNotes: Record<string, Record<Exclude<CoreWorkProfile, "general">, string>> = {
  "gpt-6.2-sol": {
    engineering: "实现跨文件功能，编写并运行回归测试",
    research: "编写可复跑的数据处理脚本，核对输入和输出",
    product: "将交互需求做成可操作原型，验证关键用户路径",
  },
  "gpt-6.2-astra": {
    engineering: "比较架构方案，复核跨模块改动与迁移风险",
    research: "综合多份材料，核对论证、证据和替代解释",
    product: "整合调研、预算与约束，起草可供决策的方案",
  },
  "claude-sonnet-5-5": {
    engineering: "定位日常缺陷，修复后在终端复测",
    research: "整理分析脚本，复跑实验并记录差异",
    product: "从工单提炼复现步骤、验收条件和回归案例",
  },
  "claude-opus-5-5": {
    engineering: "审查跨模块行为，推演异常路径并复核修复证据",
    research: "复核复杂实验设计，找出混杂因素与证据缺口",
    product: "审读复杂需求，梳理互相冲突的约束和取舍",
  },
  "gemini-4-neon": {
    engineering: "跟踪大型代码库中的跨文件调用，定位集成问题",
    research: "润色已有摘要、论文段落和审稿回复，核对术语与结论强度",
    product: "交叉核对多版规格，整理上下游依赖",
  },
  "gemini-4-hydrogen": {
    engineering: "对照界面截图和图表，整理可复查的显示问题",
    research: "核对论文图表的图例、坐标轴和正文结论",
    product: "对照页面原型和界面截图，整理体验差异",
  },
  "deepseek-v4-pro": {
    engineering: "推导算法边界并准备数值测试样例",
    research: "复核数学推导和计算步骤，用具体样例检验结论",
    product: "核验定价、折扣与转化指标的计算口径",
  },
};
const deepSeekProRoutes = new Set(
  ["deepseek-official", "deepseek-account"].map((route) =>
    JSON.stringify([route, "deepseek-v4-pro"]),
  ),
);

export function coreModelGuidance(
  driver: string,
  model: Pick<ServerProviderModel, "slug">,
  nativeHarness: boolean,
  profile: CoreWorkProfile = "general",
) {
  let slug = model.slug;
  let general: string | undefined;
  switch (driver) {
    case "codex":
      general = codex.get(slug);
      break;
    case "antigravity":
      general = google.get(slug) ?? claude.get(slug);
      break;
    case "claudeAgent":
      general = claude.get(slug);
      break;
    case "acpRegistry":
      general = nativeHarness ? harnessNotes.get(slug) : deepSeek.get(slug);
      break;
    case "opencode": {
      const route = /^(?:opencode|opencode-go|deepseek-v4-pro)\/([^/]+)$/.exec(slug);
      if (!route) return undefined;
      slug = route[1]!.replace(/-free$/, "");
      general = codex.get(slug) ?? claude.get(slug) ?? google.get(slug) ?? deepSeek.get(slug);
      break;
    }
  }
  if (general === undefined || profile === "general") return general;
  const key = deepSeekProRoutes.has(slug) ? "deepseek-v4-pro" : slug;
  const assignment = workNotes[key]?.[profile];
  return assignment ? `${general}。${assignment}` : general;
}

export function coreModelVisible(
  model: Pick<ServerProviderModel, "slug" | "isCustom">,
  hidden?: readonly string[],
) {
  return model.isCustom || !hidden?.includes(model.slug);
}
