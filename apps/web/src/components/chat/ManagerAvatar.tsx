import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { ImageIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import avatar1 from "~/assets/manager-avatars/1.jpg";
import avatar2 from "~/assets/manager-avatars/2.jpg";
import avatar3 from "~/assets/manager-avatars/3.jpg";
import avatar4 from "~/assets/manager-avatars/4.jpg";
import avatar5 from "~/assets/manager-avatars/5.jpg";
import avatar6 from "~/assets/manager-avatars/6.jpg";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useI18n } from "~/i18n/WebI18nContext";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

const presets = [avatar1, avatar2, avatar3, avatar4, avatar5, avatar6];
const ids = [1, 2, 3, 4, 5, 6] as const;
const AvatarChoice = Schema.NullOr(Schema.Literals(ids));

function useManagerAvatar(manager: ScopedThreadRef) {
  return useLocalStorage(`core:manager-avatar:v1:${scopedThreadKey(manager)}`, null, AvatarChoice);
}

export function ManagerAvatar({
  manager,
  fallback,
  size = "inline",
}: {
  manager: ScopedThreadRef;
  fallback?: ReactNode;
  size?: "inline" | "row";
}) {
  const [id] = useManagerAvatar(manager);
  return id ? (
    <img
      src={presets[id - 1]}
      alt=""
      className={
        size === "row"
          ? "size-4.5 rounded-full object-cover"
          : "size-[1em] shrink-0 rounded-full object-cover"
      }
    />
  ) : (
    fallback
  );
}

export function ManagerAvatarPicker({ manager, name }: { manager: ScopedThreadRef; name: string }) {
  const { t } = useI18n();
  const [choice, save] = useManagerAvatar(manager);
  const [open, setOpen] = useState(false);
  const label = t("managerAvatar.change", { name });
  function select(id: typeof choice) {
    save(id);
    setOpen(false);
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
            className="relative z-10 shrink-0"
            aria-label={label}
            title={label}
          />
        }
      >
        <ImageIcon />
      </PopoverTrigger>
      <PopoverPopup className="w-48" align="end" padding="compact" aria-label={label} touchBackdrop>
        <p className="mb-2 truncate text-xs font-medium">{label}</p>
        <div className="grid grid-cols-3 gap-1.5">
          {ids.map((id) => (
            <button
              key={id}
              type="button"
              aria-label={t("managerAvatar.preset", { number: id })}
              aria-pressed={choice === id}
              onClick={() => select(id)}
              className="size-12 rounded-lg border-2 border-transparent p-0.5 hover:border-muted-foreground/50 focus-visible:outline-ring aria-pressed:border-primary"
            >
              <img src={presets[id - 1]} alt="" className="size-full rounded-md object-cover" />
            </button>
          ))}
        </div>
        <Button
          className="mt-2"
          size="xs"
          variant="ghost-muted"
          disabled={choice === null}
          onClick={() => select(null)}
        >
          {t("managerAvatar.reset")}
        </Button>
      </PopoverPopup>
    </Popover>
  );
}
