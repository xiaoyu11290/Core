import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import { queryWindowsTcpListeners } from "./windowsTcpListeners.ts";

const output = (stdout: string, code: number | null = 0): ProcessRunner.ProcessRunOutput => ({
  stdout,
  stderr: "",
  code: code === null ? null : ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

const timedOutOutput = (): ProcessRunner.ProcessRunOutput => ({
  ...output(""),
  code: null,
  timedOut: true,
});

it.effect("parses loopback and wildcard IPv4/IPv6 listeners from both netstat queries", () => {
  const calls: ProcessRunner.ProcessRunInput[] = [];
  const processRunner: ProcessRunner.ProcessRunner["Service"] = {
    run: (input) => {
      calls.push(input);
      return Effect.succeed(
        output(
          input.args.at(-1) === "tcp"
            ? [
                "  TCP    127.0.0.1:3000    0.0.0.0:0    LISTENING    1234",
                "  TCP    10.0.0.4:3001      0.0.0.0:0    LISTENING    1235",
              ].join("\r\n")
            : [
                "  TCP    [::]:3000         [::]:0       LISTENING    1234",
                "  TCP    [::1]:3001        [::]:0       LISTENING    1236",
              ].join("\r\n"),
        ),
      );
    },
  };

  return queryWindowsTcpListeners(processRunner, "netstat.exe").pipe(
    Effect.map((listeners) => {
      expect(listeners).toEqual([
        { port: 3000, pid: 1234 },
        { port: 3000, pid: 1234 },
        { port: 3001, pid: 1236 },
      ]);
      expect(
        calls
          .map(({ args, command }) => ({ command, args }))
          .sort((left, right) => left.args.at(-1)!.localeCompare(right.args.at(-1)!)),
      ).toEqual([
        { command: "netstat.exe", args: ["-ano", "-p", "tcp"] },
        { command: "netstat.exe", args: ["-ano", "-p", "tcpv6"] },
      ]);
      expect(calls.every((call) => call.maxOutputBytes === 16 * 1024 * 1024)).toBe(true);
    }),
  );
});

it.effect("returns null when either netstat query exits nonzero", () => {
  const processRunner: ProcessRunner.ProcessRunner["Service"] = {
    run: (input) => Effect.succeed(output("", input.args.at(-1) === "tcpv6" ? 1 : 0)),
  };

  return queryWindowsTcpListeners(processRunner, "netstat.exe").pipe(
    Effect.map((listeners) => {
      expect(listeners).toBeNull();
    }),
  );
});

it.effect("returns null when a netstat query times out", () => {
  const processRunner: ProcessRunner.ProcessRunner["Service"] = {
    run: (input) => Effect.succeed(input.args.at(-1) === "tcpv6" ? timedOutOutput() : output("")),
  };

  return queryWindowsTcpListeners(processRunner, "netstat.exe").pipe(
    Effect.map((listeners) => {
      expect(listeners).toBeNull();
    }),
  );
});
