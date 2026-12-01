import { createContext } from "react";

export const ProjectPermissionContext = createContext<"main" | "inherited" | null>(null);
