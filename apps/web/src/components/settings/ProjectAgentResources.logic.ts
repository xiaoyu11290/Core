import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { applyEdits, modify, parse, printParseErrorCode, type ParseError } from "jsonc-parser";

export type ResourceCategory = "Skills" | "MCP" | "Prompts";

export interface ResourceSource {
  label: string;
  path: string;
  entry?: "skill" | "command";
}

export const projectResourceSources: Record<ResourceCategory, ResourceSource[]> = {
  Skills: [
    { label: "Shared (.agents)", path: ".agents/skills", entry: "skill" },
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
  Prompts: [
    { label: "AGENTS.md", path: "AGENTS.md" },
    { label: "Claude Code", path: "CLAUDE.md" },
    { label: "Gemini", path: "GEMINI.md" },
    { label: "Claude Code (/command)", path: ".claude/commands", entry: "command" },
    { label: "OpenCode (/command)", path: ".opencode/commands", entry: "command" },
  ],
};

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
  if (/\.jsonc?$/.test(source.path)) return "{\n}\n";
  return "";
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
  const comments = path.endsWith(".jsonc") || path === ".cursor/mcp.json";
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

export function projectMcpNames(path: string, text: string | null): string[] {
  if (text === null) return [];
  const error = configSyntaxError(path, text);
  if (error) throw new Error(error);
  const toml = path.endsWith(".toml");
  const root = objectValue(toml ? parseToml(text) : parse(text));
  const mcp = objectValue(root.mcp);
  const table = toml
    ? root.mcp_servers
    : path.startsWith("opencode.")
      ? (mcp.servers ?? mcp)
      : root.mcpServers;
  return Object.keys(objectValue(table)).sort();
}

export function appendProjectMcp(
  path: string,
  original: string | null,
  id: string,
  target: string,
  args: string[],
) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || ["__proto__", "prototype", "constructor"].includes(id))
    throw new Error("Invalid MCP name");
  if (projectMcpNames(path, original).includes(id)) throw new Error(`MCP already exists: ${id}`);
  const remote = /^https?:\/\//i.test(target);
  if (!target.trim() || (remote && (args.length || !URL.canParse(target))))
    throw new Error("Invalid MCP address or arguments");
  if (path.endsWith(".toml")) {
    const value = remote ? { url: target } : { command: target, args };
    return (
      (original ? original + (original.endsWith("\n") ? "\n" : "\n\n") : "") +
      `[mcp_servers.${id}]\n${stringifyToml(value)}`
    );
  }
  const value = remote
    ? path === ".mcp.json"
      ? { type: "http", url: target }
      : { url: target }
    : { command: target, args };
  const text = original ?? "{}\n";
  return applyEdits(
    text,
    modify(text, ["mcpServers", id], value, {
      formattingOptions: { tabSize: 2, insertSpaces: true },
    }),
  );
}
