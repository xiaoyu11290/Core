// @effect-diagnostics nodeBuiltinImport:off -- Exercise the harness's native path and file-URL forms.
import { describe, expect, it } from "@effect/vitest";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { makeStderrDiagnostic, type SmokePhase } from "./projectTaskRestartDiagnostic.ts";

const dir = NodePath.resolve("synthetic ONLY/隐藏/apps/server/dist");
const entry = NodePath.join(dir, "bin.mjs");
const chunkName = "server-abcdefgh.mjs";
const file = NodePath.join(dir, chunkName);
const url = NodeURL.pathToFileURL(file).href;
const head = "[04:29:28.127] ERROR (#2): Error: spawn EPERM\r\n";
const make = () => makeStderrDiagnostic(entry, [chunkName]);
const frame = (location: string, line = 42, column = 3) =>
  "    at privateSymbol (" + location + ":" + line + ":" + column + ")\n";

describe("offline smoke failure summary", () => {
  it("retains errno and bounded relative frames across chunks without leaking paths or symbols", () => {
    const diag = make();
    for (const char of head +
      frame(url) +
      frame(url) +
      frame(entry, 3) +
      frame(file, 4) +
      frame(file, 5))
      diag.push(char);
    expect(diag.report("http-readiness", 1, null)).toEqual({
      phase: "http-readiness",
      exitCode: 1,
      signal: null,
      stderrErrno: "EPERM",
      packageFrames: ["dist/server-*.mjs:42:3", "dist/bin.mjs:3:3", "dist/server-*.mjs:4:3"],
    });
  });

  it("recognizes only exact trusted source locations in the same contiguous stderr error", () => {
    const src = NodePath.resolve("synthetic ONLY/apps/server/src");
    const main = NodePath.join(src, "binMain.ts");
    const diag = makeStderrDiagnostic(NodePath.join(src, "bin.ts"));
    diag.push(frame(main) + head + frame(main, 12) + "unrelated event\n" + frame(main, 99));
    expect(diag.report("descriptor").packageFrames).toEqual(["src/binMain.ts:12:3"]);
  });

  it("never copies raw text, unknown modules, lookalike paths, query strings, or invalid positions", () => {
    const diag = make();
    diag.push(
      head +
        frame("/someone/else" + file) +
        frame(url + "?secret=opaque") +
        frame(url.replace(chunkName, "../dist/" + chunkName)) +
        frame(NodePath.join(dir, "server-unknown1.mjs")) +
        frame(file, 12345678) +
        frame(file, 5, 999999) +
        "  Bearer super-secret; https://private.host/; task prompt:\n" +
        frame(url),
    );
    expect(diag.report("launch", 1)).toEqual({
      phase: "launch",
      exitCode: 1,
      signal: null,
      stderrErrno: "EPERM",
      packageFrames: [],
    });
  });

  it("never assembles a truncated or oversized line into evidence; resets at another error", () => {
    const diag = make();
    diag.push("x".repeat(12000));
    diag.push(head + frame(url) + "Error: spawn EPER");
    expect(diag.report("fixture").stderrErrno).toBeNull();
    diag.push("M\n" + frame(url) + "Error: proprietary private text\n" + frame(url));
    expect(diag.report("fixture").stderrErrno).toBeNull();
    expect(diag.report("fixture").packageFrames).toEqual([]);
  });

  it("does not fabricate statuses or associate output across child starts", () => {
    const a = make(),
      b = make();
    a.push(head);
    b.push(frame(file) + "Error: spawn PRIVATE\n" + frame(url));
    expect(b.report("not a phase" as SmokePhase, 777, "PRIVATE")).toEqual({
      phase: null,
      exitCode: null,
      signal: null,
      stderrErrno: null,
      packageFrames: [],
    });
    expect(a.report("restart", null, "SIGKILL").signal).toBe("SIGKILL");
    expect(b.report("launch").exitCode).toBeNull();
  });
});
