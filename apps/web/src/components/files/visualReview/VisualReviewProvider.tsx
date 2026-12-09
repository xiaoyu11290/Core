import type { EnvironmentId } from "@t3tools/contracts";
import { createContext, useContext, useState, type ReactNode } from "react";
import { MousePointer2, SquareDashed } from "lucide-react";
import type { ComposerThreadTarget } from "~/composerDraftStore";
import { useI18n } from "~/i18n/WebI18nContext";
import { FileSurfaceAction } from "../fileSurfaceChrome";
import {
  reviewStoreKey,
  validBounds,
  type VisualFileSource,
  type VisualMark,
  type VisualSelection,
} from "./geometry";

const storageKey = "core.fileReview.v1";
type Stored = [string, VisualMark[]];
function validMark(m: unknown): m is VisualMark {
  if (!m || typeof m !== "object") return false;
  const p = m as VisualMark;
  return (
    typeof p.id === "string" &&
    typeof p.comment === "string" &&
    p.comment.length <= 2400 &&
    (p.intent === "ask" || p.intent === "modify") &&
    Number.isInteger(p.selection?.pageIndex) &&
    p.selection.pageIndex >= 0 &&
    validBounds(p.selection.bounds) &&
    (p.selection.quote === undefined || typeof p.selection.quote === "string") &&
    (p.selection.slidePart === undefined || typeof p.selection.slidePart === "string") &&
    (!p.selection.shape ||
      (typeof p.selection.shape.name === "string" &&
        typeof p.selection.shape.id === "string" &&
        validBounds(p.selection.shape.bounds) &&
        (p.selection.shape.text === undefined || typeof p.selection.shape.text === "string")))
  );
}
function readLocal(): Stored[] {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter(
      (v): v is Stored =>
        Array.isArray(v) &&
        typeof v[0] === "string" &&
        Array.isArray(v[1]) &&
        v[1].every(validMark),
    );
  } catch {
    return [];
  }
}
function storeLocal(key: string | null, marks: VisualMark[]) {
  if (!key) return;
  try {
    const entry: Stored = [key, marks];
    const entries: Stored[] = [entry, ...readLocal().filter(([k]) => k !== key)].slice(0, 24);
    let data = JSON.stringify(entries);
    while (data.length > 800_000 && entries.length > 1) {
      entries.pop();
      data = JSON.stringify(entries);
    }
    localStorage.setItem(storageKey, data);
  } catch {
    /* Storage can be unavailable in private browsing; the delivered conversation is unaffected. */
  }
}
export type ReviewPick = {
  selection: VisualSelection;
  at: { x: number; y: number };
  crop: Promise<Blob | null>;
  mark?: VisualMark;
};
interface Context {
  source: VisualFileSource;
  target: ComposerThreadTarget;
  writable: boolean;
  mode: boolean;
  toggle(): void;
  current: ReviewPick | null;
  pick(value: ReviewPick): void;
  dismiss(): void;
  marks: readonly VisualMark[];
  save(mark: VisualMark): void;
  remove(id: string): void;
}
const Ctx = createContext<Context | null>(null);
export const useVisualReview = () => useContext(Ctx);
export type VisualReviewProps = {
  source: VisualFileSource;
  scopeKey?: string;
  target: ComposerThreadTarget;
  workspace?: { environmentId: EnvironmentId; cwd: string; relativePath: string };
  children: ReactNode;
};
export function VisualReviewProvider(props: VisualReviewProps) {
  const key = reviewStoreKey(props.scopeKey, props.target, props.source);
  return (
    <BoundReview
      key={JSON.stringify([
        props.scopeKey,
        props.target,
        props.source.path,
        props.source.attachmentId,
        props.source.kind,
        key,
      ])}
      {...props}
      storage={key}
    />
  );
}
function BoundReview({
  source,
  workspace,
  target,
  children,
  storage,
}: VisualReviewProps & { storage: string | null }) {
  const [mode, setMode] = useState(false);
  const [current, setCurrent] = useState<ReviewPick | null>(null);
  const [marks, setMarks] = useState<VisualMark[]>(
    () => readLocal().find(([k]) => k === storage)?.[1] ?? [],
  );
  const update = (next: VisualMark[]) => {
    setMarks(next);
    storeLocal(storage, next);
  };
  return (
    <Ctx.Provider
      value={{
        source,
        target,
        writable: !!workspace,
        mode,
        toggle: () => {
          setMode(!mode);
          setCurrent(null);
        },
        current,
        pick: setCurrent,
        dismiss: () => setCurrent(null),
        marks,
        save: (mark) => update([...marks.filter((x) => x.id !== mark.id), mark].slice(-32)),
        remove: (id) => update(marks.filter((x) => x.id !== id)),
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
export function VisualReviewToolbar() {
  const ctx = useVisualReview();
  const { locale } = useI18n();
  if (!ctx) return null;
  const text =
    locale === "zh-CN"
      ? ctx.mode
        ? "退出批注"
        : "圈选并提问或修改"
      : ctx.mode
        ? "Exit annotation mode"
        : "Select an area to ask for changes";
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <FileSurfaceAction label={text} pressed={ctx.mode} onPress={ctx.toggle}>
        {ctx.mode ? <MousePointer2 className="size-3.5" /> : <SquareDashed className="size-3.5" />}
      </FileSurfaceAction>
      <button
        type="button"
        onClick={ctx.toggle}
        aria-pressed={ctx.mode}
        className="text-xs whitespace-nowrap hover:text-foreground"
      >
        {locale === "zh-CN" ? (ctx.mode ? "结束圈选" : "圈选批注") : ctx.mode ? "Done" : "Annotate"}
      </button>
    </span>
  );
}
