import type { EnvironmentId } from "@t3tools/contracts";

// Old clients cached project artwork in this IndexedDB. Only touch it when an environment is forgotten.
export async function clearLegacyProjectFavicons(environmentId: EnvironmentId): Promise<void> {
  let db: IDBDatabase | undefined;
  try {
    db = await new Promise<IDBDatabase | undefined>((resolve) => {
      const request = indexedDB.open("t3code:project-favicons");
      // Do not create a cache on fresh installations.
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    });
    if (!db || !db.objectStoreNames.contains("images")) return;
    // Keys are JSON arrays [environmentId, workspaceRoot, faviconPath]. Delete by key without reading any images.
    const prefix = `[${JSON.stringify(environmentId)},`;
    const database = db;
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction("images", "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore("images").delete(IDBKeyRange.bound(prefix, prefix + "\uffff"));
    });
  } catch {
    // An unavailable legacy cache must not prevent forgetting the environment.
  } finally {
    db?.close();
  }
}
