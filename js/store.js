// IndexedDB storage. Every record is kept; the app loads all of it into memory at start.
import { STORES } from './ledger.js';
import { SHARED, mergeSettings, newer, pick } from './merge.js';

const NAME = 'jabreshwar-register', VERSION = 1;
let dbp;
export function open(){
  return dbp ??= new Promise((ok, fail) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      for (const s of STORES) r.result.createObjectStore(s, {keyPath: 'id'});
      r.result.createObjectStore('settings');
      r.result.createObjectStore('snapshots', {keyPath: 'day'});
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
const done = tx => new Promise((ok, fail) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => fail(tx.error); });
const req = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

export async function loadAll(){
  const idb = await open(), tx = idb.transaction([...STORES, 'settings'], 'readonly'), db = {settings: {}};
  for (const s of STORES) db[s] = await req(tx.objectStore(s).getAll());
  const st = tx.objectStore('settings'), keys = await req(st.getAllKeys()), vals = await req(st.getAll());
  keys.forEach((k, i) => db.settings[k] = vals[i]);
  return db;
}
export async function put(store, rec){ const tx = (await open()).transaction(store, 'readwrite'); tx.objectStore(store).put(rec); await done(tx); }
export async function putAll(byStore){
  const tx = (await open()).transaction(STORES, 'readwrite');
  for (const [s, list] of Object.entries(byStore)) for (const r of list) tx.objectStore(s).put(r);
  await done(tx);
}
export async function setSetting(key, value){ const tx = (await open()).transaction('settings', 'readwrite'); tx.objectStore('settings').put(value, key); await done(tx); }

// Restore: replace every record in one transaction, so a failure leaves the old data untouched.
export async function replaceAll(db){
  const {backupDir, device} = (await loadAll()).settings; // these stay with this device
  const tx = (await open()).transaction([...STORES, 'settings'], 'readwrite');
  for (const s of STORES) { const os = tx.objectStore(s); os.clear(); for (const r of db[s]) os.put(r); }
  const st = tx.objectStore('settings'); st.clear();
  for (const [k, v] of Object.entries(db.settings)) st.put(v, k);
  if (backupDir) st.put(backupDir, 'backupDir');
  if (device) st.put(device, 'device');
  await done(tx);
}

// Take in other devices' records. Compared inside the transaction, so an entry saved meanwhile is never overwritten by an older one.
export async function mergeIn(parts){
  if (!parts.length) return 0;
  const tx = (await open()).transaction([...STORES, 'settings'], 'readwrite'), st = tx.objectStore('settings'), mine = {};
  let changed = 0;
  for (const s of STORES) for (const r of pick(parts.flatMap(p => p.data[s] ?? []))) {
    const os = tx.objectStore(s);
    if (newer(r, await req(os.get(r.id)))) { os.put(r); changed++; }
  }
  for (const k of SHARED) mine[k] = await req(st.get(k));
  const next = parts.reduce((a, p) => p.data.settings ? mergeSettings(a, p.data.settings) : a, mine);
  if (JSON.stringify(next) !== JSON.stringify(mine)) { changed++; for (const k of SHARED) if (next[k] !== undefined) st.put(next[k], k); }
  await done(tx);
  return changed;
}

// The automatic copy inside the app: one per day, newest 14 kept.
export async function snapshot(day, json){
  const tx = (await open()).transaction('snapshots', 'readwrite'), os = tx.objectStore('snapshots');
  os.put({day, at: new Date().toISOString(), json});
  const keys = (await req(os.getAllKeys())).sort();
  const days = keys.filter(k => /^\d{4}-/.test(k)), before = keys.filter(k => k.startsWith('before-restore-'));
  for (const d of [...days.slice(0, Math.max(0, days.length - 14)), ...before.slice(0, Math.max(0, before.length - 5))]) os.delete(d);
  await done(tx);
}
export async function snapshots(){ const tx = (await open()).transaction('snapshots'); return (await req(tx.objectStore('snapshots').getAll())).sort((a, b) => b.day < a.day ? -1 : 1); }
