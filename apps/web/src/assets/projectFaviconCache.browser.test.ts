import { EnvironmentId } from "@t3tools/contracts";
import { getProjectFaviconResourceKey } from "@t3tools/shared/projectFavicon";
import { expect, it } from "vite-plus/test";
import { clearLegacyProjectFavicons } from "./projectFaviconCache";

it("forgetting an environment removes only its cached icons, including escaped and similarly prefixed environment IDs", async () => {
  const id = EnvironmentId.make('icon-test"1');
  const other = EnvironmentId.make(id + "0");
  const key = (env: EnvironmentId, path: string) => getProjectFaviconResourceKey(env, path, null);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("t3code:project-favicons", 2);
    open.onupgradeneeded = () => open.result.createObjectStore("images");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    const put = db.transaction("images", "readwrite");
    for (const [env, path] of [
      [id, "/one"],
      [id, "/two"],
      [other, "/one"],
    ] as const) {
      put.objectStore("images").put({}, key(env, path));
    }
    await new Promise<void>((resolve, reject) => {
      put.oncomplete = () => resolve();
      put.onabort = () => reject(put.error);
    });
    await clearLegacyProjectFavicons(id);
    const result = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const read = db.transaction("images").objectStore("images").getAllKeys();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    expect(result).not.toContain(key(id, "/one"));
    expect(result).not.toContain(key(id, "/two"));
    expect(result).toContain(key(other, "/one"));
    await clearLegacyProjectFavicons(other);
  } finally {
    db.close();
  }
});
