export function isHarnessCommand(command: string) {
  return /(?:^|[\\/])dsh(?:\.exe|\.cmd)?$/i.test(command.trim());
}

export function isHarnessConfig(config: unknown): boolean {
  if (!config || typeof config !== "object") return false;
  const data = config as Record<string, unknown>;
  return (
    data.source === "local" &&
    typeof data.commandPath === "string" &&
    isHarnessCommand(data.commandPath) &&
    Array.isArray(data.commandArgs) &&
    data.commandArgs.some(
      (arg, i, args) =>
        (arg === "--profile" && args[i + 1] === "acp") ||
        arg === "--profile=acp" ||
        (i === 0 && arg === "acp"),
    )
  );
}

export const harnessDisplayName = "DeepSeek Harness";
export const harnessInstanceId = "deepseek-harness";
export const macHarnessCommand =
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";

export const harnessRoutes = [
  { route: "deepseek-account", model: "deepseek-flash", name: "DeepSeek V4.1 Flash · 账号" },
  { route: "deepseek-account", model: "deepseek-v4-pro", name: "DeepSeek V4 Pro · 账号" },
  { route: "deepseek-official", model: "deepseek-flash", name: "DeepSeek V4.1 Flash · API" },
  { route: "deepseek-official", model: "deepseek-v4-pro", name: "DeepSeek V4 Pro · API" },
];
export const harnessModels = harnessRoutes.map(({ route, model, name }) => ({
  slug: JSON.stringify([route, model]),
  name,
}));
