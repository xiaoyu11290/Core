import {
  avatarColumns,
  avatarRows,
  type ModelVendorAvatar,
} from "@t3tools/client-runtime/model-vendor-avatars";
import portraitsUrl from "../../../../../packages/client-runtime/assets/model-vendor-avatars.webp";

export function VendorAvatar({
  avatar,
  size,
  decorative = false,
}: {
  avatar: ModelVendorAvatar;
  size: number;
  decorative?: boolean;
}) {
  return (
    <span
      role="img"
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : avatar.name}
      data-vendor-avatar={avatar.name}
      className="inline-block shrink-0 rounded-lg bg-white ring-1 ring-foreground/10"
      style={{
        width: size,
        height: size,
        backgroundImage: `url(${portraitsUrl})`,
        backgroundSize: `${size * avatarColumns}px ${size * avatarRows}px`,
        backgroundPosition: `${-(avatar.cell % avatarColumns) * size}px ${-Math.floor(avatar.cell / avatarColumns) * size}px`,
      }}
    />
  );
}
