import { useI18n } from "../i18n/WebI18nContext";
import { CoreSettings } from "../components/settings/CoreSettings";
import { translateWebSource } from "../i18n/messages";
import { Link, createFileRoute } from "@tanstack/react-router";
import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";

import { ProviderSettingsPanel } from "../components/settings/ProviderSettingsPanel";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";

function SettingsProvidersRoute() {
  const { t, locale } = useI18n();
  const target = Route.useSearch();
  const { environment, scope } = useSettingsScope();
  if (!environment) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        {scope.kind === "environment"
          ? t("settings.followup.reconnectEnvironment", { environment: scope.label })
          : t("settings.followup.connectEnvironment")}
      </p>
    );
  }
  return (
    <>
      <nav
        className="flex items-center gap-4 px-6 pt-3"
        aria-label={translateWebSource(locale, "Agents")}
      >
        {(["providers", "coordination"] as const).map((section) => (
          <Link
            key={section}
            to="/settings/providers"
            search={({ section: _oldSection, ...previous }) => ({
              ...previous,
              ...(section === "coordination" ? { section } : {}),
            })}
            aria-current={(target.section ?? "providers") === section ? "page" : undefined}
            className="rounded px-2 py-1 text-sm text-muted-foreground hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground"
          >
            {translateWebSource(
              locale,
              section === "providers" ? "Agent connections" : "Project coordination",
            )}
          </Link>
        ))}
      </nav>
      {target.section === "coordination" ? (
        <CoreSettings />
      ) : (
        <ProviderSettingsPanel
          environmentId={environment.environmentId}
          {...(target.instanceId ? { instanceId: target.instanceId } : {})}
          projectIds={
            scope.kind === "project" || scope.kind === "checkout"
              ? scope.members
                  .filter((member) => member.environmentId === environment.environmentId)
                  .map((member) => member.id)
              : []
          }
          scoped
        />
      )}
    </>
  );
}

export const Route = createFileRoute("/_chat/settings/providers")({
  validateSearch: (raw: Record<string, unknown>) => ({
    ...(raw.section === "coordination" ? { section: "coordination" as const } : {}),
    ...(typeof raw.environmentId === "string" && raw.environmentId.trim()
      ? { environmentId: EnvironmentId.make(raw.environmentId) }
      : {}),
    ...(typeof raw.instanceId === "string" && raw.instanceId.trim()
      ? { instanceId: ProviderInstanceId.make(raw.instanceId) }
      : {}),
  }),
  component: SettingsProvidersRoute,
});
