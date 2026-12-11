import { assert, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { layerMemory } from "../persistence/Sqlite.ts";
import { readProjectDeliverables } from "./ProjectDeliverables.ts";

it.effect(
  "indexes assistant outputs across project threads, including archived, within project boundaries",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const time = "2026-11-21T03:00:00.000Z";
      for (const id of ["alpha", "beta"]) {
        yield* sql`INSERT INTO projection_projects (project_id,title,workspace_root,scripts_json,created_at,updated_at)
        VALUES (${id},${id},${"/workspace/" + id},'[]',${time},${time})`;
      }
      for (const [id, project, role, archived, privateSide, text, streaming = false] of [
        [
          "main",
          "alpha",
          "assistant",
          false,
          false,
          "已导出 [Report](out/report.html) [参考资料](notes.md) [定位](plan.md:3) [预览站点](https://example.org/a) [Escape](/workspace/beta/no.pdf)",
        ],
        [
          "archived",
          "alpha",
          "assistant",
          true,
          false,
          "[下载图表](out/results.png) [参考](https://example.org/reference) https://example.org/archive [源码](scripts/runner.py)",
        ],
        [
          "verified",
          "alpha",
          "assistant",
          false,
          false,
          "已验收。[check.txt](/workspace/alpha/check.txt) 共三行。",
        ],
        ["private", "alpha", "assistant", false, true, "[Private](private.pdf)"],
        ["user", "alpha", "user", false, false, "[Input](input.txt)"],
        ["unrelated", "beta", "assistant", false, false, "[Other](out/other.pdf)"],
        ["streaming", "alpha", "assistant", false, false, "已保存 [Draft](draft.pdf)", true],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,archived_at,payload_json)
        VALUES (${id},${project},${id},'codex','full-access','default',${time},${time},${archived ? time : null},${JSON.stringify({ lineage: { sideChat: privateSide } })})`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${id},${id},${role},${streaming ? 1 : 0},${time},${time},${JSON.stringify({ text, attachments: [] })})`;
      }
      for (const [id, status, asText] of [
        ["published", "completed", true],
        ["unfinished", "running", false],
        ["failed", "failed", false],
      ] as const) {
        const output = { htmlRender: { attachmentId: id, title: id, height: 300 } };
        const payload = {
          toolName: "t3-code.html_render",
          output: asText ? JSON.stringify(output) : output,
        };
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id,thread_id,ordinal,type,status,updated_at,payload_json)
          VALUES (${id},'main',1,'dynamic_tool',${status},${time},${JSON.stringify(payload)})`;
      }
      const result = yield* readProjectDeliverables(sql, { projectId: ProjectId.make("alpha") });
      assert.deepStrictEqual(result.items.map(({ target }) => target).sort(), [
        "check.txt",
        "https://example.org/a",
        "out/report.html",
        "out/results.png",
        "published",
      ]);
      assert.deepStrictEqual(
        result.items.find((item) => item.target === "out/results.png")?.kind,
        "image",
      );
      assert.isNull(result.next);
      const published = "2026-11-21T03:02:00.000Z";
      yield* sql`UPDATE orchestration_v2_projection_messages SET streaming=0,updated_at=${published}
        WHERE message_id = 'streaming'`;
      const afterPublish = yield* readProjectDeliverables(sql, {
        projectId: ProjectId.make("alpha"),
      });
      assert.strictEqual(afterPublish.items[0]?.target, "draft.pdf");
      assert.strictEqual(afterPublish.items[0]?.publishedAt, published);
    }).pipe(Effect.provide(layerMemory)),
);
