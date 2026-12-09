import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";

import type { ModelEsque } from "./providerIconUtils";

/** Keeps a hidden model visible while its provider is locked or turned off. */
export function retainedModelWhileProviderLocked(
  entry: {
    readonly driverKind: ProviderDriverKind;
    readonly enabled: boolean;
    readonly isAvailable: boolean;
    readonly models: ReadonlyArray<Pick<ModelEsque, "slug" | "name" | "shortName" | "subProvider">>;
  } | null,
  model: string,
): ModelEsque | undefined {
  if (!entry || (entry.enabled && entry.isAvailable) || !model) return undefined;
  if (entry.driverKind === "opencode" || entry.driverKind === "antigravity") return undefined;
  return entry.models.find((candidate) => candidate.slug === model) ?? { slug: model, name: model };
}

// A display hint, never a routing key. Hash the opaque local ID, not a login,
// token, or address. No account data or generated label is persisted.
function accountFingerprint(id: ProviderInstanceId): string {
  let hash = 2_166_136_261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16_777_619);
  return (hash >>> 0).toString(36).toUpperCase().padStart(7, "0");
}

export function duplicateAccountMarkers(
  entries: readonly { readonly instanceId: ProviderInstanceId; readonly displayName: string }[],
): ReadonlyMap<ProviderInstanceId, string> {
  const groups = new Map<string, Set<ProviderInstanceId>>();
  for (const { instanceId, displayName } of entries) {
    const name = displayName.trim().normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();
    const group = groups.get(name);
    if (group) group.add(instanceId);
    else groups.set(name, new Set([instanceId]));
  }
  const markers = new Map<ProviderInstanceId, string>();
  for (const group of groups.values()) {
    if (group.size < 2) continue;
    const accounts = [...group].sort().map((id) => ({ id, hash: accountFingerprint(id) }));
    for (const { id, hash } of accounts) {
      let n = 4;
      while (
        n < hash.length &&
        accounts.some((peer) => peer.id !== id && peer.hash.endsWith(hash.slice(-n)))
      )
        n++;
      const ties = n === hash.length ? accounts.filter((peer) => peer.hash === hash) : [];
      const suffix = ties.length > 1 ? `-${1 + ties.findIndex((peer) => peer.id === id)}` : "";
      markers.set(id, `#${hash.slice(-n)}${suffix}`);
    }
  }
  return markers;
}
