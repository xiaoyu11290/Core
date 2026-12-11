import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const SpawnReason = Schema.Literals([
  "missing",
  "file-limit",
  "denied",
  "memory",
  "busy",
  "unknown",
]);

// Some node-pty builds only give us text. A native error code deeper in the chain takes priority.
function spawnReason(cause: unknown): typeof SpawnReason.Type {
  const seen = new Set<unknown>();
  let missing = false;
  let current = cause;
  while (current && !seen.has(current)) {
    seen.add(current);
    const failure =
      typeof current === "object"
        ? (current as { code?: unknown; message?: unknown; cause?: unknown })
        : undefined;
    switch (failure?.code) {
      case "EMFILE":
      case "ENFILE":
        return "file-limit";
      case "EACCES":
      case "EPERM":
        return "denied";
      case "ENOMEM":
        return "memory";
      case "EAGAIN":
        return "busy";
      case "ENOENT":
        missing = true;
        break;
    }
    const message = typeof current === "string" ? current : failure?.message;
    if (
      typeof message === "string" &&
      /posix_spawnp failed|\benoent\b|not found|no such file/i.test(message)
    )
      missing = true;
    current = failure?.cause;
  }
  return missing ? "missing" : "unknown";
}

const hints: Record<typeof SpawnReason.Type, string> = {
  "file-limit": " Too many open files. Close unused terminals and try again.",
  denied: " Permission denied. Check access to the shell and working directory.",
  memory: " Not enough memory. Free some memory and try again.",
  busy: " System resources are temporarily unavailable. Try again shortly.",
  missing: " Check that the shell and working directory exist.",
  unknown: "",
};

export class PtySpawnError extends Schema.TaggedError<PtySpawnError>()("PtySpawnError", {
  adapter: Schema.String,
  reason: SpawnReason,
  shell: Schema.optional(Schema.String),
  attemptedShells: Schema.optional(Schema.Array(Schema.String)),
  cause: Schema.optional(Schema.Defect()),
}) {
  static fromNative(input: { adapter: string; shell: string; cause: unknown }) {
    return new PtySpawnError({ ...input, reason: spawnReason(input.cause) });
  }

  override get message(): string {
    const shell = this.shell === undefined ? "" : ` '${this.shell}'`;
    const attemptedShells =
      this.attemptedShells === undefined || this.attemptedShells.length === 0
        ? ""
        : ` Tried shells: ${this.attemptedShells.join(", ")}.`;
    return `Failed to spawn PTY process${shell} with ${this.adapter}.${attemptedShells}${hints[this.reason]}`;
  }
}

export interface PtyExitEvent {
  exitCode: number;
  signal: number | null;
}

/** What a PTY receives for client terminal input, whose `binary` data is one byte per code unit. */
export function ptyInput(data: string, binary: boolean | undefined): string | Buffer {
  return binary ? Buffer.from(data, "latin1") : data;
}

export interface PtyProcess {
  readonly pid: number;
  write(data: string | Buffer): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  onData(callback: (data: string) => void): () => void;
  onExit(callback: (event: PtyExitEvent) => void): () => void;
}

export interface PtySpawnInput {
  shell: string;
  args?: string[];
  cwd: string;
  cols: number;
  rows: number;
  env: NodeJS.ProcessEnv;
}

export class PtyAdapter extends Context.Service<
  PtyAdapter,
  {
    readonly spawn: (input: PtySpawnInput) => Effect.Effect<PtyProcess, PtySpawnError>;
  }
>()("@t3tools/shared/PtyAdapter") {}
