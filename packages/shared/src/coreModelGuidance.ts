import type { CoreWorkProfile, ServerProviderModel } from "@t3tools/contracts";

// Keys are model IDs advertised by providers. Work-specific assignments supplement these strengths.
type Guidance = readonly [agentText: string, english: string];

const codex = new Map<string, Guidance>([
  [
    "gpt-6.2-astra",
    [
      "架构取舍、算法诊断和独立复核。让它比较备选方案，用反例或边界测试说明结论何时失效",
      "Compare architectures, diagnose algorithms and independently review conclusions using counterexamples or boundary tests.",
    ],
  ],
  [
    "gpt-6.2-sol",
    [
      "全栈工程可实现功能并补测试，交互 3D 可一并交付几何、材质灯光与行为。验收时走完整用户路径",
      "Build a full-stack feature with regression tests or deliver 3D geometry, lighting and interaction together. Verify the full user flow.",
    ],
  ],
  [
    "gpt-6.1-terra",
    [
      "细读截图、操作桌面和文字润色，适合图文核对与视觉验收",
      "Screenshot inspection, desktop interaction and copyediting.",
    ],
  ],
  [
    "gpt-6.1-sol",
    [
      "低成本完成跨文件功能与缺陷修复，也擅长 HTML 页面",
      "Cost-effective cross-file features, bug fixes and HTML pages.",
    ],
  ],
  [
    "gpt-6-astra",
    [
      "适合数据库迁移、跨模块工程，以及复杂构图的浏览器 3D 场景",
      "Database migrations, cross-module engineering and complex browser 3D scenes.",
    ],
  ],
  [
    "gpt-6-sol",
    ["业务功能与回归测试，适合连续迭代代码", "Iterative feature development and regression tests."],
  ],
  [
    "gpt-6-luna",
    [
      "低延迟处理短任务，适合解释报错、识别图表字段与批量提取",
      "Quick error explanations, chart fields and batch extraction.",
    ],
  ],
  [
    "gpt-5.6-sol",
    [
      "接入搜索工具时擅长联网查证、比对来源，也适合多步编码",
      "Source verification with search tools and multi-step coding.",
    ],
  ],
  [
    "gpt-5.6-terra",
    [
      "兼顾成本与推理，适合梳理业务规则和补充边界测试",
      "Cost-conscious analysis of business rules and edge-case tests.",
    ],
  ],
  [
    "gpt-5.6-luna",
    [
      "快速批量分类、格式转换与标题生成",
      "Fast batch classification, format conversion and titles.",
    ],
  ],
]);
const google = new Map<string, Guidance>([
  [
    "gemini-4-neon",
    [
      "前端与 3D 场景可交给它打磨构图和材质。润色中英文原稿时，保留数字、作者语气和结论的限定条件",
      "Design a front end or a 3D scene around composition and materials. When editing a draft, preserve its figures, voice and qualifications.",
    ],
  ],
  [
    "gemini-4-carbon",
    [
      "定位偶发缺陷或实验异常，先给出能区分原因的最小复现，再复测触发条件",
      "Isolate an intermittent bug or experimental anomaly with a minimal reproduction, then retest the trigger.",
    ],
  ],
  [
    "gemini-4-argon",
    [
      "根据已有规格实现跨模块功能，沿调用链检查受影响的接口，联调时复测已有调用方",
      "Implement a feature across modules from an existing specification. Trace its callers and verify that existing integrations still work.",
    ],
  ],
  [
    "gemini-4-hydrogen",
    [
      "对照参考图核对截图、PDF 和图表。指出具体页码或区域，说明哪处间距、图例或单位有差异",
      "Compare screenshots, PDFs and charts with the reference. Report the page or region and the discrepancy in spacing, legend or units.",
    ],
  ],
  [
    "gemini-pro-orchestrator-neon",
    [
      "由 Neon 规划并复核，适合界面设计与工程并重的多步任务",
      "Neon plans and reviews multi-step design and engineering work.",
    ],
  ],
  [
    "gemini-pro-orchestrator",
    [
      "由 Carbon 规划并复核，适合疑难诊断与多轮验证",
      "Carbon plans and reviews complex diagnosis and verification.",
    ],
  ],
  [
    "gemini-pro-orchestrator-argon",
    [
      "由 Argon 规划并复核，适合常规多步工程",
      "Argon plans and reviews routine multi-step engineering.",
    ],
  ],
  ["gemini-pro-orchestrator-g1-pro", ["拆解多步工程任务", "Breaks engineering tasks into stages."]],
  [
    "gemini-3.8-flash",
    [
      "快速低成本试做交互原型，适合多轮调试小功能",
      "Low-cost interactive prototypes and iterative debugging.",
    ],
  ],
  [
    "gpt-oss-120b-medium",
    [
      "开放权重的文本推理模型，支持自部署和工具调用",
      "Open-weight text reasoning with self-hosting and tool use.",
    ],
  ],
]);
const claude = new Map<string, Guidance>([
  [
    "claude-fable-5-2",
    [
      "可负责浏览器 3D 场景与精细前端，从造型、镜头到交互打磨，也适合高难度仓库补丁",
      "Browser 3D, detailed front ends and demanding repository patches.",
    ],
  ],
  [
    "claude-fable-5-1",
    [
      "跨仓库模块持续开发，适合大改动审阅和性能优化",
      "Cross-repository development, reviews of large changes and performance tuning.",
    ],
  ],
  [
    "claude-fable-5",
    [
      "读懂陌生系统后完成成套修改，适合系统原型和代码审阅",
      "Prototyping, coordinated changes and code review in unfamiliar systems.",
    ],
  ],
  [
    "claude-opus-5-5",
    [
      "按设计稿还原数据看板，核对标题层级、数值单位和列对齐，在宽屏与窄屏各检查一遍",
      "Recreate a dashboard from a design. Check hierarchy, data units and alignment at both narrow and wide widths.",
    ],
  ],
  [
    "claude-opus-5",
    [
      "推演复杂业务与财务规则，适合实现退款、折扣和续费逻辑",
      "Complex business rules for refunds, discounts and renewals.",
    ],
  ],
  [
    "claude-opus-4-8",
    [
      "持续调用工具修改、构建和测试，适合长流程工程",
      "Extended tool-driven editing, builds and tests.",
    ],
  ],
  [
    "claude-opus-4-7",
    [
      "高分辨率读图与复杂软件工程，适合排查截图中的界面问题",
      "High-resolution image inspection and engineering diagnosis of UI defects.",
    ],
  ],
  [
    "claude-opus-4-6",
    [
      "配合搜索工具查证版本、追溯原始出处与综合多方资料",
      "Verify versions, trace primary sources and combine research findings.",
    ],
  ],
  [
    "claude-opus-4-5",
    [
      "多语言仓库修复和含公式的表格自动化",
      "Multilingual repository fixes and spreadsheet automation with formulas.",
    ],
  ],
  [
    "claude-sonnet-5-5",
    [
      "实现 React 操作流程或交互仿真，交付前走通键盘操作、空状态和失败后的重试；也可承接文档与幻灯片排版",
      "Build React workflows and interactive simulations. Exercise keyboard input, empty states and failure recovery. Also handles document and slide layout.",
    ],
  ],
  [
    "claude-sonnet-5",
    [
      "中等推理强度下兼顾成本，适合接口实现和终端回归",
      "Cost-conscious API implementation and terminal regression tests.",
    ],
  ],
  [
    "claude-sonnet-4-6",
    [
      "根据界面操作桌面软件，擅长表单流程与仓库修复",
      "Desktop interaction, form workflows and repository repairs.",
    ],
  ],
  [
    "claude-haiku-5-5",
    [
      "低延迟分类、路由和字段提取，适合高频短任务",
      "Low-latency classification, routing and field extraction.",
    ],
  ],
  [
    "claude-haiku-4-5",
    [
      "轻量读代码、解释局部报错和生成简单测试",
      "Quick code reading, local error explanations and simple tests.",
    ],
  ],
]);
const flashNote: Guidance = [
  "按样例批量提取字段、整理素材清单。当前接入支持图像时，可逐张核对图片与清单是否一致",
  "Extract fields in batches or inventory assets from a supplied list. When the connection accepts images, check each supplied image against the list.",
];
const proNote: Guidance = [
  "数学推导与算法复核，适合核对假设、指标口径和数值边界，用算例检查实现",
  "Check mathematical assumptions, metric definitions and numerical boundaries against the implementation using worked examples.",
];
const deepSeek = new Map<string, Guidance>([
  ["deepseek-v4.1-flash", flashNote],
  ["deepseek-flash", flashNote],
  ["deepseek-v4-pro", proNote],
  [
    "deepseek-v3-2-volc",
    [
      "长文本推理配合多步工具调用，适合资料核对与问答",
      "Long-context research and question answering with multi-step tool use.",
    ],
  ],
]);
const mimoPro: Guidance = [
  "多步工程任务：梳理模块依赖、实现接口，在可运行的环境中联调并回报失败用例",
  "Trace module dependencies, implement the interface and run integration tests, including failing cases.",
];
const mimoFlash: Guidance = [
  "快速迭代小型网页或脚本，适合有样例输入和明确验收条件的局部修改",
  "Iterate on a small page or script against sample inputs and explicit acceptance criteria.",
];
const kimiK3: Guidance = [
  "跨文件追踪需求和调用链，适合接手长任务并以可复跑的测试交付改动",
  "Trace requirements and calls across files, then deliver a long-running change with reproducible tests.",
];
const doubaoNote: Guidance = [
  "从中文需求实现业务流程，用示例输入走通接口、页面与异常分支",
  "Implement a business workflow from a Chinese brief. Exercise the API, UI and error paths using sample inputs.",
];
const grokNote: Guidance = [
  "适合核查有分歧的技术说法。接入搜索时追溯原始出处，列清支持证据与仍待验证之处",
  "Investigate conflicting technical claims. When search is available, trace the primary sources and identify which claims still need evidence.",
];
const qwenCoder: Guidance = [
  "在已有仓库里定位失败用例，修改相关代码并复跑测试，交付可复现的修复步骤",
  "Trace a failing test in an existing repository. Patch the relevant code and rerun the test to document a reproducible fix.",
];
const grok = new Map<string, Guidance>([
  ["grok-4.5", grokNote],
  ["grok-4.6", grokNote],
  ["grok-4.7", grokNote],
]);
const relayModels = new Map<string, Guidance>([
  [
    "glm-5.3",
    [
      "接手已有代码，沿调用链定位缺陷，以复现步骤、补丁和回归结果交付",
      "Trace bugs in an existing codebase and deliver reproduction steps, a patch and regression results.",
    ],
  ],
  [
    "glm-5.4",
    [
      "实现涉及多个模块的功能或可操作的交互场景，适合统筹接口并验证端到端行为",
      "Build a cross-module feature or interactive scene, integrate the interfaces and verify the end-to-end behavior.",
    ],
  ],
  [
    "glm-5.3-flash",
    [
      "处理范围明确的编码与验证任务；接入支持图像时，可对照截图核验局部改动",
      "Handle scoped coding and verification tasks. Compare screenshots when the connection accepts images.",
    ],
  ],
  ["mimo-v2-pro", mimoPro],
  ["mimo-v2.6-pro", mimoPro],
  ["mimo-v2-flash", mimoFlash],
  ["mimo-v2.6-flash", mimoFlash],
  ["kimi-k3", kimiK3],
  ["doubao-seed-evolving", doubaoNote],
  ["qwen3-coder-next", qwenCoder],
]);
const harnessIds = new Map<string, string>();
for (const route of ["deepseek-official", "deepseek-account"]) {
  harnessIds.set(JSON.stringify([route, "deepseek-flash"]), "deepseek-v4.1-flash");
  harnessIds.set(JSON.stringify([route, "deepseek-v4-pro"]), "deepseek-v4-pro");
}
harnessIds.set(JSON.stringify(["deepseek-official", "deepseek-v4-flash"]), "deepseek-v4.1-flash");

