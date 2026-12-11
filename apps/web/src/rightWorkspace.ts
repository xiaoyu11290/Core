// A workspace leaf points at a real tab in this thread. It never owns or copies the tab's data.
export type WorkspaceLeaf = "first" | "second";
export type WorkspaceAxis = "columns" | "rows";
export type RightWorkspaceSplit = {
  axis: WorkspaceAxis;
  first: string | null;
  second: string | null;
  focused: WorkspaceLeaf;
};

export const oppositeLeaf = (leaf: WorkspaceLeaf): WorkspaceLeaf =>
  leaf === "first" ? "second" : "first";

export function validateWorkspaceSplit(
  candidate: unknown,
  tabs: readonly { id: string }[],
): RightWorkspaceSplit | undefined {
  if (candidate === null || typeof candidate !== "object") return undefined;
  const raw = candidate as Partial<RightWorkspaceSplit>;
  if (
    (raw.axis !== "columns" && raw.axis !== "rows") ||
    (raw.focused !== "first" && raw.focused !== "second")
  )
    return undefined;
  const valid = (id: unknown) =>
    typeof id === "string" && tabs.some((tab) => tab.id === id) ? id : null;
  const first = valid(raw.first);
  const second = raw.second !== first ? valid(raw.second) : null;
  if (!first && !second) return undefined;
  return { axis: raw.axis, first, second, focused: raw.focused };
}

export function placeInWorkspace(
  split: RightWorkspaceSplit,
  pane: WorkspaceLeaf,
  id: string,
): RightWorkspaceSplit {
  const other = oppositeLeaf(pane);
  return split[other] === id
    ? { ...split, focused: other }
    : { ...split, [pane]: id, focused: pane };
}
