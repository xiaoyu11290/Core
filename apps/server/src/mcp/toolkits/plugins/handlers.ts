import { OrchestratorMcpFailure, SharedPluginError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { SharedPlugins } from "../../../plugins/SharedPlugins.ts";
import { callerLinkOrigin } from "../../linkOrigin.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertFullAccess, assertLiveCaller, readCaller } from "../../threadAccess.ts";
import { PluginToolkit } from "./tools.ts";

const checkCaller = Effect.gen(function* () {
  const caller = yield* readCaller();
  if (callerLinkOrigin(caller) !== undefined || caller.scope.client !== undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Shared plugins are available only to local Core threads.",
    });
  }
  yield* assertLiveCaller(caller);
  return caller;
});

const authorizeAction = (readOnly: boolean) =>
  checkCaller.pipe(
    Effect.mapError(() => new SharedPluginError({ code: "disabled" })),
    Effect.flatMap((caller) => {
      if (readOnly) return Effect.void;
      const allowed: Effect.Effect<void, OrchestratorMcpFailure> = assertFullAccess(
        caller,
        "Plugin actions require a full-access thread.",
      );
      return allowed.pipe(
        Effect.mapError(() => new SharedPluginError({ code: "thread-read-only" })),
      );
    }),
  );

const guidance: Partial<Record<SharedPluginError["code"], string>> = {
  "thread-read-only":
    "This action is not marked read-only. It requires a full-access thread outside plan mode.",
  "full-access-required": "The user must enable Full access for this plugin in Settings > Plugins.",
  "tool-unavailable": "Check t3_plugin_tools for the actions this connection offers.",
  "outcome-unknown":
    "The operation may already have completed. Check the destination before doing anything else. Do not retry the write.",
  "expired-result":
    "This result is unavailable in the current session. Do not repeat a write to retrieve it.",
  "invalid-query": "Check the inputSchema for this exact action with t3_plugin_tools.",
  changed: "The connection changed. Verify any pending changes directly before proceeding.",
  forbidden: "The connected platform did not grant this operation.",
  reauth: "The user must reconnect this plugin in Settings > Plugins.",
};

const unavailable = (error: SharedPluginError) =>
  new OrchestratorMcpFailure({
    code: ["disabled", "full-access-required", "thread-read-only", "forbidden"].includes(error.code)
      ? "capability_denied"
      : "invalid_request",
    message:
      "Core plugin (" +
      error.code +
      "). " +
      (guidance[error.code] ?? "The user can check Settings > Plugins."),
  });

export const layer = McpToolAccess.toLayer(PluginToolkit, {
  t3_plugin_tools: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      yield* checkCaller;
      const service = yield* SharedPlugins;
      const result = yield* service.tools(input).pipe(Effect.mapError(unavailable));
      yield* checkCaller;
      return result;
    }),
  ),
  t3_plugin_call: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope } = yield* checkCaller;
      const service = yield* SharedPlugins;
      const result = yield* service
        .callForAgent(input, scope.requestNamespace, authorizeAction)
        .pipe(Effect.mapError(unavailable));
      yield* checkCaller;
      return result;
    }),
  ),
  t3_plugin_search: McpToolAccess.readsAsCaller(({ plugin, query }) =>
    Effect.gen(function* () {
      yield* checkCaller;
      const service = yield* SharedPlugins;
      if (!plugin && !query) {
        const entries = yield* service.listForAgents.pipe(Effect.mapError(unavailable));
        yield* checkCaller;
        return entries;
      }
      if (!plugin || !query) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Provide both plugin and query, or omit both to list plugins.",
        });
      }
      const results = yield* service
        .searchForAgent({ id: plugin, query })
        .pipe(Effect.mapError(unavailable));
      yield* checkCaller;
      return { results };
    }),
  ),
});
