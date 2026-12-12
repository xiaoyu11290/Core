/** The CSS anchor tracks scrolling and disclosure layout; measure only when the pointer changes rows. */
export function attachProjectHoverIndicator(indicator: HTMLSpanElement | null) {
  const directory = indicator?.parentElement;
  if (!indicator || !directory) return;
  let anchor: HTMLElement | null = null;
  let travel: Animation | undefined;
  let pending: HTMLElement | null = null;
  let frame = 0;

  const hide = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    pending = null;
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
    if (target === anchor && !pending && indicator.hasAttribute("data-visible")) return;
    pending = target;
    if (!frame) frame = requestAnimationFrame(move);
  };
  const move = () => {
    frame = 0;
    const target = pending;
    pending = null;
    if (!target || !directory.contains(target) || !indicator.getClientRects().length) return;
    if (target === anchor) {
      indicator.setAttribute("data-visible", "");
      return;
    }
    // Read the interrupted position and destination together, before updating either CSS anchor.
    const previous =
      anchor?.isConnected && indicator.hasAttribute("data-visible")
        ? indicator.getBoundingClientRect()
        : null;
    const { top, left, width, height } = target.getBoundingClientRect();
    const style = getComputedStyle(indicator);
    const duration = parseFloat(style.getPropertyValue("--panel-animation-duration"));
    const easing = style.transitionTimingFunction;
    travel?.cancel();
    anchor?.removeAttribute("data-project-hover-anchor");
    anchor = target;
    anchor.setAttribute("data-project-hover-anchor", "");
    indicator.setAttribute("data-visible", "");
    if (!previous || !width || !height || !(duration > 0)) return;
    const y = Math.max(-2 * height, Math.min(2 * height, previous.top - top));
    const x = previous.left - left;
    if (Math.abs(y) < 1 && Math.abs(x) < 1) return;
    travel = indicator.animate(
      [
        {
          transform: `translate(${x}px,${y}px) scale(${previous.width / width},${previous.height / height})`,
        },
        { transform: "none" },
      ],
      {
        duration: Math.min(125 + (32 * Math.abs(y)) / height, duration),
        easing,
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
    hide();
  };
}
