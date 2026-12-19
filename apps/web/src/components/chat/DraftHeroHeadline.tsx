import { isTriagePrompt } from "@t3tools/shared/triagePrompt";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useI18n } from "~/i18n/WebI18nContext";
import { CoreMark } from "../CoreMark";
import { TriageDraftHero } from "./TriageDraftHero";

export function DraftHeroHeadline(props: {
  draftId: DraftId | null;
  projectTitle: string | null;
  machineLabel: string | null;
  serverVersion: string | null;
}) {
  const { t } = useI18n();
  const triage = useComposerDraftStore(
    (store) =>
      props.draftId !== null && isTriagePrompt(store.getComposerDraft(props.draftId)?.prompt ?? ""),
  );
  if (triage && props.projectTitle === null) {
    return (
      <TriageDraftHero machineLabel={props.machineLabel} serverVersion={props.serverVersion} />
    );
  }
  return (
    <div data-draft-hero="" className="mx-auto flex max-w-2xl flex-col items-center gap-5 px-5">
      <div data-draft-emblem="">
        <svg aria-hidden="true" width="0" height="0" viewBox="0 0 264 112" fill="none">
          <g fill="var(--sk-violet)">
            <path d="M18 66 84 51 60 36 107 44 88 10 130 31 172 5 163 39 224 20 195 49 259 46 181 67 207 91 153 76 143 110 117 82 69 104 93 74 6 88 76 65Z" />
            <path d="m12 51 57-7-22 7zm176 25 66-5-43 9zm-27-54 8-20-14 16Z" />
          </g>
          <path
            d="M73 78 104 56 77 28 119 37 141 12 146 42 205 31 174 55 206 65 158 70 135 94 112 73Z"
            fill="var(--sk-paper)"
          />
          <g fill="var(--sk-star)" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
            <path d="m69 13 3 12 10 6-12 2-7 11-1-13-11-5 13-2Z" />
            <path d="m179 71 2 11 9 4-10 2-5 10-2-11-9-3 10-3Z" />
            <path d="m211 39 3 13 11 5-12 2-6 13-2-14-11-4 12-3Z" />
          </g>
          <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="m19 81 48-10m-28 15 47-12M188 37l47-17m-48 23 29-8m-57 56 4 9M77 58l-41 3" />
          </g>
          <path
            d="m89 45-49-9 42 3zm68-18 17-24-10 23zm22 40 70 2-43 4zM96 74l-17 21 11-20z"
            fill="var(--sk-pink)"
          />
        </svg>
        <CoreMark className="size-10 text-muted-foreground/45" />
      </div>
      <h1 className="max-w-full text-balance break-words text-center text-2xl font-normal leading-tight tracking-tight text-foreground sm:text-3xl">
        {props.projectTitle
          ? t("draftHero.question", { project: props.projectTitle })
          : t("home.heroTitle")}
      </h1>
    </div>
  );
}
