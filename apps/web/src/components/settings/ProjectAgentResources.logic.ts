import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { applyEdits, modify, parse, printParseErrorCode, type ParseError } from "jsonc-parser";
import type { ProjectMcpProbeTransport } from "@t3tools/contracts";

export type ResourceCategory = "Skills" | "MCP" | "Plugins" | "Prompts";

export interface ResourceSource {
  label: string;
  path: string;
  entry?: "skill" | "command";
  instructions?: string;
}

export const projectResourceSources: Record<ResourceCategory, ResourceSource[]> = {
  Skills: [
    { label: "Codex / .agents", path: ".agents/skills", entry: "skill" },
    { label: "Claude Code", path: ".claude/skills", entry: "skill" },
    { label: "OpenCode", path: ".opencode/skills", entry: "skill" },
    { label: "Antigravity", path: ".gemini/skills", entry: "skill" },
  ],
  MCP: [
    { label: "Codex", path: ".codex/config.toml" },
    { label: "Claude Code", path: ".mcp.json" },
    { label: "Cursor", path: ".cursor/mcp.json" },
    { label: "OpenCode (JSON)", path: "opencode.json" },
    { label: "OpenCode (JSONC)", path: "opencode.jsonc" },
  ],
  Plugins: [
    { label: "Codex", path: ".codex/config.toml" },
    { label: "Codex · Marketplace", path: ".agents/plugins/marketplace.json" },
    { label: "Claude Code", path: ".claude/settings.json" },
    { label: "OpenCode (JSON)", path: "opencode.json" },
    { label: "OpenCode (JSONC)", path: "opencode.jsonc" },
  ],
  Prompts: [
    {
      label: "Codex / AGENTS.md",
      path: ".core/prompts/agents",
      entry: "command",
      instructions: "AGENTS.md",
    },
    {
      label: "Claude Code",
      path: ".core/prompts/claude",
      entry: "command",
      instructions: "CLAUDE.md",
    },
    { label: "Gemini", path: ".core/prompts/gemini", entry: "command", instructions: "GEMINI.md" },
    { label: "Claude Code (/command)", path: ".claude/commands", entry: "command" },
    { label: "OpenCode (/command)", path: ".opencode/commands", entry: "command" },
  ],
};

const ACTIVE_PROMPT =
  /^<!-- core:project-prompt ([a-z0-9-]+)( appended)? -->\r?\n[\s\S]*?^<!-- \/core:project-prompt -->\r?\n?/m;

export function activeProjectPrompt(contents: string | null): string | undefined {
  return contents?.match(ACTIVE_PROMPT)?.[1];
}

export function applyProjectPrompt(
  original: string | null,
  next: { name: string; contents: string } | null,
): string {
  const text = original ?? "";
  const existing = ACTIVE_PROMPT.exec(text);
  if (!next)
    return existing
      ? text.slice(0, existing.index - (existing[2] ? 1 : 0)) +
          text.slice(existing.index + existing[0].length)
      : text;
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(next.name) ||
    /<!--\s*\/?core:project-prompt\b/u.test(next.contents)
  ) {
    throw new Error("Invalid prompt name or reserved marker in prompt content.");
  }
  const separator = existing ? Boolean(existing[2]) : Boolean(text && !text.endsWith("\n"));
  const block = `<!-- core:project-prompt ${next.name}${separator ? " appended" : ""} -->\n${next.contents.trimEnd()}\n<!-- /core:project-prompt -->\n`;
  if (existing) return text.replace(ACTIVE_PROMPT, () => block);
  return `${text}${separator ? "\n" : ""}${block}`;
}

export function newResourcePath(source: ResourceSource, name: string): string | null {
  if (!source.entry) return source.path;
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ||
    name.length > 64 ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)
  )
    return null;
  return source.entry === "skill" ? `${source.path}/${name}/SKILL.md` : `${source.path}/${name}.md`;
}

export function initialResourceContents(source: ResourceSource, path: string) {
  if (source.entry === "skill") {
    return `---\nname: ${path.split("/").at(-2)}\ndescription: \n---\n\n`;
  }
  if (source.path.endsWith("mcp.json")) return '{\n  "mcpServers": {}\n}\n';
  if (source.path.endsWith("/marketplace.json"))
    return '{\n  "name": "local-repo",\n  "plugins": []\n}\n';
  if (/\.jsonc?$/.test(source.path)) return "{\n}\n";
  return "";
}

