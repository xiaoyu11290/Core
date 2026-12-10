// @effect-diagnostics nodeBuiltinImport:off - Owns the isolated CLI process and its browser shim.
// @effect-diagnostics globalTimers:off globalFetch:off - The timer and callback share the child process abort signal.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { ProviderAccountsLoginInstruction } from "@t3tools/contracts";

function accountAuthorizationUrl(output: string): string | undefined {
  for (const candidate of output.match(/https:\/\/[^\s<>"']+/gu) ?? []) {
    try {
      const url = new URL(candidate);
      if (url.protocol !== "https:" || url.username || url.password || url.hash) continue;
      if ([...url.searchParams.keys()].some((key) => /token|secret|api.?key|^code$/iu.test(key))) {
        continue;
      }
      if (
        url.searchParams.has("client_id") ||
        /\/(?:activate|authorize|connect|device|oauth|login|verify)(?:\/|$)/u.test(url.pathname)
      )
        return url.href;
    } catch {
      // A CLI can emit partial URLs while a chunk is still being received.
    }
  }
  return undefined;
}

function stopProcess(
  child: ReturnType<typeof NodeChildProcess.spawn>,
  platform: NodeJS.Platform,
): void {
  if (!child.pid) return;
  try {
    if (platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // The child may have exited between cancellation and delivery of the signal.
  }
}

export async function runAccountSignInProcess(input: {
  readonly instruction: ProviderAccountsLoginInstruction;
  readonly slot: string;
  readonly platform: NodeJS.Platform;
  readonly host: NodeJS.ProcessEnv;
  readonly executable?: string;
  readonly signal: AbortSignal;
  readonly onAuthorization: (authorization: { url: string; userCode?: string }) => void;
  readonly onInput: (submit: (code: string) => Promise<boolean>) => void;
}): Promise<string | undefined> {
  const work = await NodeFSP.mkdtemp(NodePath.join(input.slot, ".signin-"));
  const browser = NodePath.join(work, "browser");
  try {
    await NodeFSP.writeFile(
      browser,
      '#!/bin/sh\numask 077\nprintf \'%s\\n\' "$@" > "$CORE_SIGNIN_BROWSER_OUTPUT"\n',
      { mode: 0o700 },
    );
    input.signal.throwIfAborted();
    const { command, args, environmentOverrides } = input.instruction;
    const options = {
      cwd: work,
      detached: input.platform !== "win32",
      env: {
        PATH: input.host.PATH,
        LANG: "en_US.UTF-8",
        HOME: command === "claude" ? input.host.HOME : work,
        USERPROFILE: work,
        XDG_CONFIG_HOME: work,
        XDG_DATA_HOME: work,
        XDG_CACHE_HOME: work,
        XDG_STATE_HOME: work,
        BROWSER: browser,
        TMPDIR: work,
        TEMP: work,
        CORE_SIGNIN_BROWSER_OUTPUT: NodePath.join(work, "url"),
        ...environmentOverrides,
      },
    };
    const child = NodeChildProcess.spawn(input.executable ?? command, [...args], {
      ...options,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.on("error", () => {});
    let authorizationUrl: string | undefined;
    let userCode: string | undefined;
    let output = "";
    const capture = (chunk: string) => {
      output = (output + chunk).slice(-32768);
      const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/u.exec(output)?.[0];
      const url =
        accountAuthorizationUrl(
          output.slice(0, Math.max(output.lastIndexOf("\n"), output.lastIndexOf(" ")) + 1),
        ) ?? authorizationUrl;
      if (url && (url !== authorizationUrl || (code && code !== userCode))) {
        authorizationUrl = url;
        userCode = code;
        input.onAuthorization({ url, ...(code ? { userCode: code } : {}) });
      }
    };
    child.stdout.setEncoding("utf8").on("data", capture);
    child.stderr.setEncoding("utf8").on("data", capture);
    const watcher = setInterval(() => {
      void NodeFSP.readFile(NodePath.join(work, "url"), "utf8").then(
        (url) => capture("\n" + url),
        () => {},
      );
    }, 200);
    const stop = () => stopProcess(child, input.platform);
    input.signal.addEventListener("abort", stop, { once: true });
    input.onInput(async (code) => {
      if (/[\x00-\x1f\x7f]/u.test(code) || code.length > 8192) return false;
      if (command === "claude") {
        return child.stdin.writable && child.stdin.write(code + "\n");
      }
      if (!authorizationUrl) return false;
      try {
        const redirect = new URL(authorizationUrl).searchParams.get("redirect_uri");
        if (!redirect) return false;
        const expected = new URL(redirect);
        const callback = new URL(code);
        if (
          expected.protocol !== "http:" ||
          Number(expected.port) < 1024 ||
          !["localhost", "127.0.0.1", "[::1]"].includes(expected.hostname) ||
          callback.origin !== expected.origin ||
          callback.pathname !== expected.pathname ||
          callback.username ||
          callback.password ||
          callback.hash ||
          callback.searchParams.getAll("code").length !== 1 ||
          !callback.searchParams.get("code") ||
          callback.searchParams.getAll("state").length !== 1 ||
          !callback.searchParams.get("state") ||
          callback.searchParams.get("state") !== new URL(authorizationUrl).searchParams.get("state")
        )
          return false;
        const response = await fetch(callback, {
          redirect: "manual",
          signal: AbortSignal.any([input.signal, AbortSignal.timeout(5000)]),
        });
        await response.body?.cancel();
        return response.status < 400;
      } catch {
        return false;
      }
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code) => {
          if (code === 0) resolve();
          else reject(new Error("Provider sign-in exited before completion."));
        });
      });
      input.signal.throwIfAborted();
      if (command === "gh") {
        const token = await new Promise<string>((resolve, reject) => {
          NodeChildProcess.execFile(
            "gh",
            ["auth", "token", "--hostname", "github.com"],
            {
              env: options.env,
              cwd: work,
              signal: input.signal,
              maxBuffer: 8192,
            },
            (error, stdout) => (error ? reject(error) : resolve(stdout.trim())),
          );
        });
        if (!token) throw new Error("GitHub login did not return credentials.");
        await NodeFSP.rm(NodePath.join(environmentOverrides.GH_CONFIG_DIR!, "hosts.yml"), {
          force: true,
        });
        return token;
      }
      return undefined;
    } finally {
      clearInterval(watcher);
      input.signal.removeEventListener("abort", stop);
      stop();
    }
  } finally {
    await NodeFSP.rm(work, { recursive: true, force: true });
  }
}
