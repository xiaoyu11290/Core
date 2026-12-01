import { expect, it } from "vite-plus/test";
import { appendProjectMcp, projectMcpNames } from "./ProjectAgentResources.logic";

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
