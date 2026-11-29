import type { EnvironmentId, OrchestrationV2ThreadTranscript } from "@t3tools/contracts";
import { toKindScopedComposerContextId } from "@t3tools/shared/composerContextReferences";
import { threadTranscriptHeader } from "@t3tools/shared/threadTranscript";
import * as DateTime from "effect/DateTime";

export function threadContextAttachment(
  environmentId: EnvironmentId,
  transcript: OrchestrationV2ThreadTranscript,
): File {
  const updatedAt = DateTime.formatIso(transcript.updatedAt);
  const name = toKindScopedComposerContextId(
    "thread",
    `${environmentId}:${transcript.threadId}:${updatedAt}`,
  );
  const title = transcript.title.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 64) || "Thread";
  return new File(
    [
      threadTranscriptHeader(environmentId, transcript),
      ...transcript.items.map((row) => `${JSON.stringify(row)}\n`),
    ],
    `${title}-${name.slice(-16)}.jsonl`,
    { type: "application/x-ndjson" },
  );
}

export function compactTranscriptExcerpt(transcript: OrchestrationV2ThreadTranscript) {
  const messages: string[] = [];
  let remaining = 6000;
  for (let i = transcript.items.length - 1; i >= 0 && remaining > 0; i--) {
    const item = transcript.items[i]?.item;
    if (item?.type !== "assistant_message" && item?.type !== "user_message") continue;
    if (!item.text.trim()) continue;
    const limit = Math.min(remaining, 900);
    const excerpt = item.text.length > limit ? item.text.slice(0, limit - 1) + "…" : item.text;
    messages.push(JSON.stringify([item.type === "user_message" ? "user" : "assistant", excerpt]));
    remaining -= excerpt.length + 20;
  }
  return messages.reverse().join("\n");
}
