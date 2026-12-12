import type { Board } from "../components/chat/designBoard";

const storeName = "boards";
function connect(create: boolean) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("core:recent-designs", 1);
    request.onupgradeneeded = () => {
      if (!create) {
        request.transaction?.abort();
        return;
      }
      const store = request.result.createObjectStore(storeName, { autoIncrement: true });
      store.createIndex("thread", "key", { unique: true });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

function transaction(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Canvas changed in another window"));
    run(tx.objectStore(storeName));
  });
}

export async function openDesignDraft(key: string) {
  const db = await connect(true);
  let revision: IDBValidKey | undefined;
  let initial: Board | undefined;
  try {
    await transaction(db, "readonly", (store) => {
      const read = store.index("thread").openCursor(key);
      read.onsuccess = () => {
        revision = read.result?.primaryKey;
        initial = read.result?.value.board;
      };
    });
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    initial: initial as Board | undefined,
    [Symbol.dispose]: () => db.close(),
    async save(board: Board) {
      if (
        board.items.reduce(
          (bytes, item) =>
            bytes + (item.image?.length ?? 0) + (item.path?.length ?? 0) + (item.text?.length ?? 0),
          0,
        ) >
        12 * 1024 * 1024
      ) {
        throw new Error("Canvas too large for local history");
      }
      let nextRevision: IDBValidKey | undefined;
      await transaction(db, "readwrite", (store) => {
        const old = store.index("thread").getKey(key);
        old.onsuccess = () => {
          if (old.result !== revision) {
            store.transaction.abort();
            return;
          }
          if (revision !== undefined) store.delete(revision);
          if (!board.items.length) return;
          const add = store.add({ key, board });
          add.onsuccess = () => {
            nextRevision = add.result;
          };
          // Auto-incremented keys give write order even across windows, without reading image bytes.
          const keys = store.getAllKeys();
          keys.onsuccess = () => {
            for (const expired of keys.result.slice(0, -5)) store.delete(expired);
          };
        };
      });
      revision = nextRevision;
    },
  };
}

export async function forgetDesignDrafts(
  target: { environmentId: string } | { threadKey: string },
) {
  let db: IDBDatabase | undefined;
  try {
    db = await connect(false);
    await transaction(db, "readwrite", (store) => {
      const range =
        "threadKey" in target
          ? target.threadKey
          : IDBKeyRange.bound(target.environmentId + ":", target.environmentId + ";", false, true);
      const keys = store.index("thread").getAllKeys(range);
      keys.onsuccess = () => {
        for (const key of keys.result) store.delete(key);
      };
    });
  } catch {
    // Removing a conversation must still work with storage disabled.
  } finally {
    db?.close();
  }
}
