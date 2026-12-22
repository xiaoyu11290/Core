import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { SharedPlugins } from "../../../plugins/SharedPlugins.ts";
import { McpInvocationContext, type McpInvocationScope } from "../../McpInvocationContext.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as PluginHandlers from "./handlers.ts";
import { PluginToolkit } from "./tools.ts";

it.effect("allows only active, local thread owners to request and receive plugin results", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:plugin");
    const providerInstanceId = ProviderInstanceId.make("claudeAgent");
    const local: McpInvocationScope = {
      environmentId: EnvironmentId.make("plugins"),
      requestNamespace: "provider:plugins",
      thread: { threadId, providerInstanceId, providerSessionId: "provider:plugins" },
      client: undefined,
      capabilities: new Set(["orchestration"]),
      issuedAt: 0,
    };
    const peer = { sessionId: "paired", label: "Remote", access: "full-access" } as const;
    const live = { ...liveThreadShell(threadId), providerInstanceId };
    let shell = live;
    let calls = 0;
    const dependencies = Layer.mergeAll(
      Layer.mock(ThreadManagementService)({ getThreadShell: () => Effect.succeed(shell) }),
      Layer.mock(SharedPlugins)({
        tools: () =>
          Effect.succeed({
            total: 1,
            tools: [{ name: "create_issue", description: "Create issue" }],
          }),
        callForAgent: (input, _session, check) =>
          check(input.tool === "get_issue").pipe(Effect.as({ content: "ok" })),
        listForAgents: Effect.succeed({ plugins: ["github"], fullAccess: [] }),
        searchForAgent: ({ query }) =>
          Effect.sync(() => {
            calls++;
            if (query === "pending") shell = { ...live, activeRunId: null };
            return [{ title: "private result" }];
          }),
      }),
    );
    const invoke = (
      scope: McpInvocationScope,
      params: { plugin?: "github"; query?: string },
      action?: "get_issue" | "create_issue" | "list",
    ) =>
      Effect.gen(function* () {
        const toolkit = yield* PluginToolkit;
        if (action) {
          if (action === "list")
            return yield* toolkit.handle("t3_plugin_tools", { plugin: "github" }).pipe(
              Stream.unwrap,
              Stream.runCollect,
              Effect.map((parts) => parts.at(-1)?.result),
            );
          return yield* toolkit.handle("t3_plugin_call", { plugin: "github", tool: action }).pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
          );
        }
        return yield* toolkit.handle("t3_plugin_search", params).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );
      }).pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(PluginHandlers.layer).pipe(
            Layer.provideMerge(dependencies),
            Layer.provideMerge(Layer.succeed(McpInvocationContext, scope)),
          ),
        ),
      );
    const args = { plugin: "github", query: "example" } as const;
    expect(yield* invoke({ ...local, thread: undefined, client: peer }, args)).toMatchObject({
      code: "thread_credential_required",
    });
    expect(yield* invoke({ ...local, capabilities: new Set() }, args)).toMatchObject({
      code: "capability_denied",
    });
    shell = { ...live, linkOrigin: peer };
    expect(yield* invoke(local, {})).toMatchObject({ code: "capability_denied" });
    expect(yield* invoke(local, args)).toMatchObject({ code: "capability_denied" });
    expect(yield* invoke(local, {}, "list")).toMatchObject({ code: "capability_denied" });
    expect(yield* invoke(local, {}, "create_issue")).toMatchObject({ code: "capability_denied" });
    expect(
      yield* invoke({ ...local, thread: undefined, client: peer }, {}, "create_issue"),
    ).toMatchObject({ code: "thread_credential_required" });
    shell = { ...live, interactionMode: "plan" };
    expect(yield* invoke(local, {}, "create_issue")).toMatchObject({ code: "capability_denied" });
    expect(yield* invoke(local, {}, "get_issue")).toEqual({ content: "ok" });
    shell = { ...live, runtimeMode: "approval-required" };
    expect(yield* invoke(local, {}, "create_issue")).toMatchObject({ code: "capability_denied" });
    shell = live;
    expect(yield* invoke(local, {}, "create_issue")).toEqual({ content: "ok" });
    shell = { ...live, providerInstanceId: ProviderInstanceId.make("codex") };
    expect(yield* invoke(local, args)).toMatchObject({ code: "parent_not_active" });
    shell = live;
    expect(yield* invoke(local, { plugin: "github" })).toMatchObject({ code: "invalid_request" });
    expect(calls).toBe(0);
    expect(yield* invoke(local, {})).toEqual({ plugins: ["github"], fullAccess: [] });
    expect(yield* invoke(local, args)).toEqual({ results: [{ title: "private result" }] });
    expect(yield* invoke(local, { ...args, query: "pending" })).toMatchObject({
      code: "parent_not_active",
    });
    expect(calls).toBe(2);
    expect(yield* invoke(local, {}, "create_issue")).toMatchObject({ code: "parent_not_active" });
  }),
);
