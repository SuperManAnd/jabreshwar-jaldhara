// Daily backup without anyone remembering.
// - Inside the app: a copy for each day (newest 14), refreshed after every save.
// - As a file: on a PC with a chosen folder (e.g. a USB drive), today's file is rewritten after every save, no tap.
//   A folder inside Google Drive (Drive for desktop) puts it in the owner's Drive. Without a folder, one file is downloaded
//   on the first open of each day, except on a phone or tablet that shares the register with a device that already makes them.
import * as store from './store.js';
import { makeBackup, readBackup, summary, dayKey } from './ledger.js';
import { stamp } from './merge.js';
import { app, setSetting, saveShared, reload, uid } from './state.js';

const fname = day => `register-backup-${day}.json`;
export const canFolder = () => 'showDirectoryPicker' in window && !matchMedia('(pointer: coarse)').matches; // a phone or tablet has no Google Drive folder to choose
// True while another device really makes the files: one that has not for 3 days is not counted on, and neither is one whose clock is far ahead.
export function byOther(){
  const {cloud, backupDir, device, saver} = app.db.settings;
  return !!cloud?.linked && !backupDir && !canFolder() && !!saver && saver.dev !== device && Math.abs(Date.now() - Date.parse(saver.upd)) < 3 * 864e5;
}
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

// Tells the other devices, once a day, that this one makes the files.
async function tell(day){
  if (settings().toldDay === day) return;
  await save({toldDay: day});
  const {device, saver} = app.db.settings;
  await saveShared({saver: {dev: device, upd: stamp(saver?.upd)}});
}
// mode: 'save' after each entry, 'daily' on first open of the day, 'tap' when the user presses Back up now
export async function run(mode){
  const day = dayKey(new Date()), json = JSON.stringify(makeBackup(app.db));
  await store.snapshot(day, json);
  if (await toFolder(json, fname(day), mode === 'tap')) { await save({lastFileAt: new Date().toISOString(), via: 'folder'}); return tell(day); }
  // a download cannot be confirmed (the phone may ask first), so it is reported as "sent to Downloads", not as saved
  if (mode === 'tap' || (mode === 'daily' && !app.db.settings.backupDir && !byOther())) {
    toDownloads(json, fname(day)); await save({lastFileAt: new Date().toISOString(), via: 'download'});
    if (mode === 'daily') await tell(day); // a single tap is no promise for tomorrow
  }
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
  if (!await toFolder(now, `register-before-restore-${stamp}.json`, true)) toDownloads(now, `register-before-restore-${stamp}.json`);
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
