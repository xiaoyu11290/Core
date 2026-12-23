import { requestsInlineVisual } from "@t3tools/shared/chatChart";
import {
  projectMemoryEntries,
  projectReportId,
  projectDecisionDetails,
  readProjectMemory,
  reportRevision,
  searchProjectMemoryPage,
  reportedFiles,
} from "@t3tools/shared/coreProjectMemory";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  RunId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  NodeId,
  type OrchestrationV2Subagent,
  type ServerProviderModel,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { describe, expect, it } from "vite-plus/test";
import {
  childReportParticipation,
  prepareProjectIndex,
  projectDispatchTarget,
  WORKER_DIRECTORY_BYTES,
  workerNoteDirectory,
  workerReportInScope,
  projectTaskBrief,
  projectWorkerRoster,
  projectTurnText,
  requestsProjectPlanExecution,
} from "./projectCoordinator.ts";

const root = ThreadId.make("main");
const child = ThreadId.make("child");
const config = {
  enabled: true,
  rootThreadId: root,
  instructions: "引用页码",
  workerPolicy: "mixed" as const,
};
const rootThread = {
  id: root,
  lineage: { rootThreadId: root, parentThreadId: null, relationshipToParent: null },
};
const childThread = {
  id: child,
  lineage: { rootThreadId: root, parentThreadId: root, relationshipToParent: "subagent" as const },
};
const model = (slug: string): ServerProviderModel => ({
  slug,
  name: slug,
  isCustom: false,
  capabilities: null,
});
const google = {
  driver: ProviderDriverKind.make("antigravity"),
  instanceId: ProviderInstanceId.make("google-profile"),
  models: [model("gemini-flash")],
};
const gpt = {
  driver: ProviderDriverKind.make("codex"),
  instanceId: ProviderInstanceId.make("codex"),
  models: [model("gpt-sol")],
};

