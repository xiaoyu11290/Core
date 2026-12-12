import type { ServerProviderModel } from "@t3tools/contracts";

type Guidance = readonly [chinese: string, english: string];
type Specialty =
  | "investigate"
  | "build"
  | "visual"
  | "verify"
  | "reason"
  | "quick"
  | "write"
  | "assets";
type Preset = {
  specialty: Specialty;
  effort: "low" | "medium" | "high";
  note: Guidance;
};
const models = new Map<string, Preset>();
function register(
  ids: readonly string[],
  specialty: Specialty,
  effort: Preset["effort"],
  note: Guidance,
) {
  const preset = { specialty, effort, note };
  for (const id of ids) models.set(id, preset);
}

// These are task suggestions, not availability, tool grants or a leaderboard. See docs/user/welcome-page.md.
register(["gpt-6.3-astra"], "investigate", "high", [
  "复杂任务，按设计稿实现前端与 3D 交互，诊断跨服务故障，复核数学推导和科研消融实验",
  "Build complex frontend and 3D interactions from mockups. Diagnose cross-service failures and review math and research ablations.",
]);
register(["gpt-6.2-astra"], "investigate", "high", [
  "算法分析，复算实验指标，检查数学证明和消融对照",
  "Check algorithm metrics, mathematical proofs and ablation controls.",
]);
register(["gpt-6.2-sol"], "build", "medium", [
  "日常开发，迭代前端功能，编写后端接口、训练脚本和单元测试",
  "Implement everyday frontend features, backend APIs, training scripts and unit tests.",
]);
register(["gpt-6.1-terra"], "verify", "medium", [
  "视觉验收，对照截图检查界面，核对图表与表格数值",
  "Verify layouts against screenshots and reconcile charts with spreadsheet values.",
]);
register(["gpt-6.1-sol"], "build", "medium", [
  "已有项目维护，联调接口，修复回归问题",
  "Maintain existing apps, integrate APIs and fix regressions.",
]);
register(["gpt-6-astra"], "investigate", "high", [
  "系统架构与数据迁移，评估兼容性和回滚方案",
  "Review system architecture, data migrations, compatibility and rollback plans.",
]);
register(["gpt-6-sol"], "build", "medium", [
  "业务功能迭代，按用户反馈调整流程和异常处理",
  "Refine business workflows and error handling from user feedback.",
]);
register(["gpt-6-luna"], "quick", "low", [
  "轻量处理，解释单条报错，批量提取字段、分类和转换格式",
  "Explain short errors, extract fields, classify records and convert formats.",
]);
register(["gpt-5.6-sol"], "build", "medium", [
  "依赖升级，适配新版接口，排查版本冲突",
  "Upgrade dependencies, adapt API calls and resolve version conflicts.",
]);
register(["gpt-5.6-terra"], "verify", "medium", [
  "测试设计，把业务规则整理成决策表和边界用例",
  "Turn business rules into decision tables and boundary tests.",
]);
register(["gpt-5.6-luna"], "quick", "low", [
  "数据整理，统一表头、清理空值和重复记录",
  "Normalize column names and flag missing or duplicate records.",
]);
register(["gpt-5.5"], "investigate", "high", [
  "数据分析，编写处理脚本，生成可复用的图表",
  "Write data analysis scripts and generate reusable charts.",
]);
register(["gpt-5.4"], "build", "medium", [
  "办公自动化，处理 Excel 报表和 PPT 演示稿",
  "Automate Excel reports and slide decks.",
]);
register(["gpt-5.4-mini"], "quick", "medium", [
  "局部修复，检查表单校验和截图差异",
  "Fix form validation and check screenshot differences.",
]);
register(["gpt-5.4-nano"], "quick", "low", [
  "短文本分类，提取标签和关键词",
  "Classify short texts and extract labels and keywords.",
]);
register(["gpt-5.3-codex"], "build", "high", [
  "仓库调试，沿失败用例追查调用链，补自动化测试",
  "Trace failing tests across a repository and add regression coverage.",
]);
register(["gpt-5.2-codex", "gpt-5.1-codex-max"], "build", "high", [
  "代码重构，迁移测试，修复旧版调用",
  "Refactor code, migrate tests and repair legacy callers.",
]);
register(["gpt-5.2", "gpt-5.1"], "reason", "medium", [
  "结构化分析，解释代码，核算报告数据",
  "Explain code and check calculations in reports.",
]);
register(["claude-fable-5-2"], "visual", "high", [
  "精细前端与浏览器 3D，打磨造型、镜头和交互动效",
  "Refine frontend visuals, browser 3D geometry, camera work and motion.",
]);
register(["claude-fable-5-1"], "investigate", "high", [
  "跨仓库代码审查，排查兼容性和性能回退",
  "Review cross-repository changes for compatibility and performance regressions.",
]);
register(["claude-fable-5"], "build", "high", [
  "梳理陌生代码库，分析模块依赖和数据流",
  "Map unfamiliar codebases, dependencies and data flows.",
]);
register(["claude-opus-5-5"], "visual", "medium", [
  "前端视觉设计，梳理复杂看板的布局与信息层级",
  "Design frontend layouts and organize complex dashboards.",
]);
register(["claude-opus-5"], "reason", "high", [
  "业务规则分析，推演订单、计费与退款状态",
  "Analyze orders, billing rules and refund state changes.",
]);
register(["claude-opus-4-8"], "build", "high", [
  "工程迁移，处理构建故障和跨模块重构",
  "Migrate applications, debug builds and refactor modules.",
]);
register(["claude-opus-4-7"], "verify", "high", [
  "截图排错，定位界面裁切、错位和缩放问题",
  "Debug layout clipping, alignment and scaling from screenshots.",
]);
register(["claude-opus-4-6"], "investigate", "high", [
  "技术调研，追溯文档出处，比较版本差异",
  "Research technical sources and compare documented versions.",
]);
register(["claude-opus-4-5"], "reason", "high", [
  "工作簿审查，核对 Excel 公式、跨表引用和汇总值",
  "Audit Excel formulas, cross-sheet references and totals.",
]);
register(["claude-sonnet-5-5"], "visual", "high", [
  "交互开发，制作小游戏、仿真和可操作的前端原型",
  "Build interactive frontend prototypes, games and simulations.",
]);
register(["claude-sonnet-5"], "build", "medium", [
  "接口联调，检查请求校验、错误返回和重试",
  "Integrate APIs and test validation, failures and retries.",
]);
register(["claude-sonnet-4-6"], "build", "medium", [
  "前端表单，按设计稿实现提交、校验与恢复流程",
  "Build frontend forms from mockups with validation and recovery.",
]);
register(["claude-sonnet-4-5", "claude-sonnet-4"], "build", "medium", [
  "组件维护，修复已有交互并补测试",
  "Maintain components and cover interaction fixes with tests.",
]);
register(["claude-haiku-5-5"], "quick", "medium", [
  "工单整理，提取负责人、截止时间和待办事项",
  "Triage tickets and extract owners, deadlines and action items.",
]);
register(["claude-haiku-4-5"], "quick", "low", [
  "日志筛查，解释报错并整理复现步骤",
  "Filter logs, explain errors and document reproduction steps.",
]);
register(["gemini-4-neon"], "visual", "high", [
  "视觉创意与文稿润色，设计前端页面、PPT 和演示素材",
  "Design frontend pages, slides and presentation assets. Polish prose.",
]);
register(["gemini-4-carbon"], "investigate", "high", [
  "实验诊断，结合日志和配置排查异常结果",
  "Diagnose research anomalies using logs and configuration.",
]);
register(["gemini-4-argon"], "build", "high", [
  "大型项目迁移，梳理接口依赖，适配新旧调用方",
  "Map API dependencies and migrate callers in large repositories.",
]);
register(["gemini-4-hydrogen"], "verify", "low", [
  "图文校对，逐页比对 PDF 和截图中的版式、图例与单位",
  "Compare PDFs with screenshots for layout, labels and units.",
]);
register(["gemini-pro-orchestrator-neon"], "visual", "high", [
  "设计统筹，统一页面与演示稿的视觉规范",
  "Coordinate visual design across pages and slide decks.",
]);
register(["gemini-pro-orchestrator"], "investigate", "high", [
  "故障调查，安排复现、调试和回归验证",
  "Plan reproduction, debugging and regression checks.",
]);
register(["gemini-pro-orchestrator-argon", "gemini-pro-orchestrator-g1-pro"], "build", "high", [
  "开发统筹，拆分跨模块任务，安排接口联调",
  "Plan cross-module development and API integration.",
]);
register(["gemini-3.8-flash", "gemini-3.5-flash"], "quick", "medium", [
  "交互试做，搭建前端表单和动画原型",
  "Prototype frontend forms and animations.",
]);
register(["gemini-3.1-pro", "gemini-3-pro"], "visual", "high", [
  "多模态分析，解读图表和 3D 空间关系",
  "Interpret charts and 3D relationships in visual material.",
]);
register(
  ["gemini-3-flash", "gemini-2.5-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"],
  "quick",
  "low",
  ["图片分类，提取图中文字和短摘要", "Classify images and extract text and short summaries."],
);
register(["gemini-2.5-pro"], "reason", "high", [
  "长文档解读，梳理数学推导和代码示例",
  "Explain mathematical derivations and code examples in long documents.",
]);
register(["gpt-oss-120b-medium", "gpt-oss-120b"], "reason", "medium", [
  "技术问答，按项目术语解释代码和样例",
  "Explain code and examples in project terminology.",
]);
register(["deepseek-v4-pro"], "reason", "high", [
  "数学与算法复核，复算实验指标，排查分母和单位错误",
  "Check math and algorithms, recompute metrics and verify units.",
]);
register(["deepseek-v4.1-flash", "deepseek-flash", "deepseek-v4-flash"], "quick", "high", [
  "批量阅读文献，提取实验数据，整理结构化笔记",
  "Extract experimental data and structured notes from research papers.",
]);
register(["deepseek-v3-2-volc", "deepseek-v3.2", "deepseek-v3.1"], "write", "medium", [
  "中文资料综述，归纳长文中的观点与分歧",
  "Synthesize long Chinese documents and identify disagreements.",
]);
register(["deepseek-r1", "deepseek-reasoner"], "reason", "high", [
  "数学推理，检查证明、算法边界与反例",
  "Review proofs, algorithm boundaries and counterexamples.",
]);
register(["minimax-m3.1-flash"], "build", "medium", [
  "前端功能迭代，修复跨文件交互问题",
  "Iterate on frontend features and fix interactions across files.",
]);
register(["minimax-m3"], "visual", "medium", [
  "按参考图还原前端页面，制作图文演示稿",
  "Recreate frontend layouts from references and build illustrated slides.",
]);
register(["minimax-m2.7"], "build", "high", [
  "办公流程开发，串联后端接口与表格导出",
  "Connect backend APIs to spreadsheet exports.",
]);
register(["minimax-m2.5"], "build", "medium", [
  "多文件维护，定位现有实现并修改关联代码",
  "Find and update linked code across files.",
]);
register(["minimax-m2.1", "minimax-m2"], "build", "medium", [
  "多语言代码维护，适配现有框架和构建配置",
  "Maintain multilingual code and build configurations.",
]);
register(["qwen4-35b-a3b"], "build", "high", [
  "中文需求实现，编写表单校验和数据处理脚本",
  "Turn Chinese requirements into form validation and data scripts.",
]);
register(
  ["qwen4-max", "qwen4-max-preview", "qwen3.8-max", "qwen3.6-max", "qwen3-max"],
  "reason",
  "high",
  [
    "业务推理，把多条件规则整理成决策表",
    "Analyze business logic and turn complex conditions into decision tables.",
  ],
);
register(
  [
    "qwen3.7-plus",
    "qwen3.6-plus",
    "qwen3.5-plus",
    "qwen3.5-397b-a17b",
    "qwen3.6-35b-a3b",
    "qwen3.5-35b-a3b",
    "qwen-plus",
  ],
  "write",
  "medium",
  ["中文写作，起草产品说明和操作指南", "Draft Chinese product copy and user guides."],
);
register(
  [
    "qwen3-coder-next",
    "qwen3-coder-plus",
    "qwen3-coder-480b-a35b-instruct",
    "qwen3-coder-30b-a3b-instruct",
  ],
  "build",
  "medium",
  [
    "回归修复，从失败用例定位缺陷，提交针对性补丁",
    "Trace regressions from failing tests and prepare targeted fixes.",
  ],
);
register(["glm-5.4"], "build", "high", [
  "全栈原型，接通前端页面、后端服务和数据",
  "Connect frontend, backend and data in a full-stack prototype.",
]);
register(["glm-5.3", "glm-5.2", "glm-5.1"], "investigate", "high", [
  "复杂调试，缩小复现范围，追查多模块故障",
  "Isolate and debug failures spanning multiple modules.",
]);
register(["glm-5", "glm-4.7", "glm-4.6"], "build", "medium", [
  "跨文件开发，补齐接口和关键路径测试",
  "Implement multi-file changes and test critical APIs.",
]);
register(["glm-5.3-flash", "glm-4.7-flash"], "quick", "low", [
  "小范围修改，补字段校验和边界测试",
  "Add field validation and focused edge-case tests.",
]);
register(["kimi-k3"], "visual", "high", [
  "图文报告，结合长材料和参考图还原前端布局",
  "Create illustrated reports and recreate frontend layouts from references.",
]);
register(["kimi-k2.6"], "build", "high", [
  "长流程开发，从需求追踪到代码和测试",
  "Trace requirements through implementation and testing.",
]);
register(["kimi-k2.5"], "visual", "medium", [
  "演示设计，按参考图制作可操作的原型和 PPT",
  "Turn visual references into interactive prototypes and slides.",
]);
register(["kimi-k2", "kimi-k2-thinking"], "write", "medium", [
  "中英文综述，整理会议纪要和技术交接材料",
  "Synthesize bilingual sources, meeting minutes and handover notes.",
]);
register(["mimo-v2-pro", "mimo-v2.5-pro", "mimo-v2.6-pro"], "build", "high", [
  "工具联调，串联数据读取、处理和导出",
  "Connect tools for data ingestion, processing and export.",
]);
register(["mimo-v2-flash", "mimo-v2.6-flash"], "quick", "low", [
  "短脚本，批量处理文件名和格式转换",
  "Write short scripts to rename files and convert formats in batches.",
]);
register(["doubao-seed-evolving", "doubao-seed-2.0-pro"], "write", "medium", [
  "中文产品文案，梳理操作提示和错误恢复说明",
  "Write Chinese product copy, prompts and recovery instructions.",
]);
register(["grok-4.5", "grok-4.6", "grok-4.7"], "investigate", "high", [
  "技术调研，核对版本公告、来源和争议说法",
  "Research release notes, verify sources and check disputed claims.",
]);
register(
  ["hunyuan", "hy", "hy3", "hy4", "hy4std", "hy4-preview", "hy4flash", "hy4-flash"],
  "assets",
  "low",
  [
    "整理素材清单，核对文件命名、尺寸和规格",
    "Inventory assets and check names, dimensions and formats.",
  ],
);
register(["minimax-m4"], "visual", "high", [
  "交互展示，制作多媒体前端页面和 3D 演示",
  "Build multimedia frontend pages and interactive 3D demos.",
]);
register(["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"], "investigate", "high", [
  "长材料分析，关联多份文献与原始证据",
  "Connect findings across research papers and primary evidence.",
]);
register(["kimi-k2.7-code", "kimi-k2.7-code-highspeed"], "build", "high", [
  "代码库维护，梳理依赖并修复跨模块缺陷",
  "Trace dependencies and fix cross-module defects.",
]);
register(["qwen3.8-flash", "qwen3.6-flash"], "quick", "medium", [
  "中文资料提取，整理字段并标记缺失项",
  "Extract fields from Chinese documents and flag omissions.",
]);
register(["qwen3.8-27b", "qwen3.8-2.4t-a95b"], "build", "high", [
  "中英技术资料分析，把需求转成代码和测试用例",
  "Translate bilingual technical requirements into code and tests.",
]);
register(["glm-5v-turbo"], "verify", "medium", [
  "前端截图还原，定位具体控件和视觉差异",
  "Recreate frontend from screenshots and locate visual discrepancies.",
]);
register(["step-5-preview", "step-5"], "investigate", "high", [
  "表格分析，核对多步计算和汇总结果",
  "Verify multi-step spreadsheet calculations and totals.",
]);
register(["longcat-2.5"], "build", "medium", [
  "跨模块开发，梳理数据契约和工具调用顺序",
  "Coordinate data contracts and tool calls across modules.",
]);
register(["nemotron-3.5-super-vl"], "verify", "medium", [
  "扫描件与图表核对，定位原文页码和单元格",
  "Verify scans and charts against source pages and cells.",
]);
register(["nemotron-3.5-lightning"], "quick", "low", [
  "检索结果整理，提取字段并按来源归类",
  "Extract fields and group search results by source.",
]);
const harnessIds = new Map<string, string>();
for (const route of ["deepseek-official", "deepseek-account"]) {
  harnessIds.set(JSON.stringify([route, "deepseek-flash"]), "deepseek-v4.1-flash");
  harnessIds.set(JSON.stringify([route, "deepseek-v4-pro"]), "deepseek-v4-pro");
}
harnessIds.set(JSON.stringify(["deepseek-official", "deepseek-v4-flash"]), "deepseek-v4.1-flash");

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
function relayModelId(slug: string) {
  return slug
    .toLowerCase()
    .replace(/^(?:opencode(?:-go)?|codebuddy)\//, "")
    .replace(
      /^(?:openai\/(?=gpt-)|anthropic\/(?=claude-)|google\/(?=gemini-)|deepseek(?:-v4-pro)?\/(?=deepseek-)|minimax(?:ai)?\/(?=minimax-)|z-?ai\/(?=glm-)|xiaomi\/(?=mimo-)|moonshotai\/(?=kimi-)|x-ai\/(?=grok-)|qwen\/(?=qwen)|tencent\/(?=hy|hunyuan))/,
      "",
    )
    .replace(/-free$/, "")
    .replace(/^(claude-(?:sonnet|fable|opus|haiku)-\d+)\.(\d+)$/, "$1-$2")
    .replace(
      /^(claude-(?:sonnet|opus|haiku)-\d+(?:-\d+)?|gpt-[\d.]+(?:-(?:mini|nano|sol|astra|terra|luna))?)-\d{4}-?\d{2}-?\d{2}$/,
      "$1",
    )
    .replace(
      /^(gemini-[\d.]+-(?:pro|flash|flash-lite)|deepseek-v4\.1-flash)-(?:(?:preview)(?:-\d\d-\d\d)?|20261017)$/,
      "$1",
    );
}
function routingId(slug: string) {
  return harnessIds.get(slug) ?? relayModelId(slug);
}
export function coreModelAssignment(slug: string) {
  const id = routingId(slug);
  const preset = models.get(id);
  if (!preset) return undefined;
  if (preset.specialty === "assets" || preset.specialty === "quick" || boundedIds.has(id))
    return "bounded";
  return "delivery";
}

function advertised(driver: string, id: string) {
  switch (driver) {
    case "codex":
      return id.startsWith("gpt-");
    case "antigravity":
      return /^(gemini-|claude-|gpt-oss-)/.test(id);
    case "grok":
      return id.startsWith("grok-");
    case "claudeAgent":
      return /^(claude-|doubao-|deepseek-|minimax-)/.test(id);
    case "kiro":
      return /^(claude-|kimi-|gpt-)/.test(id);
    case "acpRegistry":
    case "opencode":
    case "pi":
    case "cursor":
    case "muse":
    case "fx":
      return true;
    default:
      return false;
  }
}

export function coreModelGuidance(
  driver: string,
  model: Pick<ServerProviderModel, "slug">,
  nativeHarness: boolean,
  translate?: (source: string) => string,
) {
  const id =
    nativeHarness && driver === "acpRegistry" ? routingId(model.slug) : relayModelId(model.slug);
  const preset = models.get(id);
  if (!preset || (preset.specialty !== "assets" && !advertised(driver, id))) return undefined;
  return translate ? translate(preset.note[1]) : preset.note[0];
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
  model: Pick<ServerProviderModel, "capabilities"> & { readonly slug?: string },
  ...preferences: ReadonlyArray<string | null | undefined>
) {
  const descriptor = coreReasoningDescriptor(model);
  if (descriptor?.type !== "select") return undefined;
  const preset = model.slug ? models.get(routingId(model.slug)) : undefined;
  const recommended = preset?.effort;
  const defaultId = descriptor.options.find((option) => option.isDefault)?.id;
  const balanced = ["medium", "balanced", "standard", "normal"];
  return coreReasoningSelection(
    model,
    ...preferences,
    recommended,
    ...(recommended === "medium" || recommended === "low" ? balanced : []),
    defaultId,
    descriptor.currentValue,
    "high",
    ...balanced,
    "low",
  );
}
// Match the same specialties in the picker, the lead's short list and MCP searches.
const terms = [
  [
    "前端",
    "frontend",
    "front-end",
    "front end",
    "网页",
    "web ui",
    "react",
    "html",
    "界面",
    "ui",
    "css",
    "vue",
    "svelte",
    "reactjs",
  ],
  ["后端", "backend", "back-end", "api", "apis", "接口"],
  [
    "设计",
    "design",
    "designs",
    "画布",
    "canvas",
    "原型",
    "prototype",
    "mockup",
    "排版",
    "layout",
    "版式",
    "wireframe",
    "figma",
  ],
  ["演示", "幻灯片", "slides", "ppt", "pptx", "powerpoint", "课件"],
  ["3d", "三维", "three.js", "webgl"],
  ["表格", "工作簿", "excel", "spreadsheet", "spreadsheets", "工作表"],
  ["图表", "chart", "charts", "数据看板", "dashboard", "可视化", "visualization", "制图"],
  [
    "论文",
    "科研",
    "文献",
    "综述",
    "学术",
    "研究",
    "research",
    "paper",
    "papers",
    "scientific",
    "academic",
    "literature",
  ],
  [
    "写作",
    "文稿",
    "润色",
    "writing",
    "prose",
    "文案",
    "copywriting",
    "proofread",
    "copyedit",
    "讲稿",
    "manuscript",
  ],
  [
    "调试",
    "debug",
    "debugging",
    "回归",
    "regression",
    "排错",
    "诊断",
    "排查",
    "故障",
    "bug",
    "debugger",
  ],
  ["提取", "抽取", "extract", "extraction"],
  ["分类", "classify", "classification"],
  ["格式转换", "转换格式", "convert formats", "文件转换"],
  ["训练脚本", "训练入口", "训练代码", "training scripts", "training script"],
  ["消融", "ablation", "ablations"],
  ["报错", "error", "errors"],
  ["数学", "推导", "math", "公式", "等式", "equation", "formula", "formulas"],
  ["跨服务", "跨服务诊断", "跨服务故障", "cross-service", "cross service"],
  ["算法", "algorithm", "algorithms"],
  ["截图", "screenshot", "读图"],
  [
    "数据处理",
    "数据分析",
    "data analysis",
    "sql",
    "数据清洗",
    "清洗字段",
    "data cleaning",
    "统计",
    "statistics",
  ],
  ["教学", "教案", "备课", "授课", "讲义", "课堂", "teaching", "lesson", "curriculum"],
  [
    "需求说明",
    "需求文档",
    "用户反馈",
    "用户调研",
    "产品需求",
    "prd",
    "requirements",
    "onboarding",
    "首用流程",
  ],
  ["会议纪要", "行动项", "meeting minutes", "action items"],
  ["报价单", "费用", "预算", "财务", "budget", "finance", "financial"],
  ["核对", "核验", "验证", "复核", "验收", "verify", "verification", "audit", "cross-check"],
  ["系统架构", "架构", "architecture", "架构设计"],
];
const matchers = terms.map((group) => {
  const han = group.filter((word) => /\p{Script=Han}/u.test(word));
  const english = group
    .filter((word) => !han.includes(word))
    .map((word) => word.replaceAll(".", "\\."));
  return {
    group,
    pattern: new RegExp(han.join("|") + "|\\b(?:" + english.join("|") + ")\\b", "i"),
  };
});
const specialtyByName = new Map(
  matchers.flatMap(({ group, pattern }) => group.map((name) => [name, pattern] as const)),
);

export function coreRoutingText(text: string) {
  return text
    .replaceAll("前后端", "前端和后端")
    .replace(
      /\b(?:jsonl?|csv|tsv|xml|ya?ml|xlsx?)\s*(?:转(?:成|为|换为)?|到|to|->|→)\s*(?:jsonl?|csv|tsv|xml|ya?ml|xlsx?)\b/gi,
      "格式转换",
    )
    .replace(
      /(?:实验|试验|研究)设计|\b(?:experimental|experiment|research|study) design\b/gi,
      "research",
    )
    .replace(/(?:系统|架构)设计|\b(?:system|architecture) design\b/gi, "architecture")
    .replace(/(?:接口|后端|\bapi)\s*设计|\bapi design\b/gi, "api");
}

export function coreAssignmentTopics(text: string) {
  const normalized = coreRoutingText(text);
  return matchers.filter(({ pattern }) => pattern.test(normalized)).map(({ group }) => group);
}

// Keep exclusions visible to the lead without promoting them as specialties.
export function coreNoteSpecialties(note: string) {
  return note.replace(
    /(?:不做|不负责|不适合|不擅长|不要用|不用于|不接|勿用|禁止|排除|\b(?:not for|do not|don't|except|avoid|never)\b)[^。！？；，,;\n.!?]*/giu,
    "",
  );
}

export function coreGuidanceMatches(note: string, term: string) {
  const needle = coreRoutingText(term).toLowerCase();
  const pattern = specialtyByName.get(needle);
  const positive = coreNoteSpecialties(note);
  return pattern
    ? pattern.test(coreRoutingText(positive))
    : positive.toLowerCase().includes(term.toLowerCase()) ||
        coreRoutingText(positive).toLowerCase().includes(needle);
}

export function coreModelVisible(
  model: Pick<ServerProviderModel, "slug" | "isCustom">,
  hidden?: readonly string[],
) {
  return model.isCustom || !hidden?.includes(model.slug);
}
