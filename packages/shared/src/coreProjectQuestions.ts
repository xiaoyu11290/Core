import {
  RuntimeRequestId,
  type RunId,
  type ThreadId,
  type OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";

export function projectQuestionId(
  main: ThreadId,
  source:
    | { threadId: ThreadId; requestId: RuntimeRequestId }
    | { runId: RunId; questions: ReadonlyArray<OrchestrationV2UserInputQuestion> },
) {
  const key =
    "requestId" in source
      ? [main, source.threadId, source.requestId]
      : [main, source.runId, source.questions];
  return RuntimeRequestId.make(
    "core-question:" + Hex.encode(sha256(new TextEncoder().encode(JSON.stringify(key)))),
  );
}
