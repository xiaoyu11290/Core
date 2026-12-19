import * as Schema from "effect/Schema";
import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";

const Key = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,96}$/u));
const Name = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
const Requirement = TrimmedNonEmptyString.check(Schema.isMaxLength(1200));
const Model = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
});
const Step = Schema.Struct({
  id: Key,
  title: Name,
  goal: Requirement,
  deliverable: Requirement,
  acceptance: Requirement,
  dependsOn: Schema.Array(Key).check(Schema.isMaxLength(11)),
  model: Schema.NullOr(Model),
  review: Schema.Boolean,
});
export const CoreWorkflowDefinition = Schema.Struct({
  name: Name,
  description: Schema.String.check(Schema.isMaxLength(400)),
  steps: Schema.Array(Step).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
export type CoreWorkflowDefinition = typeof CoreWorkflowDefinition.Type;
const Template = Schema.Struct({
  id: Key,
  revision: PositiveInt,
  builtin: Schema.Boolean,
  ...CoreWorkflowDefinition.fields,
});
const StepState = Schema.Literals([
  "pending",
  "launching",
  "running",
  "review",
  "completed",
  "failed",
  "cancelled",
]);
const RunState = Schema.Literals([
  "running",
  "paused",
  "review",
  "failed",
  "cancelling",
  "cancelled",
  "completed",
]);
const Attempt = Schema.Struct({
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  model: Model,
  started: NonNegativeInt,
  finished: Schema.NullOr(NonNegativeInt),
  result: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  feedback: Schema.NullOr(Schema.String),
});
const StepExecution = Schema.Struct({
  ...Step.fields,
  model: Model,
  state: StepState,
  waitingFor: Schema.optionalKey(Schema.Literals(["answer", "approval"])),
  result: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  attempts: Schema.Array(Attempt),
});
export const CoreWorkflowRunSummary = Schema.Struct({
  id: Key,
  title: Name,
  templateName: Name,
  templateId: Key,
  revision: PositiveInt,
  state: RunState,
  completed: NonNegativeInt,
  total: PositiveInt,
  updatedAt: NonNegativeInt,
  createdAt: NonNegativeInt,
});
export const CoreWorkflowRun = Schema.Struct({
  ...CoreWorkflowRunSummary.fields,
  projectId: ProjectId,
  rootThreadId: ThreadId,
  request: TrimmedNonEmptyString.check(Schema.isMaxLength(5000)),
  runtimeMode: RuntimeMode,
  workspaceRoot: Schema.String,
  maxParallel: PositiveInt,
  steps: Schema.Array(StepExecution),
});
export type CoreWorkflowRun = typeof CoreWorkflowRun.Type;
const Scope = { projectId: ProjectId, rootThreadId: ThreadId };
export const CoreWorkflowsQuery = Schema.Struct({
  ...Scope,
  offset: Schema.optionalKey(NonNegativeInt),
  runId: Schema.optionalKey(Key),
});
export type CoreWorkflowsQuery = typeof CoreWorkflowsQuery.Type;
export const CoreWorkflowsView = Schema.Struct({
  templates: Schema.Array(Template),
  runs: Schema.Array(CoreWorkflowRunSummary),
  total: NonNegativeInt,
  run: Schema.NullOr(CoreWorkflowRun),
  models: Schema.Array(
    Schema.Struct({ ...Model.fields, provider: Schema.String, label: Schema.String }),
  ),
  workspaceRoot: Schema.String,
  runtimeMode: RuntimeMode,
  maxParallel: PositiveInt,
});
export type CoreWorkflowsView = typeof CoreWorkflowsView.Type;
const Request = { ...Scope, requestId: Key };
const RunAction = { ...Request, runId: Key, revision: PositiveInt };
export const CoreWorkflowsAction = Schema.Union([
  Schema.Struct({
    ...Request,
    action: Schema.Literal("save"),
    templateId: Schema.optionalKey(Key),
    revision: NonNegativeInt,
    definition: CoreWorkflowDefinition,
  }),
  Schema.Struct({
    ...Request,
    action: Schema.Literal("delete"),
    templateId: Key,
    revision: PositiveInt,
  }),
  Schema.Struct({
    ...Request,
    action: Schema.Literal("start"),
    templateId: Key,
    revision: PositiveInt,
    title: Name,
    request: CoreWorkflowRun.fields.request,
    models: Schema.Array(Model).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
    runtimeMode: RuntimeMode,
    workspaceRoot: Schema.String,
    maxParallel: PositiveInt,
    confirmed: Schema.Literal(true),
  }),
  Schema.Struct({ ...RunAction, action: Schema.Literals(["pause", "resume", "cancel"]) }),
  Schema.Struct({
    ...RunAction,
    action: Schema.Literal("retry"),
    stepId: Key,
    model: Model,
    confirmed: Schema.Literal(true),
  }),
  Schema.Struct({
    ...RunAction,
    action: Schema.Literals(["approve", "reject"]),
    stepId: Key,
    feedback: Schema.String.check(Schema.isMaxLength(1000)),
  }),
]);
export type CoreWorkflowsAction = typeof CoreWorkflowsAction.Type;
export const CoreWorkflowsReceipt = Schema.Struct({
  runId: Schema.optionalKey(Key),
  templateId: Schema.optionalKey(Key),
});
export type CoreWorkflowsReceipt = typeof CoreWorkflowsReceipt.Type;
