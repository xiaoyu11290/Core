import { PuzzleIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import type { ServerProviderPlugin } from "@t3tools/contracts";

export const PluginCatalogContext = createContext<readonly ServerProviderPlugin[] | undefined>(
  undefined,
);
const icons = import.meta.glob<string>("../../assets/core-plugin-icons/*", {
  eager: true,
  query: "?url",
  import: "default",
});
export function PluginIcon({
  id,
  label,
  iconUrl,
}: {
  id: string;
  label: string;
  iconUrl?: string | undefined;
}) {
  const [failed, setFailed] = useState<string>();
  const slug = id.split("@")[0];
  const prefix = "../../assets/core-plugin-icons/";
  const known =
    icons[prefix + id + ".png"] ??
    icons[prefix + id + ".svg"] ??
    (id.endsWith("@openai-curated-remote")
      ? (icons[prefix + slug + ".png"] ?? icons[prefix + slug + ".svg"])
      : undefined);
  const preferred = iconUrl?.startsWith("data:image/") ? iconUrl : (known ?? iconUrl);
  const src = failed === preferred ? (known !== failed ? known : iconUrl) : preferred;
  return src && failed !== src ? (
    <img
      aria-hidden="true"
      alt=""
      src={src}
      referrerPolicy="no-referrer"
      className="inline-block size-[1.05em] shrink-0 object-contain"
      onError={() => setFailed(src)}
    />
  ) : (
    <PuzzleIcon
      aria-hidden="true"
      className="inline-block size-[1.05em] shrink-0 text-muted-foreground"
    />
  );
}
export function PluginChip({ id, label }: { id: string; label: string }) {
  const catalog = useContext(PluginCatalogContext);
  const plugin = catalog?.find((p) => p.id === id);
  return (
    <span
      data-core-plugin={label}
      className="inline-flex max-w-full items-center gap-1 rounded-sm align-baseline font-medium text-[#2c904a] dark:text-[#74cf8c]"
    >
      <PluginIcon id={id} label={label} iconUrl={plugin?.iconUrl} />
      <span className="truncate">{label}</span>
    </span>
  );
}
