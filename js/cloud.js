// One shared register in the shop's own Firebase database, so a new entry shows on every device within seconds.
// Each device writes only its own versions of records and reads everyone's (js/merge.js has the rules). The app never
// waits for the internet: entries are saved on the device first and are sent when there is a connection.
import { GOOGLE_CLIENT_ID, FIREBASE_KEY, FIREBASE_DB } from './config.js';
import * as store from './store.js';
import * as backup from './backup.js';
import * as M from './merge.js';
import { app, chan, forgetUser, nextStamp, refresh, reload, setSetting, uid } from './state.js';

const NOW = {'.sv': 'timestamp'}, BATCH = 300, WAITING = 'jj-signin'; // NOW: the database fills in its own clock
const err = (code, status) => Object.assign(new Error(code), {code, status});

export const configured = () => !!(GOOGLE_CLIENT_ID && FIREBASE_KEY && FIREBASE_DB);
const link = () => app.db?.settings.cloud; // {uid, email, refresh, linked, cursor, lastAt, sig, claimed}
export const conf = () => link()?.linked ? link() : undefined;
export const halfway = () => !!link() && !link().linked; // back from Google, not joined to a register yet
const save = patch => setSetting('cloud', {...link(), ...patch});
let state = '', changed = 0, busy = false, again = false, last = 0, okAt = 0, clock = false, cutting = false, timer;
const show = s => { state = s; app.hooks.cloud?.(); };
export function status(){
  const c = conf();
  if (!c) return {state: 'off', waiting: 0};
  const waiting = M.outgoing(app.db, app.db.settings.device, c.lastAt).length + (M.signature(M.shared(app.db.settings)) === c.sig ? 0 : 1); // the last one: users and prices
  return {state: state || 'busy', waiting, email: c.email, okAt, clock};
}

async function net(url, opt){
  let r;
  try { r = await fetch(url, {...opt, signal: AbortSignal.timeout(60e3)}); } catch { throw err('offline'); }
  if (!r.ok) throw Object.assign(err('error', r.status), {text: await r.text().catch(() => '')});
  return r.status === 204 ? null : r.json();
}

