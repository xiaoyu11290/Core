// @effect-diagnostics nodeBuiltinImport:off - AES-256-GCM AEAD and SHA-256 require Node crypto primitives.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { publishMasterKey } from "@t3tools/shared/secretMasterKey";
import * as Redacted from "effect/Redacted";
import * as ServerConfig from "../config.ts";

/** Magic header identifying an AEAD-encrypted Core secret envelope (version 1). */
const SECRET_ENVELOPE_MAGIC = Uint8Array.from([0x54, 0x33, 0x53, 0x45, 0x01]); // "T3SE\x01"
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MASTER_KEY_BYTES = 32;
const HEADER_BYTES = SECRET_ENVELOPE_MAGIC.byteLength + IV_BYTES + AUTH_TAG_BYTES;

export class SecretEnvelopeError extends Schema.TaggedError<SecretEnvelopeError>()(
  "SecretEnvelopeError",
  {
    operation: Schema.Literals(["encrypt", "decrypt", "master-key"]),
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

/**
 * Optional bridge to OS-backed encryption (e.g., Electron `safeStorage` on desktop).
 * When provided, wraps/unwraps the 32-byte master key at rest so the key file never
 * holds a raw symmetric key on disk.
 */
export class SafeStorageKeyBridge extends Context.Service<
  SafeStorageKeyBridge,
  {
    readonly isAvailable: Effect.Effect<boolean>;
    readonly wrapMasterKey: (rawKey: Uint8Array) => Effect.Effect<Uint8Array, SecretEnvelopeError>;
    readonly unwrapMasterKey: (
      wrappedKey: Uint8Array,
    ) => Effect.Effect<Uint8Array, SecretEnvelopeError>;
  }
>()("t3/auth/SecretEnvelopeCipher/SafeStorageKeyBridge") {}

const aadForName = (name: string): Buffer => Buffer.from(`t3-secret-envelope:v1:${name}`, "utf8");

export function isEncryptedSecretEnvelope(bytes: Uint8Array): boolean {
  if (bytes.byteLength < HEADER_BYTES) return false;
  for (let i = 0; i < SECRET_ENVELOPE_MAGIC.byteLength; i++) {
    if (bytes[i] !== SECRET_ENVELOPE_MAGIC[i]) return false;
  }
  return true;
}

export function sealSecretEnvelope(
  masterKey: Uint8Array,
  secretName: string,
  plaintext: Uint8Array,
): Uint8Array {
  if (masterKey.byteLength !== MASTER_KEY_BYTES) {
    throw new SecretEnvelopeError({
      operation: "encrypt",
      detail: `Master key must be ${MASTER_KEY_BYTES} bytes.`,
    });
  }
  const iv = NodeCrypto.randomBytes(IV_BYTES);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", masterKey, iv);
  cipher.setAAD(aadForName(secretName));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const output = new Uint8Array(HEADER_BYTES + encrypted.byteLength);
  output.set(SECRET_ENVELOPE_MAGIC, 0);
  output.set(iv, SECRET_ENVELOPE_MAGIC.byteLength);
  output.set(authTag, SECRET_ENVELOPE_MAGIC.byteLength + IV_BYTES);
  output.set(encrypted, HEADER_BYTES);
  return output;
}

export function openSecretEnvelope(
  masterKey: Uint8Array,
  secretName: string,
  envelope: Uint8Array,
): Uint8Array {
  if (masterKey.byteLength !== MASTER_KEY_BYTES) {
    throw new SecretEnvelopeError({
      operation: "decrypt",
      detail: `Master key must be ${MASTER_KEY_BYTES} bytes.`,
    });
  }
  if (!isEncryptedSecretEnvelope(envelope)) {
    throw new SecretEnvelopeError({
      operation: "decrypt",
      detail: `Secret '${secretName}' is not a valid AEAD envelope.`,
    });
  }
  const ivStart = SECRET_ENVELOPE_MAGIC.byteLength;
  const tagStart = ivStart + IV_BYTES;
  const iv = envelope.subarray(ivStart, tagStart);
  const authTag = envelope.subarray(tagStart, HEADER_BYTES);
  const ciphertext = envelope.subarray(HEADER_BYTES);
  try {
    const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", masterKey, iv);
    decipher.setAAD(aadForName(secretName));
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return Uint8Array.from(decrypted);
  } catch (cause) {
    throw new SecretEnvelopeError({
      operation: "decrypt",
      detail: `Failed to authenticate or decrypt secret '${secretName}'.`,
      cause,
    });
  }
}

const SAFE_STORAGE_WRAPPED_PREFIX = Uint8Array.from([0x53, 0x53, 0x57, 0x01]); // "SSW\x01"

function hasWrappedPrefix(bytes: Uint8Array): boolean {
  if (bytes.byteLength <= SAFE_STORAGE_WRAPPED_PREFIX.byteLength) return false;
  for (let i = 0; i < SAFE_STORAGE_WRAPPED_PREFIX.byteLength; i++) {
    if (bytes[i] !== SAFE_STORAGE_WRAPPED_PREFIX[i]) return false;
  }
  return true;
}

/**
 * Resolves the 32-byte master key separated from `<stateDir>`:
 * 1. Explicit `CORE_SECRET_MASTER_KEY_HEX` env override (64 hex chars), when provided.
 * 2. Key file under `<baseDir>/keyring/master.key` (mode `0o700` dir / `0o600` file),
 *    wrapped via `SafeStorageKeyBridge` when running with OS safeStorage support.
 */
export const makeMasterKeyResolver = Effect.fn("SecretEnvelopeCipher.makeMasterKeyResolver")(
  function* (options?: {
    readonly keyringDir?: string;
    readonly bridge?: SafeStorageKeyBridge["Service"];
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const serverConfig = yield* ServerConfig.ServerConfig;
    const keyringDir = options?.keyringDir ?? path.join(serverConfig.baseDir, "keyring");
    const keyFilePath = path.join(keyringDir, "master.key");
    const lock = yield* Semaphore.make(1);
    let cachedKey: Uint8Array | null = null;

    const getMasterKey: Effect.Effect<Uint8Array, SecretEnvelopeError> = Effect.gen(function* () {
      if (cachedKey !== null) return cachedKey;
      const envHex = serverConfig.secretMasterKeyHex
        ? Redacted.value(serverConfig.secretMasterKeyHex)
        : undefined;
      if (envHex) {
        if (!/^[0-9a-fA-F]{64}$/.test(envHex)) {
          return yield* new SecretEnvelopeError({
            operation: "master-key",
            detail: "CORE_SECRET_MASTER_KEY_HEX must be 64 hexadecimal characters (32 bytes).",
          });
        }
        cachedKey = Uint8Array.from(Buffer.from(envHex, "hex"));
        return cachedKey;
      }
      return yield* lock.withPermit(
        Effect.gen(function* () {
          if (cachedKey !== null) return cachedKey;
          yield* fileSystem.makeDirectory(keyringDir, { recursive: true }).pipe(
            Effect.mapError(
              (cause) =>
                new SecretEnvelopeError({
                  operation: "master-key",
                  detail: `Failed to create keyring directory ${keyringDir}.`,
                  cause,
                }),
            ),
          );
          yield* fileSystem.chmod(keyringDir, 0o700).pipe(Effect.ignore);

          const bridge = options?.bridge;
          const bridgeAvailable = bridge ? yield* bridge.isAvailable : false;

          const existing = yield* fileSystem.readFile(keyFilePath).pipe(
            Effect.map((bytes) => Uint8Array.from(bytes)),
            Effect.catch((error) =>
              error.reason._tag === "NotFound"
                ? Effect.succeed(null)
                : Effect.fail(
                    new SecretEnvelopeError({
                      operation: "master-key",
                      detail: "Failed to read secret master key.",
                      cause: error,
                    }),
                  ),
            ),
          );

          const decode = Effect.fn("SecretEnvelopeCipher.decodeExistingKey")(function* (
            existing: Uint8Array,
          ) {
            if (hasWrappedPrefix(existing)) {
              if (!bridge || !bridgeAvailable) {
                return yield* new SecretEnvelopeError({
                  operation: "master-key",
                  detail: "Master key is wrapped by safeStorage, which is unavailable.",
                });
              }
              const unwrapped = yield* bridge.unwrapMasterKey(
                existing.subarray(SAFE_STORAGE_WRAPPED_PREFIX.byteLength),
              );
              if (unwrapped.byteLength !== MASTER_KEY_BYTES) {
                return yield* new SecretEnvelopeError({
                  operation: "master-key",
                  detail: "Unwrapped master key has invalid length.",
                });
              }
              cachedKey = unwrapped;
              return unwrapped;
            }
            if (existing.byteLength !== MASTER_KEY_BYTES) {
              return yield* new SecretEnvelopeError({
                operation: "master-key",
                detail: "Stored master key has invalid length.",
              });
            }
            cachedKey = existing;
            return existing;
          });
          if (existing !== null) return yield* decode(existing);

          const generated = Uint8Array.from(NodeCrypto.randomBytes(MASTER_KEY_BYTES));
          let toPersist: Uint8Array = generated;
          if (bridge && bridgeAvailable) {
            const wrapped = yield* bridge.wrapMasterKey(generated);
            const prefixed = new Uint8Array(
              SAFE_STORAGE_WRAPPED_PREFIX.byteLength + wrapped.byteLength,
            );
            prefixed.set(SAFE_STORAGE_WRAPPED_PREFIX, 0);
            prefixed.set(wrapped, SAFE_STORAGE_WRAPPED_PREFIX.byteLength);
            toPersist = prefixed;
          }

          const winner = yield* publishMasterKey(
            fileSystem,
            keyringDir,
            keyFilePath,
            toPersist,
          ).pipe(
            Effect.flatMap((installed) =>
              installed ? Effect.succeed(null) : fileSystem.readFile(keyFilePath),
            ),
            Effect.mapError(
              (cause) =>
                new SecretEnvelopeError({
                  operation: "master-key",
                  detail: "Failed to initialize secret master key.",
                  cause,
                }),
            ),
          );
          if (winner !== null) return yield* decode(winner);
          cachedKey = generated;
          return generated;
        }),
      );
    });

    return {
      keyringDir,
      keyFilePath,
      getMasterKey,
    };
  },
);

// ── Redaction & Identity Masking ───────────────────────────────

const SECRET_TOKEN_PATTERNS: ReadonlyArray<RegExp> = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi,
  /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\b(refresh_token|access_token|id_token|client_secret|api_key|apiKey|tokenSnapshotJson|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_API_KEY|OPENAI_API_KEY|DEEPSEEK_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|OPENCODE_API_KEY|OPENCODE_AUTH_CONTENT|GH_TOKEN|GITHUB_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
];

/** Scrubs API keys, bearer tokens, OAuth tokens, and sensitive env assignments from logs/errors. */
export function redactSecretsFromText(input: string): string {
  let output = input;
  for (const pattern of SECRET_TOKEN_PATTERNS) {
    output = output.replace(pattern, (match, keyName?: string, sep?: string) => {
      if (typeof keyName === "string" && typeof sep === "string") {
        return `${keyName}${sep}[REDACTED]`;
      }
      if (/^Bearer\s+/i.test(match)) {
        return "Bearer [REDACTED]";
      }
      return "[REDACTED]";
    });
  }
  return output;
}

const SENSITIVE_FIELD_NAMES = new Set([
  "apikey",
  "api_key",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
  "idtoken",
  "id_token",
  "clientsecret",
  "client_secret",
  "tokensnapshotjson",
  "token",
  "password",
  "secret",
  "authorization",
  "cookie",
  "anthropic_auth_token",
  "anthropic_api_key",
  "openai_api_key",
  "deepseek_api_key",
  "gemini_api_key",
  "google_api_key",
  "opencode_api_key",
  "opencode_auth_content",
  "gh_token",
  "github_token",
  "claude_code_oauth_token",
]);

export function redactSecretsInRecord(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSecretsFromText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsInRecord(item));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_FIELD_NAMES.has(key.toLowerCase())) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSecretsInRecord(entry);
      }
    }
    return out;
  }
  return value;
}

/** Masks an email address for non-sensitive UI/log display (e.g., `a***@example.com`). */
export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return "***";
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local[0]}${"*".repeat(Math.min(4, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

/** Produces a stable non-reversible SHA-256 hex fingerprint for an account identifier. */
export function hashAccountIdentifier(namespace: string, rawIdentifier: string): string {
  return NodeCrypto.createHash("sha256")
    .update(`${namespace}\0${rawIdentifier.trim()}`)
    .digest("hex");
}
