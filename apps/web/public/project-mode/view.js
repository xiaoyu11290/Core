(() => {
  "use strict";
  const E = ProjectPreview,
    s = E.state,
    app = document.getElementById("app");
  const q = (sel) => document.querySelector(sel);
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const paths = {
    panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 4v16"/>',
    bin: '<path d="M7 3h10M5 6h14"/><rect x="3.5" y="9" width="17" height="12" rx="3"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    back: '<path d="m14 5-7 7 7 7"/>',
    threads: '<path d="m3 6 1.7 1.7L8 4M11 6h9M3 13l1.7 1.7L8 11M11 13h9M4 20h3M11 20h9"/>',
    library: '<path d="M3 4h4v16H3zM9 4h4v16H9zM15 5l3-1 4 15-3 1z"/>',
    more: '<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.3"/><path d="m15.2 15.2 5 5"/>',
    filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
    expand: '<path d="M14 3h7v7M21 3l-7 7M10 21H3v-7M3 21l7-7"/>',
    close: '<path d="m5 5 14 14M19 5 5 19"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    send: '<path d="M19 5v6a4 4 0 0 1-4 4H5m5-5-5 5 5 5"/>',
    chat: '<path d="M20.5 11a8.5 8.5 0 0 1-10.7 8.3L4 21l1.6-5.1A8.4 8.4 0 1 1 20.5 11Z"/><path d="M8 11h.1m3.8 0h.1m3.8 0h.1"/>',
    file: '<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6"/>',
    clock: '<circle cx="12" cy="12" r="8.7"/><path d="M12 7v5l3 2"/>',
    check: '<path d="m5 12 4.6 4.8L19 7"/>',
    circle: '<circle cx="12" cy="12" r="8.5"/>',
    review: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7a5 5 0 1 1-4.2 7"/>',
    waiting: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v6m0 3v.1"/>',
    working: '<path d="M20.5 12a8.5 8.5 0 1 1-8.5-8.5M16.5 4.7l1 .6m2 2.5.5 1"/>',
    settings:
      '<path d="M3 7h9m4 0h5M3 17h4m4 0h10"/><circle cx="14" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    memory:
      '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M8 3v4m4-4v4m4-4v4M8 11h8M8 15h6"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
    pin: '<path d="m15 3 6 6-3 1-3 5-2-1-6 6m1-10 5-4z"/>',
    flask: '<path d="M9 3h6m-5 0v6l-6 10q-1 2 2 2h12q3 0 2-2L14 9V3M7 15h10"/>',
    menu: '<path d="M5 7h14M5 12h14M5 17h14"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M19 5l-1 1M6 18l-1 1"/>',
  };
  const icon = (key, size = 18) =>
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">' +
    (paths[key] || paths.circle) +
    "</svg>";
  const btn = (a, label, body, opt = {}) =>
    '<button type="button" data-a="' +
    a +
    '"' +
    (opt.id ? ' data-id="' + esc(opt.id) + '"' : "") +
    ' class="' +
    esc(opt.cls || "ib") +
    '" title="' +
    esc(label) +
    '" aria-label="' +
    esc(label) +
    '"' +
    (opt.disabled ? " disabled" : "") +
    ">" +
    body +
    "</button>";
  const ib = (a, label, key, opt) => btn(a, label, icon(key), opt);
  const button = (a, text, opt) => btn(a, text, esc(text), { cls: "btn", ...opt });
  const row = (a, label, key, id) =>
    btn(a, label, icon(key, 16) + "<span>" + esc(label) + "</span>", { id, cls: "menu-row" });
  const ui = {
    panel: "overview",
    task: null,
    file: null,
    back: "overview",
    sidebar: false,
    menu: "",
    modal: "",
    tab: "general",
    expanded: false,
    search: false,
    term: "",
    filter: "all",
    fold: new Set(),
    pos: new Map(),
    drawer: false,
  };
  const p = () => E.openProject();
  const task = () => p().tasks.find((t) => t.id === ui.task);
  const file = () => p().files.find((f) => f.id === ui.file);
  const stageIcon = {
    ready: "review",
    working: "working",
    waiting: "waiting",
    resolved: "check",
    idle: "circle",
    landing: "working",
  };
  const status = (t) =>
    '<span class="stage ' + t.status + '">' + icon(stageIcon[t.status], 17) + "</span>";
  let timer, toastTimer, modalOrigin;
  let formDraft = {};
  function toast(text) {
    const el = q("#toast");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2500);
  }
  function minutes(t) {
    const m = Math.floor((Date.now() - t) / 60000);
    return m < 1
      ? "刚刚"
      : m < 60
        ? m + " 分钟前"
        : new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(t);
  }
  function menu(key, html) {
    return ui.menu === key ? '<div class="popover" role="group">' + html + "</div>" : "";
  }
  function header() {
    const x = p(),
      waiting = x.tasks.some((t) => t.status === "waiting");
    const mode = x.mode === "project";
    return (
      '<header class="bar chat-bar"><div class="bar-left">' +
      ib("sidebar", "项目列表", "panel") +
      '<div class="pop-wrap">' +
      btn(
        "projectMenu",
        x.name,
        icon("bin", 19) + "<strong>" + esc(x.name) + "</strong>" + icon("down", 13),
        { cls: "project-name" },
      ) +
      menu(
        "project",
        row("browse", "所有项目", "bin") +
          row("new", "新建项目", "plus") +
          row("mode", mode ? "切换为普通聊天" : "在项目中继续", "chat"),
      ) +
      '</div></div><div class="tools">' +
      (mode
        ? ib("overview", "任务总览", "threads", {
            cls:
              "ib " +
              (["overview", "task"].includes(ui.panel) ? "selected " : "") +
              (waiting ? "dot" : ""),
          }) +
          ib("library", "资料库", "library", { cls: "ib " + (ui.panel === "library" ? "selected" : "") })
        : "") +
      '<div class="pop-wrap">' +
      ib("more", "项目菜单", "more") +
      menu(
        "more",
        row("settings", "项目设置", "settings") +
          row("memory", "项目记忆", "memory") +
          row("pause", x.paused ? "恢复项目" : "暂停项目", "clock") +
          row("mode", mode ? "切换为普通聊天" : "在项目中继续", "chat") +
          row("browse", "所有项目", "bin") +
          (params.has("origin") ? row("returnT3", "返回 T3 工作区", "back") : ""),
      ) +
      "</div></div></header>"
    );
  }
  function suggestions(m, x) {
    if (!m.suggestions) return "";
    const pending = m.suggestions.filter((a) => !a.taskId);
    return (
      '<section class="suggestions"><div class="subhead">建议的任务</div>' +
      m.suggestions
        .map(
          (a) =>
            '<div class="suggest-row">' +
            icon("chat", 16) +
            "<div><b>" +
            esc(a.title) +
            "</b><p>" +
            esc(a.brief) +
            "</p></div>" +
            (a.taskId
              ? ib("task", "打开 " + a.title, "right", { id: a.taskId })
              : button("start", "启动", { id: a.id, disabled: x.paused || x.archived })) +
            "</div>",
        )
        .join("") +
      (pending.length > 1
        ? '<div class="suggest-foot">' +
          button("startAll", "启动 " + pending.length + " 项任务", {
            cls: "btn primary",
            id: m.id,
            disabled: x.paused || x.archived,
          }) +
          "</div>"
        : "") +
      "</section>"
    );
  }
  function messages(list, x) {
    return list
      .map(
        (m) =>
          '<article class="message ' +
          (m.role === "user" ? "user" : "agent") +
          '"><p>' +
          esc(m.text) +
          "</p>" +
          suggestions(m, x) +
          (m.taskIds || (m.taskId ? [m.taskId] : []))
            .map((id) => {
              const title = x.tasks.find((t) => t.id === id)?.title || "查看任务";
              return btn(
                "task",
                title,
                '<span class="branch">╰</span>' + esc(title) + icon("right", 12),
                { cls: "thread-ref", id },
              );
            })
            .join("") +
          (m.fileId
            ? btn(
                "file",
                "阅读交付物",
                icon("file", 14) + esc(x.files.find((f) => f.id === m.fileId)?.title || "查看交付物"),
                { cls: "file-ref", id: m.fileId },
              )
            : "") +
          "</article>",
      )
      .join("");
  }
  function composer(kind, value, disabled, placeholder) {
    const main = kind === "main";
    const model = main ? (p().model === "自动选择" ? "GPT-6.2 Sol" : p().model) : task()?.model;
    return (
      '<form class="composer" data-form="' +
      kind +
      '"><div class="input-wrap"><textarea rows="2" id="' +
      kind +
      'Input" aria-label="' +
      (main ? "主对话输入" : "子任务输入") +
      '" placeholder="' +
      esc(placeholder) +
      '" ' +
      (disabled ? "disabled" : "") +
      ">" +
      esc(value) +
      '</textarea><button class="send" title="发送" aria-label="' +
      (main ? "发送到主对话" : "发送到子任务") +
      '" ' +
      (disabled || !value.trim() ? "disabled" : "") +
      ">" +
      icon("send", 17) +
      '</button></div><div class="compose-foot"><div>' +
      (main
        ? ib("addFile", "添加资料", "plus", { disabled }) + "<span>本机交互预览</span>"
        : "<span>仅发送到这个子任务</span>") +
      "</div>" +
      (main
        ? btn("models", "选择模型", esc(model) + icon("down", 12), { cls: "model-btn" })
        : "<span>" + esc(model) + "</span>") +
      "</div></form>"
    );
  }
  function chat() {
    const x = p(),
      normal = x.mode === "normal",
      list = normal ? x.normal : x.messages;
    return (
      '<section class="chat">' +
      header() +
      (x.paused || x.archived
        ? '<div class="banner">' +
          (x.archived ? "项目已归档" : "项目已暂停") +
          button(x.archived ? "unarchive" : "pause", x.archived ? "取消归档" : "恢复项目") +
          "</div>"
        : "") +
      '<div class="conversation scroller" data-scroll="chat-' +
      x.id +
      "-" +
      x.mode +
      '"><div class="transcript">' +
      (list.length
        ? messages(list, x)
        : '<div class="welcome">' +
          icon(normal ? "chat" : "bin", 31) +
          "<h1>" +
          esc(normal ? "普通聊天" : x.name) +
          "</h1><p>" +
          esc(normal ? "在这里继续一段独立对话。" : x.goal || "从一件想推进的事开始。") +
          "</p></div>") +
      "</div></div>" +
      composer(
        "main",
        normal ? x.normalDraft : x.draft,
        x.paused || x.archived,
        normal ? "发消息…" : "向项目交代工作…",
      ) +
      "</section>"
    );
  }
  function artifactCard(f) {
    const lines = f.body.split("\n").filter(Boolean);
    return btn(
      "file",
      f.title,
      '<div class="sheet-cover"><div class="mini-sheet"><b>' +
        esc(f.title) +
        "</b>" +
        lines
          .slice(0, 4)
          .map((v) => "<span>" + esc(v) + "</span>")
          .join("") +
        '</div></div><div class="card-caption"><span>' +
        esc(f.title) +
        "</span></div>",
      { id: f.id, cls: "artifact-card" },
    );
  }
  function taskRow(t) {
    const f = p().files.find((f) => t.files.includes(f.id));
    const desc =
      t.block === "quota" || t.block === "reset"
        ? "等待模型额度决定"
        : t.block === "question"
          ? "需要你确认处理范围"
          : t.needsReview
            ? "项目要求已更新，需重新核对"
            : t.status === "working"
              ? "正在处理任务说明"
              : t.status === "ready"
                ? "交付物已提交，等待验收"
                : t.status === "resolved"
                  ? "已完成验收"
                  : t.status === "idle"
                    ? "任务已停止"
                    : t.brief;
    return (
      '<div class="task-row">' +
      btn(
        "task",
        t.title,
        status(t) +
          '<span class="task-label"><strong>' +
          esc(t.title) +
          "</strong><small>" +
          esc(desc) +
          "</small></span><time>" +
          esc(minutes(t.time)) +
          "</time>",
        { cls: "task-link", id: t.id },
      ) +
      (f && t.status === "ready" ? '<div class="embedded-file">' + artifactCard(f) + "</div>" : "") +
      "</div>"
    );
  }
  function overview() {
    const x = p(),
      term = ui.term.toLowerCase(),
      pool = x.tasks.filter(
        (t) =>
          (ui.filter === "all" || ui.filter === t.status) &&
          (!term || (t.title + " " + t.brief).toLowerCase().includes(term)),
      );
    return (
      (ui.search
        ? '<input id="search" class="search" aria-label="搜索任务" placeholder="搜索任务…" value="' +
          esc(ui.term) +
          '">'
        : "") +
      (x.files.length && !ui.term
        ? '<section class="artifact-section"><button class="group-head" data-a="fold" data-id="files" aria-expanded="' +
          !ui.fold.has("files") +
          '">交付物与资料 ' +
          icon(ui.fold.has("files") ? "right" : "down", 12) +
          "</button>" +
          (!ui.fold.has("files")
            ? '<div class="card-strip">' + x.files.slice(0, 6).map(artifactCard).join("") + "</div>"
            : "") +
          "</section>"
        : "") +
      Object.entries(E.stages)
        .map(([k, title]) => {
          const group = pool.filter((t) => t.status === k).reverse();
          return group.length
            ? '<section class="task-group"><button class="group-head" data-a="fold" data-id="' +
                k +
                '" aria-expanded="' +
                !ui.fold.has(k) +
                '">' +
                title +
                " · " +
                group.length +
                " " +
                icon(ui.fold.has(k) ? "right" : "down", 12) +
                "</button>" +
                (!ui.fold.has(k) ? group.map(taskRow).join("") : "") +
                "</section>"
            : "";
        })
        .join("") +
      (pool.length
        ? ""
        : '<div class="empty">' +
          icon("threads", 26) +
          "<p>" +
          (ui.term || ui.filter !== "all" ? "没有符合条件的任务" : "任务启动后会出现在这里") +
          "</p></div>")
    );
  }
  function library() {
    const x = p();
    return (
      '<div class="section-line"><span>项目文件 · ' +
      x.files.length +
      "</span>" +
      button("addFile", "添加文件") +
      "</div>" +
      (x.files.length
        ? '<div class="library-grid">' + x.files.map(artifactCard).join("") + "</div>"
        : '<div class="empty">' +
          icon("library", 27) +
          "<p>添加项目资料，或在这里接收任务交付物。</p></div>")
    );
  }
  function taskBody(t) {
    const blocked = t.block === "quota" || t.block === "reset";
    const disabled = p().paused || p().archived;
    return (
      '<div class="detail scroller" data-scroll="thread-' +
      t.id +
      '"><div class="detail-head"><div class="eyebrow">' +
      status(t) +
      E.stages[t.status] +
      "</div><h2>" +
      esc(t.title) +
      "</h2><p>" +
      esc(t.brief) +
      '</p><div class="meta">' +
      esc(t.model) +
      "<span>·</span>要求 v" +
      t.revision +
      "</div></div>" +
      messages(t.messages, p()) +
      (blocked
        ? '<div class="callout"><b>' +
          esc(t.block === "reset" ? "等待原模型额度恢复" : "模型额度已用尽") +
          '</b><p>选择后再继续，已完成的工作会保留。</p><div class="actions">' +
          (t.block === "reset"
            ? button("resumeQuota", "模拟额度恢复", { disabled })
            : button("waitQuota", "等待原模型", { disabled })) +
          button("chooseQuota", "选择其他模型", { disabled }) +
          "</div></div>"
        : "") +
      (t.block === "question"
        ? '<div class="chips">' +
          button("quick", "只看商品折扣", { id: "只看商品折扣", disabled }) +
          button("quick", "包含退款订单", { id: "包含退款订单", disabled }) +
          "</div>"
        : "") +
      (t.status === "ready"
        ? '<div class="actions">' +
          button(t.needsReview ? "recheck" : "accept", t.needsReview ? "按新要求复核" : "验收通过", {
            cls: "btn primary",
            disabled,
          }) +
          "</div>"
        : "") +
      (t.status === "idle" ? button("restartTask", "继续任务", { disabled }) : "") +
      "</div>" +
      composer("child", t.draft || "", disabled, "给这个子任务补充要求…")
    );
  }
  function pane() {
    if (!ui.panel || p().mode !== "project") return "";
    const detail = ui.panel === "task" && task(),
      read = ui.panel === "file" && file();
    const label = detail ? "子任务" : read ? "文件预览" : ui.panel === "library" ? "资料库" : "任务总览";
    const all = ui.panel === "overview";
    return (
      '<aside class="pane"><header class="bar pane-bar"><div class="bar-left">' +
      (detail || read ? ib("back", "返回上一级", "back") : "") +
      "<span>" +
      label +
      '</span></div><div class="tools">' +
      (all
        ? ib("search", "搜索任务", "search") +
          '<div class="pop-wrap">' +
          ib("filter", "筛选任务", "filter", { cls: "ib " + (ui.filter !== "all" ? "selected" : "") }) +
          menu(
            "filter",
            row("filterBy", "全部状态", "threads", "all") +
              Object.entries(E.stages)
                .map(([key, t]) => row("filterBy", t, stageIcon[key], key))
                .join(""),
          ) +
          "</div>"
        : "") +
      (detail && ["working", "waiting"].includes(task().status)
        ? '<div class="pop-wrap">' +
          ib("taskMenu", "子任务操作", "more") +
          menu(
            "taskMenu",
            row("stop", "停止此任务", "stop") +
              (task().status === "working" ? row("simulateQuota", "模拟额度用尽", "flask") : ""),
          ) +
          "</div>"
        : "") +
      ib("expand", ui.expanded ? "还原面板" : "展开面板", "expand") +
      ib("closePane", "关闭面板", "close") +
      "</div></header>" +
      (detail
        ? taskBody(task())
        : read
          ? '<div class="detail scroller" data-scroll="file-' +
            file().id +
            '"><div class="eyebrow">' +
            icon("file", 15) +
            esc(file().type) +
            "</div><h2>" +
            esc(file().title) +
            '</h2><pre class="doc-body">' +
            esc(file().body) +
            "</pre>" +
            button("download", "下载文件") +
            "</div>"
          : '<div class="pane-scroll scroller" data-scroll="' +
            label +
            "-" +
            p().id +
            '">' +
            (ui.panel === "library" ? library() : overview()) +
            "</div>") +
      "</aside>"
    );
  }
  function sidebar() {
    if (!ui.sidebar) return "";
    return (
      '<div class="veil" data-a="sidebar"></div><nav class="side"><div class="section-line"><b>项目</b>' +
      ib("sidebar", "关闭侧栏", "panel") +
      "</div>" +
      row("new", "新建项目", "plus") +
      s.projects
        .filter((x) => !x.archived)
        .map((x) => row("switchProject", x.name, x.mode === "project" ? "bin" : "chat", x.id))
        .join("") +
      '<div class="side-bottom">' +
      row("browse", "所有项目", "bin") +
      row("settings", "项目设置", "settings") +
      "</div></nav>"
    );
  }
  function select(id, options, value) {
    return (
      '<select id="' +
      id +
      '">' +
      options
        .map(
          ([v, name]) =>
            '<option value="' +
            esc(v) +
            '" ' +
            (value === v ? "selected" : "") +
            ">" +
            esc(name) +
            "</option>",
        )
        .join("") +
      "</select>"
    );
  }
  function modalForm() {
    const x = p();
    if (ui.modal === "new")
      return (
        '<form data-form="new"><label>项目名称<input id="newName" required maxlength="100" placeholder="输入项目名称" autofocus></label><label>目标（可选）<textarea id="newGoal" placeholder="你想长期推进什么工作？"></textarea></label><label>打开方式' +
        select(
          "newMode",
          [
            ["normal", "普通聊天"],
            ["project", "项目模式"],
          ],
          "normal",
        ) +
        '</label><footer><button class="btn primary">创建项目</button></footer></form>'
      );
    if (ui.modal === "browse")
      return (
        '<div class="project-list">' +
        s.projects
          .map((v) =>
            row(
              "switchProject",
              v.name + (v.archived ? " · 已归档" : ""),
              v.mode === "project" ? "bin" : "chat",
              v.id,
            ),
          )
          .join("") +
        "</div><footer>" +
        button("new", "新建项目", { cls: "btn primary" }) +
        "</footer>"
      );
    if (ui.modal === "quota")
      return (
        '<p>选择这个任务的接替模型。确认后才会继续。</p><form data-form="quota"><label>执行模型' +
        select(
          "quotaModel",
          E.models.filter((m) => m !== task().model).map((m) => [m, m]),
          "",
        ) +
        '</label><footer><button class="btn primary">确认切换并继续</button></footer></form>'
      );
    const tabs = { general: "常规", memory: "记忆", models: "模型与用量" };
    return (
      '<nav class="tabs">' +
      Object.entries(tabs)
        .map(([k, v]) => button("tab", v, { id: k, cls: "tab " + (ui.tab === k ? "active" : "") }))
        .join("") +
      '</nav><form data-form="settings">' +
      (ui.tab === "general"
        ? '<label>项目目标<textarea id="goal">' +
          esc(x.goal) +
          "</textarea></label><label>派单方式" +
          select(
            "policy",
            [
              ["suggest", "先建议任务，由我启动"],
              ["auto", "自动启动适合拆分的任务"],
            ],
            x.policy,
          ) +
          "</label><label>外观" +
          select(
            "theme",
            [
              ["system", "跟随系统"],
              ["light", "浅色"],
              ["dark", "深色"],
            ],
            s.theme,
          ) +
          '</label><div class="section-line"><span>项目状态</span>' +
          button(x.archived ? "unarchive" : "archive", x.archived ? "取消归档" : "归档项目") +
          "</div>"
        : ui.tab === "memory"
          ? '<label>长期指令<textarea id="rules">' +
            esc(x.rules) +
            '</textarea></label><label>项目记忆<textarea rows="5" id="memory">' +
            esc(x.memory) +
            '</textarea></label><p class="muted">保存后，在途任务会收到新版要求。</p>'
          : "<label>新任务模型" +
            select(
              "model",
              ["自动选择", ...E.models].map((m) => [m, m]),
              x.model,
            ) +
            '</label><div class="setting-row"><b>运行中额度用尽</b><span>切换前问我</span></div><div class="setting-row"><b>模型调用</b><span>0 次 · 本机演示</span></div><p class="muted">这里演示派单和模型切换。真实模型的用量会在接入后单独统计。</p>' +
            (x.mode === "project" && !x.paused && !x.archived
              ? button("quotaDemo", "演示额度用尽")
              : "") +
            "") +
      '<footer><button class="btn primary">保存</button></footer></form>'
    );
  }
  function dialog() {
    if (!ui.modal) return "";
    const names = { settings: "项目设置", new: "新建项目", browse: "所有项目", quota: "切换任务模型" };
    return (
      '<div class="scrim" data-a="dismiss"><section class="dialog" role="dialog" aria-modal="true" aria-label="' +
      names[ui.modal] +
      '"><header><h2>' +
      names[ui.modal] +
      "</h2>" +
      ib("dismiss", "关闭对话框", "close") +
      "</header>" +
      modalForm() +
      "</section></div>"
    );
  }
  function rememberScroll() {
    app.querySelectorAll("[data-scroll]").forEach((n) =>
      ui.pos.set(n.dataset.scroll, {
        top: n.scrollTop,
        bottom: n.scrollHeight - n.clientHeight - n.scrollTop < 25,
      }),
    );
  }
  function setPanel(panel) {
    ui.panel = panel;
    ui.drawer = !!panel;
    ui.menu = "";
    ui.expanded = false;
  }
  function resetView() {
    Object.assign(ui, {
      panel: "overview",
      task: null,
      file: null,
      menu: "",
      modal: "",
      sidebar: false,
      expanded: false,
      drawer: false,
      term: "",
      filter: "all",
      search: false,
    });
    ui.fold.clear();
  }
  function showDialog(name, tab = "general") {
    formDraft = {};
    modalOrigin = document.activeElement?.getAttribute("data-a");
    ui.modal = name;
    ui.tab = tab;
    ui.menu = "";
    ui.sidebar = false;
  }
  function openTask(tid) {
    ui.task = tid;
    setPanel("task");
  }
  function openFile(fid) {
    if (ui.panel !== "file") ui.back = ui.panel || "library";
    ui.file = fid;
    setPanel("file");
  }
  function refresh({ focus = "", scrollEnd = false } = {}) {
    const active = document.activeElement;
    const activeId = active?.id;
    const sel =
      typeof active?.selectionStart === "number" ? [active.selectionStart, active.selectionEnd] : null;
    rememberScroll();
    document.documentElement.dataset.theme = s.theme;
    document.title = p().name + " · T3 项目预览";
    app.innerHTML =
      '<div class="desk ' +
      (ui.expanded ? "expanded " : "") +
      (ui.drawer ? "drawer " : "") +
      (!ui.panel || p().mode !== "project" ? "solo" : "") +
      '">' +
      chat() +
      pane() +
      sidebar() +
      "</div>" +
      dialog() +
      '<input hidden type="file" multiple id="fileInput" accept=".txt,.md,.csv,.json,.log,text/*">';
    app.querySelectorAll("[data-scroll]").forEach((n) => {
      const snap = ui.pos.get(n.dataset.scroll);
      if (
        (scrollEnd && n.dataset.scroll.startsWith("chat-")) ||
        (snap?.bottom && n.matches(".conversation,.detail"))
      )
        n.scrollTop = n.scrollHeight;
      else if (snap) n.scrollTop = snap.top;
    });
    if (ui.modal)
      for (const [key, value] of Object.entries(formDraft)) {
        const field = document.getElementById(key);
        if (field) field.value = value;
      }
    const el = document.getElementById(focus || activeId);
    if (el) {
      el.focus({ preventScroll: true });
      if (sel && el === document.activeElement && (el.tagName === "TEXTAREA" || el.type === "text"))
        el.setSelectionRange(...sel);
    } else if (ui.modal) q(".dialog [autofocus], .dialog header button")?.focus({ preventScroll: true });
    E.save();
    if (E.storageFailed) toast("本地存储空间不足，本次更改仅保留在当前窗口。");
    clearTimeout(timer);
    const due = s.projects
      .filter((p) => p.mode === "project" && !p.paused && !p.archived)
      .flatMap((p) => p.tasks)
      .filter((t) => t.status === "working" && t.due)
      .map((t) => t.due);
    if (due.length)
      timer = setTimeout(
        () => {
          if (E.advance()) refresh();
        },
        Math.max(0, Math.min(...due) - Date.now()) + 5,
      );
  }
  function browse() {
    showDialog("browse");
  }
  function currentSuggestion(key) {
    for (const m of p().messages) {
      const a = m.suggestions?.find((s) => s.id === key);
      if (a) return a;
    }
  }
  function mode() {
    const x = p();
    x.mode = x.mode === "project" ? "normal" : "project";
    if (x.mode === "project" && x.normal.length > (x.normalImported || 0)) {
      const recent = x.normal.slice(x.normalImported || 0).filter((m) => m.role === "user");
      if (recent.length)
        x.messages.push(
          E.message(
            "assistant",
            "从普通聊天带入 " +
              recent.length +
              " 条要求。\n" +
              recent.map((m) => "· " + m.text).join("\n"),
          ),
        );
      x.normalImported = x.normal.length;
    }
    resetView();
  }
  function pauseClock(x) {
    for (const t of x.tasks)
      if (t.status === "working" && t.due) {
        t.remaining = Math.max(30, t.due - Date.now());
        t.due = null;
      }
  }
  function resumeClock(x) {
    if (x.paused || x.archived) return;
    for (const t of x.tasks)
      if (t.status === "working" && !t.due) {
        t.due = Date.now() + (t.remaining || 1000);
        delete t.remaining;
      }
  }
  const actions = {
    returnT3: () => {
      const hash = params.get("origin");
      if (hash?.startsWith("#/")) location.assign("/" + hash);
    },
    sidebar: () => {
      ui.sidebar = !ui.sidebar;
    },
    browse,
    new: () => showDialog("new"),
    more: () => toggleMenu("more"),
    projectMenu: () => toggleMenu("project"),
    taskMenu: () => toggleMenu("taskMenu"),
    filter: () => toggleMenu("filter"),
    filterBy: (k) => {
      ui.filter = k;
    },
    fold: (k) => {
      if (ui.fold.has(k)) ui.fold.delete(k);
      else ui.fold.add(k);
    },
    overview: () => setPanel(ui.panel === "overview" && ui.drawer ? null : "overview"),
    library: () => setPanel("library"),
    closePane: () => setPanel(null),
    expand: () => {
      ui.expanded = !ui.expanded;
      ui.drawer = true;
    },
    search: () => {
      ui.search = !ui.search;
      if (!ui.search) ui.term = "";
    },
    task: openTask,
    file: openFile,
    back: () => {
      if (ui.panel === "file") setPanel(ui.back === "task" && !task() ? "library" : ui.back);
      else setPanel("overview");
    },
    settings: () => showDialog("settings"),
    models: () => showDialog("settings", "models"),
    memory: () => showDialog("settings", "memory"),
    tab: (k) => {
      ui.tab = k;
    },
    dismiss: () => {
      ui.modal = "";
    },
    mode,
    switchProject: (k) => {
      s.active = k;
      resetView();
    },
    start: (k) => {
      const a = currentSuggestion(k);
      if (a) E.spawn(p(), a);
    },
    startAll: (k) => {
      const m = p().messages.find((m) => m.id === k);
      if (m) E.spawnBatch(p(), m.suggestions);
    },
    quick: (text) => E.reply(p(), task(), text),
    accept: () => E.accept(p(), task()),
    recheck: () => E.reply(p(), task(), "请按最新的项目要求重新核对。"),
    restartTask: () => E.reply(p(), task(), "继续原任务。"),
    simulateQuota: () => E.setQuota(p(), task()),
    waitQuota: () => E.quotaChoice(p(), task(), "wait"),
    resumeQuota: () => E.quotaChoice(p(), task(), "resume"),
    chooseQuota: () => showDialog("quota"),
    quotaDemo: () => {
      const t = E.spawn(p(), { ...E.examples[0], title: "模型额度切换演示" });
      if (t) {
        E.setQuota(p(), t);
        ui.modal = "";
        openTask(t.id);
      }
    },
    stop: () => {
      const t = task();
      t.status = "idle";
      t.block = null;
      t.due = null;
      t.messages.push(E.message("assistant", "已停止，进度已保留。"));
      p().messages.push(E.message("assistant", "已停止「" + t.title + "」。", { taskId: t.id }));
    },
    pause: () => {
      const x = p();
      if (!x.paused) pauseClock(x);
      x.paused = !x.paused;
      resumeClock(x);
    },
    archive: () => {
      pauseClock(p());
      p().archived = true;
      ui.modal = "";
    },
    unarchive: () => {
      p().archived = false;
      resumeClock(p());
      ui.modal = "";
    },
    addFile: () => q("#fileInput").click(),
    download: () => {
      const a = document.createElement("a");
      const url = URL.createObjectURL(new Blob([file().body], { type: "text/plain;charset=utf-8" }));
      a.href = url;
      a.download = file().title.replace(/[/\\]/g, "_") + ".txt";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  };
  function toggleMenu(k) {
    ui.menu = ui.menu === k ? "" : k;
  }
  app.addEventListener("click", (e) => {
    const b = e.target.closest("[data-a]");
    if (!b) {
      if (ui.menu) {
        ui.menu = "";
        refresh();
      }
      return;
    }
    const a = b.dataset.a;
    if (b.disabled || (a === "dismiss" && b.classList.contains("scrim") && e.target !== b)) return;
    if (a === "addFile" || a === "download") {
      actions[a]();
      return;
    }
    if (!["more", "filter", "projectMenu", "taskMenu"].includes(a)) ui.menu = "";
    if (actions[a]) {
      actions[a](b.dataset.id);
      refresh({ focus: a === "search" && ui.search ? "search" : "" });
      if (a === "dismiss" && modalOrigin)
        app.querySelector('button[data-a="' + modalOrigin + '"]')?.focus();
    }
  });
  app.addEventListener("input", (e) => {
    const el = e.target;
    if (ui.modal && el.id && el.closest(".dialog form")) formDraft[el.id] = el.value;
    if (el.id === "mainInput" || el.id === "childInput") {
      if (el.id === "mainInput") p()[p().mode === "normal" ? "normalDraft" : "draft"] = el.value;
      else task().draft = el.value;
      el.form.querySelector(".send").disabled = !el.value.trim();
      E.save();
    }
    if (el.id === "search") {
      ui.term = el.value;
      refresh({ focus: "search" });
    }
  });
  app.addEventListener("change", async (e) => {
    if (ui.modal && e.target.id && e.target.closest(".dialog form"))
      formDraft[e.target.id] = e.target.value;
    if (e.target.id !== "fileInput") return;
    const x = p();
    const entries = Array.from(e.target.files);
    for (const f of entries) {
      if (f.size > 250000) {
        toast("演示版支持 250 KB 以内的文本文件。");
        continue;
      }
      try {
        const txt = await f.text();
        if (txt.includes("\0")) {
          toast("请选择文本文件。");
          continue;
        }
        x.files.unshift(E.artifact(f.name, txt, "本地资料"));
      } catch {
        toast("文件读取失败。");
      }
    }
    if (p() === x && x.mode === "project") setPanel("library");
    refresh();
  });
  app.addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target,
      kind = form.dataset.form,
      x = p();
    if (kind === "main" || kind === "child") {
      const input = form.querySelector("textarea");
      const text = input.value.trim();
      if (!text || input.disabled) return;
      if (kind === "main") E.send(x, text);
      else E.reply(x, task(), text);
      refresh({ focus: input.id, scrollEnd: kind === "main" });
      return;
    }
    if (kind === "new") {
      const name = q("#newName").value.trim();
      if (!name) return;
      const v = E.create(name, q("#newMode").value);
      v.goal = q("#newGoal").value.trim();
      resetView();
    } else if (kind === "quota") {
      E.quotaChoice(x, task(), q("#quotaModel").value);
      ui.modal = "";
    } else if (kind === "settings") {
      const value = (key, fallback) => document.getElementById(key)?.value ?? formDraft[key] ?? fallback;
      x.policy = value("policy", x.policy);
      s.theme = value("theme", s.theme);
      x.model = value("model", x.model);
      E.updateMemory(x, {
        goal: value("goal", x.goal),
        rules: value("rules", x.rules),
        memory: value("memory", x.memory),
      });
      ui.modal = "";
      toast("已保存项目设置");
    }
    refresh();
  });
  document.addEventListener("keydown", (e) => {
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.isComposing &&
      e.keyCode !== 229 &&
      ["mainInput", "childInput"].includes(e.target.id)
    ) {
      e.preventDefault();
      e.target.form.requestSubmit();
      return;
    }
    if (e.key === "Escape") {
      if (ui.modal) ui.modal = "";
      else if (ui.menu) ui.menu = "";
      else if (ui.sidebar) ui.sidebar = false;
      else if (ui.expanded) ui.expanded = false;
      else if (["task", "file"].includes(ui.panel)) actions.back();
      else setPanel(null);
      refresh();
    }
    if (e.key === "Tab" && ui.modal) {
      const focusable = [
        ...q(".dialog").querySelectorAll("button:not(:disabled),input,textarea,select"),
      ];
      if (e.shiftKey && document.activeElement === focusable[0]) {
        e.preventDefault();
        focusable.at(-1).focus();
      } else if (!e.shiftKey && document.activeElement === focusable.at(-1)) {
        e.preventDefault();
        focusable[0].focus();
      }
    }
  });
  // Direct links from T3 carry only a project key and a display label; all preview state stays local.
  const params = new URLSearchParams(location.search);
  if (params.get("desktop") === "1" || window.desktopBridge) document.body.classList.add("native");
  const key = params.get("project");
  if (key) {
    let x = s.projects.find((v) => v.t3Key === key);
    if (!x) {
      x = E.create(params.get("name") || "T3 项目", "project");
      x.t3Key = key;
    }
    s.active = x.id;
  }
  E.advance();
  refresh();
})();
