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
