import { SakugaEmblem } from "./SakugaEmblem";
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
      <SakugaEmblem>
        <CoreMark className="size-10 text-muted-foreground/45" />
      </SakugaEmblem>
      <h1 className="max-w-full text-balance break-words text-center text-2xl font-normal leading-tight tracking-tight text-foreground sm:text-3xl">
        {props.projectTitle
          ? t("draftHero.question", { project: props.projectTitle })
          : t("home.heroTitle")}
      </h1>
    </div>
  );
}
