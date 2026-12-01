import { create } from "zustand";

type Highlight = { conversation: string; sideOnly: boolean };
const useHighlight = create<{ request: Highlight | null }>(() => ({ request: null }));
let expiry: ReturnType<typeof setTimeout> | undefined;

export function highlightConversation(conversation: string, sideOnly = false) {
  clearTimeout(expiry);
  useHighlight.setState({ request: { conversation, sideOnly } });
  // A sidebar selection may redirect through the project main before mounting its discussion.
  expiry = setTimeout(() => useHighlight.setState({ request: null }), 4000);
}

export function ConversationHighlight({
  conversation,
  embedded,
}: {
  conversation: string;
  embedded: boolean;
}) {
  const request = useHighlight((state) =>
    state.request?.conversation === conversation && (!state.request.sideOnly || embedded)
      ? state.request
      : null,
  );
  const animate = (element: HTMLSpanElement | null) => {
    if (!element) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animation = element.animate(
      [{ opacity: 1 }, { opacity: 1, offset: reduced ? 0.99 : 0.25 }, { opacity: 0 }],
      {
        duration: reduced ? 550 : 850,
        easing: "ease-out",
        fill: "both",
      },
    );
    animation.onfinish = () => {
      if (useHighlight.getState().request === request) useHighlight.setState({ request: null });
    };
    return () => animation.cancel();
  };
  return request ? (
    <span aria-hidden="true" className="conversation-highlight" ref={animate} />
  ) : null;
}
