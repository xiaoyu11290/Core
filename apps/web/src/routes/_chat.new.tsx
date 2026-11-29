import { createFileRoute, redirect, useLocation } from "@tanstack/react-router";
import { parseNewThreadLink } from "@t3tools/shared/promptLinks";
import { NewThreadLinkView } from "../components/promptLinks/NewThreadLinkView";

export const Route = createFileRoute("/_chat/new")({
  beforeLoad: ({ location }) => {
    if (!location.searchStr) throw redirect({ to: "/", replace: true });
  },
  component: function ProjectPromptLink() {
    const query = useLocation({ select: (location) => location.searchStr });
    const link = parseNewThreadLink(query);
    return link.ok ? (
      <NewThreadLinkView key={query} link={link.value} />
    ) : (
      <p className="m-auto" role="alert">
        {link.error}
      </p>
    );
  },
});
