// Daily backup without anyone remembering.
// - Inside the app: a copy for each day (newest 14), refreshed after every save.
// - As a file: on a PC with a chosen folder (e.g. a USB drive), today's file is rewritten after every save, no tap.
//   A folder inside Google Drive (Drive for desktop) puts it in the owner's Drive. Without a folder, one file is downloaded
//   on the first open of each day, except on phones that share the register: there the computer keeps the files.
import * as store from './store.js';
import { makeBackup, readBackup, summary, dayKey } from './ledger.js';
import { app, setSetting, reload, uid } from './state.js';

const fname = day => `jabreshwar-backup-${day}.json`;
export const canFolder = () => 'showDirectoryPicker' in window;
export const byComputer = () => !!app.db.settings.cloud?.linked && !app.db.settings.backupDir && (!canFolder() || matchMedia('(pointer: coarse)').matches);
const settings = () => app.db.settings.backup || {};
const save = patch => setSetting('backup', {...settings(), ...patch});

export function status(){
  const b = settings(), last = b.lastFileAt;
  const days = last ? (Date.now() - new Date(last).getTime()) / 864e5 : Infinity;
  return {last, via: b.via, folderName: b.folderName, needsTap: !!app.needsTap, level: days <= 1 ? 'ok' : days <= 3 ? 'warn' : 'bad'};
}

async function toFolder(json, name, interactive){
  const h = app.db.settings.backupDir;
  if (!h) return false;
  try {
    let p = await h.queryPermission({mode: 'readwrite'});
    if (p !== 'granted' && interactive) p = await h.requestPermission({mode: 'readwrite'});
    if (p !== 'granted') { app.needsTap = true; return false; }
    const w = await (await h.getFileHandle(name, {create: true})).createWritable();
    await w.write(json); await w.close();
    app.needsTap = false;
    return true;
  } catch { app.needsTap = true; return false; } // folder unplugged or removed
}
function toDownloads(json, name){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// mode: 'save' after each entry, 'daily' on first open of the day, 'tap' when the user presses Back up now
export async function run(mode){
  const day = dayKey(new Date()), json = JSON.stringify(makeBackup(app.db));
  await store.snapshot(day, json);
  if (await toFolder(json, fname(day), mode === 'tap')) return save({lastFileAt: new Date().toISOString(), via: 'folder'});
  // a download cannot be confirmed (the phone may ask first), so it is reported as "sent to Downloads", not as saved
  if (mode === 'tap' || (mode === 'daily' && !app.db.settings.backupDir && !byComputer())) { toDownloads(json, fname(day)); return save({lastFileAt: new Date().toISOString(), via: 'download'}); }
}
async function checkFolder(){
  const h = app.db.settings.backupDir;
  if (!h) return;
  try { app.needsTap = (await h.queryPermission({mode: 'readwrite'})) !== 'granted'; } catch { app.needsTap = true; }
}
export async function daily(){
  const today = dayKey(new Date());
  if (settings().lastDailyDay === today) return checkFolder();
  await save({lastDailyDay: today});
  await run('daily');
}
export async function chooseFolder(){
  const h = await window.showDirectoryPicker({id: 'jj-backup', mode: 'readwrite'});
  await setSetting('backupDir', h);
  await save({folderName: h.name});
  await run('tap');
}

export async function readFile(file){
  const data = readBackup(JSON.parse(await file.text())); // throws on a foreign or broken file
  return {data, theirs: summary(data), ours: summary(app.db)};
}
// keep what is on the device now, inside the app and as a file, so replacing it can be undone
export async function keepNow(){
  const d = new Date(), now = JSON.stringify(makeBackup(app.db)), stamp = `${dayKey(d)}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  await store.snapshot('before-restore-' + stamp, now);
  if (!await toFolder(now, `jabreshwar-before-restore-${stamp}.json`, true)) toDownloads(now, `jabreshwar-before-restore-${stamp}.json`);
}
export async function restore(data){
  await keepNow();
  await store.replaceAll(data);
  await reload();
  if (!app.db.settings.reg) await setSetting('reg', uid()); // a backup made before registers had an id
}
export async function copies(){
  return (await store.snapshots()).map(s => { try { const data = readBackup(JSON.parse(s.json)); return {...s, data, sum: summary(data)}; } catch { return null; } }).filter(Boolean);
}
export async function persist(){
  if (!navigator.storage?.persist) return false;
  return (await navigator.storage.persisted()) || navigator.storage.persist();
}
