import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAccount,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";
import * as CodexProvider from "../CodexProvider.ts";
import { ProviderAccountProbeHooks } from "./ProviderAccountAdapters.ts";
import { layer } from "./ProviderAccountProbeLive.ts";

vi.mock("../CodexProvider.ts", { spy: true });

const account: ProviderAccount = {
  id: ProviderAccountId.make("fixture-slot"),
  environmentId: EnvironmentId.make("fixture-env"),
  driverKind: ProviderDriverKind.make("codex"),
  providerKind: "codex",
  providerInstanceId: ProviderInstanceId.make("codex"),
  label: "Test",
  authMethod: "oauth",
  profilePath: "/fixture/managed/codex",
  credentialRevision: 1,
  status: "active",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("managed Codex credential probe", () => {
  it.effect.each([
    {
      name: "recovers a stale credential once",
      replies: [401, 200],
      expectedRefresh: [false, true],
      explicitlyRefresh: false,
    },
    {
      name: "reports persistent sign-out after one retry",
      replies: [401, 401],
      expectedRefresh: [false, true],
      explicitlyRefresh: false,
    },
    {
      name: "does not retry an explicitly refreshed sign-out",
      replies: [401],
      expectedRefresh: [true],
      explicitlyRefresh: true,
    },
    {
      name: "does not call transient errors healthy or expired",
      replies: [503],
      expectedRefresh: [false],
      explicitlyRefresh: false,
    },
  ] as const)("$name", ({ replies, expectedRefresh, explicitlyRefresh }) =>
    Effect.gen(function* () {
      const refreshes: boolean[] = [];
      const client = {
        request(method: string, payload: { refreshToken: boolean } | null) {
          if (method === "account/read" && payload) {
            refreshes.push(payload.refreshToken);
            return Effect.succeed({
              account: { type: "chatgpt", email: "fixture@example.test", planType: "plus" },
              requiresOpenaiAuth: false,
            });
          }
          assert.strictEqual(method, "account/rateLimits/read");
          const result = replies[refreshes.length - 1];
          return result === 200
            ? Effect.succeed({
                accountId: "fixture-workspace",
                rateLimits: { primary: { usedPercent: 100 }, secondary: { usedPercent: 49 } },
                rateLimitsByLimitId: { codex: { primary: { usedPercent: 21 } } },
              })
            : Effect.fail({ _tag: "CodexAppServerRequestError", code: result });
        },
      };
      const mock = vi
        .spyOn(CodexProvider, "withCodexAppServerClient")
        .mockReturnValue(
          Effect.succeed({ client } as unknown as Effect.Success<
            ReturnType<typeof CodexProvider.withCodexAppServerClient>
          >),
        );
      yield* Effect.gen(function* () {
        const hooks = yield* ProviderAccountProbeHooks;
        const result = yield* hooks.probeCodex!({
          account,
          env: { CODEX_HOME: account.profilePath! },
          refreshToken: explicitlyRefresh,
          instanceConfig: { driver: account.driverKind },
        });
        assert.deepEqual(refreshes, [...expectedRefresh]);
        const last = replies[replies.length - 1];
        if (last === 200) {
          assert.isTrue(result.verified);
          assert.strictEqual(result.accountId, "fixture-workspace");
          assert.strictEqual(result.rateLimits?.primary?.usedPercent, 21);
          assert.strictEqual(result.rateLimits?.secondary?.usedPercent, 49);
        } else if (last === 401) {
          assert.isTrue(result.unauthorized);
          assert.isNotTrue(result.verified);
        } else {
          assert.isNotTrue(result.verified);
          assert.isNotTrue(result.unauthorized);
          assert.isString(result.errorMessage);
        }
      }).pipe(
        Effect.provide(layer.pipe(Layer.provide(NodeServices.layer))),
        Effect.ensuring(Effect.sync(() => mock.mockRestore())),
      );
    }),
  );
});
