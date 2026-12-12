import * as Schema from "effect/Schema";
import {
  NodeId,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

const scope = { projectId: ProjectId, rootThreadId: ThreadId };
const path = TrimmedNonEmptyString.check(Schema.isMaxLength(1024));
const note = TrimmedNonEmptyString.check(Schema.isMaxLength(400));
const fingerprint = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const field = Schema.Literals([
  "writing",
  "slides",
  "code",
  "data",
  "visual",
  "research",
  "review",
  "other",
]);
export type CoreSkillArea = typeof field.Type;
const choice = Schema.Literals(["adopted", "rejected"]);
const verdict = Schema.Struct({ choice, note: Schema.String, at: NonNegativeInt });
const sample = Schema.Struct({
  id: NodeId,
  threadId: ThreadId,
  taskId: Schema.String,
  workflowId: Schema.optionalKey(Schema.String),
  title: Schema.String,
  stage: Schema.String,
  instanceId: ProviderInstanceId,
  model: Schema.String,
  area: field,
  at: Schema.String,
  durationMs: Schema.NullOr(NonNegativeInt),
  status: Schema.Literals(["failed", "completed", "interrupted"]),
  first: Schema.Boolean,
  review: Schema.NullOr(Schema.Literals(["accepted", "needs_work"])),
  tokens: Schema.NullOr(NonNegativeInt),
  partial: Schema.Boolean,
  failure: Schema.NullOr(Schema.String),
  verdict: Schema.NullOr(verdict),
  revision: fingerprint,
});
export type CoreModelSample = typeof sample.Type;
export const CoreProfilesQuery = Schema.Struct({ ...scope });
export type CoreProfilesQuery = typeof CoreProfilesQuery.Type;
export const CoreProfilesView = Schema.Struct({
  samples: Schema.Array(sample),
  truncated: Schema.Boolean,
  models: Schema.Array(
    Schema.Struct({
      instanceId: ProviderInstanceId,
      provider: Schema.String,
      model: Schema.String,
      label: Schema.String,
      note: Schema.String,
      available: Schema.Boolean,
    }),
  ),
});
export type CoreProfilesView = typeof CoreProfilesView.Type;
export const CoreProfilesAction = Schema.Struct({
  ...scope,
  id: NodeId,
  revision: fingerprint,
  choice: Schema.NullOr(choice),
  note: Schema.optionalKey(note),
});
export type CoreProfilesAction = typeof CoreProfilesAction.Type;
export const CoreProfilesReceipt = Schema.Struct({ id: NodeId, verdict: Schema.NullOr(verdict) });
export type CoreProfilesReceipt = typeof CoreProfilesReceipt.Type;

const Reason = Schema.Literals([
  "import",
  "reference",
  "asset",
  "handoff",
  "manual",
  "test",
  "sameName",
  "interaction",
]);
const Edge = Schema.Struct({
  source: path,
  target: path,
  reason: Reason,
  line: Schema.optionalKey(NonNegativeInt),
  note: Schema.optionalKey(Schema.String),
});
export type CoreImpactEdge = typeof Edge.Type;
const Evidence = Schema.Struct({ at: NonNegativeInt, note: Schema.String });
const Finding = Schema.Struct({
  path,
  chain: Schema.Array(Edge),
  fingerprint,
  present: Schema.Boolean,
  review: Schema.NullOr(Evidence),
  tasks: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
});
export type CoreImpactFinding = typeof Finding.Type;
export const CoreImpactQuery = Schema.Struct({ ...scope, path: Schema.optionalKey(path) });
export type CoreImpactQuery = typeof CoreImpactQuery.Type;
export const CoreImpactView = Schema.Struct({
  paths: Schema.Array(path),
  sources: Schema.Array(
    Schema.Struct({ path, state: Schema.Literals(["changed", "added", "missing", "selected"]) }),
  ),
  links: Schema.Array(Edge),
  results: Schema.Array(Finding),
  skipped: NonNegativeInt,
  truncated: Schema.Boolean,
  capturedAt: Schema.NullOr(NonNegativeInt),
  fingerprint,
});
export type CoreImpactView = typeof CoreImpactView.Type;
export const CoreImpactAction = Schema.Union([
  Schema.Struct({ ...scope, kind: Schema.Literal("baseline"), fingerprint }),
  Schema.Struct({
    ...scope,
    kind: Schema.Literal("link"),
    source: path,
    target: path,
    note: Schema.optionalKey(note),
  }),
  Schema.Struct({ ...scope, kind: Schema.Literal("unlink"), source: path, target: path }),
  Schema.Struct({
    ...scope,
    kind: Schema.Literal("verify"),
    path: Schema.optionalKey(path),
    target: path,
    fingerprint,
    note: Schema.NullOr(note),
  }),
]);
export type CoreImpactAction = typeof CoreImpactAction.Type;
export const CoreImpactReceipt = Schema.Struct({ updatedAt: NonNegativeInt });
export type CoreImpactReceipt = typeof CoreImpactReceipt.Type;
