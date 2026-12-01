import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthTerminalOperateScope,
  ThreadId,
  type EnvironmentId,
  type ExecutionEnvironmentPlatformOs,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { translateWebSource } from "../../i18n/messages";
import { useI18n } from "../../i18n/WebI18nContext";
import { randomUUID } from "../../lib/utils";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { TerminalViewport } from "../ThreadTerminalDrawer";
import { Button } from "../ui/button";
const AGENT_ONBOARDING_THREAD_ID = ThreadId.make("onboarding-agent-setup");

export interface AgentTerminalSession {
  readonly environmentId: EnvironmentId;
  readonly driver: string;
  readonly providerInstanceId: ServerProvider["instanceId"];
  readonly cwd: string;
  readonly command: string;
  readonly installPlatform?: ExecutionEnvironmentPlatformOs;
  readonly keybindings: ServerConfig["keybindings"];
}

export function AgentInstallTerminal({
  session,
  onCommandFinished,
  onClose,
}: {
  readonly session: AgentTerminalSession;
  readonly onCommandFinished: () => boolean | void | Promise<boolean | void>;
  readonly onClose: () => void;
}) {
  const { locale } = useI18n();
  const tx = (source: string) => translateWebSource(locale, source);
  const { command, cwd, driver, environmentId, keybindings, providerInstanceId } = session;
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const openTerminal = useAtomCommand(terminalEnvironment.open, {
    reportFailure: false,
  });
  const writeTerminal = useAtomCommand(terminalEnvironment.write, {
    reportFailure: false,
  });
  const closeTerminal = useAtomCommand(terminalEnvironment.close, {
    reportFailure: false,
  });
  const openSession = useEffectEvent(openTerminal);
  const writeSession = useEffectEvent(writeTerminal);
  const closeSession = useEffectEvent(closeTerminal);
  const setupQueueRef = useRef(Promise.resolve());
  const setupGenerationRef = useRef(0);
  const activeSetupGenerationRef = useRef<number | null>(null);
  const [terminalId] = useState(() => `onboarding-${driver}-${randomUUID()}`);
  const threadRef = scopeThreadRef(environmentId, AGENT_ONBOARDING_THREAD_ID);
  const [setupAttempt, setSetupAttempt] = useState(0);
  const [setupState, setSetupState] = useState<
    "preparing" | "ready" | "openFailed" | "writeFailed"
  >("preparing");
  const terminalReady = setupState === "ready" || setupState === "writeFailed";
  const terminal = useKnownTerminalSessions({
    environmentId,
    threadId: AGENT_ONBOARDING_THREAD_ID,
  })?.find((item) => item.target.terminalId === terminalId)?.state;
  const commandRunning = terminal?.hasRunningSubprocess ?? false;
  const install = session.installPlatform !== undefined;
  const [verification, setVerification] = useState<"checking" | "found" | "missing" | null>(null);
  const completedRef = useRef(false);
  const commandStartedRef = useRef(false);
  const handleCommandFinished = useEffectEvent(onCommandFinished);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the shell stays open after an install or sign-in, so its command exiting is the only signal to check the agent again
  useEffect(() => {
    if (install) return;
    if (commandRunning) {
      commandStartedRef.current = true;
    } else if (commandStartedRef.current) {
      commandStartedRef.current = false;
      handleCommandFinished();
    }
  }, [commandRunning, install]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- verify the installed CLI after the dedicated installer shell exits
  useEffect(() => {
    if (
      !install ||
      terminal?.status !== "exited" ||
      terminal.summary?.exitCode !== 0 ||
      completedRef.current
    )
      return;
    completedRef.current = true;
    setVerification("checking");
    void Promise.resolve(handleCommandFinished()).then(
      (found) => setVerification(found === true ? "found" : "missing"),
      () => setVerification("missing"),
    );
  }, [install, terminal?.status, terminal?.summary?.exitCode]);

  // StrictMode can finish a cancelled open after replacement setup; it must not close or pre-type into that
  // session.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the setup PTY, types the command into it, and closes it on cleanup
  useEffect(() => {
    const generation = setupGenerationRef.current + 1;
    setupGenerationRef.current = generation;
    activeSetupGenerationRef.current = generation;
    // oxlint-disable-next-line react/set-state-in-effect -- A retry or a new command reopens the terminal, which shows as preparing until the open settles.
    setSetupState("preparing");

    setupQueueRef.current = setupQueueRef.current.then(async () => {
      if (activeSetupGenerationRef.current !== generation) return;
      if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
        setSetupState("openFailed");
        return;
      }
      const opened = await openSession({
        environmentId,
        input: {
          threadId: AGENT_ONBOARDING_THREAD_ID,
          terminalId,
          cwd,
          providerInstanceId,
        },
      });
      if (opened._tag !== "Success") {
        if (activeSetupGenerationRef.current === generation) setSetupState("openFailed");
        return;
      }

      if (activeSetupGenerationRef.current !== generation) return;
      if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
        setSetupState("writeFailed");
        return;
      }

      const wrote = await writeSession({
        environmentId,
        input: {
          threadId: AGENT_ONBOARDING_THREAD_ID,
          terminalId,
          data: !install
            ? command
            : session.installPlatform === "windows"
              ? `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; try { ${command}; if (!$?) { exit 1 }; exit 0 } catch { exit 1 }\r`
              : `exec bash -o pipefail -c '${command.replaceAll("'", "'\\''")}'\r`,
        },
      });
      if (activeSetupGenerationRef.current !== generation) return;
      setSetupState(wrote._tag === "Success" ? "ready" : "writeFailed");
    });

    // Revocation leaves the PTY running; close only while terminal access remains.
    return () => {
      if (activeSetupGenerationRef.current === generation) {
        activeSetupGenerationRef.current = null;
      }
      setupQueueRef.current = setupQueueRef.current.then(async () => {
        if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) return;
        await closeSession({
          environmentId,
          input: {
            threadId: AGENT_ONBOARDING_THREAD_ID,
            terminalId,
            deleteHistory: true,
          },
        });
      });
    };
  }, [
    command,
    cwd,
    install,
    session.installPlatform,
    environmentId,
    providerInstanceId,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry bumps setupAttempt to open the terminal again.
    setupAttempt,
    terminalId,
  ]);

  if (install) {
    const zh = locale === "zh-CN";
    const failed =
      !canOperateTerminal ||
      setupState === "openFailed" ||
      setupState === "writeFailed" ||
      terminal?.status === "error" ||
      (terminal?.status === "exited" && terminal.summary?.exitCode !== 0);
    const label = failed
      ? zh
        ? "安装程序失败。请检查网络和安装依赖后重试。"
        : "Installer failed. Check network access and prerequisites, then retry."
      : verification === "missing"
        ? zh
          ? "安装程序已退出，但此环境仍未检测到 CLI。请检查程序路径。"
          : "Installer finished, but the CLI was not detected. Check its executable path."
        : verification === "found"
          ? zh
            ? "已检测到安装的 CLI"
            : "Installed CLI detected"
          : verification === "checking"
            ? zh
              ? "正在检测 CLI…"
              : "Checking the CLI…"
            : zh
              ? "正在下载并安装…"
              : "Downloading and installing…";
    const done = failed || verification === "found" || verification === "missing";
    return (
      <div className="grid gap-2 px-3 py-2" role="status">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm">{label}</span>
          <Button size="xs" variant="ghost" onClick={onClose}>
            {tx(done ? "Close" : "Cancel")}
          </Button>
        </div>
        {!done && <progress aria-label={label} className="w-full" />}
      </div>
    );
  }
  return (
    <div
      data-thread-terminal-drawer
      className="mt-4 overflow-hidden rounded-lg border border-border/70 bg-background text-foreground"
    >
      <div className="flex items-center justify-between border-b border-border/60 bg-background/60 px-3 py-1.5">
        <span className="text-2xs font-medium text-muted-foreground">
          {!canOperateTerminal ? (
            tx("This connection cannot control terminals.")
          ) : setupState === "writeFailed" ? (
            <>
              {locale === "zh-CN" ? "请在此终端运行 " : "Run "}
              <code className="rounded bg-muted px-1 font-mono">{command}</code>
              {locale === "zh-CN" ? "。" : " in this terminal."}
            </>
          ) : setupState === "ready" ? (
            tx("Review the command, then press Enter to run it.")
          ) : setupState === "openFailed" ? (
            tx("Could not open the setup terminal.")
          ) : (
            tx("Preparing command...")
          )}
        </span>
        <div className="flex items-center gap-1">
          {setupState === "openFailed" ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={!canOperateTerminal}
              onClick={() => {
                if (readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
                  setSetupAttempt((value) => value + 1);
                }
              }}
            >
              {tx("Retry")}
            </Button>
          ) : null}
          <Button size="xs" variant="ghost-muted" onClick={onClose}>
            {tx("Close")}
          </Button>
        </div>
      </div>
      <div className="h-64">
        {terminalReady ? (
          <TerminalViewport
            threadRef={threadRef}
            threadId={AGENT_ONBOARDING_THREAD_ID}
            terminalId={terminalId}
            terminalLabel={driver}
            cwd={cwd}
            providerInstanceId={providerInstanceId}
            advancedTypography={advancedTypography}
            onSessionExited={onClose}
            autoFocus
            visible
            keybindings={keybindings}
          />
        ) : null}
      </div>
    </div>
  );
}
