import {
  ProviderAccountError,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { ProviderAccountStoreShape } from "./ProviderAccountStore.ts";

export const MANAGED_CODEX_ACCOUNT_NOTE =
  "Managed Codex uses its own ChatGPT connection. Use an existing Codex CLI instance for account switching.";

export function isManagedChatGptCodex(driver: string, config: unknown): boolean {
  return (
    driver === "codex" &&
    config !== null &&
    typeof config === "object" &&
    "setupMode" in config &&
    config.setupMode === "managed"
  );
}

// The managed ChatGPT driver deliberately discards API keys and renews an instance-scoped
// token. Never claim that a CLI account is in effect while executing with this login.
export const assertManagedCodexUsesInstanceLogin = Effect.fn("assertManagedCodexUsesInstanceLogin")(
  function* (
    store: Pick<ProviderAccountStoreShape, "getRoute" | "getAccountById">,
    environmentId: EnvironmentId,
    instanceId: ProviderInstanceId,
  ) {
    const route = Option.getOrUndefined(yield* store.getRoute(environmentId, instanceId));
    if (!route) return;
    if (route.activeAccountId && !route.pausedAccountIds.includes(route.activeAccountId)) {
      const account = Option.getOrUndefined(yield* store.getAccountById(route.activeAccountId));
      if (
        account?.isDefaultMigrated &&
        account.providerInstanceId === instanceId &&
        account.environmentId === environmentId &&
        account.providerKind === "codex" &&
        account.driverKind === "codex" &&
        account.status !== "paused" &&
        account.credentialRevision === 1 &&
        !account.profilePath &&
        !account.secretRef
      )
        return;
    }
    return yield* new ProviderAccountError({
      code: "unsupported-operation",
      instanceId,
      detail:
        "This instance still has a CLI account route. Switch back to the existing CLI to change the selection, or create a separate managed ChatGPT instance.",
    });
  },
);
