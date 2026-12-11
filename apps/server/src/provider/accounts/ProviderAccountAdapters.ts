import {
  ProviderAccountError,
  type ProviderDriverKind,
  type ProviderAccount,
  type ProviderAccountProviderKind,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  isManagedChatGptCodex,
  MANAGED_CODEX_ACCOUNT_NOTE,
} from "./ManagedCodexAccountBoundary.ts";
import { verifyLegacyAccountProfile } from "./ManagedAccountSlot.ts";
import { verifyAppliedToken } from "./ProviderAccountCredentialFile.ts";
import {
  readAccountSecret,
  type ProviderAccountSecretPayload,
} from "./ProviderAccountSecretVault.ts";

export interface AccountRuntimeInjection {
  readonly providerKind: ProviderAccountProviderKind;
  readonly envSet: Readonly<Record<string, string>>;
  readonly envUnset: ReadonlyArray<string>;
  readonly configPatch: Readonly<Record<string, unknown>>;
  readonly disableGlobalFallback: boolean;
}

const encodeJsonUnknown = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeTokenObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
function validAccountTokenSnapshot(text: string): boolean {
  const object = decodeTokenObject(text);
  return Option.isSome(object) && Object.keys(object.value).length > 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function isCopilotAcpConfig(config: unknown): boolean {
  const data = asRecord(config);
  const agentId = typeof data.agentId === "string" ? data.agentId.trim().toLowerCase() : "";
  const commandPath = typeof data.commandPath === "string" ? data.commandPath.trim() : "";
  return (
    agentId === "github-copilot-cli" ||
    agentId === "copilot" ||
    /(?:^|[\\/])copilot(?:\.exe|\.cmd)?$/i.test(commandPath)
  );
}

function isDeepSeekGatewayConfig(driverKind: ProviderDriverKind, config: unknown): boolean {
  return driverKind === "claudeAgent" && asRecord(config).gateway === "deepseek";
}

export function isExternalOpenCodeConfig(driverKind: ProviderDriverKind, config: unknown): boolean {
  if (driverKind !== "opencode") return false;
  const serverUrl = asRecord(config).serverUrl;
  return typeof serverUrl === "string" && serverUrl.trim().length > 0;
}

/** Classifies a Core provider instance into one of the 6 supported multi-account provider kinds. */
export function classifyProviderAccountKind(
  driverKind: ProviderDriverKind,
  config?: unknown,
): ProviderAccountProviderKind | null {
  if (driverKind === "codex") return "codex";
  if (driverKind === "antigravity") return "antigravity";
  if (driverKind === "opencode") return "opencode";
  if (driverKind === "claudeAgent") {
    return isDeepSeekGatewayConfig(driverKind, config) ? "deepseek" : "claude";
  }
  if (driverKind === "acpRegistry") {
    if (isHarnessConfig(config)) return "deepseek";
    if (isCopilotAcpConfig(config)) return "copilot";
  }
  return null;
}

/**
 * Computes the isolated process environment and config overrides for a specific account,
 * scrubbing conflicting ambient variables and preventing silent fallback to global CLI logins.
 */
export const buildAccountRuntimeInjection = Effect.fn(
  "ProviderAccountAdapters.buildAccountRuntimeInjection",
)(function* (input: {
  readonly account: ProviderAccount;
  readonly instanceConfig?: ProviderInstanceConfig | undefined;
}) {
  const path = yield* Path.Path;
  const { account, instanceConfig } = input;
  const secretOpt =
    account.secretRef != null
      ? yield* readAccountSecret(account.secretRef, account)
      : Option.none<ProviderAccountSecretPayload>();
  const secret = Option.getOrUndefined(secretOpt);
  if (
    account.providerKind === "codex" &&
    (isManagedChatGptCodex(account.driverKind, instanceConfig?.config) || secret?.managedClientId)
  ) {
    return yield* new ProviderAccountError({
      code: "unsupported-operation",
      instanceId: account.providerInstanceId,
      accountId: account.id,
      detail: MANAGED_CODEX_ACCOUNT_NOTE,
    });
  }
  const managed = !account.isDefaultMigrated || !!account.profilePath || !!account.secretRef;
  const unusable = () =>
    new ProviderAccountError({
      code: "secret-error",
      accountId: account.id,
      detail:
        "The selected account has no usable credentials. Reconnect the original account or add a separate Agent connection.",
    });
  if (
    (account.secretRef &&
      !(
        secret?.apiKey?.trim() ||
        secret?.tokenSnapshotJson?.trim() ||
        secret?.managedClientId?.trim()
      )) ||
    (managed && account.authMethod === "api-key" && !secret?.apiKey?.trim()) ||
    (managed && account.authMethod === "token-snapshot" && !secret?.tokenSnapshotJson?.trim()) ||
    (managed && !account.profilePath && !secret?.apiKey?.trim() && !secret?.managedClientId?.trim())
  )
    return yield* unusable();
  if (
    secret?.tokenSnapshotJson !== undefined &&
    !validAccountTokenSnapshot(secret.tokenSnapshotJson)
  )
    return yield* unusable();
  const slotPath = account.profilePath ? yield* verifyLegacyAccountProfile(account) : "";
  if (secret?.nativeActivationId !== undefined) {
    if (!slotPath || !secret.tokenSnapshotJson || account.authMethod === "profile-dir") {
      return yield* unusable();
    }
    yield* verifyAppliedToken(account, slotPath, secret.nativeActivationId);
  } else if (
    slotPath &&
    account.authMethod === "token-snapshot" &&
    (account.providerKind === "codex" ||
      account.providerKind === "claude" ||
      account.providerKind === "antigravity")
  ) {
    // Initial imports predate the revision receipt and already wrote the native token.
    yield* verifyAppliedToken(account, slotPath);
  }

  switch (account.providerKind) {
    case "codex": {
      const envUnset = [
        "OPENAI_API_KEY",
        "OPENAI_BASE_URL",
        "ACCESS_TOKEN",
        "OPENAI_ORGANIZATION",
        "OPENAI_PROJECT",
        "T3CODE_CODEX_LAUNCH_ARGS",
      ];
      const envSet: Record<string, string> = {
        ...(slotPath ? { CODEX_HOME: slotPath } : {}),
        CODEX_DISABLE_DAEMON: "1",
        ...(account.authMethod === "api-key" && secret?.apiKey
          ? { OPENAI_API_KEY: secret.apiKey }
          : {}),
      };
      const configPatch: Record<string, unknown> = slotPath
        ? { homePath: slotPath, shadowHomePath: "" }
        : {};
      return {
        providerKind: "codex",
        envSet,
        envUnset,
        configPatch,
        disableGlobalFallback: true,
      } satisfies AccountRuntimeInjection;
    }
    case "claude": {
      const envUnset = [
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
        "CLAUDECODE",
        "CLAUDE_CODE_SESSION_ID",
        "CLAUDE_CODE_HOST_SESSION_ID",
        "CLAUDE_CODE_CHILD_SESSION",
        "CLAUDE_CODE_SESSION_ATTENDED",
        "CLAUDE_CODE_MESSAGING_SOCKET",
        "CLAUDE_CODE_MESSAGING_TOKEN",
        "CLAUDE_CODE_EXECPATH",
        "CLAUDE_CODE_DESKTOP_APP_VERSION",
        "CLAUDE_EFFORT",
        "CLAUDE_PID",
        "CLAUDE_AGENT_SDK_VERSION",
        "ELECTRON_RUN_AS_NODE",
      ];
      // Preserve HOME so macOS Keychain hashes CLAUDE_CONFIG_DIR cleanly per slot.
      const envSet: Record<string, string> = {
        ...(slotPath ? { CLAUDE_CONFIG_DIR: slotPath } : {}),
        ...(account.authMethod === "api-key" && secret?.apiKey
          ? { ANTHROPIC_API_KEY: secret.apiKey }
          : {}),
      };
      return {
        providerKind: "claude",
        envSet,
        envUnset,
        configPatch: slotPath ? { homePath: slotPath } : {},
        disableGlobalFallback: true,
      } satisfies AccountRuntimeInjection;
    }
    case "antigravity": {
      const envUnset = [
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "GOOGLE_APPLICATION_CREDENTIALS",
        "GOOGLE_CLOUD_PROJECT",
        "GOOGLE_CLOUD_LOCATION",
        "GOOGLE_CLOUD_QUOTA_PROJECT",
        "GOOGLE_GENAI_USE_VERTEXAI",
        "GCLOUD_PROJECT",
        "CLOUDSDK_CORE_PROJECT",
        "AGY_ACP_CCPA_PROJECT",
      ];
      const envSet: Record<string, string> = {
        ...(slotPath ? { GEMINI_HOME: slotPath } : {}),
        AGY_ACP_FORCE_FILE_STORAGE: "1",
        ...(account.authMethod === "api-key" && secret?.apiKey
          ? { GEMINI_API_KEY: secret.apiKey }
          : {}),
      };
      const configPatch: Record<string, unknown> =
        account.authMethod === "api-key" && secret?.apiKey
          ? { authMethod: "gemini-api-key", apiKey: secret.apiKey }
          : {};
      return {
        providerKind: "antigravity",
        envSet,
        envUnset,
        configPatch,
        disableGlobalFallback: true,
      } satisfies AccountRuntimeInjection;
    }
    case "opencode": {
      if (isExternalOpenCodeConfig(account.driverKind, instanceConfig?.config)) {
        return {
          providerKind: "opencode",
          envSet: {},
          envUnset: [],
          configPatch: {},
          disableGlobalFallback: false,
        } satisfies AccountRuntimeInjection;
      }
      const envUnset = ["OPENCODE_API_KEY", "OPENCODE_AUTH_CONTENT"];
      const authContent = secret?.nativeActivationId
        ? ""
        : (secret?.tokenSnapshotJson ??
          (secret?.apiKey
            ? encodeJsonUnknown({ "opencode-go": { type: "api", key: secret.apiKey } })
            : ""));
      const envSet: Record<string, string> = {
        ...(slotPath
          ? {
              XDG_DATA_HOME: path.join(slotPath, "data"),
              XDG_CONFIG_HOME: path.join(slotPath, "config"),
              XDG_CACHE_HOME: path.join(slotPath, "cache"),
              XDG_STATE_HOME: path.join(slotPath, "state"),
              OPENCODE_CONFIG_DIR: path.join(slotPath, "config", "opencode"),
            }
          : {}),
        OPENCODE_DB: "opencode.db",
        OPENCODE_AUTH_CONTENT: authContent,
      };
      return {
        providerKind: "opencode",
        envSet,
        envUnset,
        configPatch: {},
        disableGlobalFallback: true,
      } satisfies AccountRuntimeInjection;
    }
    case "deepseek": {
      const gateway = isDeepSeekGatewayConfig(account.driverKind, instanceConfig?.config);
      if (gateway) {
        const envUnset = [
          "ANTHROPIC_API_KEY",
          "ANTHROPIC_AUTH_TOKEN",
          "ANTHROPIC_BASE_URL",
          "CLAUDE_CODE_OAUTH_TOKEN",
          "CLAUDE_CODE_USE_BEDROCK",
          "CLAUDE_CODE_USE_VERTEX",
          "CLAUDE_CODE_USE_FOUNDRY",
        ];
        const claudeConfigDir = slotPath ? path.join(slotPath, "claude-config") : "";
        const envSet: Record<string, string> = {
          ...(secret?.apiKey ? { ANTHROPIC_AUTH_TOKEN: secret.apiKey } : {}),
          ANTHROPIC_API_KEY: "",
          CLAUDE_CODE_OAUTH_TOKEN: "",
          ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic",
          CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "1",
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          ...(claudeConfigDir ? { CLAUDE_CONFIG_DIR: claudeConfigDir } : {}),
        };
        return {
          providerKind: "deepseek",
          envSet,
          envUnset,
          configPatch: claudeConfigDir ? { homePath: claudeConfigDir } : {},
          disableGlobalFallback: true,
        } satisfies AccountRuntimeInjection;
      }
      const dshHome = slotPath ? path.join(slotPath, "dsh-home") : "";
      const envUnset = ["DEEPSEEK_API_KEY"];
      const envSet: Record<string, string> = {
        ...(dshHome ? { DSH_HOME: dshHome } : {}),
        ...(account.authMethod === "api-key" && secret?.apiKey
          ? { DEEPSEEK_API_KEY: secret.apiKey }
          : {}),
      };
      return {
        providerKind: "deepseek",
        envSet,
        envUnset,
        configPatch: {},
        disableGlobalFallback: true,
      } satisfies AccountRuntimeInjection;
    }
    case "copilot": {
      const envUnset = [
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "GITHUB_ENTERPRISE_TOKEN",
        "COPILOT_GITHUB_TOKEN",
      ];
      const envSet: Record<string, string> = {
        ...(slotPath
          ? {
              GH_CONFIG_DIR: path.join(slotPath, "gh-config"),
              XDG_CONFIG_HOME: path.join(slotPath, "xdg-config"),
              XDG_STATE_HOME: path.join(slotPath, "xdg-state"),
              COPILOT_HOME: path.join(slotPath, "copilot"),
            }
          : {}),
        ...(secret?.apiKey
          ? {
              GH_TOKEN: secret.apiKey,
              GITHUB_TOKEN: secret.apiKey,
            }
          : {}),
      };
      return {
        providerKind: "copilot",
        envSet,
        envUnset,
        configPatch: {},
        disableGlobalFallback: true,
      } satisfies AccountRuntimeInjection;
    }
  }
});

/** Applies an `AccountRuntimeInjection` onto a base environment map without mutating the input. */
export function applyAccountInjectionToEnv(
  baseEnv: NodeJS.ProcessEnv,
  injection: AccountRuntimeInjection,
): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...baseEnv };
  const unsetUpper = new Set(injection.envUnset.map((name) => name.toUpperCase()));
  for (const existingKey of Object.keys(next)) {
    if (unsetUpper.has(existingKey.toUpperCase())) {
      delete next[existingKey];
    }
  }
  for (const [key, value] of Object.entries(injection.envSet)) {
    next[key] = value;
  }
  return next;
}
