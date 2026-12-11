/** The CSS anchor tracks scrolling and disclosure layout; measure only when the pointer changes rows. */
export function attachProjectHoverIndicator(indicator: HTMLSpanElement | null) {
  const directory = indicator?.parentElement;
  if (!indicator || !directory) return;
  let anchor: HTMLElement | null = null;
  let travel: Animation | undefined;

  const hide = () => {
    travel?.cancel();
    indicator.removeAttribute("data-visible");
  };
  const onHover = (event: PointerEvent) => {
    const target =
      event.pointerType === "mouse" && event.buttons === 0 && event.target instanceof Element
        ? event.target.closest<HTMLElement>(
            "[data-project-heading], [data-thread-item] [data-sidebar-row]",
          )
        : null;
    if (
      !target ||
      target.closest("[data-reorder-list]") ||
      target.hasAttribute("data-current") ||
      target.getAttribute("aria-current") === "page"
    )
      return hide();
    if (target === anchor) {
      indicator.setAttribute("data-visible", "");
      return;
    }
    if (!indicator.getClientRects().length) return;
    const previous =
      anchor?.isConnected && indicator.hasAttribute("data-visible")
        ? indicator.getBoundingClientRect()
        : null;
    travel?.cancel();
    anchor?.removeAttribute("data-project-hover-anchor");
    anchor = target;
    anchor.setAttribute("data-project-hover-anchor", "");
    indicator.setAttribute("data-visible", "");
    if (!previous) return;
    const { top, left, width, height } = target.getBoundingClientRect();
    if (!width || !height) return;
    const y = Math.max(-2 * height, Math.min(2 * height, previous.top - top));
    const x = previous.left - left;
    if (Math.abs(y) < 1 && Math.abs(x) < 1) return;
    const style = getComputedStyle(indicator);
    const duration = parseFloat(style.getPropertyValue("--panel-animation-duration"));
    if (!(duration > 0)) return;
    travel = indicator.animate(
      [
        {
          transform: `translate(${x}px,${y}px) scale(${previous.width / width},${previous.height / height})`,
        },
        { transform: "none" },
      ],
      {
        duration: Math.min(210, duration),
        easing: style.transitionTimingFunction,
      },
    );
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
