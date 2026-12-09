import { useEnvironmentScope } from "../../state/session";
import { AgentConnectionActions } from "./AgentConnectionActions";
import {
  providerAuthFailureValue,
  translateProviderAuthMessage,
} from "../../i18n/providerAuthMessages";
import { translateWebSource } from "../../i18n/messages";
import { useI18n } from "../../i18n/WebI18nContext";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";

import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { WizardFooter, WizardPanel } from "../ui/wizard";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsRow } from "./settingsLayout";

export function ProviderWizardAuthenticationStep({
  environmentId,
  environmentLabel,
  instanceId,
  onFinish,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly onFinish: () => void;
}) {
  const { locale: sourceLocale } = useI18n();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const provider = providers.find((candidate) => candidate.instanceId === instanceId);
  const query = useEnvironmentQuery(
    provider?.installed !== false
      ? serverEnvironment.providerAuthState({ environmentId, input: { instanceId } })
      : null,
  );
  const auth = query.data;
  const active =
    auth?.phase === "starting" || auth?.phase === "waiting" || auth?.phase === "verifying";
  const signedIn =
    provider?.auth.status === "authenticated" ||
    (provider?.auth.status === "unknown" && auth?.phase === "succeeded");
  const connected =
    signedIn || (provider?.status === "ready" && provider.auth.status !== "unauthenticated");
  const isDiscovering =
    !connected &&
    !query.error &&
    auth?.methods === undefined &&
    (query.isPending || !query.isSuccess);
  const canAuthenticate = (auth?.methods?.length ?? 0) > 0;

  const hasAccountAction = Boolean(
    provider?.installed &&
    (canAuthenticate ||
      signedIn ||
      (provider.driver !== "acpRegistry" && provider.setup?.canAuthenticate)),
  );

  return (
    <>
      <WizardPanel className="min-h-72">
        <SettingsGroup variant="plain">
          {provider && !hasAccountAction && (
            <AgentConnectionActions environmentId={environmentId} provider={provider} />
          )}
          {provider && !provider.installed ? null : provider && hasAccountAction ? (
            <ProviderAuthenticationSection
              environmentId={environmentId}
              environmentLabel={environmentLabel}
              instanceId={instanceId}
              provider={{
                ...provider,
                setup: {
                  ...provider.setup,
                  canInstall: provider.setup?.canInstall ?? false,
                  canAuthenticate: canAuthenticate || provider.setup?.canAuthenticate === true,
                },
              }}
              readOnly={!canManage}
            />
          ) : (
            <SettingsRow
              title={translateWebSource(sourceLocale, "Account")}
              description={
                <span>
                  {connected
                    ? translateWebSource(sourceLocale, "Ready")
                    : isDiscovering
                      ? translateWebSource(sourceLocale, "Discovering sign-in methods…")
                      : ((query.error === null
                          ? null
                          : translateProviderAuthMessage(
                              sourceLocale,
                              providerAuthFailureValue(query.failure, query.error),
                            )) ??
                        translateProviderAuthMessage(sourceLocale, auth) ??
                        translateWebSource(
                          sourceLocale,
                          "No in-app sign-in advertised. Follow the provider's docs to finish setup.",
                        ))}
                </span>
              }
              control={
                isDiscovering ? (
                  <Button disabled size="sm" variant="outline">
                    {translateWebSource(sourceLocale, "Sign in")}
                  </Button>
                ) : provider?.setup?.documentationUrl ? (
                  <Button
                    size="sm"
                    variant="outline"
                    render={
                      <a href={provider.setup.documentationUrl} target="_blank" rel="noreferrer" />
                    }
                  >
                    {translateWebSource(sourceLocale, "Open docs")}
                  </Button>
                ) : undefined
              }
            />
          )}
        </SettingsGroup>
        {connected && provider?.driver === "acpRegistry" && (
          <p className="text-sm text-muted-foreground">
            {translateWebSource(
              sourceLocale,
              "To import available conversations, review projects during initial setup or open Advanced provider settings → Native sessions.",
            )}
          </p>
        )}
      </WizardPanel>
      <WizardFooter>
        <Button
          size="sm"
          variant={connected ? "default" : "outline"}
          disabled={active}
          onClick={onFinish}
        >
          {connected
            ? translateWebSource(sourceLocale, "Done")
            : translateWebSource(sourceLocale, "Skip for now")}
        </Button>
      </WizardFooter>
    </>
  );
}
