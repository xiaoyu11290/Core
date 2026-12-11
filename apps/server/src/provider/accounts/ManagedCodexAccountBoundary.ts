export const MANAGED_CODEX_ACCOUNT_NOTE =
  "Managed Codex uses its own ChatGPT connection. Add a separate Agent connection in Settings to use another account.";

export function isManagedChatGptCodex(driver: string, config: unknown): boolean {
  return (
    driver === "codex" &&
    config !== null &&
    typeof config === "object" &&
    "setupMode" in config &&
    config.setupMode === "managed"
  );
}
