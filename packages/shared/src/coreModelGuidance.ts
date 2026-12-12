import type { CoreWorkProfile, ServerProviderModel } from "@t3tools/contracts";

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
  "前端从设计稿到交互验收，跨服务诊断和科研建模。交付可运行实现，注明复现条件和未验证的假设",
  "Frontend from mockup to tested interaction, cross-service debugging and scientific modeling. Deliver working code with testable assumptions.",
]);
register(["gpt-6.2-astra"], "investigate", "high", [
  "复杂前端、3D、跨模块调试和科研推理。比较架构或实验方案，用最小对照排除一种解释，再跑回归",
  "Complex frontend, 3D, debugging and research. Compare architectures or experiments with a discriminating test, then run regressions.",
]);
register(["gpt-6.2-sol"], "build", "medium", [
  "全栈开发。前端交互、后端接口和数据库可一起实现功能并补测试。做 3D 时联调场景、灯光和操作",
  "Full-stack delivery across frontend, APIs and data, with regression tests. Interactive 3D work includes lighting and controls.",
]);
register(["gpt-6.1-terra"], "verify", "medium", [
  "图表理解与界面验收。有桌面工具时逐步操作，核查前端截断、坐标和表格数字，记录异常发生的位置",
  "Read charts and verify frontend layouts. With desktop tools, reproduce clipping or data mismatches and identify the exact step.",
]);
register(["gpt-6.1-sol"], "build", "medium", [
  "已有仓库的前端功能迭代、接口联调和回归。沿调用链修改，保留原有行为",
  "Iterate on frontend features in existing apps, integrate APIs and cover prior behavior with tests.",
]);
register(["gpt-6-astra"], "investigate", "high", [
  "高风险迁移、复杂前端与 3D 架构。用旧数据验证兼容性，明确回滚路径",
  "Plan migrations, frontend architecture or 3D scenes. Verify old data and the rollback path.",
]);
register(["gpt-6-sol"], "build", "medium", [
  "按反馈改前端流程和后端业务逻辑，交付补丁和可重复测试",
  "Iterate on frontend flows and backend rules from feedback. Deliver a patch and repeatable tests.",
]);
register(["gpt-6-luna"], "quick", "low", [
  "短报错、表头解释和按样例提取字段。适合重复整理，单列不能确定的记录",
  "Triage short errors and extract fields from examples. Flag ambiguous records for review.",
]);
register(["gpt-5.6-sol"], "build", "medium", [
  "前端组件、接口升级和依赖兼容。有检索工具时对照官方示例，标出适用版本",
  "Update frontend components and APIs. With search, verify examples and version requirements.",
]);
register(["gpt-5.6-terra"], "verify", "medium", [
  "把业务条件整理成决策表，结合界面截图定位异常分支并补测试",
  "Build decision tables, trace failures from screenshots and test edge cases.",
]);
register(["gpt-5.6-luna"], "quick", "low", [
  "批量提取、分类和格式转换。先对齐一个样例，保留缺失值",
  "Classify and convert records in batches. Agree on one example and preserve missing values.",
]);
register(["gpt-5.5"], "investigate", "high", [
  "跨文件开发、前端原型和数据分析。打通关键流程，用真实输入检查结果",
  "Build frontend prototypes, multi-file features and data analyses. Exercise the main path with representative inputs.",
]);
register(["gpt-5.4"], "build", "medium", [
  "前端与桌面自动化、工作簿和演示制作。用前后样本检查输出",
  "Build frontend and desktop workflows, spreadsheets and slides. Check the output against source samples.",
]);
register(["gpt-5.4-mini"], "quick", "medium", [
  "小范围代码修改、前端表单检查和截图比对。一次核对一个问题",
  "Make scoped code edits or verify frontend forms and screenshots, one issue at a time.",
]);
register(["gpt-5.4-nano"], "quick", "low", [
  "短文本分类、标签和字段抽取，按给定格式返回异常项",
  "Classify, tag and extract short records. Report exceptions in the supplied format.",
]);
register(["gpt-5.3-codex"], "build", "high", [
  "仓库级修复、前端交互和自动化测试，从失败用例追到调用者",
  "Repair repository code and frontend flows, following failed tests to callers.",
]);
register(["gpt-5.2-codex", "gpt-5.1-codex-max"], "build", "high", [
  "多文件重构、兼容性修复与测试迁移，按模块验证",
  "Refactor across modules and migrate tests. Verify caller compatibility.",
]);
register(["gpt-5.2", "gpt-5.1"], "reason", "medium", [
  "结构化分析、代码解释、报告和工作表核算，注明假设与数据口径",
  "Analyze structured data, explain code and check report calculations with stated assumptions.",
]);
register(["claude-fable-5-2"], "visual", "high", [
  "高保真前端、浏览器 3D、复杂工程与 Excel 建模。按参考稿打磨构图和交互，复测关键路径",
  "Deliver polished frontend, browser 3D, complex engineering and Excel models. Match references and retest key paths.",
]);
register(["claude-fable-5-1"], "investigate", "high", [
  "跨仓库兼容性、前端性能和多表模型。沿调用方追踪影响，按同一负载比较前后结果",
  "Review cross-repository changes, frontend performance and linked spreadsheets. Compare under the same load.",
]);
register(["claude-fable-5"], "build", "high", [
  "接手陌生系统、前端原型与长流程重构，先画清入口与数据流再验证",
  "Map an unfamiliar system, prototype a frontend or refactor a workflow. Verify the data flow.",
]);
register(["claude-opus-5-5"], "visual", "medium", [
  "前端视觉与交互、数据看板、PPT 叙事和技术写作。先理清阅读顺序，再按设计规范完成可用界面",
  "Frontend design and interaction, dashboards, slides and technical writing. Build around the reading order and existing design system.",
]);
register(["claude-opus-5"], "reason", "high", [
  "复杂业务推理、前端状态流和长文结构。按时间线检查金额、状态与异常处理",
  "Analyze business rules, frontend state and long drafts. Trace changing amounts, state and exceptions.",
]);
register(["claude-opus-4-8"], "build", "high", [
  "前端工程、迁移重构和持续调试。交付构建步骤、补丁和回归结果",
  "Own frontend engineering, migrations and iterative debugging with reproducible builds and tests.",
]);
register(["claude-opus-4-7"], "verify", "high", [
  "前端截图还原与视觉回归。定位错位、裁切和缩放问题，按原尺寸复测",
  "Recreate frontend designs and fix clipping or scaling from screenshots. Retest at original dimensions.",
]);
register(["claude-opus-4-6"], "investigate", "high", [
  "前端、资料调研和长文综合。有检索时追溯原始文档，区分版本、争议与适用范围",
  "Build frontend features and synthesize long documents. With search, trace claims to versions and primary sources.",
]);
register(["claude-opus-4-5"], "reason", "high", [
  "多语言代码、复杂工作簿和公式审查，核对跨表引用与极端值",
  "Maintain multilingual code and formula-heavy workbooks. Check references and extremes.",
]);
register(["claude-sonnet-5-5"], "visual", "high", [
  "前端交互、游戏、仿真与 PPT 排版。完成键盘、撤销、空状态和失败重试，让原型可实际操作",
  "Build interactive frontend, games, simulations and slides. Cover keyboard use, undo, empty states and retry.",
]);
register(["claude-sonnet-5"], "build", "medium", [
  "前端组件和后端接口联调，核对请求校验、错误返回与重试",
  "Integrate frontend components with APIs. Test validation, failure and retry.",
]);
register(["claude-sonnet-4-6"], "build", "medium", [
  "前端页面、设计稿实现与表单自动化。覆盖提交、失败、恢复和重新打开",
  "Build frontend pages and forms from mockups. Test submission, recovery and reopening.",
]);
register(["claude-sonnet-4-5", "claude-sonnet-4"], "build", "medium", [
  "已有仓库里的前端迭代、定向修复与测试，沿用组件约定",
  "Iterate on frontend components, targeted fixes and tests within existing conventions.",
]);
register(["claude-haiku-5-5"], "quick", "medium", [
  "高频工单分类、摘要和字段提取。交付负责人、截止日及缺失项",
  "Triage tickets, summarize and extract owners, deadlines and missing details.",
]);
register(["claude-haiku-4-5"], "quick", "low", [
  "日志筛选、局部代码解释和单个复现用例",
  "Filter logs, explain a code fragment and reproduce a specific failure.",
]);
register(["gemini-4-neon"], "visual", "high", [
  "前端设计与实现、PPT、图表、3D 和文稿润色。先定构图、层次与交互，保留原稿数字和限定条件",
  "Design and implement frontend, slides, charts and 3D. Polish prose without changing figures or qualifications.",
]);
register(["gemini-4-carbon"], "investigate", "high", [
  "多轮工程、复杂前端、实验诊断和工作簿建模。联查日志与配置，用对照定位根因",
  "Investigate complex frontend, long engineering tasks, research anomalies and linked sheets. Test competing explanations.",
]);
register(["gemini-4-argon"], "build", "high", [
  "大型代码库迁移、算法与前端工程。沿调用链梳理接口，验证新旧调用方",
  "Handle migrations, algorithms and frontend engineering. Trace interfaces and test old and new callers.",
]);
register(["gemini-4-hydrogen"], "verify", "low", [
  "快速前端修订、截图与 PDF 比对。逐页定位截断、错位、图例或单位不一致",
  "Make quick frontend edits. Compare screenshots or PDFs for clipping, mismatched legends and units.",
]);
register(["gemini-pro-orchestrator-neon"], "visual", "high", [
  "统筹前端、PPT 和交互设计，约定组件与视觉规范，再对照成品验收",
  "Coordinate frontend and slide design. Define components and verify the rendered result.",
]);
register(["gemini-pro-orchestrator"], "investigate", "high", [
  "安排多轮调试，按复现、假设检验和回归组织证据",
  "Coordinate reproduction, hypothesis tests and regression checks.",
]);
register(["gemini-pro-orchestrator-argon", "gemini-pro-orchestrator-g1-pro"], "build", "high", [
  "拆分跨模块开发，约定接口、依赖顺序与联合验收步骤",
  "Plan cross-module work around interfaces, dependencies and joint verification.",
]);
register(["gemini-3.8-flash", "gemini-3.5-flash"], "quick", "medium", [
  "快速前端原型、表单和动画，先验证一项核心交互",
  "Prototype frontend forms and animation. Test one interaction end to end.",
]);
register(["gemini-3.1-pro", "gemini-3-pro"], "visual", "high", [
  "多模态资料、图表分析、前端与 3D 可视化，按参考图核对空间关系",
  "Analyze charts and mixed media or build frontend and 3D visuals. Verify spatial relationships.",
]);
register(
  ["gemini-3-flash", "gemini-2.5-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"],
  "quick",
  "low",
  [
    "批量图片分类、短文摘要和结构化抽取，逐项标出不确定值",
    "Classify images, summarize and extract fields. Flag uncertain items.",
  ],
);
register(["gemini-2.5-pro"], "reason", "high", [
  "长文档分析、数学推导和代码解释，保留引用位置",
  "Analyze long documents, mathematics and code with traceable references.",
]);
register(["gpt-oss-120b-medium", "gpt-oss-120b"], "reason", "medium", [
  "按内部术语做文本问答、代码分析和样例推演",
  "Answer technical questions in the team's terminology and trace examples through code.",
]);
register(["deepseek-v4-pro"], "reason", "high", [
  "数学推导、算法、实验指标与数据型前端。用小样例复算分母和边界值，核对图表与原表",
  "Verify math, algorithms and metrics. Build data-driven frontend and check charts against source rows with a worked example.",
]);
register(["deepseek-v4.1-flash", "deepseek-flash", "deepseek-v4-flash"], "quick", "high", [
  "快速前端原型、局部代码修复与批量提取。明确修改边界，按验收样例验证后再扩展",
  "Prototype frontend, fix scoped bugs and extract fields in batches. Check one example before expanding the scope.",
]);
register(["deepseek-v3-2-volc", "deepseek-v3.2", "deepseek-v3.1"], "write", "medium", [
  "中文长文梳理、代码解释与结构化问答，保留出处和分歧",
  "Synthesize Chinese documents, explain code and trace disagreements to source passages.",
]);
register(["deepseek-r1", "deepseek-reasoner"], "reason", "high", [
  "推导、算法和数值复核，列出关键假设与能推翻结论的反例",
  "Check derivations and algorithms. State assumptions and a counterexample.",
]);
register(["minimax-m3.1-flash"], "build", "medium", [
  "高频前端迭代、跨文件修复和工具自动化。按一个用户流程验证页面、接口和错误处理",
  "Iterate on frontend features, multi-file fixes and automation. Test one flow including API failures.",
]);
register(["minimax-m3"], "visual", "medium", [
  "前端与多模态设计、PPT、工作簿和长文档。按图片或样稿做可运行页面，逐屏检查溢出与图文对应",
  "Build frontend from visual references, slides and workbooks. Check overflow, labels and figure placement screen by screen.",
]);
register(["minimax-m2.7"], "build", "high", [
  "前端与后端联调、长任务调试、文档和表格自动化。按阶段交付可复测结果",
  "Integrate frontend and APIs, debug workflows and automate documents. Verify each milestone.",
]);
register(["minimax-m2.5"], "build", "medium", [
  "多文件代码修改、前端组件和资料整理。先定位已有实现，按样例验证小步改动",
  "Edit linked files, build frontend components and organize research. Test changes against a worked example.",
]);
register(["minimax-m2.1", "minimax-m2"], "build", "medium", [
  "已有框架内的前端页面和多语言代码修改，限制改动范围并运行构建",
  "Implement frontend pages and multilingual code changes within an existing framework. Check the build.",
]);
register(["qwen4-35b-a3b"], "build", "high", [
  "中文需求、前端表单、脚本和长材料整理。把自然语言约束变成输入、状态与错误用例",
  "Translate Chinese briefs into frontend forms, scripts and document summaries. Cover input, state and failure cases.",
]);
register(
  ["qwen4-max", "qwen4-max-preview", "qwen3.8-max", "qwen3.6-max", "qwen3-max"],
  "reason",
  "high",
  [
    "中文分析、数学和前端业务流程。把多条件规则写成决策表，核对异常路径",
    "Analyze Chinese material and business logic. Validate frontend conditions with a decision table.",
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
  [
    "中文长文、产品说明与前端文案。统一术语、交互提示和示例，标出资料空缺",
    "Write Chinese documents, product copy and frontend messages. Align terms and flag missing evidence.",
  ],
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
    "根据失败用例定位仓库回归、改前端组件和脚本。给出最小补丁并复测",
    "Trace a failing test to a regression in frontend components or scripts. Deliver a focused patch and retest.",
  ],
);
register(["glm-5.4"], "build", "high", [
  "全栈原型、前端与工具联动。接通数据、页面和状态变化，演示端到端流程",
  "Build full-stack prototypes with a connected frontend, data and tools. Demonstrate the complete flow.",
]);
register(["glm-5.3", "glm-5.2", "glm-5.1"], "investigate", "high", [
  "多轮工程、前端缺陷修复和迁移。缩小复现步骤，按依赖顺序修改并逐段验证",
  "Repair frontend regressions and migrate code over multiple iterations. Reproduce first, then verify in dependency order.",
]);
register(["glm-5", "glm-4.7", "glm-4.6"], "build", "medium", [
  "跨文件开发和前端组件。沿用仓库风格，补接口与关键路径测试",
  "Build frontend components across files using repository conventions. Test API boundaries and key paths.",
]);
register(["glm-5.3-flash", "glm-4.7-flash"], "quick", "low", [
  "前端局部修订、字段校验和测试补全。能读图时对比改前改后",
  "Make focused frontend edits and add validation. Compare before and after when vision is available.",
]);
register(["kimi-k3"], "visual", "high", [
  "长材料综合、前端还原、3D 空间关系与图文报告。结合参考图和原始数据复核成品",
  "Synthesize long material, recreate frontend designs and verify 3D geometry. Check reports against images and data.",
]);
register(["kimi-k2.6"], "build", "high", [
  "前端交互、复杂代码和长流程开发。从需求追到相关文件，按步骤验证产物",
  "Trace requirements through a repository and deliver interactive frontend or multi-step workflows.",
]);
register(["kimi-k2.5"], "visual", "medium", [
  "多模态资料、前端原型与 PPT。按参考图还原布局，交付可试用的交互",
  "Turn mixed media into frontend prototypes and slides. Recreate reference layouts with working controls.",
]);
register(["kimi-k2", "kimi-k2-thinking"], "write", "medium", [
  "中英文长资料综述、会议纪要和技术交接。按问题保留出处、未决项和责任人",
  "Synthesize bilingual materials and meeting notes. Retain sources, open questions and owners.",
]);
register(["mimo-v2-pro", "mimo-v2.5-pro", "mimo-v2.6-pro"], "build", "high", [
  "多步骤工具调用、前端和接口联调。用一条样本查清从读取到导出的字段变化",
  "Connect tools, frontend and APIs. Trace one record from input to export.",
]);
register(["mimo-v2-flash", "mimo-v2.6-flash"], "quick", "low", [
  "批量转换、短脚本和前端小改动，按样例逐项核对",
  "Convert records, write small scripts and make scoped frontend edits. Check against examples.",
]);
register(["doubao-seed-evolving", "doubao-seed-2.0-pro"], "write", "medium", [
  "中文产品需求、前端流程和界面文案。把操作、提示和错误恢复写成可验收步骤",
  "Turn Chinese briefs into frontend flows and UI copy with explicit recovery steps.",
]);
register(["grok-4.5", "grok-4.6", "grok-4.7"], "investigate", "high", [
  "技术调研、争议核查与代码分析。能联网时追到原始公告和日期，区分事实与推测",
  "Research technical issues and review code. With search, trace disputed claims to dated primary sources.",
]);
register(
  ["hunyuan", "hy", "hy3", "hy4", "hy4std", "hy4-preview", "hy4flash", "hy4-flash"],
  "assets",
  "low",
  [
    "素材清单、前端局部修复与工具串联。按样稿核对规格，验证单个交互及失败提示",
    "Check assets against the brief, make targeted frontend fixes and test one interaction and its failure state.",
  ],
);
register(["minimax-m4"], "visual", "high", [
  "多模态前端、PPT、3D 交互和持续迭代。先限定修改目录，用截图验证布局，再逐项试用关键操作",
  "Build multimodal frontend, slides and 3D interactions. Constrain the edit scope, compare screenshots and exercise controls.",
]);
register(["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"], "investigate", "high", [
  "长程工程、交互前端与 3D 场景。按阶段验证文件变动和可运行结果，检查遮挡、碰撞与输入反馈",
  "Build long-running software, interactive frontend and 3D scenes. Verify scope, occlusion, collisions and controls.",
]);
register(["kimi-k2.7-code", "kimi-k2.7-code-highspeed"], "build", "high", [
  "仓库级开发、前端接入和旧模块迁移。先定位调用链和受影响测试，再分步改造并报告兼容性",
  "Trace repository callers and tests for frontend integrations and migrations. Verify compatibility after each change.",
]);
register(["qwen3.8-flash", "qwen3.6-flash"], "quick", "medium", [
  "中文资料提取、快速前端修改与表单校验。小批量试跑，列出未能识别的输入",
  "Extract Chinese documents and make small frontend form fixes. Try a sample and flag unrecognized inputs.",
]);
register(["qwen3.8-27b", "qwen3.8-2.4t-a95b"], "build", "high", [
  "中英技术材料、前端组件和代码实现。把规格转成可测案例，核对处理前后数据",
  "Turn bilingual specifications into testable frontend components and reconcile data against the source.",
]);
register(["glm-5v-turbo"], "verify", "medium", [
  "截图还原前端、视觉排错和操作核验。定位到具体控件，按原尺寸对照布局和状态",
  "Recreate frontend from screenshots, locate a failing control and verify layout and states at the original size.",
]);
register(["step-5-preview", "step-5"], "investigate", "high", [
  "多步骤工程与表格分析。分阶段整合工具结果，核对计算口径和前端展示值",
  "Coordinate tools for multi-step engineering and spreadsheet analysis. Verify calculations against frontend displays.",
]);
register(["longcat-2.5"], "build", "medium", [
  "跨文件代码实现与工具串联。按依赖梳理前端和后端的数据契约，逐步试跑",
  "Implement cross-file changes and verify the frontend and backend data contract with incremental checks.",
]);
register(["nemotron-3.5-super-vl"], "verify", "medium", [
  "界面截图、图表和扫描件复核。标明页面与单元格位置，低清内容保留不确定性",
  "Check frontend screenshots, plots and scanned pages. Report locations and flag unreadable details.",
]);
register(["nemotron-3.5-lightning"], "quick", "low", [
  "检索材料整理、结构化抽取与短指令执行。按原文标记出处和缺失字段",
  "Organize retrieved materials, extract structured fields and flag missing sources.",
]);
const assignments: Record<Exclude<CoreWorkProfile, "general">, Record<Specialty, Guidance>> = {
  engineering: {
    investigate: [
      "定位第一个失败的调用，验证并发与回滚",
      "Trace the first failure, concurrency and rollback.",
    ],
    build: [
      "从前端操作走到存储，补接口和回归测试",
      "Trace the frontend action to storage and test the API and regressions.",
    ],
    visual: [
      "让前端组件适配窄屏、键盘和深色模式",
      "Test frontend components on narrow screens, with keyboard and dark mode.",
    ],
    verify: [
      "按用户步骤复现，标出首次异常的界面和输入",
      "Identify the first failing screen and input.",
    ],
    reason: [
      "从不变量推导极端用例，用基准实现交叉验证",
      "Derive edge cases and compare with a reference.",
    ],
    quick: ["为一个失败分支写最小测试", "Add a small test for one failing branch."],
    write: [
      "整理接口约定、迁移步骤和可运行示例",
      "Document APIs, migration steps and runnable examples.",
    ],
    assets: ["核对资源引用、大小和重复文件", "Check asset paths, sizes and duplicates."],
  },
  research: {
    investigate: [
      "审实验设计，找混杂因素和有区分力的对照",
      "Audit confounders and propose a discriminating control.",
    ],
    build: [
      "交付可重复的数据处理、制图脚本，记录筛选条件",
      "Build reproducible analysis and plotting scripts with explicit filters.",
    ],
    visual: [
      "做论文图或组会 PPT，标注样本量、误差和出处",
      "Create research figures or slides with sample size, uncertainty and sources.",
    ],
    verify: ["逐图查图例、单位和正文引用", "Cross-check legends, units and figure references."],
    reason: [
      "复算消融表指标，核对数据划分和统计假设",
      "Recompute ablations and verify splits and statistical assumptions.",
    ],
    quick: [
      "按来源抽取研究对象、方法和指标",
      "Extract populations, methods and metrics by source.",
    ],
    write: [
      "按问题写综述，区分原文证据和推测",
      "Write a synthesis separating evidence from conjecture.",
    ],
    assets: ["核对附录、图表编号与数据版本", "Reconcile appendices, figure IDs and data versions."],
  },
  product: {
    investigate: [
      "比较两种方案的代价、验证指标与停止条件",
      "Compare options, costs, success metrics and stop conditions.",
    ],
    build: [
      "把需求做成可点击的原型，记录首次卡住的步骤",
      "Prototype the flow and record where users first get stuck.",
    ],
    visual: [
      "设计首用流程，覆盖空白、加载与出错状态",
      "Design onboarding, loading, empty and failure states.",
    ],
    verify: [
      "逐屏查转化路径是否有中断和死路",
      "Check the conversion path for interruptions and dead ends.",
    ],
    reason: [
      "用样本复算留存、转化率和去重口径",
      "Recompute retention, conversion and deduplication.",
    ],
    quick: [
      "按影响和频次分拣反馈，保留原话",
      "Triage feedback by impact and frequency with quotes.",
    ],
    write: [
      "写需求说明、验收条件和上线公告",
      "Write requirements, acceptance criteria and release notes.",
    ],
    assets: ["整理上线所需物料与缺件", "List release assets and missing items."],
  },
  design: {
    investigate: [
      "比较画布方案，验证 3D 性能和交互约束",
      "Compare canvas designs, 3D performance and interaction constraints.",
    ],
    build: [
      "按设计稿实现响应式前端，接通真实数据与状态",
      "Build responsive frontend from a mockup and wire real states.",
    ],
    visual: [
      "从参考图提炼网格、字阶和配色，完成前端、海报或 PPT 并逐屏比对",
      "Match reference grids, type and color in frontend, posters or slides.",
    ],
    verify: [
      "检查对齐、对比度、裁切和触控范围",
      "Check alignment, contrast, clipping and touch targets.",
    ],
    reason: [
      "计算网格、比例与动画节奏，检查边界",
      "Verify grid ratios, animation timing and bounds.",
    ],
    quick: [
      "试做一个控件或转场，比较两个版本",
      "Prototype one control or transition in two variations.",
    ],
    write: [
      "给版面写标题、按钮和说明，控制字数",
      "Fit titles, labels and captions to layout constraints.",
    ],
    assets: [
      "按画板核对素材分辨率、裁切与导出尺寸",
      "Check resolution, crops and export sizes per artboard.",
    ],
  },
  writing: {
    investigate: [
      "查证关键说法，给出反例与出处",
      "Check claims against counterexamples and sources.",
    ],
    build: [
      "把稿件做成可发布页面，保留脚注和链接",
      "Publish the draft as a page with footnotes and links.",
    ],
    visual: [
      "把文章改编成图文、分镜或演示稿，统一叙事节奏",
      "Adapt a story to illustrations, storyboards or slides.",
    ],
    verify: [
      "比对原文与成稿，检查数字、人名和引用",
      "Check names, figures and quotations against the source.",
    ],
    reason: [
      "检查论证链，指出结论超出证据的地方",
      "Audit the argument for unsupported conclusions.",
    ],
    quick: ["生成短标题、导语和摘要备选", "Draft alternative titles, leads and summaries."],
    write: [
      "根据读者调整行文和语气，润色时保留事实与原意",
      "Adapt voice to the reader and polish prose without changing facts.",
    ],
    assets: ["逐项标明图片出处和待确认授权", "List image credits and unconfirmed rights."],
  },
  business: {
    investigate: [
      "形成决策备忘，区分成本、风险与待确认事项",
      "Prepare a decision memo with costs, risks and open points.",
    ],
    build: [
      "把重复报表和文档导出做成可复跑流程",
      "Automate repeatable report and document exports.",
    ],
    visual: [
      "制作客户提案 PPT，用图表呈现选择和取舍",
      "Create client slides showing options and tradeoffs.",
    ],
    verify: ["逐项核对报价单、汇总表和交付清单", "Cross-check quotes, totals and deliverables."],
    reason: [
      "核验 Excel 公式和费用假设，做情景比较",
      "Audit spreadsheet formulas and compare expense scenarios.",
    ],
    quick: ["从会议纪要提取行动项、负责人和期限", "Extract action items, owners and deadlines."],
    write: [
      "按对象起草邮件、提案与会议纪要",
      "Draft audience-specific emails, proposals and minutes.",
    ],
    assets: ["核对交付文件版本和附件清单", "Verify deliverable versions and attachments."],
  },
  education: {
    investigate: [
      "诊断误区，设计能检验理解的追问",
      "Identify misconceptions and design follow-up questions.",
    ],
    build: [
      "制作可调参数的教学演示，给出使用步骤",
      "Build an interactive lesson with adjustable parameters.",
    ],
    visual: [
      "用分步图示、动画和课件解释抽象概念",
      "Explain concepts with diagrams, animation and slides.",
    ],
    verify: ["检查题干、答案、评分标准是否一致", "Compare questions, answers and marking guides."],
    reason: [
      "给出两种解法，用极端例子检查适用条件",
      "Compare two solutions and test limiting cases.",
    ],
    quick: ["把讲义拆成复习卡和小测题", "Turn notes into flashcards and short quizzes."],
    write: [
      "按年级改写讲解，配例题与常见错误",
      "Adapt explanations to level with examples and common errors.",
    ],
    assets: ["整理课件、插图和练习的对应关系", "Match lesson materials to figures and exercises."],
  },
  data: {
    investigate: [
      "区分相关性与因果，检查偏差和替代解释",
      "Check bias and alternatives to causal explanations.",
    ],
    build: [
      "编写 SQL 和数据处理流程，核验连接前后行数",
      "Build SQL pipelines and reconcile row counts after joins.",
    ],
    visual: [
      "做前端数据看板，注明口径、单位和异常区间",
      "Build a frontend dashboard with definitions, units and outliers.",
    ],
    verify: [
      "对照原始行检查图表、筛选器和导出值",
      "Check charts, filters and exports against raw rows.",
    ],
    reason: [
      "复算分组与加权结果，查空值和重复计数",
      "Verify weighting, nulls and double counting.",
    ],
    quick: ["按模板清洗字段，单列无法解析的数据", "Clean fields and list unparseable values."],
    write: ["把分析结论写成摘要，交代样本局限", "Summarize findings and sample limits."],
    assets: ["建立文件和字段字典，核对数据版本", "Catalog datasets, fields and versions."],
  },
};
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
  profile: CoreWorkProfile = "general",
  translate?: (source: string) => string,
) {
  const id =
    nativeHarness && driver === "acpRegistry" ? routingId(model.slug) : relayModelId(model.slug);
  const preset = models.get(id);
  if (!preset || (preset.specialty !== "assets" && !advertised(driver, id))) return undefined;
  const render = ([zh, en]: Guidance) => (translate ? translate(en) : zh);
  const note = render(preset.note);
  if (profile === "general") return note;
  const example = assignments[profile][preset.specialty];
  return note + (note === preset.note[0] ? "。" : " ") + render(example);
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
  profile: CoreWorkProfile = "general",
  ...preferences: ReadonlyArray<string | null | undefined>
) {
  const descriptor = coreReasoningDescriptor(model);
  if (descriptor?.type !== "select") return undefined;
  const preset = model.slug ? models.get(routingId(model.slug)) : undefined;
  const analytical = profile === "research" || profile === "data";
  const recommended =
    preset?.effort === "medium" &&
    analytical &&
    (preset.specialty === "build" || preset.specialty === "reason")
      ? "high"
      : preset?.effort;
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
  ["调试", "debug", "debugging", "回归", "regression", "排错"],
  ["数学", "推导", "math", "公式"],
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

export function coreGuidanceMatches(note: string, term: string) {
  const needle = coreRoutingText(term).toLowerCase();
  const pattern = specialtyByName.get(needle);
  return pattern
    ? pattern.test(coreRoutingText(note))
    : note.toLowerCase().includes(term.toLowerCase());
}

export function coreModelVisible(
  model: Pick<ServerProviderModel, "slug" | "isCustom">,
  hidden?: readonly string[],
) {
  return model.isCustom || !hidden?.includes(model.slug);
}
