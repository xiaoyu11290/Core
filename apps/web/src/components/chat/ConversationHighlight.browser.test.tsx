import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ConversationHighlight, highlightConversation } from "./ConversationHighlight";

it("signals only the embedded conversation when the same thread is also open in the main pane", async () => {
  await using screen = await render(
    <>
      <button onClick={() => highlightConversation("local:review", true)}>Open discussion</button>
      <div data-testid="main">
        <ConversationHighlight conversation="local:review" embedded={false} />
      </div>
      <div data-testid="side">
        <ConversationHighlight conversation="local:review" embedded />
      </div>
    </>,
  );
  const animate = Element.prototype.animate;
  using _animation = vi.spyOn(Element.prototype, "animate").mockImplementation(function (
    this: Element,
    ...args: Parameters<Element["animate"]>
  ) {
    const animation = animate.apply(this, args);
    animation.pause();
    return animation;
  });
  await screen.getByRole("button", { name: "Open discussion" }).click();
  await expect
    .element(
      screen
        .getByTestId("side")
        .element()
        .querySelector<HTMLSpanElement>(".conversation-highlight"),
    )
    .toBeInTheDocument();
  expect(
    screen.getByTestId("main").element().querySelector<HTMLSpanElement>(".conversation-highlight"),
  ).toBeNull();
});
