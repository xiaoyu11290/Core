import type { SVGProps } from "react";

export function CoreMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
      <path
        d="M16 1H7a6 6 0 0 0-6 6v8h6V8a1 1 0 0 1 1-1h8zM8 23h9a6 6 0 0 0 6-6V9h-6v7a1 1 0 0 1-1 1H8z"
        fill="currentColor"
      />
    </svg>
  );
}
