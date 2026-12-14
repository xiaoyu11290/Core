import { collectAssistantCitations } from "./assistantCitations.ts";
import { quietChildReceipt } from "./coreProjectRole.ts";

export function isTaskReceipt(text: string) {
  const value = text.trim();
  return (
    value === quietChildReceipt ||
    /^(?:Delegated task|Direct discussion)\s+(?:node:delegated-task:|node:|[^\s]+(?:\s+\([^\n]*?\))?\s+(?:reached a terminal state|\[(?:completed|failed|cancelled)\]|is blocked on a question|asked a question))/iu.test(
      value,
    )
  );
}

export function stripDispatchRole(prompt: string) {
  return prompt
    .trimStart()
    .replace(/^Act as (?:the |an? )?[^\r\n]+? sub-agent for this task\.\s*/iu, "");
}

// A quoted request may consist entirely of a URL whose last parameter contains the user's words.
export function taskInputText(text: string) {
  if (!text.includes("t3-citation://")) return text;
  const matches = collectAssistantCitations(text);
  let result = "",
    last = 0;
  for (const { start, end, citation } of matches) {
    result += text.slice(last, start) + (citation.comment?.trim() || "“" + citation.text + "”");
    last = end;
  }
  return result + text.slice(last);
}

// Previews stop at 240 characters and may end inside the destination of a link.
export function taskBodyText(text: string) {
  return stripDispatchRole(taskInputText(text))
    .replace(/(?:请|让|由)\s*\[\[[^\]\n]+\]\]/gu, " ")
    .replace(/\[\[[^\]\n]+\]\]/gu, " ")
    .replace(/!?\[([^\]\n]+)\]\((?:[^()\n]|\([^()\n]*\))*(?:\)|$)/gmu, "$1")
    .replace(
      /(?:https?:\/\/|file:\/\/|\/(?:Users|home|private|tmp|var|mnt|Volumes)\/|~\/)[^\s，。；！？、）】<>"'`)\]]+/giu,
      (path) => {
        const parts = path.split(/[?#]/u, 1)[0]!.split("/").filter(Boolean);
        const name = parts.at(-1) ?? "";
        return name.length <= 40 ? name : name.slice(0, 37) + "…";
      },
    )
    .replace(/^[ \t]*(?:#{1,6}|>)\s+/gmu, "")
    .replace(/^[ \t]*[-+*][ \t]+/gmu, "• ")
    .replace(/\*{2,}|__|~~|`+/gu, "")
    .replace(/\*([^*\n]+)\*/gu, "$1")
    .trim()
    .replace(/^(?:派单说明|本次任务|Dispatch|Task)\s*[：:]\s*/iu, "")
    .replace(/^主对话决策(?:\s*[：:]\s*|\s+|$)/u, "")
    .trim();
}

export function taskNodeTitle(text: string, fallback: string) {
  const title = dispatchSummary(text, fallback);
  return title || "查看原文";
}

/** A scan-friendly label only; the dispatch event retains the original prompt. */
export function dispatchSummary(prompt: string, assignee: string, distinctTitle = false): string {
  const title = taskBodyText(assignee).replace(/\s+/gu, " ");
  let goal = taskBodyText(
    prompt.replace(
      /^Act as [^\n]{1,100}?\.?\r?\n+(?=\s*(?:派单说明|本次任务|Dispatch|Task)\s*[：:])/iu,
      "",
    ),
  )
    .replace(/^•\s*/u, "")
    .split(/\r?\n/u, 1)[0]!
    .replace(/\s+/gu, " ")
    .trim();
  const namedExecutor =
    !!title && (goal.startsWith(`由 ${title} `) || goal.startsWith(`由${title} `));
  if (namedExecutor) goal = goal.slice(goal.indexOf(title) + title.length).trim();
  goal = goal
    .replace(/^由\s+\S+\s+/u, "")
    .replace(/^(?:(?:请|让|由)\s+|请(?=\S)|(?:Ask|Have)\s+(?:to\s+|.+?\s+to\s+))/iu, "")
    .replace(/^(?:直接把你提出的|请务必|直接|负责)\s*/u, "")
    .replace(/(方案\s*[A-Z])\s*[（(][^）)]*[）)]/gu, "$1")
    .replace(/[（(][^）)]{24,}[）)]/gu, "")
    .split(/(?:用户已批准|无需再询问确认|无需再次确认|请务必)/u, 1)[0]!
    .trim();
  const sentence = goal.match(/^.*?[。！？]|^.*?[.!?](?:\s|$)/u)?.[0]?.trim() ?? goal;
  const conciseTitle =
    distinctTitle &&
    !namedExecutor &&
    title.length <= 56 &&
    !/^(?:任务轮次|执行者|子对话|新对话|worker|thread(?:\s.*)?)$/iu.test(title);
  const result = (conciseTitle && sentence.length > 56 ? title : sentence) || title;
  return result.length > 56 ? result.slice(0, 55).trimEnd() + "…" : result;
}

function reportExcerpt(text: string | undefined | null) {
  if (
    !text ||
    isTaskReceipt(text) ||
    /^Child task (?:ended with status|completed without)/iu.test(text.trim())
  )
    return "";
  const plain = taskBodyText(text.slice(0, 2048).replace(/^Requested model [^\n]+\n\n/u, ""))
    .replace(/Last assistant message before the run failed:/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (
    /^(?:已完成|完成|已更新任务结果|执行者已更新任务结果|done|completed|the worker has updated its result)[。.!]?$/iu.test(
      plain,
    )
  )
    return "";
  const excerpt =
    plain.length <= 140
      ? plain
      : (plain.slice(0, 140).match(/^.{35,}[。！？.!?]/u)?.[0] ??
        Array.from(plain).slice(0, 137).join("") + "…");
  return excerpt.replace(/[\\`*_[\]<>~|]/gu, "\\$&");
}

// Only worker evidence is excerpted here. The coordinator's final Markdown passes through unchanged.
export function projectDeliveryDetails(result: string | null | undefined) {
  const text = result?.trim().replace(/^Requested model [^\n]+\n\n/u, "");
  if (
    !text ||
    isTaskReceipt(text) ||
    /^Child task (?:ended with status|completed without)/iu.test(text)
  )
    return "";
  const lines = Array.from(
    new Set(
      text
        .split(/\r?\n|(?<=[。！？])(?=\S)/u)
        .map((line) =>
          line
            .replace(/^\s*(?:#{1,6}|[-*+]|\d+[.)])\s+/u, "")
            .replace(/!?\[([^\][\n]*)\]\(([^)\n]*)\)/gu, (_, label: string, path: string) =>
              /^(?:https?:\/\/|\.?\.?\/|~\/)/iu.test(path) ? label + " (" + path + ")" : label,
            )
            .replace(/\[\[core:[^\]]+\]\]/gu, "")
            .replace(/\*\*|`/gu, "")
            .trim(),
        )
        .filter(
          (line) =>
            line &&
            !/^(?:已完成|完成|已更新任务结果|执行者已更新任务结果|done|completed|the worker has updated its result)[。.!]?$|^[-: |]+$/iu.test(
              line,
            ),
        ),
    ),
  );
  const keep = new Set([...lines.slice(0, 2), ...lines.slice(-2)]);
  for (const line of lines) {
    if (keep.size >= 10) break;
    if (
      /\d|\/|交付|校验|验证|访问|确认|遗留|未完成|限制|风险|复现|verify|test|pending|limit/iu.test(
        line,
      )
    )
      keep.add(line);
  }
  for (const line of lines) {
    if (keep.size >= 10) break;
    keep.add(line);
  }
  return lines
    .filter((line) => keep.has(line))
    .map((line) => {
      const clipped = line.length > 480 ? line.slice(0, 320) + "…" + line.slice(-150) : line;
      return "- " + clipped.replace(/[\\`*_[\]<>~|]/gu, "\\$&");
    })
    .join("\n");
}

export function projectReceiptSummary(
  task: { status: string; result?: string | null | undefined; progress?: string | undefined },
  worker: string,
  card: string | undefined,
  zh: boolean,
  stageOnly = false,
) {
  const result = reportExcerpt(task.result);
  const progress = reportExcerpt(task.progress);
  const evidence = result || progress;
  const detail =
    evidence && (/[。！？.!?…]$/u.test(evidence) ? evidence : evidence + (zh ? "。" : "."));
  const subject = card
    ? zh
      ? `${worker} 负责的 ${card}`
      : `${worker}’s assignment for ${card}`
    : worker;
  switch (task.status) {
    case "cancelled":
    case "interrupted": {
      const stopped = task.status === "cancelled";
      const cause =
        /超时|额度|因为|由于|手动|原因|用户取消|用户停止|timeout|timed out|quota|because|cancelled by/iu.test(
          evidence,
        );
      return zh
        ? `${subject} ${stopped ? "已取消" : "已中断"}${cause ? "。" : "，未记录具体原因。"}${detail ? "停止前，" + detail : "没有可核实的阶段结果。"}请确认是否从上次进度继续。`
        : `${subject} was ${stopped ? "cancelled" : "interrupted"}${cause ? "." : " without a recorded reason."} ${detail ? "Last update: " + detail : "No partial result was recorded."} Please confirm whether to resume.`;
    }
    case "failed":
      return zh
        ? `${subject} 执行失败，尚未通过验收。${result ? detail : "未记录失败原因。" + detail}请先核对错误再重试。`
        : `${subject} failed and remains unverified. ${result ? detail : "No cause was recorded. " + detail} Check the failure before retrying.`;
    case "waiting":
      return zh
        ? `${subject} 正在等待确认。${detail}请打开子对话核对待处理事项后继续。`
        : `${subject} is waiting for input. ${detail} Check the pending request in the chat to continue.`;
    case "completed": {
      if (!stageOnly) {
        const details = projectDeliveryDetails(task.result);
        if (details)
          return (
            (zh ? `${subject} 已提交以下结果。\n\n` : `${subject} reported these results.\n\n`) +
            details
          );
      }
      return zh
        ? `${subject} 已结束。${result ? detail : "未收到最终结论。" + detail + "请核对交付物后再验收。"}`
        : `${subject} finished. ${result ? "Reported result: " + detail : "No final result was supplied. " + detail + " Verify the deliverable before acceptance."}`;
    }
    default:
      return zh
        ? `${subject} 尚未确认完成。${detail}请在子对话核对当前进度。`
        : `${subject} has no confirmed outcome yet. ${detail} Check the chat for progress.`;
  }
}
