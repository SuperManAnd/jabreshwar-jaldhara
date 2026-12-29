// Saving the register in the shop's own Google Drive and combining every device's entries. There is no server of ours.
// Each device writes only its own files and reads everyone's (js/merge.js has the rules). The app never waits for Google:
// entries are saved on the device first, and go to Drive when there is internet and a sign-in.
import { GOOGLE_CLIENT_ID } from './config.js';
import * as store from './store.js';
import * as backup from './backup.js';
import * as M from './merge.js';
import { APP, STORES, dayKey, makeBackup } from './ledger.js';
import { app, chan, setSetting, refresh, reload } from './state.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file'; // only files this app made, nothing else in the Drive
const FILES = 'https://www.googleapis.com/drive/v3/files', UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder', KEEP_DAYS = 30;
const err = code => Object.assign(new Error(code), {code});

export const configured = () => !!GOOGLE_CLIENT_ID;
export const conf = () => app.db?.settings.cloud; // {email, seen, pushed, claimed, lastAt, clock}
let state = '', changed = 0, busy = false, again = false, last = 0, timer;
const show = s => { state = s; app.hooks.cloud?.(); };
export function status(){
  const c = conf();
  if (!c) return {state: 'off', waiting: 0};
  const waiting = STORES.reduce((n, s) => n + app.db[s].filter(r => r.dev === app.db.settings.device && r.upd > c.lastAt).length, 0);
  return {state: state || 'tap', waiting, email: c.email, lastAt: c.lastAt, clock: c.clock};
}

// ---- Google sign-in: a token for about an hour, kept only while this window lives ----
let token = null, gis;
try { token = JSON.parse(sessionStorage.getItem('jj-google')); } catch { /* sign in again */ }
const hasToken = () => token && Date.now() < token.until;
const forget = () => { token = null; sessionStorage.removeItem('jj-google'); };
// Loaded ahead of the tap, so the sign-in window opens straight from the tap and is not blocked.
export function prepare(){
  return gis ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.onload = ok;
    s.onerror = () => { gis = null; s.remove(); no(err('offline')); };
    document.head.append(s);
  });
}
async function signIn(email){
  await prepare();
  const {oauth2} = window.google.accounts;
  return new Promise((ok, no) => oauth2.initTokenClient({client_id: GOOGLE_CLIENT_ID, scope: SCOPE, ...(email ? {login_hint: email} : {}),
    callback: r => {
      if (r.error || !oauth2.hasGrantedAllScopes(r, SCOPE)) return no(err('denied'));
      token = {value: r.access_token, until: Date.now() + (Number(r.expires_in) - 60) * 1000};
      sessionStorage.setItem('jj-google', JSON.stringify(token)); ok();
    },
    error_callback: () => no(err('closed'))}).requestAccessToken({prompt: email ? '' : 'select_account'}));
}

// ---- Drive ----
async function api(url, opt = {}){
  let r;
  try { r = await fetch(url, {...opt, headers: {Authorization: 'Bearer ' + token.value, ...opt.headers}}); } catch { throw err('offline'); }
  if (r.ok) return r;
  if (r.status === 401) { forget(); throw err('tap'); }
  throw err(/storageQuotaExceeded/.test(await r.text()) ? 'full' : 'error');
}
async function list(){
  const out = []; let pageToken = '';
  do {
    const j = await (await api(FILES + '?' + new URLSearchParams({q: "trashed = false and appProperties has { key='jj' and value='1' }", pageSize: '1000',
      fields: 'nextPageToken,files(id,md5Checksum,createdTime,appProperties)', ...(pageToken ? {pageToken} : {})}))).json();
    out.push(...j.files); pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}
const read = async f => { const r = await api(`${FILES}/${f.id}?alt=media`); try { return await r.json(); } catch { return null; } };
// A new file (meta) or new content for one of ours (id). Resumable, because a yearly backup can pass the 5 MB limit of a simple upload.
async function write(id, meta, body){
  const start = await api(`${UPLOAD}${id ? '/' + id : ''}?uploadType=resumable&fields=id,md5Checksum,modifiedTime`,
    {method: id ? 'PATCH' : 'POST', headers: {'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/json'}, body: JSON.stringify(id ? {} : meta)});
  return (await api(start.headers.get('Location'), {method: 'PUT', headers: {'Content-Type': 'application/json'}, body})).json();
}
const prop = (f, k) => f.appProperties?.[k];
async function folder(files){
  const f = files.find(x => prop(x, 'kind') === 'folder');
  if (f) return f.id;
  const r = await api(FILES + '?fields=id', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name: 'Jabreshwar Jaldhara register', mimeType: FOLDER, appProperties: {jj: '1', kind: 'folder'}})});
  return (await r.json()).id;
}

