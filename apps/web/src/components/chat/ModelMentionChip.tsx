import { useI18n } from "~/i18n/WebI18nContext";
import type { EnvironmentId, ProviderDriverKind } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { serverEnvironment } from "~/state/server";
import { contextChipAccentWithHueOf } from "~/themePalette";
import { ContextChipPopover } from "../contextChipParts";
import { ProviderInstanceIcon, providerLogoColor } from "./ProviderInstanceIcon";
import { useModelPresentation, modelMentionKey } from "./modelPresentation";

// Keeps its identity until the environment's models change, so status pushes don't reconcile the composer.
export const modelMentionKeysAtom = Atom.family((environmentId: string) =>
  Atom.make((get): ReadonlySet<string> => {
    const config = environmentId
      ? get(serverEnvironment.configValueAtom(environmentId as EnvironmentId))
      : null;
    const next = new Set(
      config?.providers.flatMap((provider) =>
        provider.models.map((option) => modelMentionKey(provider.instanceId, option.slug)),
      ),
    );
    const previous = Option.getOrNull(get.self<ReadonlySet<string>>());
    return previous && previous.size === next.size && [...next].every((key) => previous.has(key))
      ? previous
      : next;
  }).pipe(Atom.withLabel("model-mention-keys")),
);

function logoAccent(driverKind: ProviderDriverKind): string | undefined {
  const color = providerLogoColor(driverKind);
  return (color && contextChipAccentWithHueOf("model", color)) || undefined;
}

export function ModelMentionChip(props: {
  environmentId: EnvironmentId | null;
  instanceId: string;
  model: string;
  source: string;
}) {
  const { locale } = useI18n();
  const presentation = useModelPresentation(props.environmentId, props.instanceId, props.model);
  if (!presentation) return props.source;
  const accent = logoAccent(presentation.driverKind);
  return (
    <ContextChipPopover
      kind="neutral"
      accent={accent}
      icon={
        <ProviderInstanceIcon
          instanceId={props.instanceId}
          driverKind={presentation.driverKind}
          displayName={presentation.providerDisplayName}
          acpRegistryAgentId={presentation.acpRegistryAgentId}
          acpRegistryIconUrl={presentation.acpRegistryIconUrl}
          className="z-auto"
          iconClassName="size-[1em]"
        />
      }
      label={presentation.label}
      accessibleLabel={`${locale === "zh-CN" ? "模型" : "Model"} ${presentation.label}`}
      copyMarkdown={props.source}
    >
      <div className="space-y-1 p-2 text-sm">
        <p className="font-medium">{presentation.label}</p>
        <p className="text-muted-foreground">{presentation.providerLabel}</p>
        <p className="font-mono text-xs text-muted-foreground">{props.source}</p>
      </div>
    </ContextChipPopover>
  );
}
