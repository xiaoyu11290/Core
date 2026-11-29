const crypto = require("node:crypto"),
  fs = require("node:fs"),
  path = require("node:path");
const { envelope, displayText, quotaError } = require("./policy.cjs");
const busy = (s) =>
  [
    "queued",
    "waiting",
    "preparing",
    "starting",
    "running",
    "in_progress",
    "waiting_for_approval",
    "waiting_for_input",
  ].includes(s);
const clean = (v, max) => {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    throw Error("内容为空或超过长度限制");
  return v.trim();
};
const readArgs = (threadId, view = "messages") => ({
  threadId,
  view,
  limit: 60,
  runLimit: 4,
  maxCharsPerItem: 12000,
  beforePosition: 2147483647,
});
function findFiles(text, folder) {
  const found = new Set(),
    base = fs.realpathSync(folder);
  for (const line of String(text || "").split("\n")) {
    const tokens = [...line.matchAll(/`([^`\n]{1,260})`/g)].map((m) => m[1]);
    const plain = line.match(/^(?:交付文件|文件|产物)[：:]\s*([^\n]{1,260})$/);
    if (plain) tokens.push(plain[1].trim());
    for (const token of tokens) {
      if (!token.includes(".") || token.includes("\0")) continue;
      try {
        const full = fs.realpathSync(path.resolve(base, token));
        if (full.startsWith(base + path.sep) && fs.statSync(full).isFile())
          found.add(path.relative(base, full));
      } catch {}
    }
  }
  return [...found].slice(0, 20);
}
const clock = () => new Date().toISOString();

class Controller {
  constructor(store, t3) {
    this.store = store;
    this.t3 = t3;
    this.tail = Promise.resolve();
  }
  serial(fn) {
    const job = this.tail.then(fn);
    this.tail = job.catch(() => {});
    return job;
  }
  async enable(row, selection) {
    if (!row?.id || !row.workspaceRoot) throw Error("该工作区未注册");
    this.store.select(row, selection);
    await this.root(row.id);
    return this.summary();
  }
  summary() {
    const d = this.store.data;
    return {
      active: d.active,
      projects: Object.values(d.projects).map((p) => ({
        id: p.id,
        name: p.name,
        folder: p.folder,
      })),
    };
  }
  async root(pid) {
    const p = this.store.get(pid);
    if (p.root) return p.root;
    const title = "项目主对话 · " + p.name + " [" + p.key.slice(0, 8) + "]";
    const existing = (await this.t3.threads(pid)).filter(
      (t) => !t.parentThreadId && t.title === title,
    );
    if (existing.length > 1) throw Error("同名主对话有多个，已停止自动接管");

    this.store.change(pid, (x) => {
      x.rootPending = true;
    });
    const root =
      existing[0] ||
      (await this.t3.call("t3_thread_launch", {
        projectId: pid,
        title,
        clientRequestId: p.key,
        modelSelection: { instanceId: p.provider || "codex", model: p.model },
        runtimeMode: "approval-required",
      }));
    this.store.change(pid, (x) => {
      x.root = root.threadId;
      x.rootPending = false;
    });
    return root.threadId;
  }
  async tree(pid) {
    const p = this.store.get(pid),
      all = await this.t3.threads(pid);
    const ids = new Set([p.root]);
    let added = true;
    while (added) {
      added = false;
      for (const t of all)
        if (
          !ids.has(t.threadId) &&
          ids.has(t.parentThreadId) &&
          t.relationshipToParent === "subagent"
        ) {
          ids.add(t.threadId);
          added = true;
        }
    }
    return all.filter((t) => ids.has(t.threadId));
  }
  async owned(pid, id) {
    const row = (await this.tree(pid)).find((t) => t.threadId === id);
    if (!row) throw Error("任务不属于该项目主对话");
    return row;
  }
  async send(pid, id, text, options = {}) {
    const p = this.store.get(pid);
    if (p.paused || p.quotaHold) throw Error("项目已暂停，需先由你恢复");
    const thread = await this.owned(pid, id);
    text = clean(text, 24000);
    if (
      options.permit &&
      (p.policy !== "suggest" || id !== p.root || busy(thread.status))
    )
      throw Error("请等待主对话提出建议后再允许派单");
    if (!p.outbox.some((e) => e.status === "sent") && this.t3.requireModel)
      await this.t3.requireModel(p.model, p.provider || "codex");
    if (
      !options.system &&
      p.outbox.some((e) => e.threadId === id && e.status === "uncertain")
    )
      throw Error("上一条消息的回执尚未核对，请先刷新");
    const key = crypto.randomUUID(),
      rule = p.revision;
    const includeContext = !p.outbox.some(
      (e) => e.threadId === id && e.status === "sent" && e.revision === rule,
    );
    const msg = envelope(p, text, key, {
      child: id !== p.root,
      includeContext,
    });
    this.store.change(pid, (x) => {
      if (options.permit) x.permitKey = key;
      x.outbox.push({
        key,
        permit: !!options.permit,
        threadId: id,
        text,
        wire: msg,
        mode: options.steer ? "auto" : "queue",
        at: clock(),
        revision: rule,
        status: "uncertain",
      });
    });
    try {
      const r = await this.t3.call("t3_thread_send", {
        threadId: id,
        message: msg,
        clientRequestId: key,
        mode: options.steer ? "auto" : "queue",
      });
      this.store.change(pid, (x) => {
        const e = x.outbox.find((e) => e.key === key);
        e.status = "sent";
        e.runId = r.runId;
        delete e.wire;
        if (options.permit) x.dispatchPermit = r.runId;
      });
    } catch (e) {
      throw Error("T3 尚未确认这条消息。已保留原文，请刷新核对。 " + e.message);
    }
  }
  async retry(pid, key) {
    const p = this.store.get(pid),
      e = p.outbox.find((v) => v.key === key && v.status === "uncertain");
    if (!e || p.paused || p.quotaHold) throw Error("这条消息现在不能重试");
    await this.owned(pid, e.threadId);
    const r = await this.t3.call("t3_thread_send", {
      threadId: e.threadId,
      message: e.wire,
      mode: e.mode,
      clientRequestId: e.key,
    });
    this.store.change(pid, (x) => {
      const v = x.outbox.find((v) => v.key === key);
      v.status = "sent";
      v.runId = r.runId;
      if (v.permit) x.dispatchPermit = r.runId;
      delete v.wire;
    });
  }
  async snapshot(pid, selected) {
    let p = this.store.get(pid);
    const root = await this.root(pid);
    const tree = await this.tree(pid),
      ids = new Set(tree.map((t) => t.threadId));
    if (!ids.has(root)) throw Error("T3 暂未返回主对话");
    const target = selected && ids.has(selected) ? selected : null;
    const requests = [{ tool: "t3_thread_read", args: readArgs(root) }];
    if (target && target !== root)
      requests.push({ tool: "t3_thread_read", args: readArgs(target) });
    const failed = tree
      .filter(
        (t) =>
          t.status === "failed" &&
          p.children[t.threadId]?.errorRun !== t.latestRunId,
      )
      .slice(0, 8);
    for (const t of failed)
      requests.push({
        tool: "t3_thread_read",
        args: readArgs(t.threadId, "activity"),
      });
    const completed = tree
      .filter(
        (t) =>
          t.threadId !== root &&
          t.status === "completed" &&
          p.children[t.threadId]?.indexedRun !== t.latestRunId,
      )
      .slice(0, 4);
    for (const t of completed)
      requests.push({ tool: "t3_thread_read", args: readArgs(t.threadId) });
    const [master, ...rest] = await this.t3.batch(requests);
    const detail = target && target !== root ? rest.shift() : null;
    const patches = [];
    let newQuota = false;
    for (let i = 0; i < failed.length; i++) {
      const history = rest[i];
      const run = history.recentRuns.find(
        (r) => r.runId === failed[i].latestRunId,
      );
      const errors = history.items.filter(
        (v) =>
          v.runId === failed[i].latestRunId &&
          (v.status === "failed" || /error|failure/i.test(v.type)) &&
          v.type !== "user_message",
      );
      const text = [run?.error, ...errors.flatMap((v) => [v.title, v.text])]
        .filter(Boolean)
        .join("\n");
      const quota = quotaError(text);
      patches.push({
        id: failed[i].threadId,
        value: {
          errorRun: failed[i].latestRunId,
          error: text.slice(-1000),
          quota,
        },
      });
      if (quota) newQuota = true;
    }
    const artifacts = [];
    for (let i = 0; i < completed.length; i++) {
      const t = completed[i],
        rr = rest[failed.length + i],
        base = rr.thread.worktreePath || p.folder;
      const last = rr.items
        .filter(
          (v) => v.type === "assistant_message" && v.runId === t.latestRunId,
        )
        .at(-1);
      if (last && fs.existsSync(base))
        for (const rel of findFiles(last.text, base))
          artifacts.push({
            label: base === p.folder ? rel : t.title + " / " + rel,
            rel,
            base,
          });
      patches.push({ id: t.threadId, value: { indexedRun: t.latestRunId } });
    }
    const newRows = tree.filter(
      (t) => t.threadId !== root && !p.children[t.threadId],
    );
    const uncertain = p.outbox.filter(
      (e) =>
        e.status === "uncertain" &&
        [master, detail].some(
          (s) =>
            s?.thread.threadId === e.threadId &&
            s.items.some(
              (i) =>
                i.type === "user_message" &&
                i.text?.includes("[用户消息 " + e.key + "]"),
            ),
        ),
    );
    if (newRows.length || patches.length || newQuota || uncertain.length)
      this.store.change(pid, (x) => {
        for (const t of newRows)
          x.children[t.threadId] = { firstSeen: clock() };
        for (const z of patches)
          x.children[z.id] = { ...x.children[z.id], ...z.value };
        x.files ??= [];
        x.artifacts ??= {};
        for (const f of artifacts) {
          x.artifacts[f.label] = f;
          if (!x.files.includes(f.label)) x.files.push(f.label);
        }
        if (newQuota) x.quotaHold = true;
        for (const e of uncertain) {
          const item = [master, detail]
            .find((s) => s?.thread.threadId === e.threadId)
            ?.items.find(
              (i) =>
                i.type === "user_message" &&
                i.text?.includes("[用户消息 " + e.key + "]"),
            );
          const entry = x.outbox.find((o) => o.key === e.key);
          entry.status = "sent";
          entry.runId = item?.runId;
          delete entry.wire;
          if (entry.permit) x.dispatchPermit = entry.runId;
        }
      });
    p = this.store.get(pid);
    const project = {
      id: pid,
      name: p.name,
      folder: p.folder,
      root: p.root,
      memory: p.memory,
      rules: p.rules,
      revision: p.revision,
      model: p.model,
      workerMode: p.workerMode || "same",
      policy: p.policy,
      paused: p.paused,
      quotaHold: p.quotaHold,
      acceptedNotes: Object.values(p.accepted)
        .filter((a) => a.revision === p.revision && a.excerpt)
        .map((a) => ({ title: a.title, excerpt: a.excerpt })),
    };
    const rows = tree
      .filter((t) => t.threadId !== root)
      .map((t) => ({
        ...t,
        accepted:
          p.accepted[t.threadId]?.run === t.latestRunId &&
          p.accepted[t.threadId]?.revision === p.revision,
        error:
          p.children[t.threadId]?.errorRun === t.latestRunId
            ? p.children[t.threadId]?.error
            : "",
      }));
    const view = (rr) =>
      rr && {
        thread: rr.thread,
        runs: rr.recentRuns,
        items: rr.items
          .filter((i) => ["user_message", "assistant_message"].includes(i.type))
          .map((i) => ({
            id: i.itemId,
            role: i.type === "user_message" ? "user" : "assistant",
            text: displayText(i),
            truncated: i.textTruncated,
          })),
        hasOlder: rr.earlierPosition != null,
      };
    return {
      project,
      main: {
        ...view(master),
        error:
          p.children[root]?.errorRun === master.thread.latestRunId
            ? p.children[root]?.error
            : "",
      },
      tasks: rows,
      detail: view(detail),
      uncertain: p.outbox.filter((e) => e.status === "uncertain"),
      active: tree.some(
        (t) =>
          busy(t.status) ||
          t.blockedOnThreadWait ||
          t.pendingBackgroundTasks?.length,
      ),
      files: p.files || [],
    };
  }
  async saveRules(pid, rules, memory, newFile) {
    if (
      typeof rules !== "string" ||
      typeof memory !== "string" ||
      rules.length + memory.length > 16000
    )
      throw Error("项目指令和记忆合计最多 16000 个字符");
    const p = this.store.get(pid);
    if (
      p.rules === rules &&
      p.memory === memory &&
      (!newFile || p.files?.includes(newFile))
    )
      return;
    this.store.change(pid, (x) => {
      x.memoryHistory.push({
        revision: x.revision,
        rules: x.rules,
        memory: x.memory,
        at: clock(),
      });
      if (newFile) {
        x.files ??= [];
        x.files.push(newFile);
      }
      Object.assign(x, { rules, memory, revision: x.revision + 1 });
    });
    const updated = this.store.get(pid);
    if (!updated.paused && !updated.quotaHold) {
      const rows = (await this.tree(pid)).filter((t) => busy(t.status));
      const failures = [];
      for (const child of rows) {
        try {
          await this.send(
            pid,
            child.threadId,
            "项目指令已更新，请按新版要求继续。",
            { system: true, steer: true },
          );
        } catch {
          failures.push(child.title);
        }
      }
      if (failures.length)
        throw Error(
          "要求已保存，以下对话仍需核对送达状态：" + failures.join("、"),
        );
    }
  }
  async accept(pid, id, expectedRun, expectedRevision) {
    const row = await this.owned(pid, id),
      p = this.store.get(pid);
    if (
      row.threadId === p.root ||
      row.status !== "completed" ||
      row.blockedOnThreadWait ||
      row.pendingBackgroundTasks?.length
    )
      throw Error("任务尚未完成，暂时不能验收");
    if (row.latestRunId !== expectedRun || p.revision !== expectedRevision)
      throw Error("任务或要求已更新，请重新查看结果");
    const r = await this.t3.call("t3_thread_read", readArgs(id));
    if (r.thread.latestRunId !== expectedRun || r.thread.status !== "completed")
      throw Error("任务已更新，请重新查看结果");
    if (p.revision > 0) {
      if (
        !r.items.some(
          (v) =>
            v.type === "user_message" &&
            v.runId === row.latestRunId &&
            v.text?.includes("[项目要求 v" + p.revision + "]"),
        )
      )
        throw Error("这份结果尚未按当前要求复核。请在子任务中发送复核要求。");
    }
    const report = r.items
      .filter(
        (v) =>
          v.type === "assistant_message" &&
          v.runId === expectedRun &&
          v.text?.trim(),
      )
      .at(-1);
    if (!report) throw Error("没有可验收的本轮回报");
    this.store.change(pid, (x) => {
      x.accepted[id] = {
        run: expectedRun,
        revision: x.revision,
        at: clock(),
        title: row.title.slice(0, 120),
        excerpt: report.text.trim().slice(0, 500),
      };
    });
  }
  async stop(pid, id) {
    await this.owned(pid, id);
    return this.t3.call("t3_thread_interrupt", {
      threadId: id,
      stop: true,
      clientRequestId: crypto.randomUUID(),
    });
  }
  async pause(pid) {
    this.store.change(pid, (p) => {
      p.paused = true;
      p.dispatchPermit = false;
      p.permitKey = null;
    });
    const p = this.store.get(pid);
    await this.stop(pid, p.root);
  }
  async permit(pid) {
    const p = this.store.get(pid);
    await this.send(pid, p.root, "我确认刚才列出的任务，请现在派发。", {
      permit: true,
    });
  }
  async pending(pid, id) {
    await this.owned(pid, id);
    const r = await this.t3.call("t3_pending_request", {
      action: "list",
      threadId: id,
    });
    if (!r.requestIds?.length) return [];
    return this.t3.batch(
      r.requestIds
        .slice(0, 12)
        .map((requestId) => ({
          tool: "t3_pending_request",
          args: { action: "read", threadId: id, requestId },
        })),
    );
  }
  async answer(pid, id, requestId, answers) {
    const pending = await this.pending(pid, id);
    if (!pending.some((r) => r.requestId === requestId))
      throw Error("此提问已失效");
    await this.t3.call("t3_pending_request", {
      action: "respond",
      threadId: id,
      requestId,
      answers,
    });
  }
  file(pid, relative) {
    const p = this.store.get(pid),
      ref = p.artifacts?.[relative],
      base = fs.realpathSync(ref?.base || p.folder);
    const full = fs.realpathSync(path.resolve(base, ref?.rel || relative));
    if (!full.startsWith(base + path.sep) || !fs.statSync(full).isFile())
      throw Error("只能打开本项目或任务工作树中的文件");
    return full;
  }
  async addFile(pid, filename) {
    const p = this.store.get(pid),
      rel = path.relative(p.folder, filename);
    this.file(pid, rel);
    await this.saveRules(pid, p.rules, p.memory, rel);
    return rel;
  }
}
module.exports = { Controller, busy, readArgs, findFiles };
