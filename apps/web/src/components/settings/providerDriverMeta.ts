import { codeBuddyConnectionKind, type ProviderInstanceConfig } from "@t3tools/contracts";
export { providerClients } from "@t3tools/client-runtime/provider-clients";

export function localizeProviderBadgeLabel(
  badgeLabel: string,
  labels: { readonly earlyAccess: string; readonly new: string },
): string {
  if (badgeLabel === "Early Access") return labels.earlyAccess;
  if (badgeLabel === "New") return labels.new;
  return badgeLabel;
}

export function readConfigString(config: unknown, key: string): string | null {
  if (config === null || typeof config !== "object") return null;
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function providerConnectionMethod(instance: ProviderInstanceConfig, label: string): string {
  switch (instance.driver) {
    case "codex":
      return readConfigString(instance.config, "setupMode") === "managed"
        ? "Core-managed Codex CLI"
        : "Codex CLI";
    case "claudeAgent":
      return readConfigString(instance.config, "gateway") === "deepseek"
        ? "Claude Code CLI → DeepSeek API (API Key)"
        : "Claude Agent SDK · Claude Code CLI";
    case "antigravity":
      return isAntigravityCli(instance) ? "Antigravity CLI (agy) · ACP" : "Antigravity ACP runtime";
    case "acpRegistry": {
      if (readConfigString(instance.config, "source") !== "local")
        return ["ACP Registry", readConfigString(instance.config, "agentId")]
          .filter(Boolean)
          .join(" · ");
      if (isMiMoCodeCli(instance)) return "MiMo Code · ACP";
      const kind = codeBuddyConnectionKind(instance);
      if (kind === "desktop-cli") return "CodeBuddy CLI · ACP (desktop)";
      if (kind === "cli") return "CodeBuddy CLI · ACP";
      const executable = readConfigString(instance.config, "commandPath")?.split(/[\\/]/).at(-1);
      return executable ? `${executable} · CLI · ACP` : "Local ACP command";
    }
    case "cursor":
      return "Cursor Agent SDK";
    case "opencode":
      return readConfigString(instance.config, "serverUrl") ? "OpenCode HTTP API" : "OpenCode CLI";
    case "fx":
    case "grok":
    case "kiro":
    case "muse":
    case "pi":
      return `${label} CLI`;
    default:
      return String(instance.driver);
  }
}

export function isMiMoCodeCli(instance: ProviderInstanceConfig) {
  const config = instance.config;
  return (
    instance.driver === "acpRegistry" &&
    readConfigString(config, "source") === "local" &&
    /^mimo(?:\.exe)?$/i.test(
      readConfigString(config, "commandPath")?.split(/[\\/]/).at(-1) ?? "",
    ) &&
    typeof config === "object" &&
    config !== null &&
    "commandArgs" in config &&
    Array.isArray(config.commandArgs) &&
    config.commandArgs[0] === "acp"
  );
}

export function isAntigravityCli(instance: ProviderInstanceConfig) {
  return (
    instance.driver === "antigravity" &&
    /^(agy|agy\.exe)$/i.test(
      readConfigString(instance.config, "binaryPath")?.split(/[\\/]/).at(-1) ?? "",
    )
  );
}
