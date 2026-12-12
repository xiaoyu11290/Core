// A missing key means no pane, null is an empty pane. Keys stay stable when a neighbor closes.
const paneKeys = ["first", "second", "third", "fourth"] as const;
export type WorkspaceLeaf = (typeof paneKeys)[number];
export type WorkspaceAxis = "columns" | "rows" | "three-columns";
export type RightWorkspaceSplit = {
  axis: WorkspaceAxis;
  focused: WorkspaceLeaf;
} & Partial<Record<WorkspaceLeaf, string | null>>;

export const isWorkspaceLeaf = (key: unknown): key is WorkspaceLeaf =>
  paneKeys.some((pane) => pane === key);

export const workspaceLeaves = (split: RightWorkspaceSplit) =>
  paneKeys.filter((pane) => Object.hasOwn(split, pane));

export function validateWorkspaceSplit(
  candidate: unknown,
  tabs: readonly { id: string }[],
): RightWorkspaceSplit | undefined {
  if (candidate === null || typeof candidate !== "object") return undefined;
  const raw = candidate as Partial<RightWorkspaceSplit>;
  if (
    (raw.axis !== "columns" && raw.axis !== "rows" && raw.axis !== "three-columns") ||
    !isWorkspaceLeaf(raw.focused) ||
    !Object.hasOwn(raw, raw.focused)
  )
    return undefined;
  const result: RightWorkspaceSplit = { axis: raw.axis, focused: raw.focused };
  const seen = new Set<string>();
  for (const pane of paneKeys) {
    if (!Object.hasOwn(raw, pane)) continue;
    const id = raw[pane];
    if (typeof id === "string" && !seen.has(id) && tabs.some((tab) => tab.id === id)) {
      result[pane] = id;
      seen.add(id);
    } else result[pane] = null;
  }
  const count = workspaceLeaves(result).length;
  if (result.axis === "three-columns" && count !== 3) result.axis = "columns";
  return seen.size && count >= 2 ? result : undefined;
}

export function arrangeWorkspace(
  current: RightWorkspaceSplit | undefined,
  single: WorkspaceLeaf,
  active: string,
  axis: WorkspaceAxis,
  count: 2 | 3 | 4,
): RightWorkspaceSplit {
  const split: RightWorkspaceSplit = current
    ? { ...current, axis }
    : { axis, focused: single, [single]: active };
  const existing = workspaceLeaves(split);
  if (existing.length > count) {
    const occupied = existing.filter((pane) => split[pane]);
    if (!split[split.focused] && occupied[0]) split.focused = occupied[0];
    const priority = [
      split.focused,
      ...occupied.filter((pane) => pane !== split.focused),
      ...existing.filter((pane) => pane !== split.focused && !split[pane]),
    ];
    for (const pane of priority.slice(count)) delete split[pane];
  } else {
    const added = paneKeys
      .filter((pane) => !existing.includes(pane))
      .slice(0, count - existing.length);
    for (const pane of added) split[pane] = null;
    split.focused = added[0] ?? split.focused;
  }
  return split;
}

export function placeInWorkspace(
  split: RightWorkspaceSplit,
  pane: WorkspaceLeaf,
  id: string,
): RightWorkspaceSplit {
  const other = workspaceLeaves(split).find((p) => split[p] === id);
  return other ? { ...split, focused: other } : { ...split, [pane]: id, focused: pane };
}
