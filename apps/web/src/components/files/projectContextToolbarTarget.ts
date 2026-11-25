import { createContext } from "react";

// A standalone file view renders inline. A panel waits for its own tab bar to mount.
export const ProjectContextToolbarTarget = createContext<HTMLDivElement | null | undefined>(
  undefined,
);
