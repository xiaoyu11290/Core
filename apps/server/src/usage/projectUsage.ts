// @effect-diagnostics nodeBuiltinImport:off - roots from remote sessions need explicit POSIX and Windows path semantics.
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
import type { ProviderInstanceConfig } from "@t3tools/contracts";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";
import * as NodePath from "node:path";

interface SessionOwner {
  readonly instance: string | null;
  readonly driver: string;
  readonly session: string;
  readonly project: string;
}
interface RootOwner {
  readonly root: string;
  readonly project: string;
}
const driverKinds: Readonly<Record<string, string>> = {
  claudeAgent: "claude",
  opencode2: "opencode",
  acpRegistry: "deepseek",
};
function normalizedDirectory(value: string) {
  const canonical = normalizeProjectPathForComparison(value);
  const path = canonical.startsWith("/") ? NodePath.posix : NodePath.win32;
  return path.isAbsolute(canonical)
    ? normalizeProjectPathForComparison(path.normalize(canonical))
    : null;
}
function addOwner(map: Map<string, string | null>, key: string, project: string) {
  if (!map.has(key)) map.set(key, project);
  else if (map.get(key) !== project) map.set(key, null);
}
export function projectUsageResolver(
  sessions: readonly SessionOwner[],
  roots: readonly RootOwner[],
) {
  const bySession = new Map<string, string | null>(),
    byRoot = new Map<string, string | null>();
  for (const row of sessions)
    addOwner(
      bySession,
      JSON.stringify([driverKinds[row.driver] ?? row.driver, row.session]),
      row.project,
    );
  for (const row of roots) {
    const directory = normalizedDirectory(row.root);
    if (directory !== null) addOwner(byRoot, directory, row.project);
  }
  const byCwd = new Map<string, string | null>();
  return (record: Pick<UsageRecord, "provider" | "sessionId" | "workspaceRoot">): string | null => {
    const session = bySession.get(JSON.stringify([record.provider, record.sessionId]));
    if (session !== undefined) return session;
    const cwd = record.workspaceRoot;
    if (!cwd) return null;
    const cached = byCwd.get(cwd);
    if (cached !== undefined) return cached;
    let dir = normalizedDirectory(cwd);
    if (dir === null) return null;
    const path = dir.startsWith("/") ? NodePath.posix : NodePath.win32;
    while (!byRoot.has(dir)) {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    const project = byRoot.get(dir) ?? null;
    byCwd.set(cwd, project);
    return project;
  };
}
export const readProjectUsageResolver = Effect.fn("Usage.readProjectUsageResolver")(function* (
  sql: SqlClient.SqlClient,
  providers: Readonly<Record<string, ProviderInstanceConfig>>,
) {
  const sessions =
    yield* sql<SessionOwner>`SELECT coalesce(p.driver,p.provider) AS driver,p.provider_instance_id AS instance,json_extract(p.payload_json,'$.nativeThreadRef.nativeId') AS session,t.project_id AS project
    FROM orchestration_v2_projection_provider_threads p JOIN orchestration_v2_projection_threads t ON t.thread_id=p.thread_id
    WHERE json_type(p.payload_json,'$.nativeThreadRef.nativeId')='text' AND coalesce(json_extract(p.payload_json,'$.nativeThreadRef.strength'),'strong')='strong'`.pipe(
      NodeSqliteClient.readOnly,
    );
  const roots =
    yield* sql<RootOwner>`SELECT workspace_root AS root,project_id AS project FROM projection_projects
    UNION SELECT json_extract(payload_json,'$.worktreePath') AS root,project_id AS project FROM orchestration_v2_projection_threads WHERE json_type(payload_json,'$.worktreePath')='text'`.pipe(
      NodeSqliteClient.readOnly,
    );
  return projectUsageResolver(
    sessions.filter(
      (s) =>
        s.driver !== "acpRegistry" ||
        (s.instance !== null && isHarnessConfig(providers[s.instance]?.config)),
    ),
    roots,
  );
});
