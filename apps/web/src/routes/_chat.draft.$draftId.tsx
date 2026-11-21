import { createFileRoute, redirect } from "@tanstack/react-router";
import { DraftId, composerDraftHasUserContent, useComposerDraftStore } from "../composerDraftStore";
import { buildThreadRouteParams } from "../threadRoutes";

// A bookmarked empty draft is a legacy landing page. Preserve pending user input and scoped Git drafts.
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
    if (
      !composerDraftHasUserContent(drafts.getComposerDraft(id)) &&
      !session?.checkoutPullRequest &&
      !session?.branch &&
      !session?.worktreePath &&
      session?.envMode !== "worktree"
    ) {
      throw redirect({ to: "/", replace: true });
    }
  },
  component: () => null,
});
