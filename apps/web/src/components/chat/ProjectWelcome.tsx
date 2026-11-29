import type { ProjectId } from "@t3tools/contracts";
import { ArrowLeftIcon, BookOpenIcon, ListChecksIcon } from "lucide-react";
import { useI18n } from "~/i18n/WebI18nContext";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { ProjectUsageSummary } from "./ProjectUsageSummary";

export type WelcomeProject = ProjectFaviconProject & { readonly id: ProjectId };

export function ProjectWelcome({
  project,
  onChoosePrompt,
  onReturnToConversation,
}: {
  project: WelcomeProject;
  onChoosePrompt?: ((prompt: string) => void) | undefined;
  onReturnToConversation?: () => void;
}) {
  const { t } = useI18n();
  return (
    <section className="mx-auto flex w-full max-w-xl shrink-0 flex-col items-center px-3 pt-6 pb-4 text-center sm:px-5">
      {onReturnToConversation && (
        <div className="mb-3 self-start">
          <Button size="sm" variant="ghost" onClick={onReturnToConversation}>
            <ArrowLeftIcon aria-hidden />
            {t("coreWelcome.backToChat")}
          </Button>
        </div>
      )}
      <div aria-hidden="true" className="relative mb-4 grid size-14 place-items-center">
        <span className="absolute inset-1 -translate-x-1 -rotate-12 rounded-xl border border-border bg-muted" />
        <span className="relative grid size-12 place-items-center rounded-xl border border-border bg-popover shadow-sm">
          <ProjectFavicon project={project} className="size-7" />
        </span>
      </div>
      <h2 className="line-clamp-2 max-w-full text-balance break-words text-2xl font-semibold tracking-tight">
        {project.title}
      </h2>
      {!onReturnToConversation && (
        <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
          {t("coreWelcome.introduction")}
        </p>
      )}
      {onReturnToConversation && (
        <div className="mt-5 w-full">
          <ProjectUsageSummary key={project.id} project={project} />
        </div>
      )}
      {onChoosePrompt && (
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button
            variant="outline"
            size="sm-pill"
            onClick={() => onChoosePrompt(t("coreWelcome.readPrompt"))}
          >
            <BookOpenIcon aria-hidden="true" />
            {t("coreWelcome.readLabel")}
          </Button>
          <Button
            variant="outline"
            size="sm-pill"
            onClick={() => onChoosePrompt(t("coreWelcome.planPrompt"))}
          >
            <ListChecksIcon aria-hidden="true" />
            {t("coreWelcome.planLabel")}
          </Button>
        </div>
      )}
    </section>
  );
}
