import { createFileRoute, redirect } from "@tanstack/react-router";
import { DraftId, composerDraftHasUserContent, useComposerDraftStore } from "../composerDraftStore";
import { buildThreadRouteParams } from "../threadRoutes";

export const Route = createFileRoute("/_chat/draft/$draftId")({
  beforeLoad: ({ params }) => {
    const id = DraftId.make(params.draftId);
    const drafts = useComposerDraftStore.getState();
    const session = drafts.getDraftSession(id);
    if (session?.promotedTo)
      throw redirect({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(session.promotedTo),
        replace: true,
      });
    if (!session && !composerDraftHasUserContent(drafts.getComposerDraft(id))) {
      throw redirect({ to: "/", replace: true });
    }
  },
  component: () => null,
});