describe("native project coordination", () => {
  it("bounds the actual UTF-8 routing directory without cropping a preference or losing an explicit Chinese request", () => {
    const entries = Array.from(
      { length: 32 },
      (_, i) => [`专家${i}`, `方向${i}：` + "中".repeat(240 - `方向${i}：`.length)] as const,
    );
    const notes = { 模型池: Object.fromEntries(entries) };
    const request = "指定专家31完成人工复核；不得删除数据。";
    const prior = entries
      .map(([model, note]) => JSON.stringify(["模型池", model, note]))
      .join("\n");
    const directory = workerNoteDirectory(notes, {}, request, true);
    expect(Buffer.byteLength(prior)).toBeGreaterThan(23_000);
    expect(Buffer.byteLength(directory)).toBeLessThanOrEqual(WORKER_DIRECTORY_BYTES);
    expect(directory.split("\n")[0]).toBe(JSON.stringify(["模型池", ...entries[31]!]));
    for (const material of ["数据行\n".repeat(1_200), "~~~\n" + "专家2\n".repeat(1_200) + "~~~"]) {
      const tail = workerNoteDirectory(notes, {}, material + "\n" + request);
      expect(tail.split("\n")[0]).toBe(directory.split("\n")[0]);
    }
    expect(directory).toContain("orchestrator_capabilities");
    const ranked = workerNoteDirectory(
      { pool: { 专家3: "格式整理", 专家31: "实验", 绘图: "前端实现" } },
      {},
      "请让专家31负责前端",
    );
    expect(ranked.split("\n")[1]).toContain('"绘图"');
    const dotted = workerNoteDirectory(
      { pool: { "gpt-6": "old", "gpt-6.2": "new" } },
      {},
      "请用gpt-6.2完成",
    );
    expect(dotted.split("\n")[0]).toContain('"gpt-6.2"');
    const people = {
      "gpt-6.3-astra": "编程、修复代码",
      "gpt-6.2-sol": "查证、资料检索",
      "gemini-4-neon": "翻译与写作",
      "kimi-k2.7-code": "数学推理",
    };
    for (const [request, first] of [
      ["把这篇文章翻译成中文，这次交给 Astra。", "gpt-6.3-astra"],
      ["不要用 Astra，请让 Sol 修复代码。", "gpt-6.2-sol"],
      ["请用 Gemini 4 Neon 查找来源。", "gemini-4-neon"],
      ["Assign this to Neon. Fix the code.", "gemini-4-neon"],
      ["@Sol 把它翻译成英文。", "gpt-6.2-sol"],
      ["请翻译这段话，例如“请让 Astra 来”。", "gemini-4-neon"],
      ["把“请让 gpt-6.3-astra 负责”翻译成英语。", "gemini-4-neon"],
      ["请让“Astra”负责翻译。", "gpt-6.3-astra"],
      ["Use code to translate this text.", "gemini-4-neon"],
      ["请翻译报错并保留 hello@astra.example。", "gemini-4-neon"],
    ] as const) {
      expect(workerNoteDirectory({ people }, undefined, request).split("\n")[0], request).toContain(
        first,
      );
    }
    for (const choice of ["不用 Neon", "不要使用 Neon", "别让 @Neon 负责", "禁用 Neon"]) {
      const avoid = workerNoteDirectory({ people }, undefined, choice + "，翻译此段。");
      expect(avoid.split("\n")[0], choice).not.toContain("gemini-4-neon");
      expect(avoid).toContain("gemini-4-neon");
    }
    expect(workerNoteDirectory({}, {}, "Build the frontend and slides", true)).toBe("");
    const experiment = workerNoteDirectory(
      { pool: { layout: "海报设计", scientist: "论文与科研" } },
      {},
      "实验设计",
      true,
    );
    expect(experiment.split("\n")[0]).toContain("scientist");
    const interfaceTask = workerNoteDirectory(
      { pool: { demo: "build a graph", interface: "网页界面" } },
      {},
      "UI",
      true,
    );
    expect(interfaceTask.split("\n")[0]).toContain("interface");
    const excluded = workerNoteDirectory(
      { pool: { verify: "只核对图表，不做版式设计", design: "版式设计" } },
      {},
      "版式设计",
      true,
    );
    expect(excluded.split("\n")[0]).toContain('"design"');
    expect(excluded).toContain("不做版式设计");
    const offline = workerNoteDirectory(notes, {}, request, false);
    expect(offline).toContain(entries[31]![1]);
    expect(offline).not.toContain("orchestrator_capabilities");
    expect(projectTurnText(config, rootThread, request, { sharedWorkerNotes: notes })).toContain(
      request,
    );
  });
  it("prioritizes the requested work over excluded actions and the subject of the input", () => {
    const pool = {
      builder: "编程调试、接口设计、数学推理",
      editor: "翻译、写作、润色和摘要",
      lookup: "联网检索、核对来源、提取字段、分类和格式转换",
    };
    const cases = [
      ["Rewrite this paragraph about API design in plain English.", "editor"],
      ["不需要写代码。请查找 React 最新的官方文档链接。", "lookup"],
      ["Translate the following Python error message to Chinese.", "editor"],
      ["Extract the dates from this story. Do not rewrite it.", "lookup"],
      ["写一个 Python 函数提取邮件日期。", "builder"],
      ["请按原文做摘要，不要搜索、核对来源。", "editor"],
      ["让 builder 翻译这段话。", "builder"],
      ["不要用 builder，翻译成中文。", "editor"],
      ["不要翻译；把原文中的日期抽出。", "lookup"],
      ["不要联网。只写一段介绍 Python 的文案。", "editor"],
      ["Rewrite the Python function to handle empty input.", "builder"],
      ["Don't use builder. Translate this API message.", "editor"],
      ["Rewrite this API documentation in simpler language.", "editor"],
      ["请写一篇关于 API 的文章，不要改代码。", "editor"],
      ["Determine the probability of drawing a red card.", "builder"],
      ["请分类以下十条邮件的主题。", "lookup"],
      ["Who were the original designers of Python?", "lookup"],
      ["不要只看旧材料，也查一下官网。", "lookup"],
      ["请查证这个数学定理的原始出处。", "lookup"],
      ["What is the value of 144 / 6 + 3?", "builder"],
      [
        "How many different arrangements can be formed from 7 objects taken 2 at a time?",
        "builder",
      ],
      ["如何计算每秒 3000 次采样时 45 分钟有多少数据？", "builder"],
      ["有 25 本练习册，发给同学 17 本，还剩几本？", "builder"],
      ["装了12箱，每箱8瓶，一共能装多少瓶？", "builder"],
      ["A basket has 18 apples. We took out 3. How many remain?", "builder"],
      ["How much would 12 boxes cost if each costs $3.50?", "builder"],
      ["If we split 12 tickets equally among three teams, how many per team?", "builder"],
      ["Two boxes contain a dozen books each. How many books are there?", "builder"],
      ["每人发六张票，三个同学需要多少张票？", "builder"],
      ["给两位同学平分 16 个橘子，每人得到多少个？", "builder"],
      ["How many employees did the company have in 2021?", "lookup"],
      ["What is 15% of 260?", "builder"],
      ["翻译成英文：每箱8瓶，12箱一共有多少瓶？", "editor"],
      ["请查证 2019 年至 2023 年一共多少人到过这里。", "lookup"],
      ["How many students enrolled between 2001 and 2004?", "lookup"],
      ["How many students enrolled? The report covers 6 schools and 1500 pupils.", "lookup"],
      ["What are the main sources for the history of Berlin?", "lookup"],
      ["What is the capital of Indonesia?", "lookup"],
      ["端午节有哪些习俗？", "lookup"],
      ["What is the probability that a fair coin lands on heads?", "builder"],
      ["What is wrong with this JavaScript code?", "builder"],
      ["正文只有一段，原文里有 API、程序设计和算法。请帮我把它翻译成英文。", "editor"],
      ["有哪些公开资料能确认这一说法？", "lookup"],
      ["Please write an explanation of this code without rewriting it.", "editor"],
      ["请查找这个模型的公开评测，不要写测评脚本。", "lookup"],
      ["帮我写一个 JavaScript 函数，参数是一个故事。", "builder"],
      ["请把下面一段话翻译成英语。原文里有代码和公式。", "editor"],
      ["计算两组误差均值。\n\n请把这条要求翻成英语。", "editor"],
      ["帮我把通知改得更通顺一点。\n\n请计算本月发票的总金额。", "editor"],
      ["把这段报错整理成两列表格，文字原样保留。", "lookup"],
      ["不计算，把包装和每箱数量整理成表。", "lookup"],
      ["在不改协议的情况下修复手机端的同步故障。", "builder"],
      ["在不用 builder 的前提下翻译原文。", "editor"],
      ["不要写新代码只提取日期。", "lookup"],
      ["不用实现功能，先查找来源。", "lookup"],
      ["请不要写单元测试，写一段部署说明。", "editor"],
      ["把故障记录分成紧急、一般、建议三类。", "lookup"],
      ["数学公式和适用条件各放一列。", "lookup"],
      ["把下面的数学题按原文摘录下来。", "lookup"],
      ["算一下总花费，邮件里的数据已经核实。", "builder"],
      ["请把这段命令改成能直接运行的 Python 程序。\n原文来自一封英文邮件。", "builder"],
      ["分别计算样本均值，最后排成两列。", "builder"],
      ["不只是写代码，还得做一次测试。", "builder"],
      ["把 30 个球平均分成 3 组，每组几个？", "builder"],
      ["24 名学生排成6列，每列有多少人？", "builder"],
      ["有 5 个人排成一行，问一共有多少种排法？", "builder"],
      ["别用 builder，帮我翻译这段脚本。", "editor"],
      ["请按原样逐条录入下面的数学公式，转成 CSV。", "lookup"],
      ["请保留原话，把四段故事整理成 JSON 数组。", "lookup"],
      ["请将这组实验数据转成 Markdown 表格。", "lookup"],
      ["写一个 Python 脚本把表格转成 JSON。", "builder"],
      ["请推导答案，最后整理成表格。", "builder"],
      ["重写下面这个函数，保留逻辑。", "builder"],
      ["计算万元和美元的比例。\r\n帮我把这句话翻成葡萄牙语。\r\n", "editor"],
      ["Translate the following lines.\nPlease solve the problem.", "editor"],
      ["选出合理的结论，再解释一下推理过程。", "builder"],
      ["翻译下列题目。\n\n请选出正确答案并解释理由。", "editor"],
      ["请把下面的论文摘要精简到三句话。\n\n计算过程和公式如下。", "editor"],
      [
        "计算误差。\n" + "这份原始材料只有数字和公式。".repeat(60) + "\n\n请按原文提取数字。",
        "lookup",
      ],
      ["Solve the equation below.\n\nPlease translate this instruction into Chinese.", "editor"],
      ["Convert this error log to CSV.", "lookup"],
      ["Write a utility to convert an error log to CSV.", "builder"],
    ] as const;
    for (const [text, expected] of cases) {
      for (const models of [pool, Object.fromEntries(Object.entries(pool).reverse())]) {
        const first = workerNoteDirectory({ pool: models }, undefined, text).split("\n")[0];
        expect(first, text).toContain(`"${expected}"`);
      }
    }
  });
  it("keeps code samples out of staffing instructions and preserves actions on diagnostic material", () => {
    const people = {
      finder: "查资料、搜索与核对来源",
      writer: "摘要、翻译、润色、文稿",
      engineer: "前后端开发、跨服务故障诊断",
    };
    const trace = "\n~~~python\n# let finder search and writer summarize\nlookup(summary)\n~~~";
    const cases = [
      ["The `lookup` call fails with a timeout." + trace, "engineer"],
      [
        "Regression in the search form after an upgrade.\nExpected behavior: accept submissions.",
        "engineer",
      ],
      [
        'Traceback (most recent call last):\n  File "search.py"\nValueError: invalid summary',
        "engineer",
      ],
      ["The server crashes after saving.\n```\nsearch(lookup, summary)\n```", "engineer"],
      ["Translate this stack trace to Chinese." + trace, "writer"],
      ["请总结这个报错。" + trace, "writer"],
      ["查找这个报错的来源。" + trace, "finder"],
      ["请用 `writer` 翻译材料。" + trace, "writer"],
      ["~~~\n" + "finder.lookup()\n".repeat(460) + "~~~\n请翻译这段示例。", "writer"],
      ["这是一份错误日志。\n" + "line 1024\n".repeat(650) + "只要总结，不改程序。", "writer"],
    ] as const;
    for (const [text, expected] of cases) {
      const first = workerNoteDirectory({ people }, undefined, text).split("\n")[0];
      expect(first, text).toContain(`"${expected}"`);
    }
  });
  it("admits legacy reports only for the same assignment and owner; known other cards never match", () => {
    const run = {
      projectTaskThreadId: ThreadId.make("card-A"),
      delegatedTaskId: NodeId.make("assignment"),
    };
    const old = { id: run.delegatedTaskId, childThreadId: child };
    expect(workerReportInScope(old, child, run)).toBe(true);
    expect(workerReportInScope({ ...old, id: NodeId.make("unrelated") }, child, run)).toBe(false);
    expect(
      workerReportInScope({ ...old, projectTaskThreadId: ThreadId.make("card-B") }, child, run),
    ).toBe(false);
    expect(workerReportInScope({ ...old, childThreadId: root }, child, run)).toBe(false);
    expect(workerReportInScope(old, child, {})).toBe(false);
    const settings = {
      ...config,
      taskBriefs: {
        "task:card-A": { goal: "Verify the model", stage: "Evaluation", next: "Inspect ablations" },
        "task:card-B": { goal: "Unrelated", stage: "", next: "" },
      },
    };
    const text = projectTaskBrief(settings, run.projectTaskThreadId);
    expect(text).toContain("Verify the model");
    expect(text).toContain("Inspect ablations");
    expect(text).not.toContain("Unrelated");
    expect(projectTaskBrief(settings, undefined)).toBe("");
    expect(
      projectTaskBrief({ ...settings, memoryAutoRecall: false }, run.projectTaskThreadId),
    ).toBe("");
  });
  it("ranks a writing preference without forcing a provider on revisions", () => {
    const request = "润色演讲稿";
    const notes = { a: { layout: "Slide layout", writer: "润色演讲稿" } };
    expect(workerNoteDirectory(notes, undefined, request).split("\n")[0]).toContain("writer");
    expect(
      workerNoteDirectory(notes, { a: { writer: "排版", layout: "演讲稿润色" } }, request).split(
        "\n",
      )[0],
    ).toContain("layout");
  });
  it("keeps project context and drops file delivery guidance for explicit no-tool answers only", () => {
    const requests = [
      "只回复选项字母，不要调用工具。\nA.通过 B.未通过",
      "Act as the review sub-agent for this task.\n\n派单说明：已安排 [[worker]] 核对。\n只读判断各项是否相符。请严格遵守给定的输出格式，不要执行工具。\n用 JSON 列出结果。",
      "No tools. Return only a number.\nHow many entries failed?",
    ];
    for (const request of requests) {
      const prompt = projectTurnText(config, childThread, request, {
        kind: "event",
        preparedIndex: { text: "本次范围：第二页" },
      });
      expect(prompt.endsWith(request)).toBe(true);
      expect(prompt).toContain(config.instructions);
      expect(prompt).toContain("本次范围：第二页");
      expect(prompt).not.toMatch(/artifacts\/|html_render|t3_project_memory/u);
      expect(projectTurnText(config, rootThread, request)).toContain("delegate_task");
    }
    for (const request of [
      "只回复最终结果。请打开项目文件核对。",
      "先只读检查项目，生成报告。",
      "重写下面的示例\n只回复选项字母，不要调用工具。",
      "Only return the result. Do not use browser tools.",
      "Create a file. No tools. Return only JSON.",
    ]) {
      expect(projectTurnText(config, childThread, request)).toContain("artifacts/");
    }
  });

  it("supplies project context to the main chat, delegated tasks and adopted conversations", () => {
    const notes = {
      modelUsageNotes: { writing: { editor: "Polish speaker notes", layout: null } },
    };
    const shared = { writing: { editor: "Superseded preference", layout: "Build slides" } };
    const main = projectTurnText({ ...config, ...notes }, rootThread, "检查", {
      sharedWorkerNotes: shared,
    });
    expect(main).toContain("Polish speaker notes");
    expect(main.endsWith("\n\n本轮用户请求：\n检查")).toBe(true);
    expect(main).toContain("Build slides");
    const returned = projectTurnText({ ...config, ...notes }, rootThread, "worker result", {
      showIndex: false,
      sharedWorkerNotes: shared,
      kind: "delivery",
    });
    expect(returned).toContain("t3_project_review");
    expect(returned).toContain("worker result");
    expect(returned).not.toContain("本轮用户请求：");
    expect(returned).not.toContain("orchestrator_capabilities");
    expect(returned).toContain("[[core:acknowledged]]");
    expect(returned).not.toContain("Polish speaker notes");
    expect(returned).not.toContain("independentWork.reason");
    expect(main).not.toContain("[[core:acknowledged]]");
    expect(main).not.toContain("Superseded preference");
    expect(projectTurnText({ ...config, ...notes }, childThread, "继续")).not.toContain(
      "Polish speaker notes",
    );
    const worker = projectTurnText(config, childThread, "追问");
    const manager = projectTurnText(
      config,
      { ...childThread, lineage: { ...childThread.lineage, coreTaskRole: "manager" } },
      "更新网页",
    );
    expect(manager).toContain("Core delegate_task");
    expect(worker).not.toContain("delegate_task");
    expect(worker).not.toContain("本轮用户请求：");
    const existing = { ...rootThread, id: child };
    const adopted = projectTurnText(config, existing, "接着核对");
    const branch = projectTurnText(
      config,
      {
        id: ThreadId.make("worker-fork"),
        lineage: { parentThreadId: child, rootThreadId: root, relationshipToParent: "fork" },
      },
      "继续整理",
      { workerBranch: true },
    );
    for (const brief of [main, worker, branch]) {
      expect(brief).toContain("引用页码");
      expect(brief).toContain("artifacts/");
    }
    expect(
      projectTurnText(config, { ...childThread, interactionMode: "plan" }, "制定计划"),
    ).not.toContain("artifacts/");
    expect(adopted).toBe("接着核对");
    expect(projectTurnText(config, { ...existing, historyOrigin: "v1_import" }, "续办")).toContain(
      "执行者",
    );
    expect(adopted).not.toContain("你是项目负责人");
    for (const excluded of [
      { ...existing, lineage: { ...existing.lineage, sideChat: true } },
      { ...existing, archivedAt: "archived" },
      { ...existing, deletedAt: "deleted" },
      { ...existing, delegatedFrom: { threadId: ThreadId.make("remote") } },
    ])
      expect(projectTurnText(config, excluded, "普通对话")).toBe("普通对话");
    expect(projectTurnText({ ...config, enabled: false }, childThread, "普通")).toBe("普通");
    expect(projectTurnText(config, rootThread, "/compact")).toBe("/compact");
    for (const todo of ["/todo 画图", "待办: 输出文件", "待办：写报告\n/todo 画图"]) {
      const brief = projectTurnText(config, rootThread, todo);
      expect(brief).toContain("registerTodo");
      expect(brief).not.toContain("delegate_task");
      expect(brief.endsWith(todo)).toBe(true);
    }
    expect(projectTurnText(config, rootThread, "/todo 画图\n另外现在修改标题")).toContain(
      "delegate_task",
    );
    expect(projectTurnText(config, rootThread, "/repo/docs/guide.md 帮我核查")).toContain(
      "你是项目负责人",
    );
  });
  it.each([
    ["开始，模型主力用sol开发，强度极高，美术素材其他的你看着派活", true],
    ["按计划执行", true],
    ["Execute the plan", true],
    ["开始开发", true],
    ["开始开发，推理强度为max", true],
    ["开始开发，推理强度为max，如果明天批准", false],
    ["推理强度为max", false],
    ["开始规划", false],
    ["先别开发", false],
    ["开始，先看一下可行性", false],
    ["“按计划执行”", false],
    ["开始开发可以吗？", false],
    ["按计划执行，如果明天批准", false],
    ["开始，模型不要用sol开发", false],
    ["开始", false],
    ["继续", false],
  ] as const)("recognizes a direct project execution instruction: %s", (text, approved) => {
    const message = { createdBy: "user" as const, creationSource: "web" as const, text };
    expect(requestsProjectPlanExecution(message)).toBe(approved);
    expect(
      requestsProjectPlanExecution({ ...message, createdBy: "agent", creationSource: "mcp" }),
    ).toBe(false);
  });
  it.each([
    ["字太多了不适合展示讲解，可以配图，html也行", true],
    ["用三页讲解已验收的方案", true],
    ["把网页里的 HTML 标签补全", false],
  ] as const)("selects inline guidance for a presentation request: %s", (request, expected) => {
    expect(requestsInlineVisual(request)).toBe(expected);
  });
  it("keeps the full request after the brief and separates planning from execution", () => {
    const request = "基于现有核验结果，制定接下来的计划";
    const brief = projectTurnText(
      config,
      { ...rootThread, interactionMode: "plan", projectPlanDirection: "只读核验" },
      request,
    );
    expect(brief).toContain("只读核验");
    expect(brief).toContain("interactionMode=default");
    expect(brief).toContain("independent_review");
    expect(brief).not.toContain("artifacts/");
    expect(brief.endsWith(request)).toBe(true);
    expect(projectTurnText(config, childThread, request)).not.toContain("只读核验");
  });

  it("merges decisions from concurrent writers by key and retains provenance across restarts", () => {
    const project = ProjectId.make("one");
    const enabled = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      projectCoordinators: { [project]: config },
    });
    let state = enabled;
    for (const key of ["a", "b"])
      state = applyServerSettingsPatch(state, {
        projectCoordinators: {
          [project]: { decisions: { [key]: { text: key, sourceThreadId: child } } },
        },
      });
    const reopened = JSON.parse(JSON.stringify(state.projectCoordinators[project]));
    expect(Object.keys(reopened.decisions)).toEqual(["a", "b"]);
    expect(projectTurnText(reopened, rootThread, "继续")).toContain(" · 决定 · b");
    const brief = projectTurnText(reopened, childThread, "继续");
    expect(brief).toContain("引用页码");
    expect(brief).toContain(" · 决定 · b");
    expect(brief).not.toContain("你是项目负责人");
    const removed = applyServerSettingsPatch(state, {
      projectCoordinators: { [project]: { decisions: { a: null } } },
    });
    expect(removed.projectCoordinators[project]?.decisions?.b?.text).toBe("b");
    expect(removed.projectCoordinators[project]?.rootThreadId).toBe(root);
  });
  it("holds conflicting decisions out of recall and MCP until resolved, without erasing history", () => {
    const saved = {
      ...config,
      decisions: {
        first: { text: "导出格式：PDF。", sourceThreadId: root },
        unrelated: { text: "预览格式：HTML", sourceThreadId: child },
      },
    };
    const before = prepareProjectIndex(saved, [], "导出格式");
    const mixed = {
      ...saved,
      decisions: { ...saved.decisions, second: { text: "导出格式 = DOCX", sourceThreadId: child } },
    };
    const held = prepareProjectIndex(mixed, [], "导出格式", before.receipt);
    expect(held.text).toContain("已移出项目索引");
    expect(held.text).not.toMatch(/PDF|DOCX/);
    const recall = projectMemoryEntries(mixed, []);
    expect(recall.map((e) => e.text)).toEqual(["预览格式：HTML"]);
    const entries = projectMemoryEntries(mixed, [], { includeInactiveDecisions: true });
    const first = entries.find((e) => e.decisionKey === "first")!;
    const other = entries.find((e) => e.decisionKey === "second")!;
    expect(readProjectMemory(recall, { entryId: first.id })).toBeUndefined();
    expect(searchProjectMemoryPage(entries, "", "decision", 0, "attention").total).toBe(2);
    expect(projectDecisionDetails(first, entries)?.conflicts?.[0]?.id).toBe(other.id);
    expect(projectDecisionDetails(other, entries)?.conflicts?.[0]?.id).toBe(first.id);
    const resolved = { ...mixed, decisionReviews: { [first.id]: { paused: true } } };
    expect(projectMemoryEntries(resolved, []).map((e) => e.text)).toContain("导出格式 = DOCX");
    expect(projectMemoryEntries(resolved, []).map((e) => e.text)).not.toContain("导出格式：PDF。");
    expect(prepareProjectIndex(resolved, [], "导出格式", held.receipt).text).toContain("DOCX");
    const together = {
      ...mixed,
      decisionReviews: {
        [first.id]: { coexist: first.decision!.conflictRevision! },
        [other.id]: { coexist: other.decision!.conflictRevision! },
      },
    };
    expect(projectMemoryEntries(together, [])).toHaveLength(3);
    expect(
      projectMemoryEntries(
        {
          ...together,
          decisions: { ...mixed.decisions, third: { text: "导出格式：SVG", sourceThreadId: root } },
        },
        [],
      ),
    ).toHaveLength(1);
  });
  it("compares explicit choices and opposite instructions without matching shared words or formatting", () => {
    const active = (...quotes: string[]) =>
      projectMemoryEntries(
        {
          ...config,
          decisions: Object.fromEntries(
            quotes.map((text, i) => [i, { text, sourceThreadId: root }]),
          ),
        },
        [],
      );
    expect(active("导出文件一律使用 PDF。", "导出文件使用 DOCX")).toHaveLength(0);
    expect(active("允许自动发布", "禁止自动发布")).toHaveLength(0);
    expect(
      active(
        "前端使用 React",
        "后端使用 Node",
        "前端使用 React。",
        "https://example.org/a",
        "https://example.org/b",
      ),
    ).toHaveLength(5);
  });
  it("expires a decision at the chosen boundary and only reminds for an old undated agreement", () => {
    const now = Date.parse("2026-07-05T11:00:00Z");
    const saved = {
      ...config,
      decisions: {
        "2026-01-01T00:00:00.000Z-note": { text: "使用蓝色封面", sourceThreadId: root },
        legacy: { text: "第一版", sourceThreadId: child },
      },
    };
    const all = projectMemoryEntries(saved, [], { now });
    const old = all.find((e) => e.text === "使用蓝色封面")!;
    expect(old.decision?.reviewDue).toBe(true);
    expect(all.find((e) => e.text === "第一版")?.decision?.reviewDue).not.toBe(true);
    const checked = {
      ...saved,
      decisionReviews: { [old.id]: { reviewedAt: now - 1000, expiresAt: now + 1 } },
    };
    expect(projectMemoryEntries(checked, [], { now })[0]?.decision?.reviewDue).not.toBe(true);
    const beforeExpiry = projectMemoryEntries(checked, [], { now, includeInactiveDecisions: true });
    expect(
      searchProjectMemoryPage(beforeExpiry, "", "decision", 0, "attention").nextDecisionCheck,
    ).toBe(now + 1);
    expect(projectMemoryEntries(checked, [], { now: now + 1 }).map((e) => e.text)).toEqual([
      "第一版",
    ]);
    const expired = projectMemoryEntries(checked, [], {
      now: now + 1,
      includeInactiveDecisions: true,
    });
    expect(expired[0]?.decision?.state).toBe("expired");
    expect(searchProjectMemoryPage(expired, "", "decision", 0, "attention").total).toBe(1);
    expect(
      projectMemoryEntries({ ...saved, decisionReviews: { [old.id]: { expiresAt: null } } }, [], {
        now,
      }),
    ).toHaveLength(2);
  });
  it("briefs the lead on live owners and waiting tasks without sending transcripts", () => {
    const active: OrchestrationV2Subagent = {
      id: NodeId.make("task"),
      threadId: root,
      runId: null,
      parentNodeId: NodeId.make("parent"),
      origin: "app_owned",
      createdBy: "agent",
      driver: gpt.driver,
      providerInstanceId: gpt.instanceId,
      providerThreadId: null,
      childThreadId: child,
      nativeTaskRef: null,
      prompt: "private execution transcript",
      title: "核对账本",
      model: null,
      status: "running",
      result: null,
      startedAt: null,
      completedAt: null,
      updatedAt: DateTime.makeUnsafe(0),
    };
    const waiting = {
      ...active,
      childThreadId: ThreadId.make("other"),
      status: "waiting" as const,
      title: "等待工作范围",
    };
    const text = projectTurnText(config, rootThread, "继续", {
      previous: [active, waiting, { ...active, status: "cancelled", title: "取消项目" }],
    });
    expect(text).toContain("共 2 项");
    expect(text.indexOf("等待中 · 等待工作范围")).toBeLessThan(text.indexOf("执行中 · 核对账本"));
    expect(text).not.toContain(active.prompt);
    expect(text).not.toContain("取消项目");
    expect(projectTurnText(config, childThread, "继续", { previous: [active] })).not.toContain(
      "现有分工",
    );
  });
  it("offers the most recent completed owner for a revision without resurrecting archived tasks", () => {
    const completed: OrchestrationV2Subagent = {
      id: NodeId.make("comparison-task"),
      threadId: root,
      runId: null,
      parentNodeId: NodeId.make("parent"),
      origin: "app_owned",
      createdBy: "agent",
      driver: gpt.driver,
      providerInstanceId: gpt.instanceId,
      providerThreadId: null,
      childThreadId: child,
      nativeTaskRef: null,
      prompt: "Compare the methods.",
      title: "算法优势对比",
      model: null,
      status: "completed",
      result: "Private transcript and evidence",
      startedAt: null,
      completedAt: DateTime.makeUnsafe(2),
      updatedAt: DateTime.makeUnsafe(2),
    };
    const key = ThreadId.make("project-task:v2:card");
    const revision = reportRevision({
      id: projectReportId(completed.id),
      source: child,
      text: completed.result!,
    });
    const work = {
      ...completed,
      projectTaskThreadId: key,
      stageTitle: "Outline",
      projectTaskTitle: "Make the deck",
    };
    const related = {
      ...config,
      reportReviews: {
        [projectReportId(completed.id)]: {
          revision,
          outcome: "accepted" as const,
          note: "Checked eight charts",
        },
      },
    };
    const context = projectTaskBrief(related, key, work, [work]);
    expect(context).toContain("Make the deck");
    expect(context).toContain("Checked eight charts");
    expect(context).not.toContain("Private transcript");
    expect(projectTaskBrief(related, key, work, [{ ...work, result: "different" }])).not.toContain(
      "Checked eight charts",
    );
    expect(projectTaskBrief(related, ThreadId.make("other"), work, [work])).toBe("");
    const discussion = {
      ...work,
      createdBy: "user" as const,
      followupToAssignmentId: NodeId.make("original"),
    };
    expect(projectMemoryEntries(related, [discussion])).toHaveLength(0);
    expect(
      projectMemoryEntries(
        { ...related, taskSubmissions: { [projectReportId(work.id)]: revision } },
        [discussion],
      ),
    ).toHaveLength(1);
    const busy = ThreadId.make("busy");
    const tasks = [
      { ...completed, title: "旧题目", updatedAt: DateTime.makeUnsafe(1) },
      { ...completed, childThreadId: ThreadId.make("archived"), title: "已归档题目" },
      { ...completed, childThreadId: busy, title: "上次的交付" },
      { ...completed, childThreadId: busy, title: "进行中的续办", status: "running" as const },
      completed,
    ];
    const request = "我指的是宏观层面的优势，再从那个角度提炼一下";
    const brief = projectTurnText(config, rootThread, request, {
      previous: tasks,
      preparedIndex: {
        text: "",
        workerProfiles: new Map([
          [
            child,
            {
              cardCount: 2,
              lastCard: "Slides",
              lastStage: "Render",
              summary: "Printed proof",
              artifacts: ["talk.docx", "talk.pdf"],
              usage: null,
            },
          ],
          [
            busy,
            {
              cardCount: 1,
              activeCard: key,
              artifacts: [],
              usage: { usedTokens: 275, maxTokens: 1000, updatedAt: "2026-01-01T00:00:00Z" },
            },
          ],
        ]),
      },
      reusableChildThreads: new Set([child, busy]),
    });
    expect(brief).toContain("参与2卡");
    expect(brief).not.toMatch(/Slides|Printed proof|talk.docx/);
    expect(brief).toContain("活动卡=" + key + " 上下文=275/1000 @2026-01-01T00:00:00Z");
    expect(brief).toContain("reuseReason");
    expect(brief).toContain("t3_thread_send");
    expect(brief).toContain("orchestrator_capabilities");
    expect(brief).toContain("算法优势对比 · child");
    expect(brief).toContain("taskId=comparison-task");
    expect(brief).toContain("进行中的续办 · busy");
    expect(brief).not.toMatch(/旧题目|已归档题目|上次的交付|Private transcript/);
    const recent = Array.from({ length: 14 }, (_, i) => ({
      ...completed,
      id: NodeId.make("budget-" + i),
      childThreadId: ThreadId.make("budget-owner-" + i),
      title: "预算核对 " + i,
      updatedAt: DateTime.makeUnsafe(10 + i),
    }));
    const eligible = new Set([child, ...recent.map((task) => task.childThreadId)]);
    const history = [...recent, completed];
    for (const [request, owner] of [
      ["日志如下\n" + "trace output\n".repeat(500) + "只修改算法优势对比", "comparison-task"],
      ["请更新预算核对 13 的金额", "budget-13"],
      ["check budget-owner-12", "budget-12"],
    ] as const) {
      const result = projectWorkerRoster(config, history, request, eligible);
      expect.soft(result.completed.map(({ task }) => task.id)).toEqual([owner]);
    }
    const roster = projectTurnText(config, rootThread, "继续修改算法优势对比", {
      previous: history,
      reusableChildThreads: eligible,
    });
    expect(roster).toContain("算法优势对比 · child");
    expect(roster.match(/taskId=/g)).toHaveLength(1);
    expect(roster).not.toContain("预算核对");
    const unrelated = projectTurnText(config, rootThread, "给我讲讲微积分", {
      previous: history,
      reusableChildThreads: eligible,
    });
    expect(unrelated).not.toContain("taskId=");
    const followup = projectTurnText(config, rootThread, "继续", {
      previous: history,
      reusableChildThreads: eligible,
    });
    expect(followup).toContain("预算核对 13");
    expect(followup.match(/taskId=/g)).toHaveLength(2);
    const old = {
      ...work,
      id: NodeId.make("old"),
      projectTaskTitle: "飞行检测的置信度校准研究",
      stageTitle: "复核误差",
      title: "分析实验数据",
    };
    const another = {
      ...old,
      id: NodeId.make("another"),
      projectTaskThreadId: ThreadId.make("other-deck"),
      projectTaskTitle: "校准图表设计",
    };
    const named = projectWorkerRoster(
      config,
      [old, another],
      "继续第 12 号任务",
      eligible,
      undefined,
      [key],
    );
    expect(named.completed.map(({ task }) => task.id)).toEqual(["old"]);
    const activeCard = projectWorkerRoster(
      config,
      [
        { ...old, status: "running" },
        ...recent.map((entry) => ({ ...entry, status: "waiting" as const })),
      ],
      "第 12 号任务做完了吗",
      eligible,
      undefined,
      [key],
    );
    expect(activeCard.active.map((task) => task.id)).toEqual(["old"]);
    expect(activeCard.activeCount).toBe(1);
    const crowded = projectWorkerRoster(
      config,
      [
        { ...old, status: "running" },
        ...recent.map((entry) => ({ ...entry, status: "waiting" as const })),
      ],
      "飞行检测的置信度校准研究进度如何？",
      eligible,
    );
    expect(crowded.activeCount).toBe(15);
    expect(crowded.active).toHaveLength(6);
    expect(crowded.active[0]?.id).toBe(old.id);
    expect(crowded.active[1]?.id).toBe("budget-13");
    const deleted = {
      ...old,
      id: NodeId.make("removed"),
      projectTaskThreadId: ThreadId.make("deleted-card"),
      projectTaskTitle: "校准旧表",
    };
    const matches = projectTurnText(
      {
        ...config,
        memoryAutoRecall: false,
        taskDispositions: { old: "closed", removed: "deleted" },
      },
      rootThread,
      "校准的误差怎么改进",
      { previous: [...history, old, another, deleted], reusableChildThreads: eligible },
    );
    expect(matches).toContain("projectTaskThreadId=project-task:v2:card");
    expect(matches).toContain("已结项");
    expect(matches).toContain("projectTaskThreadId=other-deck");
    expect(matches).not.toMatch(/deleted-card|Private transcript/);
    const report = { ...work, result: "交付见 `C:\\artifacts\\comparison.pdf#L12-L16`" };
    expect(
      prepareProjectIndex(config, [...recent, report], "修改 comparison.pdf", undefined, eligible)
        .referencedReports,
    ).toEqual(new Set([projectReportId(report.id)]));
    expect(
      prepareProjectIndex(
        config,
        [report, { ...recent[0]!, result: report.result }],
        "修改 comparison.pdf",
        undefined,
        eligible,
      ).referencedReports.size,
    ).toBe(2);
    const withPath = prepareProjectIndex(
      config,
      [
        { ...old, result: "见 `/work/first/comparison.pdf`" },
        { ...another, result: "见 `/work/second/comparison.pdf`" },
      ],
      "修改 /work/first/comparison.pdf",
      undefined,
      eligible,
    );
    expect(withPath.referencedReports).toEqual(new Set([projectReportId(old.id)]));
    const files = [
      { ...old, result: "见 `/assets/report.pdf`" },
      { ...another, result: "见 `/assets/final-report.pdf`" },
      { ...recent[0]!, result: "见 `/assets/调研报告.pdf`" },
      { ...recent[1]!, result: "见 `/assets/旧调研报告.pdf`" },
    ];
    for (const [request, matches] of [
      ["修改 final-report.pdf", [1]],
      ["只核对 report.pdf.bak", []],
      ["请找 report.pdf.", [0]],
      ["修改 /assets/旧调研报告.pdf", [3]],
      ["请把旧调研报告.pdf换成调研报告.pdf", [2, 3]],
      ["核对 final-report.pdf 和 report.pdf", [0, 1]],
    ] as const) {
      expect(
        prepareProjectIndex(config, files, request, undefined, eligible).referencedReports,
        request,
      ).toEqual(new Set(matches.map((i) => projectReportId(files[i]!.id))));
    }
    const otherReport = { ...another, result: "见 `/work/second/comparison.pdf`" };
    const appendix = { ...recent[0]!, result: "交付见 `/docs/appendix.md`" };
    const comparison = prepareProjectIndex(
      config,
      [{ ...old, result: "见 `/work/first/comparison.pdf`" }, otherReport, appendix],
      "把/work/first/comparison.pdf里的数据和appendix.md对比",
      undefined,
      eligible,
    );
    expect(comparison.referencedReports).toEqual(
      new Set([projectReportId(old.id), projectReportId(appendix.id)]),
    );
    expect(comparison.text).toContain(projectReportId(appendix.id));
    expect(comparison.text).not.toContain(projectReportId(otherReport.id));
    expect(
      prepareProjectIndex(config, [appendix], "请改appendix.md的标题", undefined, eligible).text,
    ).toContain(projectReportId(appendix.id));
    const scoped = prepareProjectIndex(
      config,
      [otherReport],
      "继续第 12 号任务",
      withPath.receipt,
      eligible,
      [another.projectTaskThreadId],
    );
    expect(scoped.text).not.toContain(projectReportId(old.id));
    expect(scoped.receipt.has(projectReportId(old.id))).toBe(true);
    const removed = prepareProjectIndex(config, [], "继续第 12 号任务", scoped.receipt, eligible, [
      another.projectTaskThreadId,
    ]);
    expect(removed.text).toContain(projectReportId(otherReport.id));
    expect(removed.text).not.toContain(projectReportId(old.id));
    expect(prepareProjectIndex(config, [], "继续", removed.receipt, eligible).text).toContain(
      projectReportId(old.id),
    );
    const byFile = projectTurnText(config, rootThread, "修改 comparison.pdf", {
      previous: [
        ...Array.from({ length: 10 }, (_, i) => ({
          ...another,
          projectTaskThreadId: ThreadId.make("wrong-card-" + i),
          updatedAt: DateTime.makeUnsafe(30 + i),
        })),
        report,
      ],
      reusableChildThreads: eligible,
    });
    expect(byFile).toContain("projectTaskThreadId=" + key);
    expect(byFile).not.toContain("wrong-card");
    const busyElsewhere = projectTurnText(config, rootThread, "继续修改算法优势对比", {
      previous: [report, { ...another, status: "running" as const }],
      reusableChildThreads: eligible,
    });
    expect(busyElsewhere).toContain("projectTaskThreadId=" + key);
    expect(busyElsewhere).toContain("projectTaskThreadId=other-deck");
    for (const query of ["按新的预算继续核对", "开始新的任务"]) {
      expect(
        projectTurnText(config, rootThread, query, {
          previous: history,
          reusableChildThreads: eligible,
        }),
      ).not.toContain("算法优势对比 · child");
    }
  });

  it("briefs a new worker on an older sibling's matching files and reads only the chosen record", () => {
    const reports: OrchestrationV2Subagent[] = Array.from({ length: 16 }, (_, i) => ({
      id: NodeId.make("historical-long-id-" + i),
      threadId: root,
      runId: null,
      parentNodeId: NodeId.make("parent"),
      origin: "app_owned",
      createdBy: "agent",
      driver: gpt.driver,
      providerInstanceId: gpt.instanceId,
      providerThreadId: null,
      childThreadId: ThreadId.make("sibling-" + i),
      nativeTaskRef: null,
      prompt: "PRIVATE raw conversation",
      title: "交付记录 " + i,
      model: null,
      status: "completed",
      startedAt: null,
      completedAt: null,
      updatedAt: DateTime.makeUnsafe(i),
      result:
        i === 0
          ? "入口与校准数据见 [工作说明](<reports/数据 汇总.md>) 和 `metrics.json`。\n" +
            "明细".repeat(3000)
          : "其他记录 " + i,
    }));
    const brief = projectTurnText(config, childThread, "查找数据 汇总.md", { previous: reports });
    expect(brief).toContain("数据 汇总.md");
    expect(brief).toContain("t3_project_memory");
    expect(brief).not.toMatch(/PRIVATE|明细|historical-long-id/);
    expect(brief.length).toBeLessThan(1400);
    for (const thread of [rootThread, childThread]) {
      const paused = projectTurnText(
        { ...config, memoryAutoRecall: false },
        thread,
        "查找数据 汇总.md",
        { previous: reports, preparedIndex: { text: "项目记忆索引 probe" } },
      );
      expect(paused).not.toContain("项目记忆索引 probe");
    }
    const directory = projectMemoryEntries(config, reports);
    const oldest = directory.at(-1)!;
    const reviewed = projectMemoryEntries(
      {
        ...config,
        decisions: { saved: { text: "复核标注", sourceThreadId: root } },
        reportReviews: {
          [oldest.id]: {
            revision: reportRevision(oldest),
            outcome: "needs_work",
            note: "请复核置信区间",
          },
        },
      },
      reports,
    );
    const firstPage = searchProjectMemoryPage(reviewed, "", "all", 0);
    expect(firstPage.total).toBe(17);
    expect(searchProjectMemoryPage(reviewed, "", "reports", 0).total).toBe(16);
    expect(firstPage.nextOffset).toBe(12);
    const lastPage = searchProjectMemoryPage(reviewed, "", "all", 24);
    expect(lastPage.entries).toHaveLength(5);
    expect(lastPage.offset).toBe(12);
    expect(lastPage.nextOffset).toBeNull();
    expect(lastPage.entries.map((e) => e.id)).not.toEqual(
      expect.arrayContaining([firstPage.entries[0]!.id]),
    );
    const matching = searchProjectMemoryPage(reviewed, "置信区间", "needs_work", 0);
    expect(matching.entries.map((e) => e.id)).toEqual([oldest.id]);
    expect(JSON.stringify(matching)).not.toMatch(/明细|PRIVATE|置信区间/);
    expect(searchProjectMemoryPage(reviewed, "", "pending", 0).total).toBe(15);
    expect(searchProjectMemoryPage(reviewed, "", "decision", 0).total).toBe(1);
    const changed = projectMemoryEntries(
      {
        ...config,
        reportReviews: {
          [oldest.id]: { revision: reportRevision(oldest), outcome: "accepted", note: "旧版" },
        },
      },
      reports.map((r) => (r.childThreadId === oldest.source ? { ...r, result: "修订了成果" } : r)),
    );
    expect(searchProjectMemoryPage(changed, "", "accepted", 0).total).toBe(0);
    const found = readProjectMemory(directory, { query: "metrics.json" })!;
    expect(found.text).toContain(directory.at(-1)!.id);
    expect(found.text).not.toContain("明细");
    const selected = readProjectMemory(directory, { entryId: directory.at(-1)!.id })!;
    expect(selected.text).toContain("来源对话 sibling-0");
    expect(selected.text).toContain("reports/数据 汇总.md");
    const named = projectMemoryEntries(
      config,
      reports.slice(0, 1).map((report) => ({
        ...report,
        projectTaskTitle: "历年试题索引",
        projectTaskThreadId: ThreadId.make("past-exams"),
      })),
    );
    expect(readProjectMemory(named, { query: "历年试题索引" })?.text).toContain("历年试题索引");
    const report = named.find((entry) => entry.projectTaskThreadId === "past-exams")!;
    expect(readProjectMemory(named, { entryId: report.id })?.text).toContain(
      "projectTaskThreadId past-exams",
    );
    expect(selected.nextOffset).toBe(3200);
    expect(
      readProjectMemory(directory, { entryId: directory.at(-1)!.id, offset: 3200 })!.text,
    ).toContain("明细");
    expect(readProjectMemory(directory, {})!.nextOffset).toBe(8);
    expect(readProjectMemory(directory, { offset: 8 })!.nextOffset).toBeNull();
    expect(readProjectMemory(directory, { entryId: "missing" })).toBeUndefined();
    expect(
      reportedFiles("`cat numbers.txt` [网站](https://example.org/a.txt) `numbers.txt`"),
    ).toEqual(["numbers.txt"]);
    expect(
      projectMemoryEntries({ ...config, rootThreadId: ThreadId.make("other-project") }, reports),
    ).toHaveLength(0);
  });
  it("sends directory changes per accepted native context, including revisions and removals", () => {
    const decision = (text: string) => ({ text, sourceThreadId: child });
    const cfg = {
      ...config,
      decisions: { spec: decision("总额见 metrics.json"), scope: decision("仅核对三项") },
    };
    const first = prepareProjectIndex(cfg, [], "核对");
    expect(first.text).toContain("仅核对三项");
    expect(first.text).not.toContain("metrics.json");
    expect(prepareProjectIndex(cfg, [], "谢谢", first.receipt).text).toBe("");
    // An independent worker or refused first send has no acceptance receipt.
    expect(prepareProjectIndex(cfg, [], "核对").text).toBe(first.text);
    const changed = { ...cfg, decisions: { spec: decision("现以 ledger.csv 为准") } };
    const delta = prepareProjectIndex(changed, [], "继续", first.receipt);
    expect(delta.text).toContain("ledger.csv");
    expect(delta.text).toContain("已移出");
    expect(delta.text).not.toContain("metrics.json");
    expect(prepareProjectIndex(changed, [], "继续", delta.receipt).text).toBe("");
    const followup = projectTurnText(changed, childThread, "再核对", {
      preparedIndex: {
        text: "",
      },
    });
    expect(followup).toContain("引用页码");
    expect(followup).not.toContain("项目记忆索引（");
  });
  it("surfaces an older match even after the recent index has been delivered", () => {
    const cfg = {
      ...config,
      decisions: Object.fromEntries(
        Array.from({ length: 10 }, (_, i) => [
          "2026-01-" + String(i + 10).padStart(2, "0") + "T00:00:00Z",
          { text: i === 0 ? "归档资料在 old-design.pdf" : "最新条目 " + i, sourceThreadId: child },
        ]),
      ),
    };
    const recent = prepareProjectIndex(cfg, [], "开始");
    expect(recent.text).not.toContain("old-design.pdf");
    const older = prepareProjectIndex(cfg, [], "old-design.pdf", recent.receipt);
    expect(older.text).toContain("old-design.pdf");
    expect(older.text).not.toContain("最新条目");
    expect(prepareProjectIndex(cfg, [], "谢谢", older.receipt).text).toBe("");
  });
  it("allows any enabled model chosen for a delivery without requiring an exception flag", () => {
    const studio = { ...gpt, models: [model("gpt-6.2-sol")] };
    for (const slug of [
      "hy4std",
      "opencode-go/hy4",
      "hy4flash-free",
      "gemini-4-hydrogen",
      "gpt-6-luna",
      '["deepseek-account","deepseek-flash"]',
    ]) {
      const light = { ...google, models: [model(slug)] };
      const target = { providerInstanceId: light.instanceId, model: slug };
      expect(projectDispatchTarget(target, [light, studio])).toEqual(target);
    }
  });

  it("fills only unambiguous models and accounts without changing explicit reasoning", () => {
    const target = { providerInstanceId: google.instanceId, model: "gemini-flash" };
    expect(projectDispatchTarget(undefined, [google])).toEqual(target);
    expect(projectDispatchTarget(undefined, [gpt, google])).toBeUndefined();
    const options = [{ id: "effort", value: "low" }];
    expect(projectDispatchTarget({ model: target.model, options }, [gpt, google])).toEqual({
      ...target,
      options,
    });
    expect(projectDispatchTarget(target, [gpt])).toBeUndefined();
    const other = { ...google, instanceId: ProviderInstanceId.make("second") };
    expect(projectDispatchTarget({ model: target.model }, [google, other])).toBeUndefined();
    expect(projectDispatchTarget(target, [google, other])).toEqual(target);
  });
});

