// Local, deterministic interaction model for the desktop design preview.
const ProjectPreview = (() => {
  const storeKey = "t3-project-mode-preview-v1";
  const id = () => crypto.randomUUID();
  const models = ["GPT-6.2 Sol", "Gemini 3.8 Flash", "GPT-6.2 Astra", "GPT-6.1 Terra"];
  const stages = {
    ready: "待审查",
    waiting: "等你处理",
    working: "工作中",
    landing: "合并中",
    idle: "空闲",
    resolved: "已解决",
  };
  const examples = [
    {
      kind: "limit",
      title: "设计结账接口限流",
      brief: "整理触发条件、返回码与客户端退避方式。",
      model: models[0],
    },
    {
      kind: "cart",
      title: "排查购物车总价偶发失败",
      brief: "根据测试记录，确认复现范围和验收条件。",
      model: models[1],
    },
  ];
  const message = (role, text, extra = {}) => ({ id: id(), role, text, time: Date.now(), ...extra });
  function artifact(title, body, type = "交付物") {
    return { id: id(), title, body, type, time: Date.now() };
  }
  function project(name, mode = "normal") {
    return {
      id: id(),
      name,
      mode,
      paused: false,
      archived: false,
      goal: "",
      rules: "",
      memory: "",
      revision: 0,
      policy: "auto",
      model: "自动选择",
      tasks: [],
      files: [],
      messages: [],
      normal: [],
      draft: "",
      normalDraft: "",
    };
  }
  function seed() {
    const p = project("商店结账优化", "project");
    p.goal = "梳理结账流程，让接口行为和购物车测试更可靠。";
    p.rules = "技术结论附上依据。先确认验收条件，再开始修改。";
    p.memory = "本轮优先处理结账限流和购物车总价。";
    const api = artifact(
      "结账接口基线",
      "接口范围\nPOST /checkout 创建订单，演示请求会校验购物车与库存。\n\n现有行为\n成功返回 201。库存不足返回 409。当前契约尚未约定重复请求的限流响应。\n\n待决定\n限流维度、重试间隔和客户端提示。",
      "项目资料",
    );
    const test = artifact(
      "购物车测试记录",
      "测试记录 · 演示样本\n用例 cart.total / discount-rounding\n\n运行结果\n12 次样本中有 1 次出现 0.01 的差额。输入包含两件打折商品。\n\n待确认\n是否将优惠叠加和退款订单纳入本轮范围。",
      "项目资料",
    );
    p.files.push(api, test);
    const t = {
      id: id(),
      title: "整理结账流程基线",
      brief: "整理接口行为与测试记录。",
      kind: "baseline",
      model: models[0],
      status: "resolved",
      messages: [message("assistant", "基线和测试样本已放入资料库。")],
      files: [api.id, test.id],
      revision: 0,
      draft: "",
      time: Date.now(),
    };
    p.tasks.push(t);
    p.messages.push(
      message("user", "帮我梳理商店的结账流程，先看看接口和测试，再列出值得做的两件事。"),
      message("assistant", "已整理结账接口基线和购物车测试记录。接下来有两件事可以分头处理。", {
        suggestions: examples.map((e) => ({ ...e, id: id() })),
      }),
    );
    return { version: 1, theme: "system", active: p.id, projects: [p] };
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(storeKey));
      if (s?.version === 1 && Array.isArray(s.projects) && s.projects.some((p) => p.id === s.active))
        return s;
    } catch {}
    return seed();
  }
  const state = load();
  let storageFailed = false;
  function save() {
    try {
      localStorage.setItem(storeKey, JSON.stringify(state));
      storageFailed = false;
    } catch {
      storageFailed = true;
    }
  }
  function openProject() {
    return state.projects.find((p) => p.id === state.active);
  }
  function spawn(p, s, announce = true) {
    if (p.paused || p.archived || p.mode !== "project" || s.taskId) return;
    const model = p.model === "自动选择" ? s.model || models[0] : p.model;
    const t = {
      id: id(),
      kind: s.kind,
      title: s.title,
      brief: s.brief,
      model,
      status: "working",
      time: Date.now(),
      due: Date.now() + 1700,
      revision: p.revision,
      context: { goal: p.goal, rules: p.rules, memory: p.memory },
      messages: [message("assistant", s.brief)],
      files: [],
      draft: "",
      answer: "",
      inputs: [],
    };
    p.tasks.push(t);
    s.taskId = t.id;
    if (announce) p.messages.push(message("assistant", "已启动这项任务。", { taskId: t.id }));
    return t;
  }
  function spawnBatch(p, suggestions) {
    const taskIds = suggestions
      .map((item) => spawn(p, item, false))
      .filter(Boolean)
      .map((task) => task.id);
    if (taskIds.length)
      p.messages.push(
        message(
          "assistant",
          "已启动 " + taskIds.length + " 项任务。有结果或需要你决定时，我会在这里告诉你。",
          { taskIds },
        ),
      );
  }
  function fromPrompt(text) {
    const pieces = text
      .split(/(?:[；;\n]+|[，,]?\s*(?:另外|同时|然后)|[。！？]\s*(?=.{4}))/u)
      .map((s) => s.replace(/^\s*(?:[123一二三][.、]\s*)/, "").trim())
      .filter(Boolean);
    return (pieces.length ? pieces : [text]).map((part) => {
      const sample = examples.find((s) =>
        s.kind === "limit" ? /限流/.test(part) : /购物车|偶发|总价/.test(part),
      );
      return {
        ...(sample || { kind: "custom", model: models[0] }),
        id: id(),
        title: part.length > 38 ? part.slice(0, 37) + "…" : part,
        brief: part,
      };
    });
  }
  function updateMemory(p, { goal = p.goal, rules = p.rules, memory = p.memory }) {
    if (goal === p.goal && rules === p.rules && memory === p.memory) return;
    Object.assign(p, { goal, rules, memory, revision: p.revision + 1 });
    const affected = p.tasks.filter((t) => ["working", "waiting", "ready", "idle"].includes(t.status));
    affected.forEach((t) => {
      t.context = { goal, rules, memory };
      t.revision = p.revision;
      t.messages.push(
        message(
          "assistant",
          "收到项目要求第 " +
            p.revision +
            " 版。" +
            (t.files.length ? "已有交付物需要重新核对。" : "后续会按新要求继续。"),
        ),
      );
      if (t.files.length) t.needsReview = true;
    });
    p.messages.push(
      message(
        "assistant",
        "已更新项目要求至第 " +
          p.revision +
          " 版。" +
          (affected.length ? "已同步给 " + affected.length + " 项相关任务。" : "新任务会收到这版要求。"),
      ),
    );
  }
  function reply(p, t, text) {
    if (!text.trim() || p.paused || p.archived) return;
    t.messages.push(message("user", text));
    t.draft = "";
    t.inputs ??= [];
    t.inputs.push(text);
    if (t.block === "quota") {
      t.messages.push(message("assistant", "已保存补充要求。请先选择等待额度恢复或切换模型。"));
      return;
    }
    const clarifying = t.block === "question";
    if (clarifying) t.answer = text;
    t.block = null;
    t.status = "working";
    t.due = Date.now() + 1300;
    t.needsReview = false;
    t.messages.push(
      message(
        "assistant",
        clarifying ? "范围已确认，正在整理回报。" : "已收到补充要求，正在更新交付物。",
      ),
    );
  }
  function send(p, text) {
    if (!text.trim() || p.paused || p.archived) return;
    if (p.mode === "normal") {
      p.normal.push(
        message("user", text),
        message(
          "assistant",
          "已在普通聊天预览中记录这条消息。可以从项目菜单选择「在项目中继续」带入本对话。",
        ),
      );
      p.normalDraft = "";
      return;
    }
    p.messages.push(message("user", text));
    p.draft = "";
    if (/^(请)?(以后|记住|项目要求|更新要求)/.test(text)) {
      updateMemory(p, { memory: p.memory ? p.memory + "\n" + text : text });
      return;
    }
    const waiting = p.tasks.filter((t) => t.block === "question");
    const selected = waiting.filter((t) => text.includes(t.title));
    if (selected.length === 1 || (waiting.length === 1 && !/另|新任务|帮我|派发|同时|分别/.test(text))) {
      const t = selected[0] || waiting[0];
      reply(p, t, text);
      p.messages.push(message("assistant", "已把答复转给「" + t.title + "」。", { taskId: t.id }));
      return;
    }
    const named = p.tasks.filter((t) => text.includes(t.title) && t.kind !== "baseline");
    if (named.length === 1) {
      reply(p, named[0], text);
      p.messages.push(message("assistant", "已补充到原任务。", { taskId: named[0].id }));
      return;
    }
    if (/[?？]$/.test(text) && !/排查|检查|拆|处理|实现/.test(text)) {
      p.messages.push(
        message(
          "assistant",
          "当前有 " +
            p.tasks.filter((t) => t.status === "working").length +
            " 项执行中，" +
            p.tasks.filter((t) => t.status === "waiting").length +
            " 项等你处理。" +
            (p.goal ? "项目目标是「" + p.goal + "」。" : "项目目标可在设置里填写。"),
        ),
      );
      return;
    }
    const suggestions = fromPrompt(text);
    if (p.policy === "auto" && !text.includes("先列")) spawnBatch(p, suggestions);
    else p.messages.push(message("assistant", "可以这样分工，选择要启动的任务。", { suggestions }));
  }
  function finish(p, t) {
    let body, title;
    if (t.kind === "limit" && p.files.some((f) => f.title === "结账接口基线")) {
      title = "结账限流方案";
      body =
        "建议行为\n重复请求超过阈值时返回 429，提供 Retry-After；成功与库存不足沿用 201 和 409。\n\n验收条件\n用相同标识超过阈值后收到 429，等待窗口结束后恢复。\n\n依据\n项目资料《结账接口基线》。阈值和窗口仍需业务方确认。";
    } else if (t.kind === "cart" && p.files.some((f) => f.title === "购物车测试记录")) {
      title = "购物车复现与验收清单";
      body =
        "已确认范围\n" +
        t.answer +
        "\n\n样本\n演示记录中的 discount-rounding 用例在 12 次样本里出现过 1 次 0.01 的差额。\n\n验收清单\n固定折扣顺序与舍入规则，重复运行同一批输入并核对总价。\n\n依据\n项目资料《购物车测试记录》。";
    } else {
      title = t.title + " · 任务单";
      body =
        "任务目标\n" +
        t.brief +
        "\n\n输入材料\n" +
        (p.goal || "由项目主对话提供。") +
        "\n\n验收方式\n真实执行阶段需要核对产物和证据。此处生成的是交互演示任务单。";
    }
    const notes = (t.inputs || []).filter((n) => n !== t.answer);
    if (notes.length) body += "\n\n补充要求\n" + notes.join("\n");
    if (t.context?.memory) body += "\n\n收到的项目记忆\n" + t.context.memory;
    const f = artifact(title, body);
    p.files.unshift(f);
    t.files.unshift(f.id);
    t.status = "ready";
    t.due = null;
    t.block = null;
    t.time = Date.now();
    t.needsReview = false;
    t.messages.push(message("assistant", "交付物已提交，请查看「" + title + "」。", { fileId: f.id }));
    p.messages.push(
      message("assistant", "「" + t.title + "」已提交" + title + "，可以验收。", {
        taskId: t.id,
        fileId: f.id,
      }),
    );
  }
  function advance() {
    let changed = false;
    const now = Date.now();
    for (const p of state.projects) {
      if (p.paused || p.archived || p.mode !== "project") continue;
      for (const t of p.tasks) {
        if (t.status !== "working" || !t.due || t.due > now) continue;
        changed = true;
        t.due = null;
        if (t.kind === "cart" && !t.answer) {
          t.status = "waiting";
          t.block = "question";
          const q = "购物车总价这次只看商品折扣，还是也包含退款订单？";
          t.messages.push(message("assistant", q));
          p.messages.push(message("assistant", q, { taskId: t.id }));
        } else finish(p, t);
      }
    }
    return changed;
  }
  function setQuota(p, t) {
    if (t.status !== "working") return;
    t.status = "waiting";
    t.block = "quota";
    t.due = null;
    t.messages.push(message("assistant", t.model + " 的演示额度已用尽。当前进度已保留。"));
    p.messages.push(message("assistant", "「" + t.title + "」在等你选择模型。", { taskId: t.id }));
  }
  function quotaChoice(p, t, choice) {
    if (t.block !== "quota" && t.block !== "reset") return;
    if (choice === "wait") {
      t.block = "reset";
      t.messages.push(message("assistant", "已选择等待原模型，可在预览里模拟额度恢复。"));
      return;
    }
    if (choice !== "resume") {
      if (!models.includes(choice) || choice === t.model) return;
      t.model = choice;
    }
    t.block = null;
    t.status = "working";
    t.due = Date.now() + 1400;
    p.messages.push(
      message("assistant", "「" + t.title + "」已用 " + t.model + " 继续。", { taskId: t.id }),
    );
  }
  function accept(p, t) {
    if (t.status !== "ready" || t.needsReview) return;
    t.status = "resolved";
    p.messages.push(message("assistant", "已验收「" + t.title + "」。", { taskId: t.id }));
  }
  function create(name, mode) {
    const p = project(name, mode);
    state.projects.push(p);
    state.active = p.id;
    return p;
  }
  return {
    state,
    models,
    stages,
    examples,
    message,
    id,
    artifact,
    save,
    openProject,
    create,
    spawn,
    spawnBatch,
    send,
    reply,
    advance,
    accept,
    updateMemory,
    setQuota,
    quotaChoice,
    get storageFailed() {
      return storageFailed;
    },
  };
})();
