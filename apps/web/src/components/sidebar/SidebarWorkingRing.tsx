import { observeVisibleAnimation } from "~/lib/visibleAnimation";

export function SidebarWorkingRing({ label }: { label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      ref={observeVisibleAnimation}
      className="core-sidebar-working-ring motion-safe:visible-animate-spin"
    />
  );
}
