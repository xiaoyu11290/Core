/** The CSS anchor tracks scrolling and disclosure layout; measure only when the pointer changes rows. */
export function attachProjectHoverIndicator(indicator: HTMLSpanElement | null) {
  const directory = indicator?.parentElement;
  if (!indicator || !directory) return;
  let anchor: HTMLElement | null = null;
  let travel: Animation | undefined;

  const hide = () => indicator.removeAttribute("data-visible");
  const onHover = (event: PointerEvent) => {
    const target =
      event.pointerType === "mouse" && event.buttons === 0 && event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-project-heading]")
        : null;
    if (!target) return hide();
    if (target === anchor) {
      indicator.setAttribute("data-visible", "");
      return;
    }
    if (!indicator.getClientRects().length) return;
    const previousTop =
      anchor?.isConnected && indicator.hasAttribute("data-visible")
        ? indicator.getBoundingClientRect().top
        : null;
    travel?.cancel();
    anchor?.removeAttribute("data-project-hover-anchor");
    anchor = target;
    anchor.setAttribute("data-project-hover-anchor", "");
    indicator.setAttribute("data-visible", "");
    if (previousTop === null) return;
    const { top, height } = target.getBoundingClientRect();
    const offset = Math.max(-2 * height, Math.min(2 * height, previousTop - top));
    if (Math.abs(offset) < 1) return;
    const style = getComputedStyle(indicator);
    travel = indicator.animate([{ translate: `0 ${offset}px` }, { translate: "0 0" }], {
      duration: Math.min(210, parseFloat(style.getPropertyValue("--panel-animation-duration"))),
      easing: style.transitionTimingFunction,
    });
  };
  directory.addEventListener("pointerover", onHover);
  directory.addEventListener("pointerleave", hide);
  directory.addEventListener("dragstart", hide);
  return () => {
    directory.removeEventListener("pointerover", onHover);
    directory.removeEventListener("pointerleave", hide);
    directory.removeEventListener("dragstart", hide);
    anchor?.removeAttribute("data-project-hover-anchor");
    travel?.cancel();
  };
}
