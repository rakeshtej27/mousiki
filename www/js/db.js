// IndexedDB storage. Audio is copied into app storage so it plays offline on every platform.
let opening;
function open() {
  opening ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('mousiki', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('tracks', { keyPath: 'id' });
      req.result.createObjectStore('blobs');
      req.result.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = null; reject(req.error); };
  });
  return opening;
}

async function tx(stores, mode, run) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const req = run(t);
    t.oncomplete = () => resolve(req?.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

export const get = (key, fallback) => tx('kv', 'readonly', (t) => t.objectStore('kv').get(key)).then((v) => v ?? fallback);
export const set = (key, value) => tx('kv', 'readwrite', (t) => t.objectStore('kv').put(value, key));
export const allTracks = () => tx('tracks', 'readonly', (t) => t.objectStore('tracks').getAll());
export const getBlob = (id) => tx('blobs', 'readonly', (t) => t.objectStore('blobs').get(id));
export const addTrack = (meta, blob) => tx(['tracks', 'blobs'], 'readwrite', (t) => {
  t.objectStore('tracks').put(meta);
  t.objectStore('blobs').put(blob, meta.id);
});
export const removeTrack = (id) => tx(['tracks', 'blobs'], 'readwrite', (t) => {
  t.objectStore('tracks').delete(id);
  t.objectStore('blobs').delete(id);
});
