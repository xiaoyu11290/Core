import { modelNoteExamples } from "@t3tools/client-runtime/coreModelNoteExamples";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { createContext, use, useState, type ReactNode } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Textarea } from "../ui/textarea";

function useDrafts() {
  return useState<Record<string, string>>({});
}

const Drafts = createContext<ReturnType<typeof useDrafts> | null>(null);

// Filtered rows unmount. Keep their drafts for this scope without subscribing the whole catalog to typing.
export function ModelNoteDrafts({ children }: { children: ReactNode }) {
  const value = useDrafts();
  return <Drafts value={value}>{children}</Drafts>;
}

export function useModelNoteDrafts() {
  return use(Drafts)![0];
}

export function ModelNoteInput({
  id,
  hintId,
  saved,
  disabled,
  placeholder,
  resetLabel,
  onSave,
}: {
  id: string;
  hintId: string;
  saved: string;
  disabled: boolean;
  placeholder: string;
  resetLabel: string;
  onSave: (text: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const { locale } = useI18n();
  const [drafts, setDrafts] = use(Drafts)!;
  const value = drafts[id] ?? saved;
  const dirty = value.trim() !== saved;
  const examples = modelNoteExamples(locale, saved, value);

  function edit(next: string) {
    setDrafts((old) => ({ ...old, [id]: next }));
  }

  function discard() {
    setDrafts((old) => {
      if (old[id] !== value) return old;
      const next = { ...old };
      delete next[id];
      return next;
    });
  }

  async function save(text: string) {
    if (!disabled && (await onSave(text))) discard();
  }

  return (
    <>
      <Textarea
        rows={2}
        id={id}
        aria-describedby={hintId}
        value={value}
        maxLength={240}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => edit(event.target.value)}
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="me-auto text-xs tabular-nums text-muted-foreground">
          {value.length} / 240
        </span>
        {examples.length > 0 && (
          <Menu>
            <MenuTrigger disabled={disabled} render={<Button size="sm" variant="ghost-muted" />}>
              {locale === "zh-CN" ? "分工示例" : "Use example"}
              <ChevronDownIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">
              {examples.map((example) => (
                <MenuItem key={example.id} onClick={() => edit(example.note)}>
                  {example.label}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        )}
        {dirty ? (
          <Button size="sm" variant="ghost-muted" disabled={disabled} onClick={discard}>
            {translateWebSource(locale, gt("Discard changes"))}
          </Button>
        ) : (
          saved && (
            <Button
              size="sm"
              variant="ghost-muted"
              disabled={disabled}
              onClick={() => void save("")}
            >
              {resetLabel}
            </Button>
          )
        )}
        <Button
          size="sm"
          variant={dirty ? "default" : "outline"}
          disabled={disabled || !dirty}
          onClick={() => void save(value)}
        >
          {gt("Save")}
        </Button>
      </div>
    </>
  );
}
