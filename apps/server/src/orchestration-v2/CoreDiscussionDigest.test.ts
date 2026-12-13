import { expect, it } from "vite-plus/test";
import { NodeId, ThreadId, type CoreTaskDiscussion } from "@t3tools/contracts";
import { discussionMilestones } from "./CoreDiscussionDigest.ts";

it("keeps decisions across a long discussion, splitting at section changes, interruptions and reviews", () => {
  const rows = new Map<string, CoreTaskDiscussion>();
  const sources = new Map<string, { source: string; stage: string }>();
  function add(question: string, reply: string, overrides: Partial<CoreTaskDiscussion> = {}) {
    const id = NodeId.make(String(rows.size));
    rows.set(id, {
      memberId: id,
      threadId: ThreadId.make("writer"),
      environmentId: null,
      title: "Review",
      startedAt: "",
      at: "",
      question,
      reply,
      status: "completed",
      entryId: "r/" + id,
      revision: "v1",
      ...overrides,
    });
    sources.set(id, { source: "stage-one", stage: "Draft" });
  }
  add("先写一版", "### 2.1 文献综述");
  add("字数改成 600 字", "已整理第一稿。");
  add("要求改成 300 字，不写入原稿", "只在对话内预览，未修改原稿。");
  for (let i = 0; i < 30; i++) add("继续", "### 2.1 文献综述");
  add("看看这一版", "**第 2.1 节已在对话里给出修改建议。**");
  add("下一节", "### 2.2 实验结果");
  add("[User attached one or more files without additional text]", "### 2.2 实验结果");
  add("送验", "版本一", { review: "pending" });
  add("细化", "本轮中断", { status: "interrupted" });
  add("继续", "更新了图注。");
  const result = [...discussionMilestones(rows, sources).values()];
  expect(result).toHaveLength(5);
  expect(result[0]?.digest).toMatchObject({
    rounds: 34,
    topic: "2.1 文献综述",
    outcome: "第 2.1 节已在对话里给出修改建议。",
  });
  expect(result[0]?.digest?.constraint).toContain("300 字");
  expect(result[0]?.digest?.constraint).not.toContain("600 字");
  expect(result[1]?.digest?.topic).toBe("2.2 实验结果");
  expect(result[1]?.digest?.outcome).not.toMatch(/attached|2.2 实验结果/);
  expect(result[2]?.review).toBe("pending");
  expect(result[3]?.status).toBe("interrupted");
  expect(result[4]?.digest?.rounds).toBe(1);
});
