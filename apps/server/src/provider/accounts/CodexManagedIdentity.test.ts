// @effect-diagnostics nodeBuiltinImport:off - Ephemeral RSA fixture keys never leave this process.
import * as NodeCrypto from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { makeCodexIdentityVerifier } from "./CodexManagedIdentity.ts";

const codexAudience = "app_EMoamEEZ73f0CkXaXp7hrann";

const fixture = Effect.fnUntraced(function* () {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const fixtureKid = "test-only";
  const jwk = { ...publicKey.export({ format: "jwk" }), alg: "RS256", use: "sig", kid: fixtureKid };
  const keyServer = HttpClient.make((request) =>
    Effect.sync(() => {
      assert.strictEqual(request.url, "https://auth.openai.com/.well-known/jwks.json");
      return HttpClientResponse.fromWeb(request, Response.json({ keys: [jwk] }));
    }),
  );
  const verify = yield* makeCodexIdentityVerifier.pipe(
    Effect.provideService(HttpClient.HttpClient, keyServer),
  );
  const now = Math.floor((yield* Clock.currentTimeMillis) / 1_000);
  const make = (overrides: Record<string, unknown> = {}) => {
    const claims = {
      iss: "https://auth.openai.com",
      aud: codexAudience,
      sub: "example-user-1",
      exp: now + 3600,
      "https://api.openai.com/auth": { chatgpt_account_id: "example-workspace-1" },
      ...overrides,
    };
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const data = encode({ alg: "RS256", kid: fixtureKid }) + "." + encode(claims);
    return (
      data + "." + NodeCrypto.sign("sha256", Buffer.from(data), privateKey).toString("base64url")
    );
  };
  return { verify, make, now };
});

describe("managed Codex identity verification", () => {
  it.effect("binds a verified person and workspace, not a token's changing value", () =>
    Effect.gen(function* () {
      const { verify, make, now } = yield* fixture();
      const first = yield* verify(make(), false);
      assert.isString(first);
      assert.strictEqual(yield* verify(make({ exp: now + 7200 }), false), first);
      assert.strictEqual(yield* verify(make({ aud: [codexAudience] }), false), first);
      assert.strictEqual(
        yield* verify(
          make({ aud: [codexAudience, "test-other-service"], azp: codexAudience }),
          false,
        ),
        first,
      );
      assert.isUndefined(yield* verify(make(), false, "different-observed-workspace"));
      const otherUser = yield* verify(make({ sub: "example-user-2" }), false);
      assert.isString(otherUser);
      assert.notStrictEqual(otherUser, first);
      const otherWorkspace = yield* verify(
        make({ "https://api.openai.com/auth": { chatgpt_account_id: "example-workspace-2" } }),
        false,
      );
      assert.isString(otherWorkspace);
      assert.notStrictEqual(otherWorkspace, first);
    }),
  );
  it.effect(
    "accepts an expired credential only to identify the old slot, never to authenticate the new login",
    () =>
      Effect.gen(function* () {
        const { verify, make, now } = yield* fixture();
        const current = yield* verify(make(), false);
        assert.isString(current);
        const old = make({ exp: now - 3600 });
        assert.isUndefined(yield* verify(old, false));
        assert.strictEqual(yield* verify(old, true), current);
      }),
  );
  it.effect("rejects wrong issuer, wrong audience and an invalid signature in both modes", () =>
    Effect.gen(function* () {
      const { verify, make } = yield* fixture();
      const parts = make().split(".");
      const signature = Buffer.from(parts[2]!, "base64url");
      signature[0] = signature[0]! ^ 1;
      parts[2] = signature.toString("base64url");
      for (const token of [
        make({ iss: "https://example.test" }),
        make({ aud: "example-other-app" }),
        make({ aud: [codexAudience, "test-other-service"] }),
        make({ aud: [codexAudience, "test-other-service"], azp: "test-other-service" }),
        parts.join("."),
      ]) {
        assert.isUndefined(yield* verify(token, false));
        assert.isUndefined(yield* verify(token, true));
      }
    }),
  );
});
