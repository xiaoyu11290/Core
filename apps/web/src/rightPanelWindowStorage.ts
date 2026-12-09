import type { PersistStorage, StorageValue } from "zustand/middleware";
import type { ThreadPanelVisibility, ThreadRightPanelState } from "./rightPanelStore";

type Panels = {
  byThreadKey: Record<string, ThreadRightPanelState>;
  threadPanelVisibilityByThreadKey: Record<string, ThreadPanelVisibility>;
};
type Row = [ThreadRightPanelState | null, ThreadPanelVisibility | null];
type ReadWriteStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "length" | "key">;

function keysWithPrefix(storage: ReadWriteStorage | undefined, prefix: string) {
  const keys: string[] = [];
  try {
    if (storage)
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
  } catch {
    /* Private/blocked storage is best effort, not a reason to block the chat. */
  }
  return keys;
}

function getRaw(storage: ReadWriteStorage | undefined, key: string) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function save(storage: ReadWriteStorage | undefined, key: string, value: string | null) {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {
    /* Quota/access failures in one cache must not prevent writes to the other. */
  }
}

function read<T>(raw: string | null): T | null {
  try {
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

/**
 * Two windows can edit different conversations at the same time. A single localStorage blob
 * (even a read/merge/write) lets a stale window overwrite another's work. Save independent
 * thread keys, with the window's own choices in sessionStorage so a reload does not jump to
 * the other window's selected child or file. A fresh window still inherits the last choices.
 */
export function createRightPanelWindowStorage(
  shared: ReadWriteStorage | undefined,
  own: ReadWriteStorage | undefined,
  version: number,
  migrate: (raw: unknown, version: number) => Panels,
): PersistStorage<Panels> {
  const prefix = (name: string) => name + ":thread:";
  const rowFor = (state: Panels, key: string): Row => [
    state.byThreadKey[key] ?? null,
    state.threadPanelVisibilityByThreadKey[key] ?? null,
  ];
  const stateKeys = (state: Panels) =>
    new Set([
      ...Object.keys(state.byThreadKey),
      ...Object.keys(state.threadPanelVisibilityByThreadKey),
    ]);
  let legacy = new Set<string>();
  let last = new Map<string, { row: Row; text: string }>();
  return {
    getItem(name) {
      const base = read<StorageValue<Panels>>(getRaw(shared, name));
      // Read the existing installation's snapshot; never erase it or require a bulk migration.
      const state = migrate(base?.state, base?.version ?? version);
      legacy = stateKeys(state);
      const start = prefix(name);
      for (const storage of [shared, own]) {
        for (const key of keysWithPrefix(storage, start)) {
          const decoded = read<{ version: number; row: Row }>(getRaw(storage, key));
          if (!decoded || !Array.isArray(decoded.row) || decoded.row.length !== 2) continue;
          if (decoded.version > version) continue;
          const id = key.slice(start.length);
          const [panel, visibility] = decoded.row;
          const item = migrate(
            {
              byThreadKey: panel ? { [id]: panel } : {},
              threadPanelVisibilityByThreadKey: visibility ? { [id]: visibility } : {},
            },
            decoded.version,
          );
          if (item.byThreadKey[id]) state.byThreadKey[id] = item.byThreadKey[id];
          else delete state.byThreadKey[id];
          if (item.threadPanelVisibilityByThreadKey[id])
            state.threadPanelVisibilityByThreadKey[id] = item.threadPanelVisibilityByThreadKey[id];
          else delete state.threadPanelVisibilityByThreadKey[id];
        }
      }
      last = new Map(
        Array.from(stateKeys(state), (id) => {
          const row = rowFor(state, id);
          return [id, { row, text: JSON.stringify(row) }];
        }),
      );
      return { state, version };
    },
    setItem(name, value) {
      const state =
        value.version === version ? value.state : migrate(value.state, value.version ?? version);
      for (const id of new Set([...stateKeys(state), ...last.keys()])) {
        const row = rowFor(state, id);
        const prior = last.get(id);
        if (prior && row[0] === prior.row[0] && row[1] === prior.row[1]) continue;
        const text = JSON.stringify(row);
        if (prior?.text !== text) {
          const key = prefix(name) + id;
          const snap = '{"version":' + version + ',"row":' + text + "}";
          // A deletion is also a choice: do not resurrect an old record from the legacy snapshot.
          save(shared, key, row[0] || row[1] || legacy.has(id) ? snap : null);
          save(own, key, snap);
        }
        if (row[0] || row[1]) last.set(id, { row, text });
        else last.delete(id);
      }
    },
    removeItem(name) {
      last.clear();
      legacy.clear();
      for (const storage of [shared, own]) {
        save(storage, name, null);
        for (const key of keysWithPrefix(storage, prefix(name))) save(storage, key, null);
      }
    },
  };
}
