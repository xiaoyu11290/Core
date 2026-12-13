import {
  ProviderAccountError,
  ProviderDriverKind,
  type ProviderAccount,
  type ProviderAccountAuthMethod,
  type ProviderAccountBalanceAmount,
  type ProviderAccountCapabilities,
  type ProviderAccountIdentity,
  type ProviderAccountProviderKind,
  type ProviderAccountQuotaSnapshot,
  type ProviderAccountQuotaState,
  type ProviderAccountsLoginInstruction,
  type ProviderAccountStatus,
  type ProviderInstanceConfig,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  isManagedChatGptCodex,
  MANAGED_CODEX_ACCOUNT_NOTE,
} from "./ManagedCodexAccountBoundary.ts";
import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
import { readOpenCodeGoUsageLimits } from "@t3tools/provider-opencode/server/usageLimits";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import {
  hashAccountIdentifier,
  maskEmailAddress,
  redactSecretsFromText,
} from "../../auth/SecretEnvelopeCipher.ts";
import {
  antigravityAccountFingerprint,
  antigravitySummaryWindows,
} from "../antigravityUsageLimits.ts";
import { codexRateLimitsToLimits, type CodexRateLimitSnapshot } from "../codexUsageLimits.ts";
import {
  assertNotGlobalUserConfigPath,
  ensureClaudeSlotContinuity,
  ensureManagedAccountSlot,
  verifyAccountProfile,
  writeManagedSlotFile,
} from "./ManagedAccountSlot.ts";
import {
  activateCommittedToken,
  isNativeAntigravityToken,
  antigravityTokenFilename,
} from "./ProviderAccountCredentialFile.ts";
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

export interface AccountValidationOutcome {
  readonly valid: boolean;
  readonly quota?: ProviderAccountQuotaSnapshot;
  readonly status: ProviderAccountStatus;
  readonly identity?: ProviderAccountIdentity;
  readonly reason?: string;
}

/** Injectable probe hooks for CLI/SDK-driven probes (Codex app-server, Claude SDK, DeepSeek Harness). */
export interface ProviderAccountProbeHooksShape {
  readonly verifyCodexIdentityToken?: (
    token: string,
    historical: boolean,
    observedWorkspaceHash?: string,
  ) => Effect.Effect<string | undefined>;
  readonly probeCodex?: (input: {
    readonly refreshToken?: boolean | undefined;
    readonly account: ProviderAccount;
    readonly env: NodeJS.ProcessEnv;
    readonly instanceConfig?: ProviderInstanceConfig | undefined;
  }) => Effect.Effect<
    {
      readonly email?: string;
      readonly planType?: string;
      readonly accountId?: string;
      readonly rateLimits?: CodexRateLimitSnapshot;
      readonly rateLimited?: boolean;
      readonly retryAtMs?: number;
      readonly unauthorized?: boolean;
      readonly verified?: boolean;
      readonly errorMessage?: string;
    },
    never
  >;
  readonly probeClaude?: (input: {
    readonly account: ProviderAccount;
    readonly env: NodeJS.ProcessEnv;
    readonly instanceConfig?: ProviderInstanceConfig | undefined;
  }) => Effect.Effect<
    {
      readonly email?: string;
      readonly orgId?: string;
      readonly plan?: string;
      readonly windows?: ReadonlyArray<ServerProviderUsageWindow>;
      readonly rateLimited?: boolean;
      readonly retryAtMs?: number;
      readonly unauthorized?: boolean;
      readonly errorMessage?: string;
    },
    never
  >;
  readonly probeDeepSeekHarness?: (input: {
    readonly account: ProviderAccount;
    readonly env: NodeJS.ProcessEnv;
    readonly instanceConfig?: ProviderInstanceConfig | undefined;
  }) => Effect.Effect<
    {
      readonly balances?: ReadonlyArray<ProviderAccountBalanceAmount>;
      readonly unauthorized?: boolean;
      readonly errorMessage?: string;
    },
    never
  >;
}

export class ProviderAccountProbeHooks extends Context.Service<
  ProviderAccountProbeHooks,
  ProviderAccountProbeHooksShape
>()("t3/provider/accounts/ProviderAccountAdapters/ProviderAccountProbeHooks") {}

const encodeJsonUnknown = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeTokenObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
export function validAccountTokenSnapshot(text: string): boolean {
  const object = decodeTokenObject(text);
  return Option.isSome(object) && Object.keys(object.value).length > 0;
}
const decodeJsonUnknown = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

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

