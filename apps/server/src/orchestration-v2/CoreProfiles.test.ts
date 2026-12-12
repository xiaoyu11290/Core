import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CoreProfilesView, ProjectId, ThreadId, NodeId } from "@t3tools/contracts";
import { projectReportId } from "@t3tools/shared/coreProjectMemory";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { layerMemory } from "../persistence/Sqlite.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { layerTest } from "../serverSettings.ts";
import { makeCoreProfiles } from "./CoreProfiles.ts";
import { readCoreModelHistory } from "./CoreModelHistory.ts";

const validView = Schema.is(CoreProfilesView);
const projectId = ProjectId.make("project:profile");
const rootThreadId = ThreadId.make("parent");
const scope = { projectId, rootThreadId };

it.effect("ties model feedback to the specific delivery and keeps incomplete usage unknown", () =>
  Effect.gen(function* () {
    const profiles = yield* makeCoreProfiles;
    const sql = yield* SqlClient.SqlClient;
    const at = "2026-01-05T01:00:00.000Z";
    const end = "2026-01-05T01:02:01.000Z";
    yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
    VALUES(${projectId},'Example','/tmp/fixture','[]',${at},${at})`;
    for (const thread of [rootThreadId, "worker", "moved"]) {
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES(${thread},${thread === "moved" ? "other" : projectId},'Fixture','codex','auto','default',${at},${at},'{}')`;
    }
    const data =
      '{"stageTitle":"检查图表","title":"检查图表","executedModel":"actual","modelSelection":{"model":"chosen","instanceId":"codex"},"projectTaskThreadId":"work"}';
    for (const [id, child, status] of [
      ["a", "worker", "failed"],
      ["b", "worker", "completed"],
      ["c", "moved", "completed"],
      ["d", "worker", "completed"],
    ] as const) {
      yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json,report_revision)
      VALUES(${id},${rootThreadId},'node','codex',${child},'app_owned',${status},${at},${end},${end},${data},'current')`;
    }
    yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.createdBy','user') WHERE subagent_id IN ('a','d')`;
    yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.followupToAssignmentId','b') WHERE subagent_id='d'`;
    const attempt = {
      threadId: "worker",
      model: { instanceId: "codex", model: "actual" },
      started: 1000,
      finished: 2000,
      feedback: "Revision needed",
    };
    const workflow = JSON.stringify({
      title: "Notes",
      steps: [
        {
          title: "Research",
          review: true,
          state: "completed",
          attempts: [
            attempt,
            { ...attempt, started: 3000, finished: 4000, feedback: "Looks good" },
          ],
        },
      ],
    });
    yield* sql`INSERT INTO core_workflow_runs(id,project_id,root_thread_id,state,revision,updated_at,in_flight,summary_json,run_json)
      VALUES ('sample',${projectId},${rootThreadId},'completed',1,4000,0,'{}',${workflow})`;
    const grades = (yield* profiles.profilesQuery(scope)).samples.filter((s) => s.workflowId);
    assert.deepEqual(
      grades.map((row) => row.review),
      ["accepted", "needs_work"],
    );
    yield* sql`DELETE FROM core_workflow_runs WHERE id='sample'`;
    const summary = yield* profiles.profilesQuery(scope);
    assert.isTrue(validView(summary));
    assert.lengthOf(summary.samples, 2);
    const completed = summary.samples.find((s) => s.id === "b")!;
    assert.equal(completed.model, "actual");
    assert.equal(completed.durationMs, 121000);
    assert.isFalse(completed.first);
    assert.equal(completed.review, "accepted");
    assert.isNull(completed.tokens);
    assert.isFalse(summary.models[0]!.available);
    const action = {
      ...scope,
      id: NodeId.make("b"),
      revision: completed.revision,
      choice: "rejected" as const,
      note: "Needs a source",
    };
    yield* profiles.profilesAction(action);
    assert.isTrue(
      yield* Effect.isFailure(profiles.profilesAction({ ...action, choice: "adopted" })),
    );
    const next = (yield* profiles.profilesQuery(scope)).samples.find((s) => s.id === "b")!;
    assert.equal(next.verdict?.choice, "rejected");
    assert.equal(next.review, "accepted");
    assert.equal((yield* readCoreModelHistory(projectId, rootThreadId))[0]?.rejectedCount, 1);
    yield* profiles.profilesAction({
      ...scope,
      id: next.id,
      revision: next.revision,
      choice: null,
    });
    assert.isNull(
      (yield* profiles.profilesQuery(scope)).samples.find((s) => s.id === "b")!.verdict,
    );
    yield* sql`UPDATE orchestration_v2_projection_subagents SET report_revision='new' WHERE subagent_id='b'`;
    assert.isTrue(yield* Effect.isFailure(profiles.profilesAction(action)));
    assert.isTrue(
      yield* Effect.isFailure(
        profiles.profilesQuery({ ...scope, rootThreadId: ThreadId.make("other") }),
      ),
    );
    yield* sql`UPDATE projection_projects SET archived_at=${end} WHERE project_id=${projectId}`;
    assert.isTrue(yield* Effect.isFailure(profiles.profilesQuery(scope)));
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        layerMemory,
        layerTest({
          projectCoordinators: {
            [projectId]: {
              enabled: true,
              rootThreadId,
              reportReviews: {
                [projectReportId("b")]: { revision: "current", outcome: "accepted", note: "ok" },
              },
            },
          },
        }),
        Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed([]) }),
      ).pipe(Layer.provide(NodeServices.layer)),
    ),
  ),
);
