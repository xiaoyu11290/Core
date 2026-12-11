import { useLayoutEffect, useRef } from "react";
import { usePanelAnimationSettings } from "./panelAnimations";

type Pane = "main" | "discussion" | "file";
type Action = "collapse" | "restore";
type Bounds = { element: HTMLElement; left: number };

function visiblePanes(container: HTMLElement): Map<Pane, Bounds> {
  const panes = new Map<Pane, Bounds>();
  for (const element of container.querySelectorAll<HTMLElement>("[data-workspace-motion-pane]")) {
    const name = element.dataset.workspaceMotionPane as Pane;
    const { left, width } = element.getBoundingClientRect();
    if (width > 1 && !element.closest("[inert], [hidden]")) panes.set(name, { element, left });
  }
  return panes;
}

/** Measure only on explicit actions. Never animate pointer drags or automatic width breakpoints. */
export function useWorkspacePaneMotion(container: HTMLElement | null, workspaceKey: string) {
  const { active, durationMs } = usePanelAnimationSettings();
  const pending = useRef<{
    container: HTMLElement;
    workspaceKey: string;
    before: Map<Pane, Bounds>;
    action: Action;
    pane: Pane;
  } | null>(null);
  const running = useRef<Animation[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel pending animations when their owning DOM workspace changes or motion is disabled
  useLayoutEffect(() => {
    if (!container || !workspaceKey || !active) return;
    return () => {
      pending.current = null;
      for (const animation of running.current) animation.cancel();
      running.current = [];
    };
  }, [workspaceKey, active, container]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measure only the committed DOM for an explicit pane action before the browser paints it
  useLayoutEffect(() => {
    const change = pending.current;
    pending.current = null;
    if (
      !change ||
      !active ||
      !container ||
      change.container !== container ||
      change.workspaceKey !== workspaceKey
    )
      return;
    const after = visiblePanes(container);
    for (const entry of after) {
      const [pane, { element, left }] = entry;
      const old = change.before.get(pane);
      const revealed = change.action === "restore" && pane === change.pane && !old;
      if (!revealed && (!old || Math.abs(old.left - left) < 1)) continue;
      const offset = old ? old.left - left : pane === "main" ? -8 : 8;
      const animation = element.animate(
        revealed
          ? [
              { opacity: 0.8, translate: `${offset}px 0` },
              { opacity: 1, translate: "0 0" },
            ]
          : [{ translate: `${offset}px 0` }, { translate: "0 0" }],
        { duration: durationMs, easing: "cubic-bezier(.2,.7,.25,1)" },
      );
      running.current.push(animation);
      animation.onfinish = () => {
        running.current = running.current.filter((entry) => entry !== animation);
      };
    }
  });

  return (action: Action, pane: Pane) => {
    if (!active || !container) return;
    const before = visiblePanes(container);
    for (const animation of running.current) animation.cancel();
    running.current = [];
    pending.current = { container, workspaceKey, before, action, pane };
  };
}
