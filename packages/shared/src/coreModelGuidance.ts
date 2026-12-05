import type { CoreWorkProfile, ServerProviderModel } from "@t3tools/contracts";

// Keys are model IDs advertised by providers. Work-specific assignments supplement these strengths.
type Guidance = readonly [agentText: string, english: string];

const codex = new Map<string, Guidance>([
  [
    "gpt-6.2-astra",
    [
      "路线还没定时用它做独立判断。比较两种架构或实验方案，指出各自依赖什么假设，以及哪项验证最能帮你做决定",
      "Compare architectures or experiment designs. State each assumption and propose a test that could decide between them.",
    ],
  ],
  [
    "gpt-6.2-sol",
    [
      "全栈开发。方案定了，交给它从页面、接口到数据库实现功能并补测试。做交互 3D 时，把模型、灯光和操作连起来，走一遍用户流程",
      "Build and test features from UI to database. Interactive 3D work covers geometry, lighting and controls in one user flow.",
    ],
  ],
  [
    "gpt-6.1-terra",
    [
      "需要亲手点一遍时，让它按用户步骤操作桌面，记下点到哪一步、屏幕显示了什么。也适合对照截图校对图文",
      "Walk through a desktop task as a user. Record the step and screen where behavior changes, or proofread text against a screenshot.",
    ],
  ],
  [
    "gpt-6.1-sol",
    [
      "适合改已有功能，例如给列表加筛选、给 HTML 页面补导出。沿现有代码改到调用处，复测原来的用法",
      "Extend an existing feature, such as filtering a list or exporting an HTML page. Update its callers and retest the original flow.",
    ],
  ],
  [
    "gpt-6-astra",
    [
      "适合牵涉存量数据的大改动。先用旧数据走一遍迁移和回滚，再改依赖它的模块。复杂浏览器 3D 可交给它设计场景结构",
      "Plan changes that affect stored data. Rehearse migration and rollback before updating dependent modules. For complex browser 3D, design the scene structure.",
    ],
  ],
  [
    "gpt-6-sol",
    [
      "适合接着上一版迭代业务功能。按反馈修改一条流程，把这次改动和原有行为一起写进回归用例",
      "Iterate on a working feature from user feedback. Cover both the change and the behavior users already rely on.",
    ],
  ],
  [
    "gpt-6-luna",
    [
      "适合随手问的小问题。给它一段报错、一行数据或一张表头，让它解释含义、定位先看哪一处，或按样例抽取字段",
      "Triage a short error, explain a row or column heading, or extract fields from a worked example.",
    ],
  ],
  [
    "gpt-5.6-sol",
    [
      "接入搜索时可核对库版本和接口变更。找出官方示例、标明适用版本，再把现有调用改到能跑",
      "With search, verify a library or API change against the official example. Identify the applicable version and update the caller.",
    ],
  ],
  [
    "gpt-5.6-terra",
    [
      "适合把业务规则讲清楚。把组合条件整理成决策表，列出容易漏掉的边界，再据此补测试",
      "Turn business rules into a decision table. Identify missing boundary cases and turn them into tests.",
    ],
  ],
  [
    "gpt-5.6-luna",
    [
      "适合量大、格式固定的整理工作。按给定样例生成短标题、归类条目或转换格式，把判断不出的记录单列",
      "Generate short titles, classify items or convert records to a fixed format. Flag ambiguous entries separately.",
    ],
  ],
]);
const google = new Map<string, Guidance>([
  [
    "gemini-4-neon",
    [
      "做前端展示页、汇报封面或 3D 场景时，用它定构图、色彩和材质。已有论文或讲稿要润色时，让它保留数字、作者语气和结论的分寸",
      "Design pages, covers or 3D scenes. When polishing a paper or talk, preserve its figures, voice and qualifications.",
    ],
  ],
  [
    "gemini-4-carbon",
    [
      "适合查“为什么只在这里出错”。把日志、配置或异常实验放在一起，设计一次能区分两种原因的对照，再复测",
      "Investigate a bug or experiment that fails only in one setting. Use logs and configuration to design a comparison that distinguishes two causes.",
    ],
  ],
  [
    "gemini-4-argon",
    [
      "规格已定、改动牵涉多个模块时用它。沿调用链列出受影响的接口，让改动后的新旧调用方都跑通",
      "Implement a settled specification across modules. Trace affected interfaces and verify both existing and new callers.",
    ],
  ],
  [
    "gemini-4-hydrogen",
    [
      "有参考稿、截图或 PDF 时，让它做交付前的视觉验收。逐页标出截断、错位、图例或单位不一致的位置，方便作者直接改",
      "Check screenshots or PDFs against a reference. Pinpoint clipped text, misalignment, and inconsistent legends or units by page.",
    ],
  ],
  [
    "gemini-pro-orchestrator-neon",
    [
      "展示项目同时涉及视觉和开发时，先定构图和交互方向，交给开发后再对照原稿验收",
      "For a project combining design and development, have Neon set the visual direction and review the implementation against the original composition and interactions.",
    ],
  ],
  [
    "gemini-pro-orchestrator",
    [
      "故障要分几轮查时，先安排复现、验证假设和回归，按每轮证据决定下一步查什么",
      "For a multi-stage investigation, have Carbon sequence reproduction, hypothesis tests and regression checks using the evidence from each round.",
    ],
  ],
  [
    "gemini-pro-orchestrator-argon",
    [
      "适合拆分跨模块需求。先定接口和依赖顺序，再把各部分接起来验证同一条用户流程",
      "Have Argon split a cross-module feature by interface and dependency, then test one user journey through the integrated parts.",
    ],
  ],
  [
    "gemini-pro-orchestrator-g1-pro",
    [
      "把多步工程需求拆成能分别交付的任务，标明前后依赖和最后需要一起验证的环节",
      "Split an engineering request into deliverables, record dependencies and identify what needs a joint integration test.",
    ],
  ],
  [
    "gemini-3.8-flash",
    [
      "适合快速试交互。先做一个能点的筛选器、动画或表单，让人试过再决定哪些细节值得继续做",
      "Prototype a clickable filter, animation or form so users can try the interaction before investing in polish.",
    ],
  ],
  [
    "gpt-oss-120b-medium",
    [
      "可自部署的文本模型。已有本地服务时，可让它按内部术语做资料问答，或用给定样例验证工具调用",
      "Use a self-hosted instance for questions about internal material in its own terminology, or check tool calls against examples.",
    ],
  ],
]);
const claude = new Map<string, Guidance>([
  [
    "claude-fable-5-2",
    [
      "适合把有明确美术意图的作品做出来。浏览器 3D 可从造型、镜头到交互一起打磨，精细前端可直接交付可操作的页面",
      "Turn an art direction into a working front end or browser 3D scene. Refine shapes, camera and interaction together.",
    ],
  ],
  [
    "claude-fable-5-1",
    [
      "适合审跨仓库的大改动，追到调用方核对兼容性。做性能优化时用同一负载比改前改后",
      "Review a change across repositories and check compatibility at its callers. Compare performance under the same workload.",
    ],
  ],
  [
    "claude-fable-5",
    [
      "接手陌生系统时，先理清入口、数据流和模块边界，再做一个跑得通的原型验证改法",
      "Map the entry points, data flow and module boundaries of an unfamiliar system, then validate a change with a working prototype.",
    ],
  ],
  [
    "claude-opus-5-5",
    [
      "适合把复杂材料讲清楚。给它研究问题、结果表和笔记，可起草技术报告。做数据看板时，让它理清指标含义、比较分组和阅读顺序",
      "Draft a technical report from results and notes. Organize dashboard metrics, groups and reading order.",
    ],
  ],
  [
    "claude-opus-5",
    [
      "适合退款、折扣、续费等相互影响的规则。按一笔订单的时间线推演金额与状态，再整理例外情形",
      "Trace interacting refund, discount and renewal rules through one order. Track amounts, state changes and exceptions.",
    ],
  ],
  [
    "claude-opus-4-8",
    [
      "适合连续修改、构建和验证的工程任务。让它接手一段迁移或重构，交付可重复执行的构建与测试步骤",
      "Own a migration or refactor through editing, building and testing. Deliver reproducible build and verification steps.",
    ],
  ],
  [
    "claude-opus-4-7",
    [
      "适合把截图里的问题追到代码。根据错位、裁切或缩放异常找到对应组件，修好后按同一尺寸复测",
      "Trace clipping, misalignment or scaling defects from a screenshot to the component. Retest at the same dimensions.",
    ],
  ],
  [
    "claude-opus-4-6",
    [
      "接入搜索时可做技术调研。追溯文档和原始出处，把不同版本、适用范围和有争议的说法分开说明",
      "With search, trace technical claims to original documentation. Distinguish versions, scope and disputed findings.",
    ],
  ],
  [
    "claude-opus-4-5",
    [
      "适合含公式的工作簿和多语言仓库。改表时核对公式引用、汇总行与边界值，改代码时检查各语言版本",
      "Maintain formula-heavy workbooks and multilingual repositories. Check references, totals and edge values in sheets, or verify each language variant in code.",
    ],
  ],
  [
    "claude-sonnet-5-5",
    [
      "适合做需要来回操作的界面、小游戏和仿真，把选择、撤销、失败重试都做通。已有内容要排成 Word 或 PPT 时，可按模板逐页落版",
      "Build UIs, games and simulations with undo and retry. Lay out existing content in a Word or slide template.",
    ],
  ],
  [
    "claude-sonnet-5",
    [
      "接口范围清楚时，让它完成请求校验、正常返回和错误返回，再用终端命令复测",
      "Implement a scoped API with request validation and success and error responses. Verify it from the terminal.",
    ],
  ],
  [
    "claude-sonnet-4-6",
    [
      "适合通过桌面操作验证表单。走一遍填写、提交和重开，把失败步骤整理成可复现的缺陷",
      "Test a desktop form through entry, submission and reopening. Record a failing sequence as a reproducible bug.",
    ],
  ],
  [
    "claude-haiku-5-5",
    [
      "适合高频分拣，把工单按主题归类、提取负责人和截止时间，信息缺失的条目留给人工判断",
      "Triage incoming tickets by topic, extract owners and deadlines, and flag missing information for review.",
    ],
  ],
  [
    "claude-haiku-4-5",
    [
      "适合读一小段代码或日志，解释报错并补一个能触发该分支的测试",
      "Explain a short code fragment or error log and write a test that reaches the relevant branch.",
    ],
  ],
]);
const flashNote: Guidance = [
  "适合整理成批的记录、报表和素材清单。先给一行样例，按同一口径提取字段并标出缺失值。接入支持图片时可逐项对图",
  "Extract fields from records, reports or asset lists using a sample row. Flag missing values and check images when the connection supports them.",
];
const proNote: Guidance = [
  "适合复核数学推导、公式和实验指标。给它定义与原始数字，让它手算一个小样例，找出分母、单位或平均方式是否改变了结论",
  "Check formulas and metrics on a small worked example. Test how denominators, units and averaging affect the conclusion.",
];
const deepSeek = new Map<string, Guidance>([
  ["deepseek-v4.1-flash", flashNote],
  ["deepseek-flash", flashNote],
  ["deepseek-v4-pro", proNote],
  [
    "deepseek-v3-2-volc",
    [
      "适合从长材料中回答具体问题。按主题归并证据，给出原文位置，再列出材料尚未回答的问题",
      "Answer a specific question from long documents. Group evidence by topic, cite its location and identify what the material leaves open.",
    ],
  ],
]);
const mimoPro: Guidance = [
  "适合把几个已写好的部分接成一条流程。例如接通数据读取、处理和导出，用同一份样例找到哪一步丢了字段",
  "Integrate existing stages such as data import, processing and export. Follow one sample through them to find lost fields.",
];
const mimoFlash: Guidance = [
  "适合有输入输出样例的小脚本或页面改动，例如改文件名、转换表格或加一个按钮，改完用样例核对",
  "Make a small script or page change, such as renaming files, converting a table or adding a button. Check it against sample input and output.",
];
const kimiK3: Guidance = [
  "论文、访谈或会议记录攒了一摞时，让它按问题归并材料，保留出处和分歧，写成综述初稿。接手旧项目时，也可让它沿需求追到相关文件，写交接说明",
  "Turn papers, interviews or meeting notes into a first synthesis with sources and disagreements. For a project handover, trace requirements back to the relevant files.",
];
const doubaoNote: Guidance = [
  "适合把中文需求写成具体流程。把用户怎么操作、页面怎么提示、出错怎么恢复说清楚，再用一组样例接通页面和接口",
  "Turn a Chinese brief into a user flow with prompts and recovery steps. Connect the UI and API and exercise them with sample data.",
];
const grokNote: Guidance = [
  "适合核查版本变化或有分歧的技术说法。能联网时追到原始公告或论文，标出日期、出处和仍缺证据的部分",
  "Check version changes or disputed technical claims. When search is available, trace original announcements or papers and record dates and gaps in evidence.",
];
const qwenCoder: Guidance = [
  "已有失败用例时，沿调用链找到引入回归的位置，提交补丁并用同一用例复测",
  "Give it a failing test in an existing repository. Trace the call chain, make a focused patch and rerun that test.",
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
      "适合接手已有代码里的具体缺陷。先找出最短复现步骤，再定位出错模块，交付补丁和回归用例",
      "Fix a specific defect in existing code. Find the shortest reproduction, identify the faulty module and deliver a patch with a regression test.",
    ],
  ],
  [
    "glm-5.4",
    [
      "适合把有明确功能清单的想法做成可操作原型。接好数据、界面和状态变化，交付一条从输入到结果能走通的演示",
      "Build a working prototype from a feature list. Connect data, interface and state changes into a demo that goes from input to result.",
    ],
  ],
  [
    "glm-5.3-flash",
    [
      "适合已定位的小改动，如补字段校验、补一个边界用例。接入支持图片时，可对照改前改后截图检查局部变化",
      "Make focused changes such as field validation or an edge-case test. Compare screenshots for visual changes when the connection supports images.",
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
      "例如新增导出功能时，同时验证按钮、接口和导出文件",
      "For an export feature, verify the button, API and exported file together.",
    ],
    research: [
      "负责实验数据处理，把原始记录整理成结果表和图，交付可复跑的脚本并注明筛选口径",
      "Turn raw data into tables and figures with a reproducible script and explicit filters.",
    ],
    product: [
      "把需求做成可点击的原型，让试用者从入口走到结果并记录卡住的步骤",
      "Build a clickable prototype and record where users get stuck from entry to result.",
    ],
  },
  "gpt-6.2-astra": {
    engineering: [
      "改架构前比较迁移成本、旧数据兼容性和回滚条件",
      "Compare migration cost, compatibility with old data and rollback conditions before changing the architecture.",
    ],
    research: [
      "审实验方案时找出混杂因素，提出最能区分两种解释的对照实验",
      "Identify confounders and propose the control that best separates two explanations.",
    ],
    product: [
      "把调研、预算和人手放在一起写决策备忘，点明本轮应优先解决的问题",
      "Write a decision memo from research, budget and staffing, identifying the first problem to address.",
    ],
  },
  "claude-sonnet-5-5": {
    engineering: [
      "做表单时逐项验证键盘操作、空状态和网络失败后的重试",
      "Test keyboard navigation, empty states and retry after a network failure in a form.",
    ],
    research: [
      "把已有结果做成组会 PPT，一页讲一个发现，图旁保留样本量和数据出处",
      "Turn existing results into lab-meeting slides, one finding per slide, with sample sizes and sources by the figures.",
    ],
    product: [
      "把用户反馈改写成工单，交代操作步骤、期望结果和复测方法",
      "Turn user feedback into tickets with steps, expected results and a retest procedure.",
    ],
  },
  "claude-opus-5-5": {
    engineering: [
      "审跨模块改动时，沿着一笔失败请求检查重试、重复写入和恢复",
      "Review a failed request across modules for retries, duplicate writes and recovery.",
    ],
    research: [
      "复核论文初稿时逐条对照论点与证据，指出哪些需要补实验、哪些只需收紧表述",
      "Compare manuscript claims to evidence. Distinguish missing experiments from claims that need narrower wording.",
    ],
    product: [
      "把多人需求整理成评审稿，保留争议点、备选方案和待决定事项",
      "Turn stakeholder requirements into a review brief with disagreements, alternatives and open decisions.",
    ],
  },
  "gemini-4-neon": {
    engineering: [
      "用同一份组件和示例数据打磨展示页的首屏、层级和动效",
      "Refine the first screen, hierarchy and motion of a showcase page using the same components and sample data.",
    ],
    research: [
      "润色摘要、结果段或审稿回复，统一中英文术语并保留原来的证据强度",
      "Edit abstracts, results or reviewer responses while preserving terminology and the strength of evidence.",
    ],
    product: [
      "把产品素材写成一条演示主线，配好首屏画面和演讲稿的过渡",
      "Build a demo narrative from product material, with an opening visual and transitions for the talk.",
    ],
  },
  "gemini-4-hydrogen": {
    engineering: [
      "对比宽窄屏截图，标明文字被截断的位置和复现宽度",
      "Compare wide and narrow screenshots and record where text clips and at what width.",
    ],
    research: [
      "逐图核对坐标轴、图例和单位，指出与表格或正文不一致的具体位置",
      "Check axes, legends and units against tables and text, pinpointing discrepancies.",
    ],
    product: [
      "按设计稿逐屏验收，把影响阅读或操作的问题标到对应区域",
      "Review each screen against the design and mark the regions that impair reading or interaction.",
    ],
  },
  "deepseek-v4-pro": {
    engineering: [
      "给算法准备零值、极端值和手算基准，用来验证实现",
      "Check the implementation against zeros, extreme values and a hand-calculated reference.",
    ],
    research: [
      "复核消融表是否使用同一数据划分和指标定义，再计算提升幅度",
      "Verify splits and metric definitions in an ablation table before computing gains.",
    ],
    product: [
      "用一组订单复算折扣、净收入和转化率，让报表上的每个分母都能解释",
      "Recompute discounts, net revenue and conversion on sample orders so every denominator is accounted for.",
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
      "适合整理素材清单、校对文件命名和规格。做演示或三维作品前，让它按用途列出已有素材、尺寸和还缺的文件",
      "Prepare asset lists and check names and specifications. Before a presentation or 3D project, list available assets, sizes and missing files by use.",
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