const hyChatIds = new Set([
  "hunyuan",
  "hy",
  "hy3",
  "hy4",
  "hy4std",
  "hy4-preview",
  "hy4flash",
  "hy4-flash",
]);
const boundedIds = new Set([
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "deepseek-v4.1-flash",
  "deepseek-flash",
  "gpt-6-luna",
  "gpt-5.6-luna",
  "claude-haiku-5-5",
  "claude-haiku-4-5",
]);
const deliveryIds = new Set([
  ...codex.keys(),
  ...claude.keys(),
  ...grok.keys(),
  ...relayModels.keys(),
  "gemini-4-neon",
  "gemini-4-carbon",
  "gemini-4-argon",
  "deepseek-v4-pro",
]);

function routingId(slug: string) {
  return harnessIds.get(slug) ?? relayModelId(slug);
}

function relayModelId(slug: string) {
  return slug
    .toLowerCase()
    .replace(
      /^zai\/(?=glm-)|^xiaomi\/(?=mimo-)|^moonshotai\/(?=kimi-)|^x-ai\/(?=grok-)|^qwen\/(?=qwen3-coder-)/,
      "",
    )
    .replace(
      /^(?:opencode(?:-go)?|deepseek(?:-v4-pro)?|codebuddy|tencent|openai|anthropic|google)\//,
      "",
    )
    .replace(/-free$/, "")
    .replace(/^(claude-(?:sonnet|fable|opus|haiku)-\d+)\.(\d+)$/, "$1-$2");
}

