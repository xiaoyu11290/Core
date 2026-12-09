// @effect-diagnostics nodeBuiltinImport:off -- Only the offline smoke harness uses this parser.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const errnos = new Set(["EPERM", "EACCES", "ENOENT", "EADDRINUSE", "EMFILE", "ENFILE", "EAGAIN"]);
const signals = new Set([
  "SIGHUP",
  "SIGINT",
  "SIGTERM",
  "SIGKILL",
  "SIGABRT",
  "SIGILL",
  "SIGSEGV",
  "SIGBUS",
  "SIGTRAP",
]);
const maxLine = 1024;
const maxFrames = 3;

// Only literal locations under the actual launched entry, never a coincidentally matching suffix.
function frameLabels(entry: string, siblingFiles: readonly string[]) {
  const labels = new Map<string, string>();
  if (!NodePath.isAbsolute(entry)) return labels;
  const dir = NodePath.dirname(entry);
  function add(relative: string, label: string) {
    const absolute = NodePath.join(dir, relative);
    labels.set(absolute, label);
    labels.set(NodeURL.pathToFileURL(absolute).href, label);
  }
  if (entry.endsWith(NodePath.sep + NodePath.join("apps", "server", "src", "bin.ts"))) {
    for (const file of [
      "bin.ts",
      "binMain.ts",
      "binCli.ts",
      "cli/server.ts",
      "server.ts",
      "serverRuntimeStartup.ts",
    ]) {
      add(file, "src/" + file);
    }
  } else if (entry.endsWith(NodePath.sep + NodePath.join("apps", "server", "dist", "bin.mjs"))) {
    add("bin.mjs", "dist/bin.mjs");
    for (const file of siblingFiles) {
      const match =
        /^(binMain|binCli|server|runtimeLayer|ManagedEndpointRuntime)-[A-Za-z0-9_-]{8}\.mjs$/.exec(
          file,
        );
      if (match) add(file, "dist/" + match[1] + "-*.mjs");
    }
  }
  return labels;
}

const phases = [
  "fixture",
  "launch",
  "http-readiness",
  "bootstrap-token",
  "websocket-ticket",
  "descriptor",
  "first-journey",
  "restart",
  "reopened-journey",
] as const;
export type SmokePhase = (typeof phases)[number];

export function makeStderrDiagnostic(entry: string, siblingFiles: readonly string[] = []) {
  const labels = frameLabels(entry, siblingFiles);
  let pending = "";
  let skippingLongLine = false;
  let active = false;
  let errno: string | null = null;
  let frames: string[] = [];
  // The last recognized stderr error is an observation, not a diagnosis of why the process exited.
  function line(value: string) {
    const header =
      /^(?:\[\d{2}:\d{2}:\d{2}\.\d{3}\] ERROR \(#\d+\): )?Error: (?:spawn|listen|connect|open) ([A-Z]{2,16})$/.exec(
        value,
      );
    if (header) {
      errno = errnos.has(header[1]!) ? header[1]! : null;
      frames = [];
      active = errno !== null;
      return;
    }
    if (/^(?:\[\d{2}:\d{2}:\d{2}\.\d{3}\] ERROR \(#\d+\): |(?:[A-Za-z]*Error):)/.test(value)) {
      errno = null;
      frames = [];
      active = false;
      return;
    }
    if (!active) return;
    const frame = /^\s+at (?:[^()\r\n]+ \(([^()\r\n]+)\)|([^()\r\n]+))$/.exec(value);
    if (!frame) {
      active = false;
      return;
    }
    const position = /^(.+):([1-9]\d{0,6}):([1-9]\d{0,4})$/.exec(frame[1] ?? frame[2]!);
    const label = position && labels.get(position[1]!);
    if (position && label && frames.length < maxFrames) {
      const rendered = label + ":" + position[2] + ":" + position[3];
      if (!frames.includes(rendered)) frames.push(rendered);
    }
  }
  return {
    push(chunk: string) {
      let from = 0;
      while (from < chunk.length) {
        const newline = chunk.indexOf("\n", from);
        const end = newline < 0 ? chunk.length : newline;
        if (pending.length + end - from > maxLine) {
          skippingLongLine = true;
          active = false;
          pending = "";
        }
        if (!skippingLongLine) pending += chunk.slice(from, end);
        if (newline < 0) return;
        if (!skippingLongLine) line(pending.replace(/\r$/, ""));
        pending = "";
        skippingLongLine = false;
        from = newline + 1;
      }
    },
    report(phase: SmokePhase, exitCode?: number | null, signal?: string | null) {
      // Deliberately ignore a final unterminated line: an incomplete error must not be evidence.
      return {
        phase: phases.includes(phase) ? phase : null,
        exitCode:
          Number.isInteger(exitCode) && exitCode! >= 0 && exitCode! <= 255 ? exitCode : null,
        signal: signal && signals.has(signal) ? signal : null,
        stderrErrno: errno,
        packageFrames: [...frames],
      };
    },
  };
}
