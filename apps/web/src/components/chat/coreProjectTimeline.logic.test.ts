import { expect, it } from "vite-plus/test";
import { dispatchSummary, publicDispatchCopy } from "./coreProjectTimeline";

it("summarizes dispatch goals without exposing templates or losing distinct follow-ups", () => {
  expect(publicDispatchCopy("派单说明：请 [[gemini-4-hydrogen]] 调研矩阵论。")).toEqual({
    before: "请 ",
    after: " 调研矩阵论。",
  });
  expect(
    dispatchSummary(
      "派单说明：请 [[gemini-4-hydrogen]] 调研**矩阵论**课程考试范围。\n保留全部细节",
      "执行者",
    ),
  ).toBe("调研矩阵论课程考试范围。");
  expect(
    dispatchSummary(
      "由 调研前沿思路 直接把你提出的两套方案落成代码并跑完实测：**方案 A** 与 __方案 C__。用户已批准直接全部执行，无需再询问确认。",
      "调研前沿思路",
    ),
  ).toBe("两套方案落成代码并跑完实测：方案 A 与 方案 C。");
  expect(
    dispatchSummary(
      "请 [[any-agent]] 核对 `矩阵` 与 [报告](https://example.com)。请务必逐项确认。",
      "通用线程",
    ),
  ).toBe("核对 矩阵 与 报告。");
  expect(dispatchSummary("继续收尾方案 A，".repeat(30), "通用线程").length).toBeLessThanOrEqual(56);
  expect(dispatchSummary("修复楼宇。", "西电校园")).toBe("修复楼宇。");
  expect(dispatchSummary("复核移动端。", "西电校园")).toBe("复核移动端。");
  expect(dispatchSummary("由 [[model-v2]] 核对 API 路径。", "通用线程")).toBe("核对 API 路径。");
  expect(
    dispatchSummary("Dispatch: Ask [[reviewer]] to compare to baseline.", "Thread review"),
  ).toBe("compare to baseline.");
  expect(dispatchSummary("实现".repeat(50), "修复楼宇遮挡", true)).toBe("修复楼宇遮挡");
});
