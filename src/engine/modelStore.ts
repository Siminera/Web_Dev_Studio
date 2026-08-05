/**
 * Imported model binaries are far too large for localStorage, so they live in
 * IndexedDB keyed by model id. Scene JSON only stores the id.
 */
const DB_NAME = "forge_models";
const STORE = "models";

export interface StoredModel {
  id: string;
  ext: string;
  name: string;
  buffer: ArrayBuffer;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putModel(model: StoredModel): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(model);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getModel(id: string): Promise<StoredModel | null> {
  const db = await openDb();
  const result = await new Promise<StoredModel | null>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as StoredModel) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}

export async function deleteModel(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
  });
  db.close();
}

export async function putAnimClips(
  modelId: string,
  clips: Array<{ name: string; clip: object }>,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ id: `${modelId}_anims`, modelId, clips });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getAnimClips(
  modelId: string,
): Promise<Array<{ name: string; clip: object }>> {
  const db = await openDb();
  const result = await new Promise<any>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(`${modelId}_anims`);
    req.onsuccess = () => resolve(req.result?.clips ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}