// ---- signing in: Google once on each device, then it stays connected ----
const claims = jwt => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
const here = () => new URL('.', location.href).href;
let id = null; // {token, until}: lasts an hour and is renewed without anyone noticing
function keep(token, seconds){
  id = {token, until: Date.now() + (Number(seconds) - 120) * 1000};
  clock = Math.abs(Date.now() - claims(token).iat * 1000) > 10 * 60e3; // the server's clock against this device's
}
async function idToken(){
  if (id && Date.now() < id.until) return id.token;
  const refresh = link()?.refresh; // none: disconnected a moment ago, or cut off
  if (!refresh) throw err('tap');
  let j;
  try { j = await net(`https://securetoken.googleapis.com/v1/token?key=${FIREBASE_KEY}`, {method: 'POST', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: refresh})}); }
  catch (e) { throw e.status === 400 ? err('tap') : e; } // the account was switched off or removed: only a new sign-in helps
  if (!link()) throw err('tap');
  keep(j.id_token, j.expires_in);
  if (j.refresh_token !== refresh) await save({refresh: j.refresh_token});
  return id.token;
}
// The whole page goes to Google and comes back, because an installed app on an iPhone handles that better than a pop-up.
function signIn(){
  if (!navigator.onLine) throw err('offline');
  const w = {state: uid(), nonce: uid()};
  localStorage.setItem(WAITING, JSON.stringify(w));
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({client_id: GOOGLE_CLIENT_ID, redirect_uri: here(), response_type: 'id_token', scope: 'openid email', prompt: 'select_account', ...w}));
  return new Promise((_, no) => setTimeout(() => no(err('closed')), 30e3)); // still here: Google's page did not open, or was closed again
}
// Called at every start: true when this start is the way back from Google.
export async function returned(){
  const h = new URLSearchParams(location.hash.slice(1)), w = JSON.parse(localStorage.getItem(WAITING));
  if (!h.has('state')) return false;
  localStorage.removeItem(WAITING); history.replaceState(null, '', location.pathname);
  if (h.get('state') !== w?.state) throw err('closed'); // not the trip this device is waiting for
  const token = h.get('id_token');
  if (!token) throw err('closed');
  if (claims(token).nonce !== w.nonce) throw err('error');
  const r = await net(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${FIREBASE_KEY}`, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({postBody: String(new URLSearchParams({id_token: token, providerId: 'google.com'})), requestUri: here(), returnSecureToken: true})});
  if (conf() && conf().uid !== r.localId) throw err('wrong-account');
  await save({uid: r.localId, email: r.email, refresh: r.refreshToken});
  keep(r.idToken, r.expiresIn);
  return true;
}

// ---- the database: shops/<account>/ {info, last, rec/<device~store~id>: {t: server time, j: the record as text}} ----
async function db(path, params, opt){
  const account = link()?.uid, q = new URLSearchParams({...params, auth: await idToken()});
  try { return await net(`${FIREBASE_DB}/shops/${account}${path}.json?${q}`, opt); }
  catch (e) { if (e.status === 401) id = null; throw e; }
}
// Reads a few seconds back as well: if the server's clock ever steps back a little, no entry may be missed.
async function read(cursor){
  let rows;
  try { rows = Object.values(await db('/rec', {orderBy: '"t"', startAt: Math.max(0, cursor - 10e3)}) ?? {}); }
  catch (e) { throw e.status === 401 && /denied/i.test(e.text) ? err('cut') : e; } // the owner disconnected every device: see cutOff
  return {...M.unpack(rows.map(r => r.j)), n: rows.length, cursor: rows.reduce((m, r) => Math.max(m, r.t), cursor)};
}
async function send(rows){
  for (let i = 0; i < rows.length; i += BATCH) {
    const body = {last: NOW}; // `last` is the doorbell every device listens to
    for (const x of rows.slice(i, i + BATCH)) body['rec/' + x.key] = {t: NOW, j: M.pack(x.s, x.r)};
    await db('', {print: 'silent'}, {method: 'PATCH', body: JSON.stringify(body)});
  }
}
// The rules let the first register in and refuse any other one after that.
async function claim(){
  try { await db('/info', {}, {method: 'PUT', body: JSON.stringify({reg: app.db.settings.reg})}); }
  catch (e) { throw e.status === 401 ? err('other-register') : e; }
}

// ---- one round: take in what is new, then send what this device changed ----
async function round(){
  const {device} = app.db.settings;
  let c = conf(), got = await read(c.cursor);
  if (c.cursor && !got.n) { c = {...c, cursor: 0, lastAt: '', sig: '', claimed: false}; await claim(); got = await read(0); } // someone emptied the database: every device puts back what it has
  changed += await store.mergeIn(got.parts);
  const joins = M.duplicates(await store.loadAll()).map(r => ({...r, upd: nextStamp(r.upd), dev: device}));
  if (joins.length) { await store.putAll({customers: joins}); changed += joins.length; }
  if (!c.claimed && !got.bad) await store.putAll(M.unshared(await store.loadAll(), got.parts, device));

  await reload(); // from here on the app works with the combined records; who is signed in and the screen follow after sending
  const raw = await store.loadAll(), out = M.outgoing(raw, device, c.lastAt), mine = M.shared(raw.settings), sig = M.signature(mine);
  const lastAt = out.reduce((m, x) => x.r.upd > m ? x.r.upd : m, c.lastAt);
  if (sig !== c.sig) out.push({key: M.keyOf(device, 'settings'), s: 'settings', r: mine});
  await send(out);
  // an unreadable record is asked for again until this app is new enough to understand it
  if (conf()) await save({cursor: got.bad ? c.cursor : got.cursor, lastAt, sig, claimed: c.claimed || !got.bad}); // unless it was disconnected meanwhile
  if (got.bad) throw err('bad-file');
}
export async function sync(){
  if (!conf() || cutting) return;
  if (busy) { again = true; return; }
  if (!navigator.onLine) return show('offline');
  busy = true; again = false; last = Date.now();
  if (status().waiting) show('busy');
  try {
    await navigator.locks.request('jj-sync', () => conf() && round()); // one window of this device at a time
    okAt = Date.now(); show('ok');
  } catch (e) {
    if (!e.code) console.error(e);
    if (e.code === 'cut' && conf() && !cutting) { id = null; await save({refresh: ''}); forgetUser(); } // once: whoever signs in to the app again sees the Connect button
    show(e.code === 'cut' ? 'tap' : e.code || 'error');
  }
  // also when sending failed: someone the owner has blocked must be signed out, in every window, as soon as this device knows
  const me = app.user && app.db.settings.users?.find(u => u.id === app.user.id);
  if (changed || (app.user && (!me || me.off))) try {
    if (changed) chan?.postMessage('changed');
    await refresh(); changed = 0;
    await backup.run('save'); // so the backup folder also gets the entries made on other devices
  } catch (e) { console.error(e); }
  busy = false;
  if (again) return soon();
  if (state === 'ok') listen();
}
export const soon = () => { clearTimeout(timer); timer = setTimeout(sync, 200); };

// ---- the doorbell: the database tells this device the moment anyone has sent something ----
let bell = null, beat = 0;
const hush = () => { bell?.close(); bell = null; };
async function listen(){
  if (bell || !conf()) return;
  const mine = bell = {close(){}}; // so a second call does not open another one while waiting for the token
  let s;
  try { s = new EventSource(`${FIREBASE_DB}/shops/${link().uid}/last.json?auth=${await idToken()}`); } catch { if (bell === mine) bell = null; return; }
  if (bell !== mine) return s.close();
  bell = s; beat = Date.now();
  const lost = wait => { if (bell === s) { hush(); setTimeout(sync, wait); } };
  s.addEventListener('put', () => { beat = Date.now(); sync(); });
  s.addEventListener('keep-alive', () => { beat = Date.now(); });
  s.addEventListener('auth_revoked', () => { id = null; lost(300); }); // after an hour: comes back with a new token
  s.addEventListener('cancel', () => lost(5000)); s.onerror = () => lost(5000);
}
// The database gives a sign of life every 30 seconds. Without one the line is dead, for example after the phone slept.
const wake = () => { if (state === 'tap') return; if (Date.now() - beat > 75e3) hush(); if (!bell || Date.now() - last > 5 * 60e3) sync(); };
export const tick = wake, start = sync;
window.addEventListener('online', () => { hush(); sync(); });
window.addEventListener('offline', () => { hush(); if (conf()) show('offline'); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && conf()) { wake(); sync(); } });
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); }); // came back from Google with the Back button

// ---- connecting this device ----
export async function connect(replace = false){
  const c = link();
  if (!c || state === 'tap') return signIn();
  if (!c.linked) {
    const info = await db('/info'), isNew = !app.db.settings.users?.length;
    if (isNew && !info) { await disconnect(); throw err('no-register'); }
    if (info && info.reg !== app.db.settings.reg) {
      if (!isNew && !replace) throw err('other-register');
      await adopt(info.reg, isNew);
    } else { await claim(); await save({linked: true, cursor: 0, lastAt: '', sig: '', claimed: false}); }
  }
  await sync();
}
// Make this device a copy of the shared register. What was here is kept as a backup first.
async function adopt(reg, isNew){
  const c = link(), got = await read(0);
  if (got.bad) throw err('bad-file');
  const all = M.mergeDb(M.empty(), got.parts);
  if (!all.settings.users?.some(u => u.role === 'owner')) throw err('no-register');
  if (!isNew) await backup.keepNow();
  await store.replaceAll({...all, settings: {...all.settings, reg}});
  await reload();
  await setSetting('cloud', {...c, linked: true, cursor: got.cursor, lastAt: '', sig: '', claimed: true});
}
// For a lost phone or someone who left: the rules refuse every sign-in to Google made before this moment, also this device's own,
// so it goes straight back to Google. The others are signed out of the app and must connect again; what they had not sent stays on them.
export async function cutOff(){
  while (busy) await new Promise(r => setTimeout(r, 100)); // sync() would come straight back without sending anything
  await sync(); // first what the other devices still have to hear, such as a block
  if (status().waiting) throw err(state); // not sent: cutting off now would let someone just blocked back in
  cutting = true; hush(); // this device is refused too from here on, and must not take that for being cut off by someone else
  try { await db('/revokedAt', {}, {method: 'PUT', body: JSON.stringify(NOW)}); } catch (e) { cutting = false; sync(); throw e; }
  await new Promise(r => setTimeout(r, 1500)); // sign-in times are in whole seconds, and the new one must be later
  // The cut-off is done. If Google's page does not open now, this device is like the others: it shows Connect.
  try { await signIn(); } catch { cutting = false; id = null; await save({refresh: ''}); show('tap'); }
}
export async function disconnect(){
  hush(); id = null; state = ''; await setSetting('cloud', undefined); app.hooks.cloud?.();
}
