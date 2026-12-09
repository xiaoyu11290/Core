import type { EnvironmentId } from "@t3tools/contracts";
import { createContext } from "react";

/** Missing on attachments, external files, and read-only connections. */
export const OfficeEditSourceContext = createContext<{
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly threadId: string;
  readonly onApplied?: () => void;
} | null>(null);

/** The exact bytes displayed, before any preview-only trimming or transformation. */
export const OfficeOriginalBytesContext = createContext<ArrayBuffer | null>(null);
