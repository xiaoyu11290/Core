import { expect, it } from "vite-plus/test";
import { movedSettingsPath, SETTINGS_NAV_GROUPS, SETTINGS_RESOURCE_PATHS } from "./settingsSearch";
import {
  activeProjectPrompt,
  applyProjectPrompt,
  appendProjectMcp,
  importProjectMcp,
  projectMcpNames,
  projectMcpTransport,
  projectConfigEntries,
  setProjectConfigEnabled,
  registerCodexProjectPlugin,
} from "./ProjectAgentResources.logic";

it("switches and removes a prompt preset without replacing project instructions", () => {
  const original = "# Project rules\nKeep the build offline.\n";
  const applied = applyProjectPrompt(original, { name: "review", contents: "Review for $1." });
  expect(activeProjectPrompt(applied)).toBe("review");
  expect(applied).toContain("Review for $1.");
  const switched = applyProjectPrompt(applied, {
    name: "design",
    contents: "Use the project tokens.",
  });
  expect(activeProjectPrompt(switched)).toBe("design");
  expect(switched).not.toContain("Review for");
  expect(applyProjectPrompt(switched, null)).toBe(original);
  const withoutNewline = original.trimEnd();
  const appended = applyProjectPrompt(withoutNewline, { name: "review", contents: "Review." });
  expect(applyProjectPrompt(appended, null)).toBe(withoutNewline);
});

it("preserves existing TOML and rejects duplicate MCP names", () => {
  const path = ".codex/config.toml";
  const original = '# Keep this setting\nmodel = "demo"\n[mcp_servers]\n';
  const first = appendProjectMcp(path, original, "browser", "browser-cli", ["--stdio"]);
  const second = appendProjectMcp(path, first, "remote", "https://example.com/mcp", []);
  expect(second.startsWith(original)).toBe(true);
  expect(projectMcpNames(path, second)).toEqual(["browser", "remote"]);
  expect(() => appendProjectMcp(path, second, "browser", "other", [])).toThrow();
});

it("keeps comments and other entries when adding a Cursor MCP", () => {
  const path = ".cursor/mcp.json";
  const original = '{\n // Existing configuration\n "mcpServers": {"one":{"command":"local"}}\n}';
  const next = appendProjectMcp(path, original, "two", "two-cli", ["a b"]);
  expect(next).toContain("// Existing configuration");
  expect(projectMcpNames(path, next)).toEqual(["one", "two"]);
});

it("keeps nested TOML import settings inside the imported server", () => {
  const original = '# Keep this\n[mcp_servers.existing]\ncommand = "existing"\n';
  const imported =
    '[mcp_servers.demo]\ncommand = "demo"\n[mcp_servers.demo.env]\nHOME_OVERRIDE = "example"\n';
  const next = importProjectMcp(".codex/config.toml", original, imported);
  expect(next).toContain("[mcp_servers.demo.env]");
  expect(next.startsWith(original)).toBe(true);
  expect(projectMcpNames(".codex/config.toml", next)).toEqual(["demo", "existing"]);
});

it("removes the configured OpenCode package without changing sibling plugins or settings", () => {
  const original =
    '{\n // Preserve this comment\n "plugins":[{"package":"demo@1","options":{"enabled":true}},"other"],"theme":"dark"\n}';
  const next = setProjectConfigEnabled("Plugins", "opencode.jsonc", original, "demo@1", false);
  expect(next).toContain("Preserve this comment");
  expect(next).toMatch(/"theme"\s*:\s*"dark"/);
  expect(projectConfigEntries("Plugins", "opencode.jsonc", next)).toEqual([
    { name: "other", enabled: true },
  ]);
});

it("imports only new MCP entries and uses the existing OpenCode format", () => {
  const path = "opencode.jsonc";
  const first = appendProjectMcp(path, null, "one", "one-cli", ["a b"]);
  const imported =
    '{"mcp":{"servers":{"one":{"type":"remote","url":"https://one.test"},"two":{"type":"remote","url":"https://two.test/mcp"}}}}';
  const merged = importProjectMcp(path, first, imported);
  expect(projectMcpTransport(path, merged, "one")).toEqual({
    kind: "stdio",
    command: "one-cli",
    args: ["a b"],
  });
  expect(projectMcpTransport(path, merged, "two")).toEqual({
    kind: "http",
    url: "https://two.test/mcp",
  });
  const disabled = setProjectConfigEnabled("MCP", path, merged, "two", false);
  expect(projectMcpTransport(path, disabled, "two")).toBeNull();
  expect(projectConfigEntries("MCP", path, disabled)).toContainEqual({
    name: "two",
    detail: "https://two.test",
    enabled: false,
  });
});

it("changes Codex marketplace plugins without editing an adjoining skill table", () => {
  const original = '# Keep user formatting\nmodel = "demo"\n';
  const market = registerCodexProjectPlugin(null, "review", "./plugins/review");
  expect(projectConfigEntries("Plugins", ".agents/plugins/marketplace.json", market)).toEqual([
    { name: "review", detail: "./plugins/review", marketplacePluginId: "review@local-repo" },
  ]);
  const added = setProjectConfigEnabled(
    "Plugins",
    ".codex/config.toml",
    original,
    "review@local-repo",
    true,
  );
  const skillTable = '\n[[skills.config]]\nname = "review"\nenabled = true\n';
  const off = setProjectConfigEnabled(
    "Plugins",
    ".codex/config.toml",
    added + skillTable,
    "review@local-repo",
    false,
  );
  expect(off.startsWith(original)).toBe(true);
  expect(off.endsWith(skillTable)).toBe(true);
  expect(projectConfigEntries("Plugins", ".codex/config.toml", off)).toEqual([
    { name: "review@local-repo", enabled: false },
  ]);
});

it("keeps each project resource editor reachable in the full-screen settings navigation", () => {
  const visible = SETTINGS_NAV_GROUPS.flatMap((group) => group.paths);
  for (const path of [
    "/settings/mcp",
    "/settings/skills",
    "/settings/plugins",
    "/settings/prompts",
  ] as const) {
    expect(SETTINGS_RESOURCE_PATHS.has(path)).toBe(true);
    expect(visible.filter((candidate) => candidate === path)).toEqual([path]);
    expect(movedSettingsPath(path, "")).toBeNull();
  }
});
