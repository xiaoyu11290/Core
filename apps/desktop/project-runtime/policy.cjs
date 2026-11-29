const fs = require("node:fs");
const { selectWorker } = require("./models.cjs");

// Only user-accepted results are eligible for reuse. Selection is local and bounded.
function relatedResults(p, query) {
  const terms = new Set(
    String(query)
      .toLowerCase()
      .match(/[a-z0-9_./-]{2,}/g)
      ?.filter(Boolean) || [],
  );
  for (const pair of String(query).matchAll(/(?=([\p{Script=Han}]{2}))/gu))
    terms.add(pair[1]);
  const continuing = /上次|之前|已有结论|继续|previous|last result/i.test(
    query,
  );
  return Object.values(p.accepted || {})
    .filter((x) => x.revision === p.revision && x.excerpt)
    .map((x) => {
      const text = (x.title + " " + x.excerpt).toLowerCase();
      const score = [...terms].filter((t) => text.includes(t)).length;
      return { x, score };
    })
    .filter((v) => v.score || continuing)
    .sort((a, b) => b.score - a.score || b.x.at.localeCompare(a.x.at))
    .slice(0, 2)
    .map(({ x }) => "此前已验收的结果（" + x.title + "）：" + x.excerpt);
}
function prepareDelegation(
  input,
  thread,
  existingChildren,
  storeFile,
  currentRun,
) {
  if (!storeFile) return input;
  const p = JSON.parse(fs.readFileSync(storeFile, "utf8")).projects[
    thread.projectId
  ];
  if (!p || p.root !== thread.id) throw Error("只有本项目主对话可以创建子任务");
  if (p.paused || p.quotaHold) throw Error("项目正在等待用户决定，暂缓派单");
  if (
    input.target?.environmentId ||
    (input.target?.projectId && input.target.projectId !== p.id)
  )
    throw Error("任务须在所选项目的本机环境运行");
  if (p.maxChildren && existingChildren >= p.maxChildren)
    throw Error("已到本次验收的子任务上限");
  const approved =
    currentRun &&
    (p.dispatchPermit === currentRun.id ||
      p.outbox.some(
        (e) =>
          e.permit &&
          e.threadId === thread.id &&
          e.key === p.permitKey &&
          currentRun.userMessageId?.endsWith(":thread-send:" + e.key),
      ));
  if (p.policy === "suggest" && !approved)
    throw Error("请先把任务建议告诉用户，等待用户点击允许派单");
  const supplied = String(input.task || "").trim();
  if (!supplied) throw Error("缺少任务说明");
  const selected = selectWorker(p, supplied);
  return {
    ...input,
    ...(p.maxChildren === 1
      ? { clientRequestId: p.key + "-single-child" }
      : {}),
    mode: "async",
    target: {
      providerInstanceId: selected.instanceId,
      model: selected.model,
      options: [],
    },
    task: [
      "[项目要求 v" + p.revision + "]",
      p.rules,
      p.memory,
      ...relatedResults(p, supplied),
      ...(p.files || []).slice(0, 24).map((f) => "资料：" + f),
      "[任务]",
      supplied,
      "直接完成此任务。必要时提问。最终回报写明结论、可核查依据。交付的每个文件用反引号注明工作目录内的相对路径。",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}
function envelope(p, body, mid, { child = false, includeContext = true } = {}) {
  const role = child
    ? "你是项目子任务执行者。"
    : "你是长期项目的主对话。简单问题直接答，相关追问沿用原任务，独立工作用 T3 的 delegate_task 工具异步派发。不要使用模型原生多代理、create_threads 或 t3_thread_launch。收到子任务回报后按验收条件核对，再给用户简短结论。编辑同一个 Git 项目的独立并行任务用 isolation=worktree。额度不足时停止并请用户决定。";
  const context = includeContext
    ? [
        role,
        p.rules,
        p.memory,
        ...(p.files || []).slice(0, 24).map((f) => "资料：" + f),
      ]
    : [];
  return [
    "[项目要求 v" + p.revision + "]",
    ...context,
    ...relatedResults(p, body),
    "[用户消息 " + mid + "]",
    body,
  ]
    .filter(Boolean)
    .join("\n");
}
function displayText(item) {
  const match =
    item.type === "user_message" &&
    item.text?.match(/\[用户消息 [\w-]+\]\n([\s\S]*)$/);
  return match ? match[1] : item.text || "";
}
function quotaError(text) {
  return /usage[_ -]?limit|quota[_ -]?(exceeded|exhausted)|reached your.*limit|insufficient[_ -]quota|credit balance|资源配额|额度.{0,6}(用尽|不足)|resource_exhausted|rate_limit_exceeded/i.test(
    text,
  );
}
module.exports = {
  relatedResults,
  prepareDelegation,
  envelope,
  displayText,
  quotaError,
};
