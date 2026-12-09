import type { ThemeCardPreviewColors } from "./ThemePreviewCircles";

export function ThemeWireframe({ colors }: { colors: ThemeCardPreviewColors }) {
  return (
    <span
      aria-hidden
      className="relative block aspect-[8/5] w-full overflow-hidden rounded-lg border border-black/10 dark:border-white/15"
      style={{ backgroundColor: colors.canvas }}
    >
      <span
        className="absolute start-[10%] top-[14%] h-[5%] w-[48%] rounded-full"
        style={{ backgroundColor: colors.messageAction }}
      />
      <span
        className="absolute start-[10%] top-[25%] h-[4%] w-[34%] rounded-full"
        style={{ backgroundColor: colors.messageAction, opacity: 0.26 }}
      />
      <span
        className="absolute inset-x-[9%] top-[40%] bottom-[-10%] rounded-t-lg border border-black/10 dark:border-white/15"
        style={{ backgroundColor: colors.surface }}
      >
        <span
          className="absolute start-[9%] top-[19%] h-[6%] w-[54%] rounded-full"
          style={{ backgroundColor: colors.messageAction, opacity: 0.3 }}
        />
        <span
          className="absolute start-[9%] top-[37%] h-[6%] w-[37%] rounded-full"
          style={{ backgroundColor: colors.messageAction, opacity: 0.17 }}
        />
      </span>
    </span>
  );
}
