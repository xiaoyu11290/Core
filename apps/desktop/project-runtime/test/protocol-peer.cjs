#!/usr/bin/env node
// Deterministic Codex wire peer. No model SDK, account or inference connection.
const fs = require("node:fs"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto"),
  { execFile } = require("node:child_process"),
  { promisify } = require("node:util");
const exec = promisify(execFile),
  tpl = require("./mock-templates.json");
const args = process.argv.slice(2);
if (!args.includes("app-server")) {
  console.log(
    args.includes("login") ? "Logged in using ChatGPT" : "codex-cli 0.169.0",
  );
  process.exit(0);
}
const record = new Map();
const send = (a) => process.stdout.write(JSON.stringify(a) + "\n");
function answer(id, result) {
  send({ id, result });
}
function note(method, params) {
  send({ method, params });
}
async function complete(id, turn, input) {
  const r = record.get(id);
  const text = input.map((i) => i.text || "").join(" ");
  if (text.includes("FIXTURE_QUOTA")) {
    const error = {
      message: "usage limit reached (usage_limit)",
      codexErrorInfo: "usageLimitExceeded",
      additionalDetails: null,
    };
    note("error", { threadId: id, turnId: turn.id, error, willRetry: false });
    note("turn/completed", {
      threadId: id,
      turn: {
        ...turn,
        items: [],
        itemsView: "summary",
        status: "failed",
        error,
        completedAt: Math.floor(Date.now() / 1000),
      },
    });
    return;
  }
  let result = "主对话已收到真实 T3 的子任务回报。";
  try {
    if (r.child) {
      const data = fs.readFileSync(path.join(r.cwd, "numbers.txt"), "utf8");
      const sum = data
        .trim()
        .split("\n")
        .reduce((n, l) => n + Number(l.split("=")[1]), 0);
      fs.writeFileSync(path.join(r.cwd, "result.txt"), String(sum));
      result = "文件两项之和为 " + sum + "。交付文件：`result.txt`。";
    } else if (text.includes("FIXTURE_DISPATCH") && !r.dispatched) {
      r.dispatched = true;
      const endpoint = r.mcp.url,
        authorization = r.mcp.http_headers.Authorization;
      if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/mcp$/.test(endpoint))
        throw Error("Unexpected endpoint");
      const reply = await exec(
        process.env.FIXTURE_T3_EXE,
        [
          process.env.FIXTURE_T3_BIN,
          "acp-mcp-call",
          "delegate_task",
          JSON.stringify({
            task: "读取 numbers.txt 求和，记录结果",
            title: "核对数字",
            mode: "async",
            clientRequestId: "one-fixture-child",
          }),
        ],
        {
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: "1",
            T3_ACP_MCP_ENDPOINT: endpoint,
            T3_ACP_MCP_AUTHORIZATION: authorization,
          },
          timeout: 18000,
        },
      );
      const ack = JSON.parse(reply.stdout);
      if (ack.isError) throw Error(JSON.stringify(ack.content));
      result = "任务已经通过 T3 原生派单。";
    }
  } catch (e) {
    result =
      "FIXTURE ERROR " + e.message.split("\n").slice(-2).join(" ").slice(-450);
  }
  const item = {
    type: "agentMessage",
    id: randomUUID(),
    text: result,
    phase: "final_answer",
    memoryCitation: null,
    delivery: null,
    questions: null,
  };
  note("item/started", {
    threadId: id,
    turnId: turn.id,
    item: { ...item, text: "" },
    startedAtMs: Date.now(),
  });
  note("item/agentMessage/delta", {
    threadId: id,
    turnId: turn.id,
    itemId: item.id,
    delta: result,
  });
  note("item/completed", {
    threadId: id,
    turnId: turn.id,
    item,
    completedAtMs: Date.now(),
  });
  note("turn/completed", {
    threadId: id,
    turn: {
      ...turn,
      status: "completed",
      items: [item],
      completedAt: Math.floor(Date.now() / 1000),
    },
  });
}
require("node:readline")
  .createInterface({ input: process.stdin })
  .on("line", (line) => {
    const m = JSON.parse(line);
    const p = m.params || {},
      id = m.id;
    if (id == null) return;
    switch (m.method) {
      case "initialize":
        return answer(id, { ...tpl.initialize, codexHome: __dirname });
      case "account/read":
        return answer(id, {
          account: {
            type: "chatgpt",
            email: "test@example.invalid",
            planType: "plus",
          },
          requiresOpenaiAuth: false,
        });
      case "model/list":
        return answer(id, {
          data: [
            {
              id: "gpt-6.2-sol",
              model: "gpt-6.2-sol",
              displayName: "Test GPT",
              description: "test",
              hidden: false,
              isDefault: true,
              supportedReasoningEfforts: [
                { reasoningEffort: "low", description: "low" },
              ],
              defaultReasoningEffort: "low",
              inputModalities: ["text"],
              supportsPersonality: false,
            },
          ],
          nextCursor: null,
        });
      case "account/rateLimits/read":
        return answer(id, {
          rateLimits: {
            primary: null,
            secondary: null,
            credits: null,
            planType: "plus",
          },
          rateLimitsByLimitId: {},
        });
      case "thread/start":
      case "thread/resume": {
        const native = p.threadId || randomUUID();
        const cfg = p.config || {};
        const mcp =
          cfg["mcp_servers.t3-code-direct"] || cfg["mcp_servers.t3-code"];
        const child =
          p.threadSource === "subagent" || p.threadSource?.type === "subagent";
        const r = record.get(native) || {
          cwd: p.cwd || process.cwd(),
          child,
          mcp,
        };
        r.mcp = mcp || r.mcp;
        record.set(native, r);
        return answer(id, {
          ...tpl["thread/start"],
          cwd: r.cwd,
          model: "gpt-6.2-sol",
          thread: {
            ...tpl["thread/start"].thread,
            id: native,
            path: null,
            cwd: r.cwd,
            turns: [],
            preview: "",
          },
        });
      }
      case "turn/start": {
        const turn = {
          ...tpl["turn/start"].turn,
          id: randomUUID(),
          items: [],
          status: "inProgress",
          error: null,
        };
        answer(id, { turn });
        note("turn/started", { threadId: p.threadId, turn });
        setTimeout(() => complete(p.threadId, turn, p.input || []), 80);
        return;
      }
      default:
        return answer(id, { data: [], nextCursor: null });
    }
  });
