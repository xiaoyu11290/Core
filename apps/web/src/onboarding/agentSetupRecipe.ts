import {
  codeBuddyConnectionKind,
  isMiMoCodeCli,
  type ExecutionEnvironmentPlatformOs,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
import {
  quoteProviderBinary,
  resolveOnboardingProviderInstallCommand,
} from "./providerReadiness.logic";

export interface AgentSetupRecipe {
  install?: string;
  installUrl?: string;
  registryAgent?: string;
  login?: string;
  hint?: string;
}

export function agentSetupLoginCommand(
  login: string | undefined,
  instance: ProviderInstanceConfig,
  platform: ExecutionEnvironmentPlatformOs,
): string | undefined {
  if (!login || !instance.config || typeof instance.config !== "object") return login;
  const config = instance.config;
  const binary =
    instance.driver === "acpRegistry" && "commandPath" in config
      ? config.commandPath
      : "binaryPath" in config
        ? config.binaryPath
        : undefined;
  if (typeof binary !== "string" || !binary.trim()) return login;

  const [name, ...args] = login.split(" ");
  const command = [quoteProviderBinary(binary, name!, platform), ...args].join(" ");
  if (!isMiMoCodeCli(instance)) return command;
  if (platform === "windows" && /^mimo(?:\.exe)?$/i.test(binary.trim())) {
    return `if (Get-Command ${binary.trim()} -ErrorAction SilentlyContinue) { ${binary.trim()} auth login } else { & "$env:USERPROFILE\\.mimocode\\bin\\mimo.exe" auth login }`;
  }
  if ((platform === "darwin" || platform === "linux") && binary.trim() === "mimo") {
    return 'PATH="${PATH:+$PATH:}$HOME/.mimocode/bin" mimo auth login';
  }
  return command;
}

export function agentSetupRecipe(
  instance: ProviderInstanceConfig,
  platform: ExecutionEnvironmentPlatformOs,
): AgentSetupRecipe | undefined {
  const windows = platform === "windows";
  const npm = windows ? "npm.cmd" : "npm";
  const config = instance.config && typeof instance.config === "object" ? instance.config : {};
  switch (instance.driver) {
    case "codex":
    case "claudeAgent":
      return {
        install: resolveOnboardingProviderInstallCommand(
          instance.driver === "codex" ? "codex" : "claudeAgent",
          platform,
        ),
        ...("gateway" in config && config.gateway
          ? { hint: "Use the gateway API key configured for this connection." }
          : {}),
      };
    case "grok":
      return { installUrl: "https://x.ai/cli", login: "grok login" };
    case "kiro":
      return { installUrl: "https://kiro.dev/docs/cli/installation/", login: "kiro-cli login" };
    case "opencode":
      return { install: `${npm} install -g @opencode/cli`, login: "opencode auth login" };
    case "pi":
      return {
        install: `${npm} install -g --ignore-scripts @earendil-works/pi-coding-agent`,
        login: "pi",
        hint: "In Pi, enter /login and choose your provider.",
      };
    case "muse":
      return { installUrl: "https://dev.meta.ai/docs/muse-code", login: "muse login" };
    case "fx":
      return {
        ...(windows
          ? { installUrl: "https://fx.sh" }
          : { install: "curl -fsSL https://fx.sh/setup.sh | bash" }),
        login: "fx login",
      };
    case "acpRegistry":
      if (!("source" in config) || config.source !== "local") {
        return "agentId" in config && typeof config.agentId === "string" && config.agentId
          ? { registryAgent: config.agentId }
          : undefined;
      }
      if (isMiMoCodeCli(instance))
        return {
          install: windows
            ? `${npm} install -g @mimo-ai/cli`
            : "curl -fsSL https://mimo.xiaomi.com/install | bash",
          login: "mimo auth login",
        };
      switch (codeBuddyConnectionKind(instance)) {
        case "cli":
          return {
            install: windows
              ? "irm https://www.codebuddy.cn/cli/install.ps1 | iex"
              : "curl -fsSL https://www.codebuddy.cn/cli/install.sh | bash",
            hint: "For a mainland China CodeBuddy account, choose the mainland sign-in method (internal).",
          };
        case "desktop-cli":
          return {
            installUrl: "https://www.codebuddy.cn/work/",
            hint: "Sign in to WorkBuddy on this computer, then check the connection again.",
          };
      }
      if (isHarnessConfig(config))
        return {
          install: `${npm} install -g @deepseek-ai/dsh`,
          hint: "The CLI requires Node.js 24.9 or later. Use the acp profile in DeepSeek Harness. Connect your account under its model settings.",
        };
      if (
        "commandPath" in config &&
        typeof config.commandPath === "string" &&
        /(?:^|[\\/])zcode-acp-server(?:\.(?:exe|cmd))?$/i.test(config.commandPath)
      ) {
        return {
          install: `${npm} install -g zcode-acp-server`,
          hint: "Install Node.js 22 or later for the bridge. Open ZCode and connect a model provider, then check the connection again.",
        };
      }
      return {
        hint: "Install the executable specified for this connection on the selected computer, then check its path.",
      };
    default:
      return undefined;
  }
}