it("always reports the original handoff and distinguishes an active child conversation from a single follow-up", () => {
  const now = DateTime.makeUnsafe("2026-11-26T12:00:00Z");
  const run = { id: RunId.make("current"), ordinal: 1, startedAt: now };
  const message = {
    role: "user" as const,
    runId: run.id,
    createdBy: "user" as const,
    creationSource: "web" as const,
    createdAt: now,
  };
  const three = [message, { ...message, creationSource: "mobile" as const }, message];
  expect(childReportParticipation([message], [run], run, true)).toBe("direct");
  expect(childReportParticipation(three, [run], run, false)).toBe("direct");
  expect(childReportParticipation(three, [run], run, true)).toBe("active_exchange");
  const earlier = {
    ...run,
    id: RunId.make("earlier"),
    projectTaskThreadId: ThreadId.make("slides"),
  };
  const current = { ...run, ordinal: 2, projectTaskThreadId: ThreadId.make("paper") };
  const unscoped = { ...run, id: RunId.make("chat-only"), ordinal: 2 };
  const original = { ...earlier, ordinal: 3 };
  expect(
    childReportParticipation(
      [{ ...message, runId: unscoped.id }],
      [unscoped, original],
      original,
      true,
      earlier.projectTaskThreadId,
    ),
  ).toBeUndefined();
  expect(
    childReportParticipation(
      [...three.map((entry) => ({ ...entry, runId: earlier.id })), message],
      [earlier, current],
      current,
      true,
    ),
  ).toBe("direct");
  expect(
    childReportParticipation(
      [...three, { ...message, createdAt: DateTime.add(now, { minutes: 15 }) }],
      [run],
      run,
      true,
    ),
  ).toBe("direct");
  expect(
    childReportParticipation(
      [...three, { ...message, senderThreadId: root }, message],
      [run],
      run,
      true,
    ),
  ).toBe("direct");
  expect(
    childReportParticipation(
      [{ ...message, createdBy: "agent", creationSource: "mcp" }],
      [run],
      run,
      true,
    ),
  ).toBeUndefined();
});
