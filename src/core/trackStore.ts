// Persists the chosen music file in IndexedDB so the output window can load it,
// and so it survives reloads and crashes. One track at a time.

const DB = 'lumiere';
const STORE = 'tracks';
const KEY = 'current';

export interface StoredTrack {
  name: string;
  blob: Blob;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveTrack(track: StoredTrack): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(track, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadTrack(): Promise<StoredTrack | null> {
  const db = await open();
  const v = await new Promise<unknown>((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  if (typeof v === 'object' && v !== null && 'blob' in v && (v as StoredTrack).blob instanceof Blob) {
    const t = v as StoredTrack;
    return { name: typeof t.name === 'string' ? t.name : 'track', blob: t.blob };
  }
  return null;
}
