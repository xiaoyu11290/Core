import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AuthProvidersManageScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { lazy, Suspense, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import { agentSetupRecipe } from "../../onboarding/agentSetupRecipe";
import {
  quoteProviderBinary,
  resolveOnboardingProviderLoginCommand,
} from "../../onboarding/providerReadiness.logic";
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
  const prepare = useAtomCommand(serverEnvironment.prepareAcpRegistryAgent);
  const input = { instanceId: provider.instanceId };
  const refreshAuth = useAtomRefresh(serverEnvironment.providerAuthState({ environmentId, input }));
  const [pending, setPending] = useState(false);
  const [session, setSession] = useState<AgentTerminalSession | null>(null);
  if (!config || !recipe || !provider.enabled) return null;
  const check = async () => {
    const result = await refresh({
      environmentId,
      input: { ...input, reloadSecrets: true, refreshModels: true },
    });
    if (result._tag === "Success") {
      refreshAuth();
    }
  };
  const open = (command: string) => {
    setSession({
      command,
      environmentId,
      providerInstanceId: provider.instanceId,
      cwd: config.cwd,
      keybindings: config.keybindings,
      driver: provider.driver,
    });
  };
  const missing = !provider.installed;
  let loginCommand = recipe.login;
  if (loginCommand && instance.config && typeof instance.config === "object") {
    const binary =
      provider.driver === "acpRegistry" && "commandPath" in instance.config
        ? instance.config.commandPath
        : "binaryPath" in instance.config
          ? instance.config.binaryPath
          : undefined;
    if (typeof binary === "string" && binary.trim()) {
      const [name, ...args] = loginCommand.split(" ");
      loginCommand = [
        quoteProviderBinary(binary, name!, config.environment.platform.os),
        ...args,
      ].join(" ");
    }
  } else if ((provider.driver === "codex" || provider.driver === "claudeAgent") && !recipe.hint) {
    loginCommand = resolveOnboardingProviderLoginCommand(
      provider,
      config.settings,
      config.environment.platform.os,
    );
  }
  const needsLogin =
    provider.auth.status === "unauthenticated" ||
    (provider.auth.status === "unknown" && provider.status !== "ready");
  if (!missing && !needsLogin && !session) return null;
  const action = missing ? recipe.install : loginCommand;
  return (
    <>
      <SettingsRow
        title={tx(missing ? "Agent installation" : "Connection")}
        description={
          missing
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
            {missing && recipe.registryAgent ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!canManage || pending}
                onClick={async () => {
                  setPending(true);
                  await prepare({ environmentId, input: { agentId: recipe.registryAgent! } })
                    .then((result) => (result._tag === "Success" ? check() : undefined))
                    .finally(() => setPending(false));
                }}
              >
                {tx("Install")}
              </Button>
            ) : missing && recipe.installUrl ? (
              <Button
                size="sm"
                variant="outline"
                render={<a href={recipe.installUrl} target="_blank" rel="noreferrer" />}
              >
                {tx("Open installer")}
              </Button>
            ) : action ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!canUseTerminal || session !== null}
                onClick={() => open(action)}
              >
                {tx(missing ? "Install" : "Sign in via CLI")}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={async () => {
                setPending(true);
                await check().finally(() => setPending(false));
              }}
            >
              {tx(pending ? "Checking…" : "Check connection")}
            </Button>
          </div>
        }
      />
      {session ? (
        <Suspense>
          <AgentInstallTerminal
            session={session}
            onCommandFinished={() => void check()}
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
