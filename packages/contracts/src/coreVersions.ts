import * as Schema from "effect/Schema";
import { NonNegativeInt, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const scope = { projectId: ProjectId, rootThreadId: ThreadId };
const id = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
const file = TrimmedNonEmptyString.check(Schema.isMaxLength(1024));
const note = TrimmedNonEmptyString.check(Schema.isMaxLength(400));
const hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
export const CORE_VERSION_PAGE_BYTES = 1024 * 1024;
export const CORE_VERSION_MERGE_BYTES = 6 * 1024 * 1024;
const content = Schema.String.check(
  Schema.isMaxLength(4 * Math.ceil(CORE_VERSION_MERGE_BYTES / 3)),
);

export const CoreVersionsQuery = Schema.Union([
  Schema.Struct({
    ...scope,
    kind: Schema.Literal("list"),
    versionId: Schema.optionalKey(id),
    path: Schema.optionalKey(file),
    offset: Schema.optionalKey(NonNegativeInt),
  }),
  Schema.Struct({
    ...scope,
    kind: Schema.Literal("read"),
    versionId: Schema.optionalKey(id),
    path: Schema.optionalKey(file),
    offset: Schema.optionalKey(NonNegativeInt),
    expectedHash: Schema.optionalKey(hash),
  }),
  Schema.Struct({
    ...scope,
    kind: Schema.Literal("history"),
    snapshotId: Schema.optionalKey(id),
    at: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
    offset: Schema.optionalKey(NonNegativeInt),
  }),
]);
export type CoreVersionsQuery = typeof CoreVersionsQuery.Type;

const CoreVersionRecord = Schema.Struct({
  id,
  path: file,
  hash,
  size: NonNegativeInt,
  createdAt: Schema.String,
  number: NonNegativeInt,
  reason: Schema.String,
  author: Schema.String,
  source: Schema.Literals([
    "manual",
    "review",
    "restore",
    "backup",
    "merge",
    "snapshot",
    "delivery",
    "edit",
  ]),
  threadId: Schema.NullOr(ThreadId),
  entryId: Schema.NullOr(Schema.String),
  snapshotCount: NonNegativeInt,
});
export type CoreVersionRecord = typeof CoreVersionRecord.Type;

const CoreVersionFile = Schema.Struct({
  path: file,
  latest: CoreVersionRecord,
  count: NonNegativeInt,
  currentHash: Schema.NullOr(hash),
  state: Schema.Literals(["current", "changed", "missing", "unavailable"]),
});
export type CoreVersionFile = typeof CoreVersionFile.Type;
const CoreSnapshot = Schema.Struct({
  id,
  label: Schema.String,
  createdAt: Schema.String,
  count: NonNegativeInt,
  size: NonNegativeInt,
  skipped: NonNegativeInt,
});
export type CoreSnapshot = typeof CoreSnapshot.Type;

export const CORE_SNAPSHOT_FILE_LIMIT = 1000;
export const CORE_SNAPSHOT_BYTE_LIMIT = 256 * 1024 * 1024;
export const CoreSnapshotContext = Schema.Struct({
  checkpoints: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      threadId: ThreadId,
      at: Schema.String,
      count: NonNegativeInt,
      sample: Schema.String,
    }),
  ),
  tasks: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      state: Schema.String,
      owner: Schema.String,
      at: Schema.String,
      threadId: Schema.NullOr(ThreadId),
    }),
  ),
  messages: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      role: Schema.String,
      text: Schema.String,
      at: Schema.String,
      threadId: ThreadId,
      threadTitle: Schema.String,
    }),
  ),
  decisions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      text: Schema.String,
      at: Schema.String,
      threadId: ThreadId,
    }),
  ),
  models: Schema.Array(
    Schema.Struct({ model: Schema.String, provider: Schema.String, threadTitle: Schema.String }),
  ),
  settings: Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String })),
  truncated: Schema.Boolean,
});
export type CoreSnapshotContext = typeof CoreSnapshotContext.Type;
const history = Schema.Struct({
  ...CoreSnapshotContext.fields,
  at: Schema.String,
  snapshot: Schema.NullOr(CoreSnapshot),
  files: Schema.Array(CoreVersionRecord),
});
export type CoreVersionHistory = typeof history.Type;

const usage = { usedBytes: NonNegativeInt, limitBytes: NonNegativeInt };
export const CoreVersionsView = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("list"),
    offset: NonNegativeInt,
    pageSize: NonNegativeInt,
    files: Schema.Array(CoreVersionFile),
    versions: Schema.Array(CoreVersionRecord),
    total: NonNegativeInt,
    nextOffset: Schema.NullOr(NonNegativeInt),
    ...usage,
  }),
  Schema.Struct({
    kind: Schema.Literal("read"),
    path: file,
    hash,
    size: NonNegativeInt,
    contentBase64: Schema.String,
    offset: NonNegativeInt,
    nextOffset: Schema.NullOr(NonNegativeInt),
  }),
  Schema.Struct({
    kind: Schema.Literal("history"),
    snapshots: Schema.Array(CoreSnapshot),
    nextOffset: Schema.NullOr(NonNegativeInt),
    detail: Schema.NullOr(history),
    ...usage,
  }),
]);
export type CoreVersionsView = typeof CoreVersionsView.Type;

const baseline = {
  versionId: id,
  expectedHash: Schema.NullOr(hash),
  reason: Schema.optionalKey(note),
};
export const CoreVersionsAction = Schema.Union([
  Schema.Struct({
    ...scope,
    kind: Schema.Literal("capture"),
    path: file,
    reason: Schema.optionalKey(note),
  }),
  Schema.Struct({ ...scope, kind: Schema.Literal("fork"), versionId: id }),
  Schema.Struct({ ...scope, kind: Schema.Literal("restore"), ...baseline }),
  Schema.Struct({ ...scope, kind: Schema.Literal("merge"), ...baseline, contentsBase64: content }),
  Schema.Struct({ ...scope, kind: Schema.Literal("remove"), versionId: id }),
  Schema.Struct({ ...scope, kind: Schema.Literal("snapshot"), label: note }),
  Schema.Struct({
    ...scope,
    kind: Schema.Literal("explore"),
    snapshotId: Schema.optionalKey(id),
    at: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  }),
  Schema.Struct({
    ...scope,
    kind: Schema.Literal("removeSnapshot"),
    snapshotId: id,
    pruneFiles: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type CoreVersionsAction = typeof CoreVersionsAction.Type;
export const CoreVersionsReceipt = Schema.Struct({
  version: Schema.optionalKey(CoreVersionRecord),
  snapshot: Schema.optionalKey(CoreSnapshot),
  directory: Schema.optionalKey(Schema.String),
  copyPath: Schema.optionalKey(file),
  createdProjectId: Schema.optionalKey(ProjectId),
  message: Schema.String,
});
export type CoreVersionsReceipt = typeof CoreVersionsReceipt.Type;
