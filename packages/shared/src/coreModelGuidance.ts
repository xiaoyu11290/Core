import type { ServerProviderModel } from "@t3tools/contracts";

type Preset = {
  effort: "low" | "medium" | "high";
  bounded: boolean;
};
const models = new Map<string, Preset>();
function register(ids: readonly string[], effort: Preset["effort"], bounded = false) {
  for (const id of ids) models.set(id, { effort, bounded });
}

register(
  [
    "gpt-6.3-astra",
    "gpt-6.2-astra",
    "gpt-6-astra",
    "gpt-5.5",
    "gpt-5.3-codex",
    "gpt-5.2-codex",
    "gpt-5.1-codex-max",
    "claude-fable-5-2",
    "claude-fable-5-1",
    "claude-fable-5",
    "claude-opus-5",
    "claude-opus-4-8",
    "claude-opus-4-7",
    "claude-opus-4-6",
    "claude-opus-4-5",
    "claude-sonnet-5-5",
    "gemini-4-neon",
    "gemini-4-carbon",
    "gemini-4-argon",
    "gemini-pro-orchestrator-neon",
    "gemini-pro-orchestrator",
    "gemini-pro-orchestrator-argon",
    "gemini-pro-orchestrator-g1-pro",
    "gemini-3.1-pro",
    "gemini-3-pro",
    "gemini-2.5-pro",
    "deepseek-v4-pro",
    "deepseek-r1",
    "deepseek-reasoner",
    "minimax-m2.7",
    "qwen4-35b-a3b",
    "qwen4-max",
    "qwen4-max-preview",
    "qwen3.8-max",
    "qwen3.6-max",
    "qwen3-max",
    "glm-5.4",
    "glm-5.3",
    "glm-5.2",
    "glm-5.1",
    "kimi-k3",
    "kimi-k2.6",
    "mimo-v2-pro",
    "mimo-v2.5-pro",
    "mimo-v2.6-pro",
    "grok-4.5",
    "grok-4.6",
    "grok-4.7",
    "minimax-m4",
    "kimi-k3.1-pro",
    "kimi-k3.1-pro-highspeed",
    "kimi-k2.7-code",
    "kimi-k2.7-code-highspeed",
    "qwen3.8-27b",
    "qwen3.8-2.4t-a95b",
    "step-5-preview",
    "step-5",
  ],
  "high",
);
register(
  [
    "gpt-6.2-sol",
    "gpt-6.1-terra",
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.4",
    "gpt-5.2",
    "gpt-5.1",
    "claude-opus-5-5",
    "claude-sonnet-5",
    "claude-sonnet-4-6",
    "claude-sonnet-4-5",
    "claude-sonnet-4",
    "gpt-oss-120b-medium",
    "gpt-oss-120b",
    "deepseek-v3-2-volc",
    "deepseek-v3.2",
    "deepseek-v3.1",
    "minimax-m3.1-flash",
    "minimax-m3",
    "minimax-m2.5",
    "minimax-m2.1",
    "minimax-m2",
    "qwen3.7-plus",
    "qwen3.6-plus",
    "qwen3.5-plus",
    "qwen3.5-397b-a17b",
    "qwen3.6-35b-a3b",
    "qwen3.5-35b-a3b",
    "qwen-plus",
    "qwen3-coder-next",
    "qwen3-coder-plus",
    "qwen3-coder-480b-a35b-instruct",
    "qwen3-coder-30b-a3b-instruct",
    "glm-5",
    "glm-4.7",
    "glm-4.6",
    "kimi-k2.5",
    "kimi-k2",
    "kimi-k2-thinking",
    "doubao-seed-evolving",
    "doubao-seed-2.0-pro",
    "glm-5v-turbo",
    "longcat-2.5",
    "nemotron-3.5-super-vl",
  ],
  "medium",
);
register(
  [
    "gpt-6-luna",
    "gpt-5.6-luna",
    "gpt-5.4-nano",
    "claude-haiku-4-5",
    "gemini-3-flash",
    "gemini-2.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-2.5-flash-lite",
    "glm-5.3-flash",
    "glm-4.7-flash",
    "mimo-v2-flash",
    "mimo-v2.6-flash",
    "hunyuan",
    "hy",
    "hy3",
    "hy4",
    "hy4std",
    "hy4-preview",
    "hy4flash",
    "hy4-flash",
    "nemotron-3.5-lightning",
  ],
  "low",
  true,
);
register(
  [
    "gpt-5.4-mini",
    "claude-haiku-5-5",
    "gemini-3.8-flash",
    "gemini-3.5-flash",
    "qwen3.8-flash",
    "qwen3.6-flash",
  ],
  "medium",
  true,
);
register(["gemini-4-hydrogen"], "low");
register(["deepseek-v4.1-flash", "deepseek-flash", "deepseek-v4-flash"], "high", true);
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
  if (preset.bounded || boundedIds.has(id)) return "bounded";
  return "delivery";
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
    "作文",
    "诗歌",
    "文章",
    "润色",
    "proofread",
    "copyedit",
    "撰写",
    "起草",
    "创作",
    "故事",
    "小说",
    "诗词",
    "邮件",
    "story",
    "lyrics",
    "fiction",
    "poetry",
    "poem",
    "essay",
    "email",
    "letter",
    "draft",
    "compose",
    "writing",
    "prose",
    "文案",
    "copywriting",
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
  [
    "编程",
    "代码",
    "程序开发",
    "程序设计",
    "coding",
    "code",
    "programming",
    "python",
    "typescript",
    "javascript",
    "c++",
    "java",
    "rust",
    "golang",
    "regex",
    "bash",
    "syntax",
    "traceback",
  ],
  [
    "搜索",
    "搜集",
    "收集资料",
    "联网",
    "查证",
    "找资料",
    "找出处",
    "公开资料",
    "原始出处",
    "来源",
    "事实问答",
    "知识问答",
    "核对来源",
    "核实来源",
    "资料整理",
    "查找",
    "查资料",
    "检索",
    "查询",
    "找来源",
    "search",
    "web search",
    "lookup",
    "look up",
    "fact checking",
    "sources",
    "fact check",
  ],
  ["翻译", "英译", "中译英", "英译中", "译成", "译为", "translate", "translation"],
  [
    "改写",
    "润色",
    "校对",
    "编辑文字",
    "rewrite",
    "rephrase",
    "editing",
    "proofread",
    "copyedit",
    "revise",
    "polish",
    "grammar",
  ],
  ["摘要", "总结", "精简", "概括", "summarize", "summarise", "summary", "condense"],
  ["逻辑", "推理", "证明", "推断", "推论", "reasoning", "logic", "logical", "proof", "prove"],
  ["提取", "抽取", "抽出", "extract", "extraction"],
  ["分类", "归类", "classify", "categorize", "classification"],
  ["格式转换", "转换格式", "convert formats", "文件转换"],
  ["训练脚本", "训练入口", "训练代码", "training scripts", "training script"],
  ["消融", "ablation", "ablations"],
  ["报错", "error", "errors"],
  [
    "数学",
    "推导",
    "math",
    "公式",
    "等式",
    "方程",
    "求解",
    "概率",
    "几何",
    "代数",
    "体积",
    "面积",
    "三角形",
    "函数值",
    "不等式",
    "求和",
    "数列",
    "矩阵",
    "多项式",
    "equation",
    "equations",
    "formula",
    "formulas",
    "probability",
    "calculate",
    "calculus",
    "polynomial",
    "theorem",
    "algebra",
    "geometry",
  ],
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
    .map((word) => word.replace(/[.+]/g, "\\$&"));
  return {
    group,
    pattern: new RegExp(han.join("|") + "|\\b(?:" + english.join("|") + ")(?![a-z0-9_])", "i"),
  };
});
const specialtyByName = new Map(
  matchers.flatMap(({ group, pattern }) => group.map((name) => [name, pattern] as const)),
);

