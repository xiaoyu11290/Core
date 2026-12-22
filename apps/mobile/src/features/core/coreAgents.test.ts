import { expect, it } from "vite-plus/test";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { coreAgentDirectory } from "./coreAgents";

it("uses the desktop account order, ignores uninstalled defaults and keeps a disconnected account visible", () => {
  const make = (id: string): ServerProvider => ({
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    version: null,
    checkedAt: "2026-12-19T12:00:00.000Z",
    models: [],
    skills: [],
    slashCommands: [],
  });
  const personal = make("codex");
  const work = make("work");
  const absent = { ...make("absent"), installed: false };
  const archived = make("deleted");
  const configured = { ...make("legacy"), installed: false };
  const disabled = { ...make("paused"), enabled: false };
  const settings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstanceOrder: [work.instanceId, personal.instanceId],
    providerInstances: { legacy: { driver: configured.driver, enabled: true } },
    removedDefaultProviderInstances: [archived.instanceId],
  };
  const agents = coreAgentDirectory(
    [absent, personal, work, archived, configured, disabled],
    settings,
    undefined,
  );
  expect(agents.map((p) => p.instanceId)).toEqual(["work", "codex", "legacy", "paused"]);
});
