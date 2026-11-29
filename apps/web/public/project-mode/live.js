(() => {
  const api = window.projectWorkbench,
    app = document.querySelector("#app"),
    h = (v) =>
      String(v ?? "").replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      );
  const state = {
    projects: [],
    pid: null,
    screen: "loading",
    panel: "tasks",
    thread: null,
    data: null,
    error: "",
    busy: false,
    pending: [],
    drawer: false,
  };
  const btn = (op, label, id = "", cls = "btn") =>
    '<button type="button" class="' +
    cls +
    '" data-op="' +
    op +
    '" data-id="' +
    h(id) +
    '">' +
    h(label) +
    "</button>";
  const q = (s) => document.querySelector(s);
  let visible = true;
  let timer = null,
    seq = 0,
    inflight = false,
    again = false,
    toastTimer;
  function notify(s) {
    q("#toast").textContent = s;
    q("#toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => q("#toast").classList.remove("show"), 3000);
  }
  function fail(e) {
    state.error = (e.message || String(e)).replace(
      /^Error invoking remote method [^:]+: (?:Error: )?/,
      "",
    );
  }
  const call = (op, data = {}) => api.run(op, { pid: state.pid, ...data });
  const drafts = new Map();
  const draftKey = (key) =>
    state.pid + "|" + (key === "main" ? "main" : state.thread);
  function transcript(items) {
    return items
      .map(
        (i) =>
          '<article class="message ' +
          (i.role === "user" ? "user" : "agent") +
          '"><p>' +
          h(i.text) +
          "</p>" +
          (i.truncated
            ? '<small class="hint">消息较长，完整内容可在 T3 执行环境查看。</small>'
            : "") +
          "</article>",
      )
      .join("");
  }
  function compose(key, locked) {
    return (
      '<form data-send="' +
      key +
      '" class="composer"><div class="input-wrap"><textarea rows="2" id="' +
      key +
      '" aria-label="' +
      (key === "main" ? "主对话输入" : "子任务输入") +
      '" placeholder="' +
      (key === "main" ? "向项目交代工作…" : "只发给这个子任务…") +
      '" ' +
      (locked ? "disabled" : "") +
      ">" +
      h(drafts.get(draftKey(key)) || "") +
      '</textarea><button class="btn" ' +
      (locked ? "disabled" : "") +
      '>发送</button></div><div class="compose-foot"><span>' +
      h(key === "main" ? "项目主对话" : "子任务对话") +
      "</span><span>" +
      h(
        (key === "child"
          ? state.data?.detail?.thread.model
          : state.data?.project.model) || "",
      ) +
      "</span></div></form>"
    );
  }
  const backToChat = () => btn("ordinary", "‹ 普通聊天", "", "btn");
  function home() {
    return (
      '<main class="live-home"><header class="bar chat-bar"><div class="bar-left">' +
      backToChat() +
      '<b>项目工作台</b></div></header><h1>项目</h1><p>选择一个本机文件夹，继续在同一个主对话里推进工作。</p><div class="actions"><label>新项目主模型 <select id="engine"><option value="gpt">GPT‑6.2 Sol</option><option value="gemini">Gemini Flash</option></select></label>' +
      btn("pick", "选择项目文件夹", "", "btn primary") +
      btn("providers", "连接模型") +
      '</div><div class="project-index">' +
      state.projects
        .map((p) => btn("select", p.name, p.id, "menu-row"))
        .join("") +
      "</div></main>"
    );
  }
  function group(t) {
    if (t.accepted) return "已解决";
    if (
      t.hasPendingUserInput ||
      t.hasPendingApproval ||
      t.status === "failed" ||
      t.status?.startsWith("waiting")
    )
      return "等你处理";
    if (t.blockedOnThreadWait || t.pendingBackgroundTasks?.length)
      return "工作中";
    if (t.status === "completed") return "待审查";
    if (["idle", "cancelled", "interrupted", "rolled_back"].includes(t.status))
      return "空闲";
    return "工作中";
  }
  function tasks(d) {
    const groups = ["等你处理", "工作中", "待审查", "空闲", "已解决"];
    return (
      '<div class="pane-scroll scroller"><div class="section-line"><span>子任务 · ' +
      d.tasks.length +
      "</span>" +
      btn("refresh", "刷新") +
      "</div>" +
      groups
        .map((g) => {
          const rows = d.tasks.filter((t) => group(t) === g);
          return rows.length
            ? '<section class="split-group"><div class="group-head">' +
                g +
                " · " +
                rows.length +
                "</div>" +
                rows
                  .map((t) =>
                    btn("thread", t.title + "　›", t.threadId, "live-task"),
                  )
                  .join("") +
                "</section>"
            : "";
        })
        .join("") +
      (d.tasks.length
        ? ""
        : '<div class="empty"><p>主对话派出的任务会出现在这里。</p></div>') +
      "</div>"
    );
  }
  function pendingForm() {
    return state.pending
      .map(
        (r) =>
          '<form class="live-form pending-q" data-request="' +
          h(r.requestId) +
          '">' +
          r.questions
            .map(
              (v) =>
                "<label>" +
                h(v.question) +
                (v.options?.length && !v.multiSelect && !v.allowCustomAnswer
                  ? '<select data-question="' +
                    h(v.id) +
                    '">' +
                    v.options
                      .map(
                        (o) =>
                          '<option value="' +
                          h(o.value || o.label) +
                          '">' +
                          h(o.label) +
                          "</option>",
                      )
                      .join("") +
                    "</select>"
                  : '<textarea required data-question="' +
                    h(v.id) +
                    '"></textarea>') +
                "</label>",
            )
            .join("") +
          '<button class="btn">提交答复</button></form>',
      )
      .join("");
  }
  function detail(d) {
    const t = d.detail;
    if (!t) return '<p class="hint">正在读取子任务…</p>';
    const row = d.tasks.find((i) => i.threadId === state.thread);
    return (
      '<div class="detail scroller" data-scroller="child"><div class="detail-head"><div class="eyebrow">' +
      h(group(row || t.thread)) +
      "</div><h2>" +
      h(t.thread.title) +
      '</h2><div class="meta">' +
      h(t.thread.model) +
      "</div></div>" +
      (t.hasOlder ? btn("native", "打开完整子任务记录") : "") +
      transcript(t.items) +
      (row?.error ? '<div class="live-error">' + h(row.error) + "</div>" : "") +
      pendingForm() +
      '<div class="actions">' +
      (group(row || t.thread) === "待审查" ? btn("accept", "验收通过") : "") +
      (t.thread.pendingRequestCount > 0
        ? btn("pending", "查看待答问题") + btn("native", "打开 T3 处理授权")
        : "") +
      (group(row || t.thread) === "工作中" ? btn("stop", "停止这个任务") : "") +
      "</div></div>" +
      compose("child", d.project.paused || d.project.quotaHold)
    );
  }
  function settings(d) {
    const p = d.project;
    return (
      '<div class="detail scroller"><h2>项目设置</h2><p class="hint">' +
      h(p.folder) +
      '</p><form class="live-form" id="rules"><label>长期指令<textarea id="rulesText" rows="3">' +
      h(p.rules) +
      "</textarea></label><label>项目记忆 · v" +
      p.revision +
      '<textarea id="memoryText" rows="5">' +
      h(p.memory) +
      '</textarea></label><label>派单方式<select id="policy"><option value="auto">自动派单</option><option value="suggest" ' +
      (d.main.error
        ? '<div class="live-error" role="alert">' + h(d.main.error) + "</div>"
        : "") +
      (p.policy === "suggest" ? "selected" : "") +
      '>先提出建议</option></select></label><label>子任务模型<select id="routing"><option value="same">沿用主模型</option><option value="mixed" ' +
      (p.workerMode === "mixed" ? "selected" : "") +
      '>资料整理用 Gemini Flash，代码任务用 GPT</option></select></label><button class="btn primary">保存项目要求</button></form><p class="hint">主对话使用 ' +
      h(p.model) +
      '。运行时额度耗尽会挂起，等待你确认。</p><div class="actions">' +
      btn(p.paused ? "resume" : "pause", p.paused ? "恢复项目" : "暂停项目") +
      btn("native", "打开 T3 执行环境") +
      btn("providers", "连接模型") +
      btn("usage", "查看 Token 用量") +
      btn("ordinary", "普通 T3 聊天") +
      "</div>" +
      (p.acceptedNotes.length
        ? "<h3>已验收的项目结论</h3>" +
          p.acceptedNotes
            .map(
              (n) => "<p><b>" + h(n.title) + "</b><br>" + h(n.excerpt) + "</p>",
            )
            .join("")
        : "") +
      "</div>"
    );
  }
  function pane(d) {
    if (!state.panel) return "";
    const titles = {
      tasks: "任务总览",
      thread: "子任务",
      library: "资料库",
      settings: "项目设置",
    };
    return (
      '<aside class="pane"><header class="bar pane-bar"><div class="bar-left">' +
      (state.panel !== "tasks" ? btn("tasks", "‹ 返回") : "") +
      "<b>" +
      titles[state.panel] +
      "</b></div>" +
      btn("close", "关闭") +
      "</header>" +
      (state.panel === "tasks"
        ? tasks(d)
        : state.panel === "thread"
          ? detail(d)
          : state.panel === "settings"
            ? settings(d)
            : '<div class="detail scroller"><div class="section-line"><span>项目文件</span>' +
              btn("addFile", "关联文件") +
              "</div>" +
              d.files.map((f) => btn("showFile", f, f, "file-row")).join("") +
              (d.files.length
                ? ""
                : '<p class="hint">关联工作目录内的资料。子任务报告中的已核实文件也会出现在这里。</p>') +
              "</div>") +
      "</aside>"
    );
  }
  function render() {
    const active = document.activeElement,
      focus = active?.id,
      selection =
        typeof active?.selectionStart === "number"
          ? [active.selectionStart, active.selectionEnd]
          : null;
    const scroll = new Map(
      [...app.querySelectorAll("[data-scroller]")].map((el) => [
        el.dataset.scroller,
        [el.scrollTop, el.scrollHeight - el.clientHeight - el.scrollTop < 24],
      ]),
    );
    const editing =
      state.panel === "settings" && q("#rules")
        ? {
            rules: q("#rulesText").value,
            memory: q("#memoryText").value,
            policy: q("#policy").value,
            routing: q("#routing").value,
          }
        : null;
    const error = state.error
      ? '<div class="live-error" role="alert">' +
        h(state.error) +
        " " +
        btn("retry", "重新连接") +
        "</div>"
      : "";
    if (state.screen === "loading") {
      app.innerHTML =
        error +
        '<main class="live-home">' +
        backToChat() +
        "<h1>正在连接本机 T3</h1></main>";
      return;
    }
    const d = state.data;
    if (state.screen === "home" || !d) {
      app.innerHTML = error + home();
      return;
    }
    const p = d.project;
    app.innerHTML =
      '<div class="desk ' +
      (!state.panel ? "solo " : "") +
      (state.drawer ? "drawer" : "") +
      '"><section class="chat"><header class="bar chat-bar"><div class="bar-left">' +
      backToChat() +
      btn("home", "项目") +
      "<b>" +
      h(p.name) +
      '</b></div><div class="tools">' +
      btn("tasks", "任务") +
      btn("library", "资料") +
      btn("settings", "设置") +
      "</div></header>" +
      error +
      (p.paused || p.quotaHold
        ? '<div class="banner">' +
          (p.quotaHold ? "模型额度已受限" : "项目已暂停") +
          btn("resume", p.quotaHold ? "解除暂停，保留原模型" : "恢复") +
          "</div>"
        : "") +
      '<div class="conversation scroller" data-scroller="main"><div class="transcript">' +
      (d.main.hasOlder ? btn("mainHistory", "打开完整主对话记录") : "") +
      (d.main.items.length
        ? transcript(d.main.items)
        : '<div class="welcome"><h1>' +
          h(p.name) +
          "</h1><p>告诉主对话要推进什么工作。</p></div>") +
      (d.main.error
        ? '<div class="live-error" role="alert">' + h(d.main.error) + "</div>"
        : "") +
      (p.policy === "suggest" ? btn("permit", "允许本轮派单") : "") +
      (d.main.thread.pendingRequestCount
        ? btn("native", "打开待处理的 T3 授权或问题")
        : "") +
      (d.uncertain.length
        ? '<p class="bad">有消息等待核对回执。</p>' +
          d.uncertain
            .map((e) => btn("retryMessage", "用原请求编号重试", e.key))
            .join("")
        : "") +
      "</div></div>" +
      compose("main", p.paused || p.quotaHold) +
      "</section>" +
      pane(d) +
      "</div>";
    if (editing && q("#rules")) {
      q("#rulesText").value = editing.rules;
      q("#memoryText").value = editing.memory;
      q("#policy").value = editing.policy;
      q("#routing").value = editing.routing;
    }
    for (const el of app.querySelectorAll("[data-scroller]")) {
      const snap = scroll.get(el.dataset.scroller);
      el.scrollTop = !snap || snap[1] ? el.scrollHeight : snap[0];
    }
    if (focus) {
      const el = document.getElementById(focus);
      el?.focus({ preventScroll: true });
      if (el && selection && el.setSelectionRange)
        el.setSelectionRange(...selection);
    }
  }
  async function refresh() {
    if (!visible || !state.pid || state.screen !== "project") return;
    if (inflight) {
      again = true;
      return;
    }
    inflight = true;
    const n = seq,
      pid = state.pid,
      thread = state.thread;
    clearTimeout(timer);
    try {
      const d = await call("snapshot", { thread });
      if (n === seq && pid === state.pid) {
        state.data = d;
        state.error = "";
        render();
      }
    } catch (e) {
      if (n === seq) {
        fail(e);
        render();
      }
    } finally {
      inflight = false;
      if (again) {
        again = false;
        void refresh();
      } else if (
        visible &&
        state.screen === "project" &&
        state.panel !== "settings"
      )
        timer = setTimeout(refresh, state.data?.active ? 2200 : 12000);
    }
  }
  async function enter(pid) {
    seq++;
    state.pid = pid;
    state.screen = "project";
    state.thread = null;
    state.panel = "tasks";
    state.pending = [];
    state.data = null;
    await refresh();
  }
  async function init() {
    try {
      const v = await api.run("status");
      state.projects = v.projects;
      state.error = "";
      if (v.active) await enter(v.active);
      else {
        state.screen = "home";
        render();
      }
    } catch (e) {
      state.screen = "home";
      fail(e);
      render();
    }
  }
  app.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-op]");
    if (!b || b.disabled) return;
    const op = b.dataset.op,
      id = b.dataset.id;
    b.disabled = true;
    try {
      if (op === "retry") {
        await init();
        return;
      }
      if (op === "refresh") {
        await refresh();
        return;
      }
      if (op === "home") {
        seq++;
        state.screen = "home";
        clearTimeout(timer);
        state.projects = (await call("status")).projects;
        render();
        return;
      }
      if (op === "mainHistory") {
        await call("native", { thread: state.data.project.root });
        return;
      }
      if (
        op === "ordinary" ||
        op === "native" ||
        op === "providers" ||
        op === "usage"
      ) {
        await call(op, {
          thread: state.panel === "thread" ? state.thread : null,
        });
        return;
      }
      if (op === "pick" || op === "select") {
        const s = await call(
          op,
          op === "select" ? { pid: id } : { engine: q("#engine")?.value },
        );
        if (s) {
          state.projects = s.projects;
          await enter(s.active);
        }
        return;
      }
      if (["tasks", "settings", "library", "thread", "close"].includes(op)) {
        seq++;
        state.panel = op === "close" ? null : op;
        state.drawer = !!state.panel;
        state.thread = op === "thread" ? id : null;
        state.pending = [];
        render();
        if (op === "thread" || op === "tasks") await refresh();
        return;
      }
      if (op === "showFile") {
        await call(op, { relative: id });
        return;
      }
      if (op === "pending") {
        state.pending = await call(op, { thread: state.thread });
        if (!state.pending.length) notify("此请求需在 T3 执行环境中处理。");
        render();
        return;
      }
      if (op === "stop" && !confirm("停止当前子任务？")) return;
      if (op === "pause" && !confirm("暂停项目并停止正在运行的任务？")) return;
      await call(op, {
        thread: state.thread,
        run: state.data?.detail?.thread.latestRunId,
        revision: state.data?.project.revision,
        key: id,
      });
      await refresh();
    } catch (err) {
      fail(err);
      render();
    } finally {
      b.disabled = false;
    }
  });
  app.addEventListener("input", (e) => {
    if (["main", "child"].includes(e.target.id))
      drafts.set(draftKey(e.target.id), e.target.value);
  });
  app.addEventListener("keydown", (e) => {
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.isComposing &&
      e.keyCode !== 229 &&
      ["main", "child"].includes(e.target.id)
    ) {
      e.preventDefault();
      e.target.form.requestSubmit();
    }
  });
  app.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    if (state.busy) return;
    state.busy = true;
    try {
      if (form.dataset.send) {
        const key = form.dataset.send,
          dk = draftKey(key),
          text = drafts.get(dk)?.trim();
        if (!text) return;
        await call("send", {
          thread: key === "child" ? state.thread : null,
          text,
        });
        drafts.delete(dk);
        if (q("#" + key)) q("#" + key).value = "";
      } else if (form.dataset.request) {
        const answers = {};
        for (const input of form.querySelectorAll("[data-question]"))
          answers[input.dataset.question] = input.value;
        await call("answer", {
          thread: state.thread,
          requestId: form.dataset.request,
          answers,
        });
        state.pending = [];
      } else if (form.id === "rules") {
        if (q("#routing").value !== state.data.project.workerMode)
          await call("routing", { value: q("#routing").value });
        await call("rules", {
          rules: q("#rulesText").value,
          memory: q("#memoryText").value,
        });
        await call("policy", { value: q("#policy").value });
        notify("项目要求已保存");
        state.panel = "tasks";
      }
      await refresh();
    } catch (err) {
      fail(err);
      render();
    } finally {
      state.busy = false;
    }
  });
  api.onVisibilityChange((shown) => {
    visible = shown;
    if (!shown) clearTimeout(timer);
    else if (state.panel !== "settings") void refresh();
  });
  window.addEventListener("focus", () => {
    if (state.screen === "project" && state.panel !== "settings")
      void refresh();
  });
  render();
  init();
})();