export function coreGuidancePhrases(words: readonly string[]) {
  const phrases: string[] = [];
  for (const word of words) {
    const last = phrases.at(-1);
    const pair = last && last + " " + word;
    if (pair && specialtyByName.has(pair)) phrases[phrases.length - 1] = pair;
    else phrases.push(word);
  }
  return phrases;
}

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
    /(?:不做|不负责|不适合|不擅长|不要|不用于|不接|不写|不处理|不含|勿用|禁止|排除|\b(?:not for|do not|don't|except|avoid|never)\b)[^。！？；，,;\n.!?]*/giu,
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

const requestedActions = [
  [
    "编程",
    /(?:重?写|开发|实现|修改|重构|修复|改成|改为)[^，。！？\n]{0,24}(?:代码|程序|脚本|函数|组件|接口|算法|bug)|\b(?:implement|refactor|debug|(?:write|build|create|fix|rewrite)\b[^.!?\n]{0,40}\b(?:function|script|code|program|class|component|bug|utility))\b/iu,
  ],
  ["翻译", /翻译|译[成为]|英译中|中译英|翻成\p{Script=Han}{1,6}[语文]|\btranslate\b/iu],
  [
    "润色",
    /润色|改写|重写|校对|优化措辞|(?:改|写|说)得[^，。！？\n]{0,10}(?:自然|通顺|口语|好读|简洁)|\b(?:rewrite|rephrase|edit|revise|proofread|polish|correct the grammar)\b/iu,
  ],
  [
    "摘要",
    /总结|概括|写摘要|做摘要|精简|\b(?:summari[sz]e|condense|(?:give|write|provide) (?:a |me a )?summary)\b/iu,
  ],
  [
    "格式转换",
    /(?:各放|各占|分别占)\s*[一两三四五六七八九十\d]+\s*[列行]|(?:整理|排|列|拆|转(?:换)?|存|导出|输出|录入)[成为到]?\s*(?:[一两三四\d]+[张个份列行]\s*)?(?:表格|列表|清单|表(?=$|[，。！？、\s])|\b(?:jsonl?|csv|tsv|xml|ya?ml|xlsx?|markdown)\b)|\b(?:convert|format|export|turn)\b[^\n.!?]{0,48}\b(?:to|into|as) (?:an? )?(?:jsonl?|csv|tsv|xml|ya?ml|xlsx?|markdown|table)\b/iu,
  ],
  ["提取", /提取|抽取|抽出|照录|逐字录入|摘录|\bextract\b/iu],
  [
    "分类",
    /分类|归类|分成[^，。！？\n]{0,32}[两二三四五六七八九十\d]类|\b(?:classify|categorize)\b/iu,
  ],
  [
    "搜索",
    /联网|查证|查找|检索|搜索|搜集|查(?:一下|资料)|公开资料|找出.{0,8}(?:来源|链接)|\b(?:search (?:for|the web)|look up|find sources|who (?:is|are|was|were|wrote)|when (?:was|did|were)|where (?:is|was|are|were))\b/iu,
  ],
  [
    "逻辑",
    /(?:推导|推理|解题)(?:过程|步骤|思路|答案)|(?:选出|判断)[^，。！？\n]{0,8}(?:结论|正误|对错|正确答案)|(?:给出|写出|说明)[^，。！？\n]{0,8}(?:解法|推理|证明)|\b(?:deduce|prove that|reason step by step)\b/iu,
  ],
  [
    "写作",
    /撰写|起草|创作|写(?:一|篇|个|封|份|段|首|出|下|文|稿)|\b(?:write|compose|draft|craft)\b/iu,
  ],
  [
    "数学",
    /求解|计算(?!机)|算一下|算出|求.{0,8}(?:概率|面积|长度)|\b(?:calculate|solve|compute)\b/iu,
  ],
] as const;

function requestedAction(lead: string) {
  let first = Infinity;
  let action: string | undefined;
  for (const [specialty, pattern] of requestedActions) {
    const index = lead.search(pattern);
    if (index >= 0 && index < first) {
      first = index;
      action = specialty;
    }
  }
  return action;
}

const directedRequest =
  /^\s*(?:请|麻烦|帮我|帮忙|只(?:要|需)|我(?:只)?(?:要|需要|想)|(?:please|can you|could you|i need)\b)/iu;

function questionQuantityCount(text: string) {
  // Don't count dates or a quoted reference following the question as operands.
  const question = text.split(/[?？]/u, 1)[0] ?? "";
  if (
    !/多少|几(?:个|本|次|元|天|小时|分钟|秒|米|倍|人|件|箱)|\bhow (?:many|much|long|far|fast|old)\b|\bwhat (?:percentage|fraction|amount)\b/iu.test(
      question,
    )
  )
    return undefined;
  const quantities = question
    .replace(/(?<!\d)(?:19|20)\d{2}(?!\d)/gu, " ")
    .match(
      /\d+(?:[.,]\d+)*|[一二两三四五六七八九十百千万](?=[个位本张次元天秒米倍人件箱]|小时|分钟)|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|twice|double|triple|half|quarter)\b/giu,
    );
  return quantities?.length ?? 0;
}

function omitExcludedWork(clause: string) {
  // A constraint can be followed by the actual request without a comma.
  const next = clause.search(/的(?:前提|情况)下|只(?:需|要|做|写|查|把|整理|提取|翻译)/u);
  return next < 0 ? " " : " " + clause.slice(next);
}

// Rank the requested operation above the subject of quoted or attached material.
export function coreRoutingRequest(text: string) {
  const unfenced = text.replace(/(```|~~~)[\s\S]*?(?:\1|$)/gu, "\n");
  const hasSnippet = unfenced !== text;
  // A pasted log often comes before the actual request. Keep both ends, outside code fences.
  const long = unfenced.length > 4096;
  const sample = long ? unfenced.slice(0, 3072) + "\n" + unfenced.slice(-1024) : unfenced;
  const positive = sample
    .toLowerCase()
    .replace(
      /(?:不需要|不要(?!只)|无需|不必|不用|请勿|不(?:计算(?!机)|做|写|改|解题|推导|翻译|联网|提取)|(?<![分识区])别(?:用|让|做|写|改|算|查|搜|翻译)|\b(?:do not|don't|without)\b)[^，。！？；,;\n.!?]*/giu,
      omitExcludedWork,
    );
  const prose = positive.replace(/`[^`\n]+`/gu, " ");
  const lead = (
    long ? prose.slice(0, 320) + "\n" + prose.slice(-320) : prose.slice(0, 320)
  ).replace(
    /关于|介绍|描述|解释|\b(?:about|on|for|explaining|explanation|description|describing|regarding)\b/giu,
    "\n",
  );
  // A separate request after pasted material may override verbs inside the material.
  const body = prose.trimEnd();
  const lastBreak = body.lastIndexOf("\n");
  const closing = lastBreak >= 0 ? body.slice(lastBreak + 1).trim() : "";
  const closingRequest = closing.length <= 320 && directedRequest.test(closing);
  const introduced =
    directedRequest.test(prose) ||
    /下列|以下|下面|如下|\b(?:the following|below)\b/iu.test(prose.split("\n", 1)[0] ?? "");
  const refersBack =
    /这[条句话段份]|上(?:面|文|述)|前面|\b(?:above|this (?:sentence|instruction|request))\b/iu.test(
      closing,
    );
  const actionAtEnd =
    closingRequest && (!introduced || refersBack) ? requestedAction(closing) : undefined;
  let action = actionAtEnd ?? requestedAction(lead);
  const quantities = action ? undefined : questionQuantityCount(prose);
  if (
    !action &&
    (/\d\s*(?:[+÷×*/^=]|%\s*of)\s*\d|∫|[a-z]\(x\)\s*=/iu.test(lead) ||
      (quantities ?? 0) >= 2 ||
      (/\d/u.test(lead) &&
        /有多少种|等于多少|一共多少|\bhow many (?:ways|different)\b/iu.test(lead)))
  )
    action = "数学";
  const diagnostic =
    /报错|故障|崩溃|复现步骤|\b(?:traceback|stack trace|regression|exception|[a-z]+error|crash(?:es|ed)?|fail(?:s|ed)? (?:when|with|to)|expected behavior|steps to reproduce)\b/iu.test(
      prose,
    );
  if (!action && diagnostic) action = "调试";
  const topics = coreAssignmentTopics(hasSnippet ? prose + " 代码" : prose);
  if (
    !action &&
    !topics.length &&
    (quantities === 0 ||
      /有哪些|是什么|在哪(?:里|儿)|\b(?:what (?:is|are|was|were)|where can|in what year)\b/iu.test(
        lead,
      ))
  )
    action = "搜索";
  return {
    sample,
    positive,
    prose,
    topics,
    actionPattern: action ? specialtyByName.get(action) : undefined,
  };
}

export function coreModelVisible(
  model: Pick<ServerProviderModel, "slug" | "isCustom">,
  hidden?: readonly string[],
) {
  return model.isCustom || !hidden?.includes(model.slug);
}
