import { SettingsDisclosure } from "./SettingsDisclosure";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AuthProvidersManageScope,
  AuthTerminalOperateScope,
  isMiMoCodeCli,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { lazy, Suspense, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import { agentSetupLoginCommand, agentSetupRecipe } from "../../onboarding/agentSetupRecipe";
import { resolveOnboardingProviderLoginCommand } from "../../onboarding/providerReadiness.logic";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import type { AgentTerminalSession } from "./AgentInstallTerminal";
import { SettingsRow } from "./settingsLayout";

const AgentInstallTerminal = lazy(async () => ({
  default: (await import("./AgentInstallTerminal")).AgentInstallTerminal,
}));

export function AgentConnectionActions({
  environmentId,
  provider,
}: {
  readonly environmentId: EnvironmentId;
  readonly provider: ServerProvider;
}) {
  const { locale } = useI18n();
  const tx = (source: string) => translateWebSource(locale, source);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const instance = config?.settings.providerInstances[provider.instanceId] ?? {
    driver: provider.driver,
  };
  const recipe = config && agentSetupRecipe(instance, config.environment.platform.os);
  const canUseTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders);
  const prepare = useAtomCommand(serverEnvironment.prepareAcpRegistryAgent, {
    reportFailure: true,
  });
  const input = { instanceId: provider.instanceId };
  const refreshAuth = useAtomRefresh(serverEnvironment.providerAuthState({ environmentId, input }));
  const [operation, setOperation] = useState<"install" | "check" | null>(null);
  const pending = operation !== null;
  const [openedInstaller, setOpenedInstaller] = useState(false);
  const [session, setSession] = useState<AgentTerminalSession | null>(null);
  if (!config || !recipe || !provider.enabled) return null;
  const check = async () => {
    const result = await refresh({
      environmentId,
      input: canManage ? { ...input, reloadSecrets: true, refreshModels: true } : input,
    });
    if (result._tag === "Success") {
      refreshAuth();
      return result.value.providers.some(
        (item) => item.instanceId === provider.instanceId && item.installed,
      );
    }
    return false;
  };
  const open = (command: string) => {
    setSession({
      command,
      ...(provider.installed ? {} : { installPlatform: config.environment.platform.os }),
      environmentId,
      providerInstanceId: provider.instanceId,
      cwd: config.cwd,
      keybindings: config.keybindings,
      driver: provider.driver,
    });
  };
  const missing = !provider.installed;
  let loginCommand = agentSetupLoginCommand(recipe.login, instance, config.environment.platform.os);
  if (
    !loginCommand &&
    (provider.driver === "codex" || provider.driver === "claudeAgent") &&
    !recipe.hint
  ) {
    loginCommand = resolveOnboardingProviderLoginCommand(
      provider,
      config.settings,
      config.environment.platform.os,
    );
  }
  const needsLogin =
    provider.auth.status === "unauthenticated" ||
    (provider.auth.status === "unknown" &&
      (provider.status !== "ready" || isMiMoCodeCli(instance)));
  if (!missing && !needsLogin && !session) return null;
  const action = missing ? recipe.install : loginCommand;
  const hasPrimaryAction = Boolean(
    (missing && (recipe.registryAgent || recipe.installUrl)) || action,
  );
  const verifyInstaller = Boolean(missing && recipe.installUrl && openedInstaller);
  const openInstaller = recipe.installUrl ? (
    <Button
      size="sm"
      variant={verifyInstaller ? "ghost-muted" : "default"}
      render={<a href={recipe.installUrl} target="_blank" rel="noreferrer" />}
      onClick={() => setOpenedInstaller(true)}
    >
      {tx("Open installer")}
    </Button>
  ) : null;
  const checkButton = (
    <Button
      size="sm"
      variant={
        verifyInstaller || session ? "default" : hasPrimaryAction ? "ghost-muted" : "outline"
      }
      disabled={pending}
      onClick={async () => {
        setOperation("check");
        await check().finally(() => setOperation(null));
      }}
    >
      {tx(operation === "check" ? "Checking…" : "Check connection")}
    </Button>
  );
  return (
    <>
      <SettingsRow
        title={tx(missing ? "Agent installation" : "Connection")}
        description={
          verifyInstaller
            ? locale === "zh-CN"
              ? "在所选环境安装完成后，检查连接。"
              : "Finish the installation on the selected computer, then check the connection."
            : missing
              ? [
                  tx("Core needs this agent’s CLI or ACP bridge on the selected computer."),
                  recipe.install?.startsWith("npm")
                    ? tx("This installer requires Node.js and npm.")
                    : null,
                  recipe.hint ? tx(recipe.hint) : null,
                ]
                  .filter(Boolean)
                  .join(" ")
              : tx(
                  recipe.hint ??
                    "After signing in, check the connection to load your account and models.",
                )
        }
        control={
          <div className="flex flex-wrap gap-2">
            {session ? (
              checkButton
            ) : missing && recipe.registryAgent ? (
              <Button
                size="sm"
                variant="default"
                disabled={!canManage || pending}
                onClick={async () => {
                  setOperation("install");
                  await prepare({ environmentId, input: { agentId: recipe.registryAgent! } })
                    .then((result) => (result._tag === "Success" ? check() : undefined))
                    .finally(() => setOperation(null));
                }}
              >
                {tx("Install")}
              </Button>
            ) : missing && openInstaller ? (
              verifyInstaller ? (
                checkButton
              ) : (
                openInstaller
              )
            ) : action ? (
              <Button
                size="sm"
                variant="default"
                disabled={!canUseTerminal || session !== null || pending}
                onClick={() => open(action)}
              >
                {tx(missing ? "Install" : "Sign in via CLI")}
              </Button>
            ) : null}
            {session ? null : hasPrimaryAction ? (
              <SettingsDisclosure
                className="self-center text-xs text-muted-foreground"
                label={locale === "zh-CN" ? "其他选项" : "Other options"}
              >
                <div className="flex flex-wrap justify-end gap-1 py-1">
                  {missing && recipe.install?.startsWith("npm") ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      render={
                        <a href="https://nodejs.org/en/download" target="_blank" rel="noreferrer" />
                      }
                    >
                      {tx("Get Node.js")}
                    </Button>
                  ) : null}
                  {verifyInstaller ? openInstaller : checkButton}
                </div>
              </SettingsDisclosure>
            ) : (
              checkButton
            )}
          </div>
        }
      />
      {operation === "install" && (
        <div role="status" className="grid gap-2 px-3 py-2 text-sm">
          {locale === "zh-CN" ? "正在安装 ACP 组件…" : "Installing ACP components…"}
          <progress aria-label={tx("Install")} className="w-full" />
        </div>
      )}
      {session ? (
        <Suspense>
          <AgentInstallTerminal
            session={session}
            onCommandFinished={check}
            onClose={() => {
              setSession(null);
              void check();
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
