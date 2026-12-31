import { mkdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { resolve, relative } from "node:path";

const artifactRoot = resolve(process.env.CORE_PROVIDER_ARTIFACT_DIR ?? process.cwd());
const seen = new Set();
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

for await (const line of input) {
  if (!line.trim()) continue;
  const message = JSON.parse(line);
  if (message.kind === "shutdown") break;
  if (message.kind !== "task") {
    emit({ kind: "error", code: "unsupported_kind" });
    continue;
  }
  const commandId = String(message.commandId);
  if (seen.has(commandId)) {
    emit({ kind: "duplicate", commandId });
    continue;
  }
  seen.add(commandId);
  emit({ kind: "started", commandId, contractVersion: message.contract?.contractVersion ?? 1 });
  if (message.mode === "stderr") {
    process.stderr.write(`fixture-provider stderr for ${commandId}\n`);
    emit({ kind: "failed", commandId, exitCode: 7, retryable: true });
    process.exitCode = 7;
    break;
  }
  if (message.mode === "timeout") {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, message.delayMs ?? 250));
  }
  const artifactPath = String(message.artifactPath ?? "artifacts/receipt.json");
  const target = resolve(artifactRoot, artifactPath);
  if (!target.startsWith(`${artifactRoot}/`)) {
    emit({ kind: "failed", commandId, error: "unsafe_artifact_path", retryable: false });
    continue;
  }
  await mkdir(resolve(target, ".."), { recursive: true });
  await writeFile(target, JSON.stringify({ commandId, contract: message.contract }, null, 2));
  emit({ kind: "artifact", commandId, path: relative(artifactRoot, target), receiptId: `receipt:${commandId}` });
  emit({ kind: "completed", commandId, exitCode: 0 });
}