export function isDeepSeekGatewayConfig(driverKind: ProviderDriverKind, config: unknown): boolean {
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

export function capabilitiesForProvider(
  providerKind: ProviderAccountProviderKind,
  driverKind: ProviderDriverKind,
  config?: unknown,
): ProviderAccountCapabilities {
  switch (providerKind) {
    case "codex":
      if (isManagedChatGptCodex(driverKind, config)) {
        return {
          canAddAccount: false,
          canLoginOAuth: false,
          canLoginDeviceCode: false,
          canImportApiKey: false,
          canImportProfile: false,
          canSwitchActive: false,
          canProbeQuota: false,
          canContinueAcrossAccounts: false,
          isolationMode: "external-opaque",
          notes: MANAGED_CODEX_ACCOUNT_NOTE,
        };
      }
      return {
        canAddAccount: true,
        canLoginOAuth: true,
        canLoginDeviceCode: true,
        canImportApiKey: true,
        canImportProfile: true,
        canSwitchActive: true,
        canProbeQuota: true,
        canContinueAcrossAccounts: true,
        isolationMode: "home-dir",
        notes:
          "Uses a separate CODEX_HOME per existing CLI account, with conflicting ambient credentials removed.",
      };
    case "claude":
      return {
        canAddAccount: true,
        canLoginOAuth: true,
        canLoginDeviceCode: false,
        canImportApiKey: true,
        canImportProfile: true,
        canSwitchActive: true,
        canProbeQuota: true,
        canContinueAcrossAccounts: true,
        isolationMode: "config-dir",
        notes:
          "Isolates each account via CLAUDE_CONFIG_DIR while preserving HOME for macOS Keychain hashing and symlinking only safe continuity directories (projects, skills, history.jsonl).",
      };
    case "antigravity":
      return {
        canAddAccount: true,
        canLoginOAuth: true,
        canLoginDeviceCode: false,
        canImportApiKey: true,
        canImportProfile: true,
        canSwitchActive: true,
        canProbeQuota: true,
        canContinueAcrossAccounts: false,
        isolationMode: "home-dir",
        notes:
          "Isolates each account via GEMINI_HOME + AGY_ACP_FORCE_FILE_STORAGE=1 with encrypted acp_token.json snapshots and Google Account ID fingerprint merging.",
      };
    case "opencode": {
      if (isExternalOpenCodeConfig(driverKind, config)) {
        return {
          canAddAccount: false,
          canLoginOAuth: false,
          canLoginDeviceCode: false,
          canImportApiKey: false,
          canImportProfile: false,
          canSwitchActive: false,
          canProbeQuota: false,
          canContinueAcrossAccounts: false,
          isolationMode: "external-opaque",
          notes:
            "External remote OpenCode server manages its own upstream credentials; Core preserves transparent pass-through compatibility without local account switching.",
        };
      }
      return {
        canAddAccount: true,
        canLoginOAuth: true,
        canLoginDeviceCode: false,
        canImportApiKey: true,
        canImportProfile: true,
        canSwitchActive: true,
        canProbeQuota: true,
        canContinueAcrossAccounts: false,
        isolationMode: "xdg-dir",
        notes:
          "Isolates managed local OpenCode accounts via XDG_{DATA,CONFIG,CACHE,STATE}_HOME, OPENCODE_CONFIG_DIR, OPENCODE_DB, and OPENCODE_AUTH_CONTENT.",
      };
    }
    case "deepseek": {
      const gateway = isDeepSeekGatewayConfig(driverKind, config);
      return {
        canAddAccount: true,
        canLoginOAuth: false,
        canLoginDeviceCode: false,
        canImportApiKey: true,
        canImportProfile: !gateway,
        canSwitchActive: true,
        canProbeQuota: true,
        canContinueAcrossAccounts: false,
        isolationMode: gateway ? "secret-envelope" : "hybrid",
        notes: gateway
          ? "DeepSeek Claude Gateway stores multiple API keys in AEAD-encrypted envelopes and injects ANTHROPIC_AUTH_TOKEN with isolated CLAUDE_CONFIG_DIR."
          : "DeepSeek Harness supports both AEAD-encrypted DEEPSEEK_API_KEY slots and isolated DSH_HOME slots, probing USD/CNY balances via /user/balance or Harness.",
      };
    }
    case "copilot":
      return {
        canAddAccount: true,
        canLoginOAuth: false,
        canLoginDeviceCode: true,
        canImportApiKey: true,
        canImportProfile: true,
        canSwitchActive: true,
        canProbeQuota: false,
        canContinueAcrossAccounts: false,
        isolationMode: "hybrid",
        notes:
          "Isolates GitHub Copilot slots via AEAD-encrypted GH_TOKEN/GITHUB_TOKEN and per-account GH_CONFIG_DIR/XDG_CONFIG_HOME/COPILOT_HOME; quota is explicitly marked unknown because Copilot CLI exposes no reliable subscription quota API.",
      };
  }
}

export const prepareManagedAccountSlot = Effect.fn(
  "ProviderAccountAdapters.prepareManagedAccountSlot",
)(function* (input: {
  readonly stateDir: string;
  readonly driverKind: ProviderDriverKind;
  readonly providerKind: ProviderAccountProviderKind;
  readonly instanceConfig?: ProviderInstanceConfig;
  readonly accountId: ProviderAccount["id"];
  readonly authMethod: ProviderAccountAuthMethod;
  readonly sourceProfilePath?: string;
  readonly secretPayload?: ProviderAccountSecretPayload;
}) {
  const path = yield* Path.Path;
  let profilePath: string | null = null;
  let loginInstruction: ProviderAccountsLoginInstruction | undefined;

  if (input.authMethod === "profile-dir" && input.sourceProfilePath) {
    yield* assertNotGlobalUserConfigPath(input.sourceProfilePath, input.accountId);
    profilePath = path.resolve(input.sourceProfilePath);
  } else {
    profilePath = yield* ensureManagedAccountSlot({
      stateDir: input.stateDir,
      driverKind: input.driverKind,
      providerKind: input.providerKind,
      accountId: input.accountId,
    });
  }

  switch (input.providerKind) {
    case "codex": {
      if (input.secretPayload?.tokenSnapshotJson && profilePath) {
        yield* writeManagedSlotFile({
          stateDir: input.stateDir,
          driverKind: input.driverKind,
          accountId: input.accountId,
          slotPath: profilePath,
          relativePath: "auth.json",
          content: input.secretPayload.tokenSnapshotJson,
        });
      }
      if (input.authMethod === "device-code" || input.authMethod === "oauth") {
        loginInstruction = {
          command: "codex",
          args: ["login", "--device-auth"],
          environmentOverrides: {
            CODEX_HOME: profilePath,
            CODEX_DISABLE_DAEMON: "1",
          },
          note: "Sign in inside the isolated CODEX_HOME slot without touching ~/.codex.",
        };
      }
      break;
    }
    case "claude": {
      if (input.authMethod !== "profile-dir" && profilePath) {
        yield* ensureClaudeSlotContinuity({
          stateDir: input.stateDir,
          driverKind: input.driverKind,
          accountId: input.accountId,
          slotPath: profilePath,
        });
      }
      if (
        input.secretPayload?.tokenSnapshotJson &&
        profilePath &&
        input.authMethod !== "profile-dir"
      ) {
        yield* writeManagedSlotFile({
          stateDir: input.stateDir,
          driverKind: input.driverKind,
          accountId: input.accountId,
          slotPath: profilePath,
          relativePath: ".credentials.json",
          content: input.secretPayload.tokenSnapshotJson,
        });
      }
      if (input.authMethod === "oauth" || input.authMethod === "cli-managed") {
        loginInstruction = {
          command: "claude",
          args: ["auth", "login"],
          environmentOverrides: {
            CLAUDE_CONFIG_DIR: profilePath,
          },
          note: "HOME is preserved for macOS Keychain per-config-dir isolation; ~/.claude is never modified.",
        };
      }
      break;
    }
    case "antigravity": {
      if (input.secretPayload?.tokenSnapshotJson && profilePath) {
        yield* writeManagedSlotFile({
          stateDir: input.stateDir,
          driverKind: input.driverKind,
          accountId: input.accountId,
          slotPath: profilePath,
          relativePath: path.join(
            "antigravity-acp",
            antigravityTokenFilename(input.secretPayload.tokenSnapshotJson),
          ),
          content: input.secretPayload.tokenSnapshotJson,
        });
      }
      break;
    }
    case "opencode": {
      if (isExternalOpenCodeConfig(input.driverKind, input.instanceConfig?.config)) {
        return yield* new ProviderAccountError({
          code: "unsupported-operation",
          accountId: input.accountId,
          detail:
            "External OpenCode server instances manage credentials on the remote server and do not support local account slots.",
        });
      }
      const fs = yield* FileSystem.FileSystem;
      for (const sub of ["data/opencode", "config/opencode", "cache", "state"]) {
        yield* fs
          .makeDirectory(path.join(profilePath, sub), { recursive: true })
          .pipe(Effect.ignore);
      }
      if (input.secretPayload?.tokenSnapshotJson) {
        yield* writeManagedSlotFile({
          stateDir: input.stateDir,
          driverKind: input.driverKind,
          accountId: input.accountId,
          slotPath: profilePath,
          relativePath: path.join("data", "opencode", "auth.json"),
          content: input.secretPayload.tokenSnapshotJson,
        });
      }
      if (input.authMethod === "oauth" || input.authMethod === "cli-managed") {
        loginInstruction = {
          command: "opencode",
          args: ["auth", "login", "--standalone"],
          environmentOverrides: {
            XDG_DATA_HOME: path.join(profilePath, "data"),
            XDG_CONFIG_HOME: path.join(profilePath, "config"),
            XDG_CACHE_HOME: path.join(profilePath, "cache"),
            XDG_STATE_HOME: path.join(profilePath, "state"),
            OPENCODE_CONFIG_DIR: path.join(profilePath, "config", "opencode"),
            OPENCODE_AUTH_CONTENT: "",
            OPENCODE_DB: "opencode.db",
          },
          note: "Runs OpenCode standalone authentication inside an isolated XDG data/config slot.",
        };
      }
      break;
    }
    case "deepseek": {
      const fs = yield* FileSystem.FileSystem;
      const gateway = isDeepSeekGatewayConfig(input.driverKind, input.instanceConfig?.config);
      if (gateway) {
        yield* fs
          .makeDirectory(path.join(profilePath, "claude-config"), { recursive: true })
          .pipe(Effect.ignore);
      } else if (input.authMethod === "profile-dir") {
        if (
          !path.isAbsolute(input.sourceProfilePath ?? "") ||
          !(yield* fs
            .exists(path.join(profilePath, ".credentials.yaml"))
            .pipe(Effect.orElseSucceed(() => false)))
        ) {
          return yield* new ProviderAccountError({
            accountId: input.accountId,
            code: "invalid-input",
            detail: "Choose an existing, signed-in Harness directory (DSH_HOME).",
          });
        }
      } else {
        yield* fs
          .makeDirectory(path.join(profilePath, "dsh-home"), { recursive: true })
          .pipe(Effect.ignore);
      }
      break;
    }
    case "copilot": {
      const fs = yield* FileSystem.FileSystem;
      for (const sub of ["gh-config", "xdg-config", "xdg-state", "copilot"]) {
        yield* fs
          .makeDirectory(path.join(profilePath, sub), { recursive: true })
          .pipe(Effect.ignore);
      }
      break;
    }
  }

  return {
    profilePath,
    ...(loginInstruction === undefined ? {} : { loginInstruction }),
  };
});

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
  if (account.profilePath)
    yield* verifyAccountProfile({ ...account, profilePath: account.profilePath });
  const secretOpt =
    account.secretRef != null
      ? yield* readAccountSecret(account.secretRef, account.id)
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
      detail: "The selected account has no usable credentials. Import its credentials again.",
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
  if (secret?.nativeActivationId) {
    if (!secret.tokenSnapshotJson) return yield* unusable();
    yield* activateCommittedToken(account, secret.nativeActivationId, secret.tokenSnapshotJson);
  }
  const slotPath = account.profilePath ?? "";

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
        "ANTHROPIC_BASE_URL",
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
          : slotPath
            ? { authMethod: "oauth-personal", apiKey: "" }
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
      const authContent =
        secret?.tokenSnapshotJson ??
        (secret?.apiKey
          ? encodeJsonUnknown({ "opencode-go": { type: "api", key: secret.apiKey } })
          : "");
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
      // Older profile bindings point at a parent slot, while new bindings select DSH_HOME itself.
      const fs = yield* FileSystem.FileSystem;
      const directHome =
        account.authMethod === "profile-dir" &&
        slotPath &&
        (yield* fs
          .exists(path.join(slotPath, ".credentials.yaml"))
          .pipe(Effect.orElseSucceed(() => false)));
      const dshHome = directHome ? slotPath : slotPath ? path.join(slotPath, "dsh-home") : "";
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

const DeepSeekBalanceResponse = Schema.Struct({
  balance_infos: Schema.Array(
    Schema.Struct({
      currency: Schema.String,
      total_balance: Schema.String,
    }),
  ),
});
const decodeDeepSeekBalance = Schema.decodeUnknownOption(DeepSeekBalanceResponse);

const GitHubUserResponse = Schema.Struct({
  id: Schema.Union([Schema.Number, Schema.String]),
  login: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  email: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeGitHubUser = Schema.decodeUnknownOption(GitHubUserResponse);

const AntigravityTokenJson = Schema.Struct({
  client_id: Schema.NonEmptyString,
  client_secret: Schema.NonEmptyString,
  refresh_token: Schema.NonEmptyString,
  project_id: Schema.optional(Schema.String),
});
const decodeAntigravityToken = Schema.decodeUnknownOption(
  Schema.fromJsonString(AntigravityTokenJson),
);

const readAntigravityAccountFile = Effect.fn("ProviderAccountAdapters.readAntigravityAccountFile")(
  function* (profile: string | null | undefined, filename: string) {
    if (!profile) return "";
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return yield* Effect.gen(function* () {
      const root = yield* fs.realPath(profile);
      const file = path.join(root, "antigravity-acp", filename);
      return (yield* fs.realPath(file)) === file ? yield* fs.readFileString(file) : "";
    }).pipe(Effect.orElseSucceed(() => ""));
  },
);

const OAuthTokenReply = Schema.Struct({
  access_token: Schema.NonEmptyString,
});
const decodeOAuthTokenReply = Schema.decodeUnknownOption(OAuthTokenReply);

const GoogleUserInfoReply = Schema.Struct({
  id: Schema.NonEmptyString,
  email: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
});
const decodeGoogleUserInfo = Schema.decodeUnknownOption(GoogleUserInfoReply);

function parseRetryAfterMs(headerValue: string | undefined, nowMs: number): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(nowMs + seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  return Number.isFinite(dateMs) && dateMs > nowMs ? dateMs : undefined;
}

function deriveResetAtFromWindows(
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): string | null {
  const timestamps = windows
    .map((window) => (window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN))
    .filter((value) => Number.isFinite(value));
  if (timestamps.length === 0) return null;
  const earliest = DateTime.make(Math.min(...timestamps));
  return Option.isSome(earliest) ? DateTime.formatIso(earliest.value) : null;
}

function sumBalanceInfos(
  infos: ReadonlyArray<{ readonly currency: string; readonly total_balance: string }>,
): Array<ProviderAccountBalanceAmount> {
  const totals = new Map<string, number>();
  for (const item of infos) {
    const currency = item.currency.trim().toUpperCase();
    const numeric = Number(item.total_balance);
    if (!/^[A-Z]{3}$/.test(currency) || !Number.isFinite(numeric)) continue;
    totals.set(currency, (totals.get(currency) ?? 0) + numeric);
  }
  return Array.from(totals, ([currency, amount]) => ({ currency, amount }));
}

export const validateProviderAccount = Effect.fn("ProviderAccountAdapters.validateProviderAccount")(
  function* (input: {
    readonly account: ProviderAccount;
    readonly instanceConfig?: ProviderInstanceConfig;
    readonly baseEnv?: NodeJS.ProcessEnv;
    readonly verifyAccount?: boolean;
  }): Effect.fn.Return<
    AccountValidationOutcome,
    ProviderAccountError,
    | FileSystem.FileSystem
    | Path.Path
    | HttpClient.HttpClient
    | Digest.Digest
    | ProviderAccountProbeHooks
    | import("../../auth/ServerSecretStore.ts").ServerSecretStore
  > {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const http = yield* HttpClient.HttpClient;
    const hooks = yield* ProviderAccountProbeHooks;
    const { account, instanceConfig } = input;
    if (
      account.providerKind === "deepseek" &&
      account.driverKind === "acpRegistry" &&
      account.authMethod !== "api-key"
    ) {
      const { quota, statusHint } = yield* probeProviderAccountQuota(input);
      return {
        valid: statusHint === "active",
        status: statusHint ?? "unknown",
        quota,
        ...(quota.errorMessage && statusHint !== "active" ? { reason: quota.errorMessage } : {}),
      };
    }
    const injection = yield* buildAccountRuntimeInjection({ account, instanceConfig });
    const env = applyAccountInjectionToEnv(input.baseEnv ?? {}, injection);

    switch (account.providerKind) {
      case "codex": {
        if (hooks.probeCodex) {
          const res = yield* hooks.probeCodex({ account, env, instanceConfig });
          if (res.unauthorized) {
            return {
              valid: false,
              status: "needs-reauth",
              reason: res.errorMessage ?? "Codex account requires sign-in.",
            };
          }
          if (
            !res.verified &&
            (res.errorMessage || (input.verifyAccount && account.authMethod !== "api-key"))
          ) {
            return {
              valid: false,
              status: "unknown",
              reason: res.errorMessage ?? "Codex account verification was unavailable.",
            };
          }
          const identity: ProviderAccountIdentity = {
            ...(res.email ? { emailMasked: maskEmailAddress(res.email) } : {}),
            ...(res.planType ? { plan: res.planType } : {}),
            ...(res.accountId
              ? { subjectHash: hashAccountIdentifier("codex-account", res.accountId) }
              : {}),
          };
          return { valid: true, status: "active", identity };
        }
        if (account.authMethod === "api-key" && env.OPENAI_API_KEY) {
          return {
            valid: true,
            status: "active",
            identity: {
              subjectHash: hashAccountIdentifier("codex-api-key", env.OPENAI_API_KEY),
            },
          };
        }
        if (input.verifyAccount) {
          return {
            valid: false,
            status: "unknown",
            reason: "Codex account verification was unavailable.",
          };
        }
        const authJsonPath = account.profilePath
          ? path.join(account.profilePath, "auth.json")
          : null;
        if (
          authJsonPath &&
          (yield* fs.exists(authJsonPath).pipe(Effect.orElseSucceed(() => false)))
        ) {
          return { valid: true, status: "active" };
        }
        return {
          valid: false,
          status: "needs-reauth",
          reason: "No Codex auth.json found in the isolated CODEX_HOME slot.",
        };
      }
      case "claude": {
        let orgId: string | undefined;
        let emailMasked: string | undefined;
        if (account.profilePath) {
          const claudeJsonPath = path.join(account.profilePath, ".claude.json");
          const raw = yield* fs.readFileString(claudeJsonPath).pipe(Effect.orElseSucceed(() => ""));
          if (raw) {
            const parsedJson = decodeJsonUnknown(raw);
            if (Option.isSome(parsedJson)) {
              const parsed = asRecord(parsedJson.value);
              const oauthAccount = asRecord(parsed.oauthAccount);
              if (
                typeof oauthAccount.organizationUuid === "string" &&
                oauthAccount.organizationUuid.trim()
              ) {
                orgId = oauthAccount.organizationUuid.trim();
              }
              if (
                typeof oauthAccount.emailAddress === "string" &&
                oauthAccount.emailAddress.trim()
              ) {
                emailMasked = maskEmailAddress(oauthAccount.emailAddress);
              }
            }
          }
        }
        if (hooks.probeClaude) {
          const res = yield* hooks.probeClaude({ account, env, instanceConfig });
          if (res.unauthorized) {
            return {
              valid: false,
              status: "needs-reauth",
              reason: res.errorMessage ?? "Claude account is not authenticated.",
            };
          }
          return {
            valid: true,
            status: "active",
            identity: {
              ...(res.email
                ? { emailMasked: maskEmailAddress(res.email) }
                : emailMasked
                  ? { emailMasked }
                  : {}),
              ...(res.orgId ? { orgId: res.orgId } : orgId ? { orgId } : {}),
              ...(res.plan ? { plan: res.plan } : {}),
            },
          };
        }
        if (account.authMethod === "api-key" && env.ANTHROPIC_API_KEY) {
          return {
            valid: true,
            status: "active",
            identity: {
              subjectHash: hashAccountIdentifier("claude-api-key", env.ANTHROPIC_API_KEY),
            },
          };
        }
        if (emailMasked || orgId) {
          return {
            valid: true,
            status: "active",
            identity: {
              ...(emailMasked ? { emailMasked } : {}),
              ...(orgId ? { orgId } : {}),
            },
          };
        }
        const credPath = account.profilePath
          ? path.join(account.profilePath, ".credentials.json")
          : null;
        if (credPath && (yield* fs.exists(credPath).pipe(Effect.orElseSucceed(() => false)))) {
          return { valid: true, status: "active" };
        }
        return {
          valid: false,
          status: "needs-reauth",
          reason: "Claude config directory has no verified login state yet.",
        };
      }
      case "antigravity": {
        if (account.authMethod === "api-key" && env.GEMINI_API_KEY) {
          return {
            valid: true,
            status: "active",
            identity: {
              subjectHash: hashAccountIdentifier("antigravity-api-key", env.GEMINI_API_KEY),
            },
          };
        }
        const raw = yield* readAntigravityAccountFile(account.profilePath, "acp_token.json");
        const parsed = decodeAntigravityToken(raw);
        if (Option.isNone(parsed)) {
          const native = isNativeAntigravityToken(
            yield* readAntigravityAccountFile(account.profilePath, "antigravity-oauth-token"),
          );
          if (native) return { valid: true, status: "active", identity: {} };
          return {
            valid: false,
            status: "needs-reauth",
            reason: "No usable Antigravity login was found in this account profile.",
          };
        }
        return {
          valid: true,
          status: "active",
          identity: parsed.value.project_id ? { workspaceId: parsed.value.project_id } : {},
        };
      }
      case "opencode": {
        if (isExternalOpenCodeConfig(account.driverKind, instanceConfig?.config)) {
          return {
            valid: true,
            status: "unknown",
            reason: "External OpenCode server manages authentication remotely.",
          };
        }
        if (env.OPENCODE_AUTH_CONTENT && env.OPENCODE_AUTH_CONTENT.trim().length > 0) {
          return { valid: true, status: "active" };
        }
        const authJson = env.XDG_DATA_HOME
          ? path.join(env.XDG_DATA_HOME, "opencode", "auth.json")
          : null;
        const dbPath = env.XDG_DATA_HOME
          ? path.join(env.XDG_DATA_HOME, "opencode", env.OPENCODE_DB ?? "opencode.db")
          : null;
        const hasAuth =
          (authJson !== null &&
            (yield* fs.exists(authJson).pipe(Effect.orElseSucceed(() => false)))) ||
          (dbPath !== null && (yield* fs.exists(dbPath).pipe(Effect.orElseSucceed(() => false))));
        return hasAuth
          ? { valid: true, status: "active" }
          : {
              valid: false,
              status: "needs-reauth",
              reason: "No OpenCode auth.json or opencode.db found in the isolated XDG slot.",
            };
      }
      case "deepseek": {
        const key = env.ANTHROPIC_AUTH_TOKEN?.trim() || env.DEEPSEEK_API_KEY?.trim();
        if (key) {
          const response = yield* http
            .execute(
              HttpClientRequest.get("https://api.deepseek.com/user/balance").pipe(
                HttpClientRequest.bearerToken(key),
              ),
            )
            .pipe(Effect.option);
          if (Option.isSome(response)) {
            if (response.value.status === 401 || response.value.status === 403) {
              return {
                valid: false,
                status: "needs-reauth",
                reason: "DeepSeek API key was rejected (401/403).",
              };
            }
            if (response.value.status >= 200 && response.value.status < 300) {
              return {
                valid: true,
                status: "active",
                identity: {
                  subjectHash: hashAccountIdentifier("deepseek-api-key", key),
                },
              };
            }
          }
          return {
            valid: true,
            status: "unknown",
            identity: { subjectHash: hashAccountIdentifier("deepseek-api-key", key) },
            reason: "DeepSeek API key is configured, but balance endpoint could not be reached.",
          };
        }
        return {
          valid: false,
          status: "needs-reauth",
          reason: "No DeepSeek API key was configured for this connection.",
        };
      }
      case "copilot": {
        const token = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim();
        if (token) {
          const response = yield* http
            .execute(
              HttpClientRequest.get("https://api.github.com/user").pipe(
                HttpClientRequest.bearerToken(token),
                HttpClientRequest.setHeader("Accept", "application/vnd.github+json"),
                HttpClientRequest.setHeader("User-Agent", "Core-MultiAccount"),
              ),
            )
            .pipe(Effect.option);
          if (Option.isSome(response)) {
            if (response.value.status === 401 || response.value.status === 403) {
              return {
                valid: false,
                status: "needs-reauth",
                reason: "GitHub token for Copilot was rejected (401/403).",
              };
            }
            if (response.value.status >= 200 && response.value.status < 300) {
              const json = yield* response.value.json.pipe(Effect.orElseSucceed(() => null));
              const user = decodeGitHubUser(json);
              if (Option.isSome(user)) {
                return {
                  valid: true,
                  status: "active",
                  identity: {
                    accountLogin: user.value.login,
                    ...(user.value.name ? { displayName: user.value.name } : {}),
                    ...(user.value.email
                      ? { emailMasked: maskEmailAddress(user.value.email) }
                      : {}),
                    providerUserIdHash: hashAccountIdentifier("github-user", String(user.value.id)),
                  },
                };
              }
            }
          }
          return {
            valid: true,
            status: "unknown",
            identity: { subjectHash: hashAccountIdentifier("copilot-token", token) },
            reason: "GitHub token is stored, but GitHub user API was unreachable.",
          };
        }
        const ghHosts = env.GH_CONFIG_DIR ? path.join(env.GH_CONFIG_DIR, "hosts.yml") : null;
        if (ghHosts && (yield* fs.exists(ghHosts).pipe(Effect.orElseSucceed(() => false)))) {
          return { valid: true, status: "active" };
        }
        return {
          valid: false,
          status: "needs-reauth",
          reason:
            "Copilot slot has no stored GH_TOKEN/GITHUB_TOKEN or isolated gh hosts.yml profile.",
        };
      }
    }
  },
);

export const probeProviderAccountQuota = Effect.fn(
  "ProviderAccountAdapters.probeProviderAccountQuota",
)(function* (input: {
  readonly account: ProviderAccount;
  readonly instanceConfig?: ProviderInstanceConfig;
  readonly baseEnv?: NodeJS.ProcessEnv;
  readonly refreshToken?: boolean;
}): Effect.fn.Return<
  {
    readonly quota: ProviderAccountQuotaSnapshot;
    readonly identityUpdate?: ProviderAccountIdentity;
    readonly statusHint?: ProviderAccountStatus;
    readonly refreshed?: boolean;
  },
  ProviderAccountError,
  | FileSystem.FileSystem
  | Path.Path
  | HttpClient.HttpClient
  | Digest.Digest
  | ProviderAccountProbeHooks
  | import("../../auth/ServerSecretStore.ts").ServerSecretStore
> {
  const http = yield* HttpClient.HttpClient;
  const hooks = yield* ProviderAccountProbeHooks;
  const now = yield* DateTime.now;
  const nowMs = yield* Clock.currentTimeMillis;
  const checkedAt = DateTime.formatIso(now);
  const { account, instanceConfig } = input;
  const injection = yield* buildAccountRuntimeInjection({ account, instanceConfig });
  const env = applyAccountInjectionToEnv(input.baseEnv ?? {}, injection);

  const makeSnapshot = (fields: {
    readonly state: ProviderAccountQuotaState;
    readonly windows?: ReadonlyArray<ServerProviderUsageWindow>;
    readonly balances?: ReadonlyArray<ProviderAccountBalanceAmount>;
    readonly resetAt?: string | null;
    readonly retryAtMs?: number | null;
    readonly errorMessage?: string | null;
    readonly source: string;
  }): ProviderAccountQuotaSnapshot => ({
    accountId: account.id,
    credentialRevision: account.credentialRevision,
    state: fields.state,
    windows: [...(fields.windows ?? [])],
    ...(fields.balances !== undefined ? { balances: [...fields.balances] } : {}),
    resetAt: fields.resetAt ?? deriveResetAtFromWindows(fields.windows ?? []),
    checkedAt,
    retryAtMs: fields.retryAtMs ?? null,
    errorMessage: fields.errorMessage ? redactSecretsFromText(fields.errorMessage) : null,
    source: fields.source,
  });

  switch (account.providerKind) {
    case "codex": {
      if (hooks.probeCodex) {
        const res = yield* hooks.probeCodex({
          account,
          env,
          instanceConfig,
          refreshToken: input.refreshToken,
        });
        const identityUpdate: ProviderAccountIdentity | undefined =
          res.email || res.planType || res.accountId
            ? {
                ...(res.email ? { emailMasked: maskEmailAddress(res.email) } : {}),
                ...(res.planType ? { plan: res.planType } : {}),
                ...(res.accountId
                  ? { subjectHash: hashAccountIdentifier("codex-account", res.accountId) }
                  : {}),
              }
            : undefined;
        if (res.unauthorized) {
          return {
            quota: makeSnapshot({
              state: "stale-token",
              errorMessage: res.errorMessage ?? "Codex account session expired or signed out.",
              source: "codex-app-server",
            }),
            ...(identityUpdate ? { identityUpdate } : {}),
            statusHint: "needs-reauth",
          };
        }
        const limits = res.rateLimits
          ? codexRateLimitsToLimits({ snapshot: res.rateLimits, checkedAt })
          : undefined;
        const windows = limits?.windows ?? [];
        const exhausted =
          res.rateLimited === true || windows.some((window) => window.usedPercent >= 100);
        const resetAt = deriveResetAtFromWindows(windows);
        const retryAtMs =
          res.retryAtMs ??
          (exhausted && resetAt && Number.isFinite(Date.parse(resetAt))
            ? Date.parse(resetAt)
            : null);
        return {
          quota: makeSnapshot({
            state: exhausted
              ? "rate-limited"
              : windows.length > 0
                ? "ok"
                : res.errorMessage
                  ? "usage-unavailable"
                  : "unknown",
            windows,
            resetAt,
            retryAtMs,
            errorMessage: res.errorMessage ?? null,
            source: "codex-app-server",
          }),
          ...(identityUpdate ? { identityUpdate } : {}),
          ...(res.verified
            ? { statusHint: "active" as const, refreshed: input.refreshToken === true }
            : {}),
        };
      }
      return {
        quota: makeSnapshot({
          state: "usage-unavailable",
          errorMessage: "Codex app-server quota probe requires an active Codex CLI runtime.",
          source: "codex-app-server",
        }),
      };
    }

    case "claude": {
      if (hooks.probeClaude) {
        const res = yield* hooks.probeClaude({ account, env, instanceConfig });
        const identityUpdate: ProviderAccountIdentity | undefined =
          res.email || res.orgId || res.plan
            ? {
                ...(res.email ? { emailMasked: maskEmailAddress(res.email) } : {}),
                ...(res.orgId ? { orgId: res.orgId } : {}),
                ...(res.plan ? { plan: res.plan } : {}),
              }
            : undefined;
        if (res.unauthorized) {
          return {
            quota: makeSnapshot({
              state: "stale-token",
              errorMessage: res.errorMessage ?? "Claude account authentication expired.",
              source: "claude-sdk",
            }),
            ...(identityUpdate ? { identityUpdate } : {}),
            statusHint: "needs-reauth",
          };
        }
        const windows = res.windows ?? [];
        const exhausted =
          res.rateLimited === true || windows.some((window) => window.usedPercent >= 100);
        const resetAt = deriveResetAtFromWindows(windows);
        const retryAtMs =
          res.retryAtMs ??
          (exhausted && resetAt && Number.isFinite(Date.parse(resetAt))
            ? Date.parse(resetAt)
            : null);
        return {
          quota: makeSnapshot({
            state: exhausted
              ? "rate-limited"
              : windows.length > 0
                ? "ok"
                : res.errorMessage
                  ? "usage-unavailable"
                  : "unknown",
            windows,
            resetAt,
            retryAtMs,
            errorMessage: res.errorMessage ?? null,
            source: "claude-sdk",
          }),
          ...(identityUpdate ? { identityUpdate } : {}),
          statusHint: "active",
        };
      }
      return {
        quota: makeSnapshot({
          state: "usage-unavailable",
          errorMessage: "Claude SDK usage probe requires an active Claude CLI installation.",
          source: "claude-sdk",
        }),
      };
    }

    case "antigravity": {
      if (account.authMethod === "api-key") {
        return {
          quota: makeSnapshot({
            state: "usage-unavailable",
            errorMessage:
              "API-key Antigravity accounts do not expose Cloud Code subscription windows.",
            source: "antigravity-api-key",
          }),
        };
      }
      const rawToken = yield* readAntigravityAccountFile(account.profilePath, "acp_token.json");
      const tokenData = decodeAntigravityToken(rawToken);
      if (Option.isNone(tokenData)) {
        if (
          isNativeAntigravityToken(
            yield* readAntigravityAccountFile(account.profilePath, "antigravity-oauth-token"),
          )
        ) {
          return {
            quota: makeSnapshot({
              state: "usage-unavailable",
              source: "antigravity-cli",
              errorMessage: "This native login does not expose account quota through Cloud Code.",
            }),
          };
        }
        return {
          quota: makeSnapshot({
            state: "stale-token",
            errorMessage: "Missing or invalid acp_token.json in the Antigravity account slot.",
            source: "antigravity-cloudcode",
          }),
          statusHint: "needs-reauth",
        };
      }
      const tokenReq = HttpClientRequest.post("https://oauth2.googleapis.com/token").pipe(
        HttpClientRequest.bodyUrlParams({
          client_id: tokenData.value.client_id,
          client_secret: tokenData.value.client_secret,
          refresh_token: tokenData.value.refresh_token,
          grant_type: "refresh_token",
        }),
      );
      const tokenResp = yield* http.execute(tokenReq).pipe(Effect.option);
      if (Option.isNone(tokenResp)) {
        return {
          quota: makeSnapshot({
            state: "usage-unavailable",
            errorMessage: "Could not reach Google OAuth token endpoint.",
            source: "antigravity-cloudcode",
          }),
        };
      }
      if (tokenResp.value.status === 400 || tokenResp.value.status === 401) {
        return {
          quota: makeSnapshot({
            state: "stale-token",
            errorMessage: "Antigravity OAuth refresh token is invalid or revoked.",
            source: "antigravity-cloudcode",
          }),
          statusHint: "needs-reauth",
        };
      }
      const tokenJson = yield* tokenResp.value.json.pipe(Effect.orElseSucceed(() => null));
      const access = decodeOAuthTokenReply(tokenJson);
      if (Option.isNone(access)) {
        return {
          quota: makeSnapshot({
            state: "usage-unavailable",
            errorMessage: "Invalid OAuth token response from Google.",
            source: "antigravity-cloudcode",
          }),
        };
      }
      if (input.refreshToken)
        return {
          quota: makeSnapshot({ state: "unknown", source: "antigravity-cloudcode" }),
          refreshed: true,
        };
      const accessToken = access.value.access_token;

      let identityUpdate: ProviderAccountIdentity | undefined;
      const userInfoResp = yield* http
        .execute(
          HttpClientRequest.get("https://www.googleapis.com/oauth2/v2/userinfo").pipe(
            HttpClientRequest.bearerToken(accessToken),
          ),
        )
        .pipe(Effect.option);
      if (Option.isSome(userInfoResp) && userInfoResp.value.status === 200) {
        const userJson = yield* userInfoResp.value.json.pipe(Effect.orElseSucceed(() => null));
        const decodedUser = decodeGoogleUserInfo(userJson);
        if (Option.isSome(decodedUser)) {
          const providerUserIdHash = yield* antigravityAccountFingerprint(decodedUser.value).pipe(
            Effect.orElseSucceed(() =>
              hashAccountIdentifier("google-account", decodedUser.value.id),
            ),
          );
          identityUpdate = {
            providerUserIdHash,
            ...(decodedUser.value.email
              ? { emailMasked: maskEmailAddress(decodedUser.value.email) }
              : {}),
            ...(decodedUser.value.name ? { displayName: decodedUser.value.name } : {}),
          };
        }
      }

      const summaryReq = yield* HttpClientRequest.post(
        "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
      ).pipe(
        HttpClientRequest.bearerToken(accessToken),
        HttpClientRequest.bodyJson(
          tokenData.value.project_id ? { project: tokenData.value.project_id } : {},
        ),
        Effect.orDie,
      );
      const summaryResp = yield* http.execute(summaryReq).pipe(Effect.option);
      if (Option.isSome(summaryResp)) {
        if (summaryResp.value.status === 401 || summaryResp.value.status === 403) {
          return {
            quota: makeSnapshot({
              state: "stale-token",
              errorMessage: "Antigravity Cloud Code rejected the access token.",
              source: "antigravity-cloudcode",
            }),
            ...(identityUpdate ? { identityUpdate } : {}),
            statusHint: "needs-reauth",
          };
        }
        if (summaryResp.value.status === 429) {
          const retryAtMs = parseRetryAfterMs(summaryResp.value.headers["retry-after"], nowMs);
          return {
            quota: makeSnapshot({
              state: "rate-limited",
              retryAtMs: retryAtMs ?? nowMs + 60_000,
              errorMessage: "Antigravity quota endpoint returned HTTP 429.",
              source: "antigravity-cloudcode",
            }),
            ...(identityUpdate ? { identityUpdate } : {}),
          };
        }
        if (summaryResp.value.status >= 200 && summaryResp.value.status < 300) {
          const body = yield* summaryResp.value.json.pipe(Effect.orElseSucceed(() => null));
          const windows = yield* antigravitySummaryWindows(body, nowMs).pipe(
            Effect.orElseSucceed(() => [] as ServerProviderUsageWindow[]),
          );
          const exhausted = windows.some((window) => window.usedPercent >= 100);
          return {
            quota: makeSnapshot({
              state: exhausted ? "rate-limited" : windows.length > 0 ? "ok" : "unknown",
              windows,
              source: "antigravity-cloudcode",
            }),
            ...(identityUpdate ? { identityUpdate } : {}),
            statusHint: "active",
          };
        }
      }

      return {
        quota: makeSnapshot({
          state: "usage-unavailable",
          errorMessage: "Could not retrieve Antigravity Cloud Code quota summary.",
          source: "antigravity-cloudcode",
        }),
        ...(identityUpdate ? { identityUpdate } : {}),
      };
    }

    case "opencode": {
      if (isExternalOpenCodeConfig(account.driverKind, instanceConfig?.config)) {
        return {
          quota: makeSnapshot({
            state: "usage-unavailable",
            errorMessage:
              "External OpenCode server manages its own upstream credentials; quota probe is unsupported.",
            source: "opencode-external",
          }),
        };
      }
      const limits = yield* readOpenCodeGoUsageLimits({
        enabled: true,
        serverUrl: "",
        environment: env,
      });
      const windows = limits.windows;
      if (windows.length > 0) {
        const exhausted = windows.some(
          (window: ServerProviderUsageWindow) => window.usedPercent >= 100,
        );
        return {
          quota: makeSnapshot({
            state: exhausted ? "rate-limited" : "ok",
            windows,
            source: "opencode-go",
          }),
          statusHint: "active",
        };
      }
      return {
        quota: makeSnapshot({
          state: limits.unavailable?.reason === "probeFailed" ? "usage-unavailable" : "unknown",
          errorMessage:
            limits.unavailable?.message ??
            "OpenCode Go usage limits are unavailable for this account.",
          source: "opencode-go",
        }),
      };
    }

    case "deepseek": {
      const apiKey =
        account.driverKind === "acpRegistry"
          ? env.DEEPSEEK_API_KEY?.trim()
          : env.ANTHROPIC_AUTH_TOKEN?.trim();
      if (apiKey) {
        const response = yield* http
          .execute(
            HttpClientRequest.get("https://api.deepseek.com/user/balance").pipe(
              HttpClientRequest.bearerToken(apiKey),
            ),
          )
          .pipe(Effect.option);
        if (Option.isNone(response)) {
          return {
            quota: makeSnapshot({
              state: "usage-unavailable",
              errorMessage: "Could not reach DeepSeek /user/balance endpoint.",
              source: "deepseek-api",
            }),
          };
        }
        if (response.value.status === 401 || response.value.status === 403) {
          return {
            quota: makeSnapshot({
              state: "stale-token",
              errorMessage: "DeepSeek API key is invalid or unauthorized.",
              source: "deepseek-api",
            }),
            statusHint: "needs-reauth",
          };
        }
        if (response.value.status === 402 || response.value.status === 429) {
          const retryAtMs = parseRetryAfterMs(response.value.headers["retry-after"], nowMs);
          return {
            quota: makeSnapshot({
              state: "rate-limited",
              retryAtMs: retryAtMs ?? nowMs + 60_000,
              errorMessage: `DeepSeek returned HTTP ${response.value.status}.`,
              source: "deepseek-api",
            }),
          };
        }
        const json = yield* response.value.json.pipe(Effect.orElseSucceed(() => null));
        const decoded = decodeDeepSeekBalance(json);
        if (Option.isNone(decoded)) {
          return {
            quota: makeSnapshot({
              state: "usage-unavailable",
              errorMessage: "Unexpected response format from DeepSeek /user/balance.",
              source: "deepseek-api",
            }),
          };
        }
        const balances = sumBalanceInfos(decoded.value.balance_infos);
        const totalPositive = balances.some((item) => item.amount > 0);
        return {
          quota: makeSnapshot({
            state: totalPositive ? "ok" : "rate-limited",
            balances,
            errorMessage: totalPositive ? null : "DeepSeek account balance is depleted.",
            source: "deepseek-api",
          }),
          statusHint: "active",
        };
      }
      if (
        account.driverKind === "acpRegistry" &&
        account.authMethod !== "api-key" &&
        hooks.probeDeepSeekHarness
      ) {
        const res = yield* hooks.probeDeepSeekHarness({ account, env, instanceConfig });
        if (res.unauthorized) {
          return {
            quota: makeSnapshot({
              state: "stale-token",
              errorMessage: res.errorMessage ?? "DeepSeek Harness session requires sign-in.",
              source: "deepseek-harness",
            }),
            statusHint: "needs-reauth",
          };
        }
        const balances = res.balances ?? [];
        if (balances.length > 0) {
          return {
            quota: makeSnapshot({
              state: balances.some((item) => item.amount > 0) ? "ok" : "rate-limited",
              balances,
              source: "deepseek-harness",
            }),
            statusHint: "active",
          };
        }
      }
      return {
        quota: makeSnapshot({
          state: "usage-unavailable",
          errorMessage:
            "Could not verify the Harness balance. Check your Harness login and try again.",
          source: "deepseek-harness",
        }),
        statusHint: "unknown",
      };
    }

    case "copilot": {
      // Official GitHub Copilot CLI does not expose a reliable subscription quota endpoint.
      // Never fabricate quota data: explicitly mark unknown with a clear reason.
      return {
        quota: makeSnapshot({
          state: "unknown",
          windows: [],
          errorMessage: "GitHub Copilot CLI does not expose a reliable subscription quota API.",
          source: "copilot-unsupported",
        }),
      };
    }
  }
});