// ---- one round: read what is new, combine, write our own parts ----
async function round(){
  const c = conf(), {device, reg} = app.db.settings, files = await list();
  let parts = files.filter(f => prop(f, 'kind') === 'part');
  if (parts.some(f => prop(f, 'reg') !== reg)) throw err('other-register');
  // files we knew are gone (someone emptied the folder): start over, and take over whatever no file holds any more
  const ids = new Set(parts.map(f => f.id)), lost = Object.keys(c.seen).some(id => !ids.has(id));
  const seen = lost ? {} : {...c.seen}, pushed = lost ? {} : {...c.pushed}, first = lost || !c.claimed;
  const fresh = parts.filter(f => seen[f.id] !== f.md5Checksum);
  const got = await Promise.all(fresh.map(read)), good = got.filter(p => M.validPart(p, reg));
  changed += await store.mergeIn(good);
  fresh.forEach((f, i) => { if (good.includes(got[i])) seen[f.id] = f.md5Checksum; });
  let raw = await store.loadAll();
  const joins = M.duplicates(raw).map(r => ({...r, upd: M.stamp(r.upd), dev: device}));
  if (joins.length) { await store.putAll({customers: joins}); changed += joins.length; }
  if (first && good.length === got.length) await store.putAll(M.unshared(raw, good, device));

  await reload(); // from here on the app works with the combined records; who is signed in and the screen follow after sending
  raw = await store.loadAll();
  let dir, clock = c.clock;
  const add = async (name, props, body) => write(null, {name, parents: [dir ??= await folder(files)], appProperties: {jj: '1', reg, ...props}}, body);
  const mine = M.partsOf(raw, device);
  for (const [part, data] of Object.entries(mine)) {
    const sig = M.signature(data), old = parts.find(f => prop(f, 'dev') === device && prop(f, 'part') === part);
    if (old && pushed[part] === sig) continue;
    const body = JSON.stringify(M.makePart(reg, device, part, data));
    const f = old ? await write(old.id, null, body) : await add(`register-${part}-${device}.json`, {kind: 'part', dev: device, part}, body);
    seen[f.id] = f.md5Checksum; pushed[part] = sig;
    clock = Math.abs(Date.now() - Date.parse(f.modifiedTime)) > 10 * 60e3; // Google's clock against this device's
  }
  const top = STORES.flatMap(s => raw[s]).reduce((m, r) => r.dev === device && r.upd > m ? r.upd : m, new Date(last).toISOString());

  // a full dated copy, the same file as the normal backup, once a day by whichever device comes first
  const today = dayKey(new Date()), daily = files.filter(f => prop(f, 'kind') === 'daily');
  if (!daily.some(f => prop(f, 'day') === today)) await add(`jabreshwar-backup-${today}.json`, {kind: 'daily', day: today}, JSON.stringify(makeBackup(app.db)));
  const oldest = dayKey(new Date(Date.now() - KEEP_DAYS * 864e5));
  for (const f of daily) if (prop(f, 'day') < oldest) await api(`${FILES}/${f.id}`, {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: '{"trashed":true}'});

  if (conf()) await setSetting('cloud', {...c, seen, pushed, claimed: true, lastAt: top, clock}); // unless it was disconnected meanwhile
  if (good.length < got.length) throw err('bad-file');
}
export async function sync(){
  if (!conf()) return;
  if (busy) { again = true; return; }
  if (!navigator.onLine) return show('offline');
  if (!hasToken()) return show('tap');
  busy = true; again = false; last = Date.now(); show('busy');
  try {
    // only one window of this device talks to Drive at a time
    await navigator.locks.request('jj-sync', {ifAvailable: true}, lock => lock && round());
    show('ok');
  } catch (e) { if (!e.code) console.error(e); show(e.code || 'error'); }
  // also when sending failed: someone the owner has blocked must be signed out, in every window, as soon as this device knows
  const me = app.user && app.db.settings.users?.find(u => u.id === app.user.id);
  if (changed || (app.user && (!me || me.off))) try { if (changed) chan?.postMessage('changed'); await refresh(); changed = 0; } catch (e) { console.error(e); }
  busy = false;
  if (again) soon();
}
export const soon = () => { clearTimeout(timer); timer = setTimeout(sync, 1500); };
export const tick = () => { if (Date.now() - last > 60e3) sync(); };
export function start(){
  if (!conf()) return;
  prepare().catch(() => {}); sync();
}
window.addEventListener('online', () => sync());
window.addEventListener('offline', () => conf() && show('offline'));
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

// ---- connecting this device; must start from a tap ----
export async function connect(replace = false){
  const c = conf();
  if (!hasToken()) await signIn(c?.email);
  const email = (await (await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json()).user.emailAddress;
  if (c && email !== c.email) { forget(); throw err('wrong-account'); }
  if (!c) {
    const parts = (await list()).filter(f => prop(f, 'kind') === 'part').sort((a, b) => a.createdTime < b.createdTime ? -1 : 1);
    const isNew = !app.db.settings.users?.length;
    if (isNew && !parts.length) { forget(); throw err('no-register'); }
    if (parts.length && !parts.some(f => prop(f, 'reg') === app.db.settings.reg)) {
      if (!isNew && !replace) throw err('other-register');
      await adopt(parts, isNew);
    }
    await setSetting('cloud', {email, seen: {}, pushed: {}, claimed: false, lastAt: '', clock: false});
  }
  await sync();
}
// Make this device a copy of the register that is in Google. What was here is kept as a backup first.
async function adopt(parts, isNew){
  const reg = prop(parts[0], 'reg'), got = await Promise.all(parts.filter(f => prop(f, 'reg') === reg).map(read));
  if (!got.every(p => M.validPart(p, reg))) throw err('bad-file');
  const db = M.mergeDb(M.empty(), got);
  if (!db.settings.users?.some(u => u.role === 'owner')) throw err('no-register');
  if (!isNew) await backup.keepNow();
  await store.replaceAll({...db, settings: {...db.settings, reg}});
  await reload();
}
export async function disconnect(){
  if (hasToken()) window.google?.accounts.oauth2.revoke?.(token.value, () => {});
  forget(); state = ''; await setSetting('cloud', undefined); app.hooks.cloud?.();
}
