/* FACE CAPTURE STUDIO: this session's takes, kept in this browser (IndexedDB) so a reload or a closed tab does not
   lose them. Nothing here leaves the device. "Withdraw and clear" deletes all of it; files already saved to disk stay
   wherever the performer put them. When IndexedDB is unavailable (private window, blocked storage) the takes live in
   memory only and the page says so. */

const DB = 'mcc-face-studio';
const VERSION = 1;
const STORE = 'takes';

// Preserve call order even if opening a database or completing a write is slow.
// In particular, withdrawal must clear after every save already in progress.
let writes = Promise.resolve();
function write(fn) {
  const next = writes.catch(() => {}).then(() => run('readwrite', fn));
  writes = next;
  return next;
}

function open() {
  return new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB, VERSION); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'kind' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
  });
}

function run(mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    let out;
    tx.oncomplete = () => { db.close(); resolve(out); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error); };
    out = fn(tx.objectStore(STORE));
  }));
}

export async function available() {
  try { await run('readonly', () => null); return true; } catch (e) { return false; }
}

export function saveTake(take) {
  return write((s) => { s.put(take); });
}

export function deleteTake(kind) {
  return write((s) => { s.delete(kind); });
}

export async function loadTakes() {
  let req;
  await run('readonly', (s) => { req = s.getAll(); });
  const out = {};
  for (const t of req.result || []) if (t && t.kind && t.blob) out[t.kind] = t;
  return out;
}

export function clearAll() {
  return write((s) => { s.clear(); });
}