export function projectSkillMetadata(text: string) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text)?.[1] ?? "";
  const field = (key: "name" | "description") =>
    new RegExp(`^${key}:[ \\t]*([^\\r\\n]+)$`, "m")
      .exec(frontmatter)?.[1]
      ?.trim()
      .replace(/^(["'])(.*)\1$/u, "$2");
  return { name: field("name"), description: field("description") };
}

export function configSyntaxError(path: string, contents: string): string | null {
  if (path.endsWith(".toml")) {
    try {
      parseToml(contents);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
  if (!/\.jsonc?$/.test(path)) return null;
  const errors: ParseError[] = [];
  const comments =
    path.endsWith(".jsonc") || path === ".cursor/mcp.json" || path === ".claude/settings.json";
  const result: unknown = parse(contents, errors, {
    allowTrailingComma: comments,
    disallowComments: !comments,
  });
  if (errors[0])
    return `${printParseErrorCode(errors[0].error)} (line ${contents.slice(0, errors[0].offset).split("\n").length})`;
  return result !== null && typeof result === "object" && !Array.isArray(result)
    ? null
    : "Expected a JSON object.";
}

function objectValue(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function openCodePluginName(entry: unknown): unknown {
  return Array.isArray(entry) ? entry[0] : (objectValue(entry).package ?? entry);
}

export function projectMcpNames(path: string, text: string | null): string[] {
  return projectConfigEntries("MCP", path, text).map(({ name }) => name);
}

function parsedConfig(path: string, text: string) {
  const error = configSyntaxError(path, text);
  if (error) throw new Error(error);
  return objectValue(path.endsWith(".toml") ? parseToml(text) : parse(text));
}

type ConfigCategory = "MCP" | "Plugins";

export interface ProjectConfigEntry {
  name: string;
  enabled?: boolean;
  detail?: string;
  marketplacePluginId?: string;
}

function mcpTablePath(path: string, root: Record<string, unknown>): string[] {
  if (path.endsWith(".toml")) return ["mcp_servers"];
  if (!path.startsWith("opencode.")) return ["mcpServers"];
  const mcp = objectValue(root.mcp);
  // OpenCode V1 used direct keys under mcp. Keep existing projects in that format.
  return mcp.servers === undefined && "mcp" in root && Object.keys(mcp).length > 0
    ? ["mcp"]
    : ["mcp", "servers"];
}

export function projectMcpTransport(
  path: string,
  text: string,
  name: string,
): ProjectMcpProbeTransport | null {
  const root = parsedConfig(path, text);
  const table = mcpTablePath(path, root).reduce((value, key) => objectValue(value[key]), root);
  if (!Object.hasOwn(table, name)) return null;
  const entry = objectValue(table[name]);
  if (entry.enabled === false || entry.disabled === true || entry.type === "sse") return null;
  if (typeof entry.url === "string" && /^https?:\/\//i.test(entry.url)) {
    return { kind: "http", url: entry.url };
  }
  const command = Array.isArray(entry.command) ? entry.command[0] : entry.command;
  const args: unknown = Array.isArray(entry.command) ? entry.command.slice(1) : (entry.args ?? []);
  return typeof command === "string" &&
    command.trim() &&
    Array.isArray(args) &&
    args.every((value): value is string => typeof value === "string")
    ? { kind: "stdio", command, args }
    : null;
}

export function projectConfigEntries(
  category: ConfigCategory,
  path: string,
  text: string | null,
): ProjectConfigEntry[] {
  if (text === null) return [];
  const root = parsedConfig(path, text);
  if (category === "Plugins") {
    if (path.endsWith("/marketplace.json")) {
      return Array.isArray(root.plugins)
        ? root.plugins.flatMap((item: unknown) => {
            const entry = objectValue(item);
            const source = objectValue(entry.source);
            if (typeof entry.name !== "string") return [];
            return [
              {
                name: entry.name,
                ...(typeof root.name === "string"
                  ? { marketplacePluginId: `${entry.name}@${root.name}` }
                  : {}),
                ...(typeof source.path === "string" ? { detail: source.path } : {}),
              },
            ];
          })
        : [];
    }
    if (path.startsWith("opencode.")) {
      const plugins = root.plugins ?? root.plugin;
      const entries = new Map<string, ProjectConfigEntry>();
      if (Array.isArray(plugins)) {
        for (const entry of plugins) {
          const value = openCodePluginName(entry);
          if (typeof value === "string" && value) {
            const enabled = !value.startsWith("-");
            const name = enabled ? value : value.slice(1);
            entries.set(name, { name, enabled });
          }
        }
      }
      return [...entries.values()];
    }
    const table = objectValue(path.endsWith(".toml") ? root.plugins : root.enabledPlugins);
    return Object.entries(table).map(([name, value]) => ({
      name,
      enabled: path.endsWith(".toml") ? objectValue(value).enabled !== false : value === true,
    }));
  }
  const table = mcpTablePath(path, root).reduce((value, key) => objectValue(value[key]), root);
  return Object.entries(table)
    .map(([name, raw]) => {
      const value = objectValue(raw);
      const detail = Array.isArray(value.command) ? value.command[0] : value.command;
      return {
        name,
        ...(typeof detail === "string"
          ? { detail }
          : typeof value.url === "string"
            ? { detail: safeEndpoint(value.url) }
            : {}),
        ...(path.endsWith(".toml") || path.startsWith("opencode.")
          ? { enabled: value.enabled !== false && value.disabled !== true }
          : {}),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function safeEndpoint(value: string): string {
  const url = URL.parse(value);
  return url ? url.origin : "HTTP";
}

function editJson(text: string, path: Array<string | number>, value: unknown) {
  return applyEdits(
    text,
    modify(text, path, value, {
      formattingOptions: { tabSize: 2, insertSpaces: true },
    }),
  );
}

function addTomlTable(text: string, header: string, value: Record<string, unknown>) {
  return appendToml(text, `${header}\n${stringifyToml(value)}`);
}

function appendToml(text: string, block: string) {
  const next = `${text}${text ? (text.endsWith("\n") ? "\n" : "\n\n") : ""}${block}`;
  parseToml(next);
  return next;
}

function setTomlFlag(text: string, table: string, name: string, enabled: boolean) {
  const value = objectValue(parsedConfig(".toml", text)[table]);
  if (!Object.hasOwn(value, name)) {
    return addTomlTable(text, `[${table}.${JSON.stringify(name)}]`, { enabled });
  }
  // Inline tables and dotted declarations need a raw edit to preserve unrelated settings.
  const sections = Array.from(text.matchAll(/^[ \t]*\[(\[)?([^\]\r\n]+)\]\]?[ \t]*(?:#.*)?\r?$/gm));
  for (const [index, section] of sections.entries()) {
    if (section[1]) continue;
    const token = section[2]?.trim();
    if (
      token !== `${table}.${JSON.stringify(name)}` &&
      token !== `${table}.${name}` &&
      token !== `${table}.'${name}'`
    )
      continue;
    const start = section.index + section[0].length;
    const end = sections[index + 1]?.index ?? text.length;
    const body = text.slice(start, end);
    const flag = /^([ \t]*enabled[ \t]*=[ \t]*)(true|false)(?=[ \t]*(?:#|$))/m;
    const edit = flag.test(body)
      ? body.replace(flag, `$1${enabled}`)
      : `\nenabled = ${enabled}${body}`;
    const next = text.slice(0, start) + edit + text.slice(end);
    if (objectValue(objectValue(parsedConfig(".toml", next)[table])[name]).enabled === enabled)
      return next;
    break;
  }
  throw new Error("Edit the configuration file to change this inline setting.");
}

export function setProjectConfigEnabled(
  category: ConfigCategory,
  path: string,
  original: string | null,
  name: string,
  enabled: boolean,
): string {
  const text = original ?? (path.endsWith(".toml") ? "" : "{}\n");
  if (category === "Plugins") {
    if (path.startsWith("opencode.")) {
      if (!name.trim() || name.startsWith("-") || name.length > 160 || /[\r\n\0]/u.test(name))
        throw new Error("Invalid OpenCode plugin");
      const root = parsedConfig(path, text);
      const key = root.plugins === undefined && Array.isArray(root.plugin) ? "plugin" : "plugins";
      const plugins = root[key];
      const entries = Array.isArray(plugins) ? plugins : [];
      if (!enabled)
        return entries.reduceRight<string>(
          (draft, entry: unknown, index) =>
            openCodePluginName(entry) === name ? editJson(draft, [key, index], undefined) : draft,
          text,
        );
      if (
        entries
          .map(openCodePluginName)
          .findLast((entry) => entry === name || entry === `-${name}`) === name
      )
        return text;
      return entries.length === 0 ? editJson(text, [key], [name]) : editJson(text, [key, -1], name);
    }
    if (!/^[\w.-]+@[\w.-]+$/.test(name)) throw new Error("Use plugin@marketplace.");
    return path.endsWith(".toml")
      ? setTomlFlag(text, "plugins", name, enabled)
      : editJson(text, ["enabledPlugins", name], enabled);
  }
  if (!/^[\w./@-]{1,160}$/.test(name)) throw new Error("Invalid configuration name");
  if (path.endsWith(".toml")) return setTomlFlag(text, "mcp_servers", name, enabled);
  if (!path.startsWith("opencode.")) throw new Error("This configuration has no enable switch.");
  const root = parsedConfig(path, text);
  const keys = mcpTablePath(path, root);
  return keys.length === 2
    ? editJson(text, [...keys, name, "disabled"], !enabled)
    : editJson(text, [...keys, name, "enabled"], enabled);
}

export function registerCodexProjectPlugin(original: string | null, name: string, path: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw new Error("Invalid plugin name");
  if (!/^\.\/(?:[\w.-]+\/)*[\w.-]+\/?$/u.test(path) || path.split("/").includes("..")) {
    throw new Error("Use a project-relative directory, such as ./plugins/review.");
  }
  const text = original ?? '{"name":"local-repo","plugins":[]}\n';
  const root = parsedConfig("marketplace.json", text);
  if (typeof root.name !== "string" || !/^[\w.-]+$/.test(root.name))
    throw new Error("The marketplace must have a valid name.");
  const entries = Array.isArray(root.plugins) ? root.plugins : [];
  if (entries.some((entry: unknown) => objectValue(entry).name === name))
    throw new Error("Plugin already exists in this marketplace.");
  const entry = {
    name,
    source: { source: "local", path },
    policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
  };
  return entries.length === 0
    ? editJson(text, ["plugins"], [entry])
    : editJson(text, ["plugins", -1], entry);
}

export function importProjectMcp(path: string, original: string | null, imported: string) {
  const root = parsedConfig(path, imported);
  const inputKeys = mcpTablePath(path, root);
  const entries = Object.entries(inputKeys.reduce((value, key) => objectValue(value[key]), root));
  const existing = new Set(projectMcpNames(path, original));
  const additions = entries.filter(([name]) => !existing.has(name));
  if (!additions.length) throw new Error("No new MCP servers in this configuration file.");
  return additions.reduce(
    (text, [name, value]) => {
      assertMcpName(name);
      if (!Object.keys(objectValue(value)).length) throw new Error(`Invalid MCP server: ${name}`);
      if (path.endsWith(".toml")) {
        return appendToml(text, stringifyToml({ mcp_servers: { [name]: objectValue(value) } }));
      }
      const keys = mcpTablePath(path, parsedConfig(path, text));
      if (path.startsWith("opencode.") && keys.length !== inputKeys.length && existing.size) {
        throw new Error("The imported file uses a different OpenCode MCP format.");
      }
      return editJson(text, [...(existing.size ? keys : inputKeys), name], value);
    },
    original ?? (path.endsWith(".toml") ? "" : "{}\n"),
  );
}

function assertMcpName(name: string) {
  if (
    !/^[a-zA-Z0-9_-]{1,80}$/.test(name) ||
    ["__proto__", "prototype", "constructor"].includes(name)
  )
    throw new Error("Invalid MCP name");
}

export function appendProjectMcp(
  path: string,
  original: string | null,
  id: string,
  target: string,
  args: string[],
) {
  assertMcpName(id);
  if (projectMcpNames(path, original).includes(id)) throw new Error(`MCP already exists: ${id}`);
  const remote = /^https?:\/\//i.test(target);
  if (!target.trim() || (remote && (args.length || !URL.canParse(target))))
    throw new Error("Invalid MCP address or arguments");
  if (path.endsWith(".toml")) {
    const value = remote ? { url: target } : { command: target, args };
    return addTomlTable(original ?? "", `[mcp_servers.${id}]`, value);
  }
  const text = original ?? "{}\n";
  if (path.startsWith("opencode.")) {
    const keys = mcpTablePath(path, parsedConfig(path, text));
    return editJson(
      text,
      [...keys, id],
      remote ? { type: "remote", url: target } : { type: "local", command: [target, ...args] },
    );
  }
  const value = remote
    ? path === ".mcp.json"
      ? { type: "http", url: target }
      : { url: target }
    : { command: target, args };
  return editJson(text, ["mcpServers", id], value);
}