export function coreModelAssignment(slug: string) {
  const id = routingId(slug);
  if (hyChatIds.has(id) || boundedIds.has(id)) return "bounded";
  if (deliveryIds.has(id)) return "delivery";
  return undefined;
}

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
    "high",
    "medium",
    "balanced",
    "standard",
    "normal",
    descriptor.options.find((option) => option.isDefault)?.id,
    descriptor.currentValue,
    "low",
  );
}

// Profession-specific examples and the evaluations behind them are listed in docs/user/welcome-page.md.
const workNotes: Record<string, Record<Exclude<CoreWorkProfile, "general">, Guidance>> = {
  "gpt-6.2-sol": {
    engineering: [
      "实现跨文件功能，编写并运行回归测试",
      "Implement cross-file features and run regression tests.",
    ],
    research: [
      "编写可复跑的数据处理脚本，核对输入和输出",
      "Write reproducible data scripts and check inputs and outputs.",
    ],
    product: [
      "将交互需求做成可操作原型，验证关键用户路径",
      "Build interactive prototypes and verify key user flows.",
    ],
  },
  "gpt-6.2-astra": {
    engineering: [
      "比较架构方案，复核跨模块改动与迁移风险",
      "Compare architectures and review integration and migration risks.",
    ],
    research: [
      "综合多份材料，核对论证、证据和替代解释",
      "Compare sources, evidence, arguments and alternative explanations.",
    ],
    product: [
      "整合调研、预算与约束，起草可供决策的方案",
      "Draft options from research, budgets and constraints.",
    ],
  },
  "claude-sonnet-5-5": {
    engineering: [
      "定位日常缺陷，修复后在终端复测",
      "Fix common defects and retest in the terminal.",
    ],
    research: [
      "整理分析脚本，复跑实验并记录差异",
      "Organize analysis scripts, rerun experiments and record differences.",
    ],
    product: [
      "从工单提炼复现步骤、验收条件和回归案例",
      "Turn tickets into reproduction steps, acceptance criteria and regression cases.",
    ],
  },
  "claude-opus-5-5": {
    engineering: [
      "审查跨模块行为，推演异常路径并复核修复证据",
      "Review cross-module behavior, failure paths and fix evidence.",
    ],
    research: [
      "复核复杂实验设计，找出混杂因素与证据缺口",
      "Review experimental designs for confounders and gaps in evidence.",
    ],
    product: [
      "审读复杂需求，梳理互相冲突的约束和取舍",
      "Identify conflicting requirements and trade-offs.",
    ],
  },
  "gemini-4-neon": {
    engineering: [
      "跟踪大型代码库中的跨文件调用，定位集成问题",
      "Trace cross-file calls and diagnose integration issues.",
    ],
    research: [
      "润色已有摘要、论文段落和审稿回复，核对术语与结论强度",
      "Edit abstracts, manuscripts and reviewer responses while checking terms and claims.",
    ],
    product: [
      "交叉核对多版规格，整理上下游依赖",
      "Compare specification versions and map dependencies.",
    ],
  },
  "gemini-4-hydrogen": {
    engineering: [
      "对照界面截图和图表，整理可复查的显示问题",
      "Document reproducible display issues from screenshots and charts.",
    ],
    research: [
      "核对论文图表的图例、坐标轴和正文结论",
      "Check figure legends and axes against the paper’s conclusions.",
    ],
    product: [
      "对照页面原型和界面截图，整理体验差异",
      "Compare prototypes and screenshots for usability differences.",
    ],
  },
  "deepseek-v4-pro": {
    engineering: [
      "推导算法边界并准备数值测试样例",
      "Derive algorithmic bounds and prepare numerical test cases.",
    ],
    research: [
      "复核数学推导和计算步骤，用具体样例检验结论",
      "Verify mathematical derivations and test conclusions with examples.",
    ],
    product: [
      "核验定价、折扣与转化指标的计算口径",
      "Verify calculations for pricing, discounts and conversion metrics.",
    ],
  },
};
export function coreModelGuidance(
  driver: string,
  model: Pick<ServerProviderModel, "slug">,
  nativeHarness: boolean,
  profile: CoreWorkProfile = "general",
  translate?: (source: string) => string,
) {
  let slug = model.slug;
  const render = ([agentText, english]: Guidance) => (translate ? translate(english) : agentText);
  let general: Guidance | undefined;
  if (hyChatIds.has(routingId(slug)))
    return render([
      "适合整理素材清单、核对格式和小改动。制作三维成品时可承担资料准备。",
      "Prepare asset lists, verify formatting and handle small edits for 3D production.",
    ]);
  switch (driver) {
    case "codex":
      general = codex.get(slug);
      break;
    case "antigravity":
      general = google.get(slug) ?? claude.get(slug);
      break;
    case "grok":
      general = grok.get(slug);
      break;
    case "claudeAgent":
      general =
        slug === "doubao-seed-evolving" ? doubaoNote : (claude.get(slug) ?? deepSeek.get(slug));
      break;
    case "kiro":
      slug = relayModelId(slug);
      general = slug === "kimi-k3" ? kimiK3 : (claude.get(slug) ?? codex.get(slug));
      break;
    case "acpRegistry":
    case "opencode":
      slug = nativeHarness ? routingId(slug) : relayModelId(slug);
      general =
        codex.get(slug) ??
        claude.get(slug) ??
        google.get(slug) ??
        grok.get(slug) ??
        deepSeek.get(slug) ??
        relayModels.get(slug);
      break;
  }
  if (general === undefined) return undefined;
  if (profile === "general") return render(general);
  const assignment = workNotes[slug]?.[profile];
  if (!assignment) return render(general);
  const strength = render(general);
  return strength === general[0]
    ? `${strength}。${render(assignment)}`
    : `${strength} ${render(assignment)}`;
}

export function coreModelVisible(
  model: Pick<ServerProviderModel, "slug" | "isCustom">,
  hidden?: readonly string[],
) {
  return model.isCustom || !hidden?.includes(model.slug);
}
