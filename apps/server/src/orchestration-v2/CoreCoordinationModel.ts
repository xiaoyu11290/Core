// @effect-diagnostics nodeBuiltinImport:off -- stable opaque references keep private source ids out of reminder keys.
import * as NodeCrypto from "node:crypto";
import {
  CoreProjectError,
  type CoreCoordinationAction,
  type CoreCoordinationView,
  type ProjectCoordinator,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export type Operation = CoreCoordinationAction["operation"];
export type Item = CoreCoordinationView["items"][number];
export type Exchange = CoreCoordinationView["exchanges"][number];
export type Detail = NonNullable<CoreCoordinationView["detail"]>;
export type Packet = Omit<Detail["request"], "approvedText">;
export type Evidence = CoreCoordinationView["evidence"][number];
export interface Scope {
  readonly projects: CoreCoordinationView["projects"];
  readonly coordinators: Readonly<Record<ProjectId, ProjectCoordinator>>;
  readonly bindings: ReadonlyMap<ProjectId, ThreadId>;
}
export const invalid = (message: string) => new CoreProjectError({ message });
const isDomainError = Schema.is(CoreProjectError);
export function coordinationFailure(error: unknown) {
  return isDomainError(error) ? error : invalid("读取或保存协作记录失败，请刷新后重试。");
}
export const outdated = () => invalid("记录已更新，请刷新后再操作。");
export function digest(value: string) {
  return NodeCrypto.createHash("sha256").update(value, "utf8").digest("hex").slice(0, 32);
}
export function label(value: string, limit = 120) {
  return value.replace(/\s+/gu, " ").trim().slice(0, limit);
}
export function millis(value: string | null) {
  const ms = Date.parse(value ?? "");
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}
export const encodeRows = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Array(Schema.String))),
);
export function scopeRows(scope: Scope, selected?: ProjectId) {
  return encodeRows([...scope.bindings.entries()].filter(([id]) => !selected || selected === id));
}
export const emptyView: CoreCoordinationView = {
  projects: [],
  items: [],
  exchanges: [],
  evidence: [],
  offset: 0,
  total: 0,
  nextOffset: null,
  nextWakeAt: null,
  unavailable: [],
  counts: { attention: 0, later: 0, completed: 0, running: 0, overdue: 0 },
};
export function pageOf<A>(items: readonly A[], offset = 0) {
  const limit = 40;
  const start =
    Math.min(
      Math.max(0, Math.floor((items.length - 1) / limit)),
      Math.max(0, Math.floor(offset / limit)),
    ) * limit;
  return {
    rows: items.slice(start, start + limit),
    offset: start,
    total: items.length,
    nextOffset: start + limit < items.length ? start + limit : null,
  };
}
export const entry = (
  input: Omit<Item, "version" | "dueAt" | "completedAt" | "snoozedUntil">,
): Item => ({
  ...input,
  version: 0,
  dueAt: null,
  completedAt: null,
  snoozedUntil: null,
});
