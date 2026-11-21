// These task preferences are explicit routing rules, independent of provider pricing data.
const GPT = Object.freeze({ instanceId: "codex", model: "gpt-6.2-sol" });
const GEMINI = Object.freeze({
  instanceId: "antigravity",
  model: "gemini-3.8-flash",
});
const same = (p) => ({
  instanceId: p.provider || GPT.instanceId,
  model: p.model,
});
function selectWorker(p, task) {
  if (p.workerMode !== "mixed") return same(p);
  const code =
    /修复|实现|编写代码|修改代码|调试|重构|代码审查|编程|测试用例|debug|refactor|implement|fix (?:the |a )?bug/i;
  const reading =
    /摘要|总结|梳理|对照|归纳|提取|阅读|读文件|读取|核对|整理资料|summari[sz]e|extract|compare documents|read files?/i;
  return !code.test(task) && reading.test(task)
    ? p.geminiSelection || GEMINI
    : GPT;
}
module.exports = { GPT, GEMINI, selectWorker };
