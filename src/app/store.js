// Tiny IndexedDB wrapper (records stay in this browser only).

const DB_NAME = 'swPlanner';
const DB_VERSION = 1;
const STORES = ['actions', 'results', 'rows', 'weights'];

export function openStore(idb) {
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));

  const tx = async (store, mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const s = t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
    });
  };

  return {
    add: (store, rec) => tx(store, 'readwrite', s => s.add(rec)),
    put: (store, rec, key) => tx(store, 'readwrite', s => s.put(rec, key)),
    count: store => tx(store, 'readonly', s => s.count()),
    all: store => tx(store, 'readonly', s => s.getAll()),
    clear: store => tx(store, 'readwrite', s => s.clear()),
  };
}
