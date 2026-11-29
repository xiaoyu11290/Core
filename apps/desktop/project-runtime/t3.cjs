const fs = require("node:fs"),
  path = require("node:path"),
  net = require("node:net"),
  os = require("node:os");
const { GPT, GEMINI } = require("./models.cjs");
const { spawn } = require("node:child_process");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
class T3 {
  constructor({ executable, archive, home, storeFile }) {
    Object.assign(this, { executable, archive, home, storeFile });
    this.bin = path.join(archive, "apps/server/dist/bin.mjs");
    this.env = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      T3CODE_HOME: home,
      T3_PROJECT_MODE_STORE: storeFile,
      T3_PROJECT_MODE_CALLER:
        "project-workbench-" +
        JSON.parse(fs.readFileSync(storeFile, "utf8")).clientId,
    };
    this.env.T3CODE_CODEX_LAUNCH_ARGS =
      '-c model_provider="openai" -c forced_login_method="chatgpt"';
    for (const k of [
      "OPENAI_BASE_URL",
      "OPENAI_API_BASE",
      "AZURE_OPENAI_API_KEY",
      "GOOGLE_API_KEY",
      "GOOGLE_CLOUD_PROJECT",
      "GOOGLE_GENAI_USE_VERTEXAI",
      "GOOGLE_APPLICATION_CREDENTIALS",
      "OPENAI_API_KEY",
      "CODEX_API_KEY",
      "GEMINI_API_KEY",
      "T3CODE_PORT",
      "VITE_DEV_SERVER_URL",
      "T3CODE_LAN",
      "T3CODE_TAILSCALE_SERVE",
    ])
      delete this.env[k];
  }
  cli(args, data = "", timeout = 40000) {
    return new Promise((resolve, reject) => {
      const proc = spawn(this.executable, [this.bin, ...args], {
        env: this.env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let out = "",
        err = "";
      const timer = setTimeout(() => {
        proc.kill();
        reject(Error("本机 T3 请求超时，操作结果需重新核对"));
      }, timeout);
      proc.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      proc.stdin.on("error", () => {});
      proc.stdin.end(data);
      proc.stdout.on("data", (b) => {
        out += b;
        if (out.length > 16000000) {
          proc.kill();
          reject(Error("T3 返回数据过大"));
        }
      });
      proc.stderr.on("data", (b) => {
        err = (err + b).slice(-7000);
      });
      proc.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out.trim());
        else reject(Error((err || out || "T3 操作失败").trim().slice(-1500)));
      });
    });
  }
  async batch(calls) {
    if (!calls.length) return [];
    return JSON.parse(
      await this.cli(
        ["thread", "project-bridge", "--base-dir", this.home],
        JSON.stringify(calls),
      ),
    );
  }
  async call(tool, args = {}) {
    return (await this.batch([{ tool, args }]))[0];
  }
  async geminiModel() {
    const result = await this.call("orchestrator_capabilities", {
      search: "flash",
    });
    const provider = result.providers.find(
      (p) => p.providerInstanceId === "antigravity",
    );
    const models = provider?.canRunChildTask ? provider.models : [];
    const choice =
      models.find((m) => m.id === GEMINI.model) ||
      models.find((m) => /flash/i.test(m.id) && /low/i.test(m.id)) ||
      models.find((m) => /flash/i.test(m.id));
    if (!choice)
      throw Error(
        "请在「连接模型」中登录 Google 并刷新 Antigravity 的模型列表。",
      );
    return { instanceId: GEMINI.instanceId, model: choice.id };
  }
  async requireModel(model, instance = GPT.instanceId) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { providers } = await this.call("orchestrator_capabilities", {
        search: model,
      });
      const provider = providers.find((p) => p.providerInstanceId === instance);
      if (
        provider?.canRunChildTask &&
        provider.models.some((m) => m.id === model)
      )
        return;
      if (attempt < 4) await sleep(900);
    }
    throw Error(
      "所选提供方尚未就绪或当前账号没有所选模型。请在 T3 执行环境检查提供方路径和登录状态，再发送。",
    );
  }
  async add(folder) {
    await this.cli(["project", "add", "--base-dir", this.home, folder]);
    return (await this.projects()).find((p) => p.workspaceRoot === folder);
  }
  async projects() {
    let cursor = 0,
      rows = [];
    do {
      const r = await this.call("t3_project_list", { cursor, limit: 100 });
      rows.push(...r.projects);
      cursor = r.nextCursor;
    } while (cursor != null);
    return rows;
  }
  async threads(projectId) {
    let cursor = 0,
      rows = [];
    do {
      const r = await this.call("t3_thread_list", {
        projectId,
        cursor,
        limit: 100,
        includeSubagents: true,
      });
      rows.push(...r.threads);
      cursor = r.nextCursor;
    } while (cursor != null);
    return rows;
  }
  async start() {
    const dir = path.join(this.home, "userdata");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const settings = path.join(dir, "settings.json");
    if (!fs.existsSync(settings)) {
      let official = {};
      try {
        official = JSON.parse(
          fs.readFileSync(
            path.join(os.homedir(), ".t3/userdata/settings.json"),
            "utf8",
          ),
        );
      } catch {}
      const binaryPath =
        official.providerInstances?.codex?.config?.binaryPath ||
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex";
      fs.writeFileSync(
        settings,
        JSON.stringify({
          autoResumeLimitedThreads: false,
          snoozeLimitedThreads: false,
          defaultModelSelection: { instanceId: "codex", model: "gpt-6.2-sol" },
          providerInstances: {
            codex: {
              driver: "codex",
              enabled: true,
              config: { setupMode: "existing", binaryPath },
            },
            antigravity: {
              driver: "antigravity",
              enabled: true,
              config: {
                authMethod: "oauth-personal",
                binaryPath:
                  official.providerInstances?.antigravity?.config?.binaryPath ||
                  path.join(os.homedir(), ".gemini/bin/agy"),
              },
            },
            claudeAgent: { driver: "claudeAgent", enabled: false },
          },
        }),
        { mode: 0o600 },
      );
    }
    // The owner check in T3 itself arbitrates startup. Only attach to our isolated store.
    try {
      if (fs.existsSync(path.join(dir, "server-runtime.json"))) {
        await this.projects();
        return;
      }
    } catch {}
    const port = await new Promise((resolve, reject) => {
      const socket = net.createServer();
      socket.on("error", reject);
      socket.listen(0, "127.0.0.1", () => {
        const n = socket.address().port;
        socket.close(() => resolve(n));
      });
    });
    const fd = fs.openSync(
      path.join(this.home, "workbench-server.log"),
      "a",
      0o600,
    );
    try {
      this.server = spawn(
        this.executable,
        [
          this.bin,
          "serve",
          "--base-dir",
          this.home,
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
        ],
        { env: this.env, stdio: ["ignore", fd, fd] },
      );
    } finally {
      fs.closeSync(fd);
    }
    let error;
    this.server.on("error", (e) => {
      error = e;
    });
    for (let i = 0; i < 100; i++) {
      if (error || this.server.exitCode !== null)
        throw error || Error("T3 服务启动失败，请查看工作台服务日志");
      if (fs.existsSync(path.join(dir, "server-runtime.json"))) {
        try {
          await this.projects();
          return;
        } catch (e) {
          error = null;
        }
      }
      await sleep(200);
    }
    throw Error("T3 服务没有在本机就绪");
  }
  close() {
    this.server?.kill("SIGTERM");
  }
}
module.exports = { T3 };
