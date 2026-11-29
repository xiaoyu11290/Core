const fs = require("node:fs");
const path = require("node:path");
const { GPT } = require("./models.cjs");
const { randomUUID } = require("node:crypto");
class ProjectStore {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.file = path.join(directory, "projects.json");
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (this.data.version !== 1 || !this.data.projects)
        throw Error("项目记录格式无法识别");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      this.data = { version: 1, active: null, projects: {} };
      this.write(this.data);
    }
    if (!this.data.clientId)
      this.edit((d) => {
        d.clientId = randomUUID();
      });
  }
  write(data) {
    const tmp = this.file + "." + randomUUID();
    const fd = fs.openSync(tmp, "wx", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(data));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(tmp, this.file);
    } catch (e) {
      fs.unlinkSync(tmp);
      throw e;
    }
  }
  edit(fn) {
    const next = structuredClone(this.data);
    const result = fn(next);
    this.write(next);
    this.data = next;
    return result;
  }
  select(v, selection = GPT) {
    this.edit((d) => {
      d.active = v.id;
      d.projects[v.id] ??= {
        id: v.id,
        name: v.title,
        folder: v.workspaceRoot,
        key: randomUUID(),
        root: null,
        memory: "",
        rules: "",
        revision: 0,
        model: selection.model,
        provider: selection.instanceId,
        workerMode: "same",
        children: {},
        accepted: {},
        outbox: [],
        paused: false,
        quotaHold: false,
        policy: "auto",
        memoryHistory: [],
      };
    });
  }
  get(id = this.data.active) {
    const p = this.data.projects[id];
    if (!p) throw Error("请先选择项目");
    return p;
  }
  change(id, fn) {
    return this.edit((d) => fn(d.projects[id]));
  }
}
module.exports = { ProjectStore };
