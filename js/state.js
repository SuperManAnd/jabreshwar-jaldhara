// App state, screen registry and the one place records are written.
import * as store from './store.js';
import { STORES } from './ledger.js';
import { stamp, view } from './merge.js';

export const app = {db: null, user: null, last: '', screen: 'home', arg: null, F: null, hooks: {}};
export const S = {};   // screens: name -> (arg) => html
export const A = {};   // click actions: data-a="name" -> (dataset, element)
export const IN = {};  // input handlers: data-in="name" -> (element)

const NAV_OF = {flow: 'home', saved: 'home', customer: 'customers', newcust: 'customers', editcust: 'customers', copies: 'settings', bill: 'customers'};
export function go(screen, arg){
  app.screen = screen; app.arg = arg;
  const m = document.getElementById('main');
  m.innerHTML = S[screen](arg);
  const tab = NAV_OF[screen] || screen;
  document.querySelectorAll('#nav button').forEach(b => b.dataset.go === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  window.scrollTo(0, 0); m.focus({preventScroll: true});
}
export function redraw(){ const y = window.scrollY; go(app.screen, app.arg); window.scrollTo(0, y); }

export const uid = () => crypto.randomUUID();
export const chan = 'BroadcastChannel' in self ? new BroadcastChannel('jabreshwar-register') : null;
export const isOwner = () => app.user?.role === 'owner';
// Who is signed in: until the window closes (at most 12 hours), or on someone's own device until they sign out.
// The password's hash goes with it, so changing the password signs out every other device.
const kept = box => { try { return JSON.parse(box.getItem('jj-user')); } catch { return null; } };
export function remember(u, stay = kept(localStorage)?.id === u.id){
  const me = JSON.stringify({id: u.id, h: u.hash, at: Date.now()});
  app.user = u; sessionStorage.setItem('jj-user', me);
  if (stay) localStorage.setItem('jj-user', me); else localStorage.removeItem('jj-user');
}
export const forgetUser = () => { sessionStorage.removeItem('jj-user'); localStorage.removeItem('jj-user'); chan?.postMessage('signout'); if (app.user) location.reload(); };
export function remembered(){
  const s = kept(sessionStorage), fits = m => m && app.db.settings.users.find(u => u.id === m.id && u.hash === m.h && !u.off && u.role !== 'driver');
  return (s && Date.now() - s.at < 12 * 36e5 && fits(s)) || fits(kept(localStorage)) || null;
}
// A driver is only a name to pick when an entry is saved: no password, so no way in.
export const drivers = () => (app.db.settings.users || []).filter(u => u.role === 'driver' && !u.off);

// Every change made here gets a later time than the one before, even if this device's clock is set back, so none is missed when sending.
export const nextStamp = prev => (app.last = stamp(prev > app.last ? prev : app.last));

let writes = 0;
export async function reload(){
  let raw, seen;
  do { seen = writes; raw = await store.loadAll(); } while (seen !== writes); // something was saved while reading: read again, so it is not missing on screen
  app.db = view(raw);
  app.last = STORES.flatMap(s => raw[s]).reduce((m, r) => r.dev === raw.settings.device && r.upd > m ? r.upd : m, app.last);
  if (app.F?.cust) app.F.cust = app.db.alias(app.F.cust); // the customer may have been joined with an earlier one
  if (app.screen === 'customer') app.arg = app.db.alias(app.arg);
  app.hooks.name?.(); // the shop's name may have been changed on another device
}
// Records changed underneath the screen: another window saved, or another device's entries came in.
export async function refresh(){
  await reload();
  if (!app.user) return;
  const u = app.db.settings.users?.find(x => x.id === app.user.id);
  if ((!u || u.off) && kept(localStorage)?.id === app.user.id) localStorage.removeItem('jj-user'); // blocked: Allow again must ask for the password
  if (!u || u.off || ![app.user.hash, app.newHash].includes(u.hash)) { sessionStorage.removeItem('jj-user'); return location.reload(); } // the password was changed: on another device it is asked for, in another window here it is not
  app.user = u;
  const typing = document.activeElement?.matches('input, select') || document.getElementById('dlg').open;
  if (!typing && ['home', 'customer', 'bookings', 'accounts'].includes(app.screen)) redraw();
}

async function saved(){
  chan?.postMessage('changed'); // other open windows reload their copy
  try { await app.hooks.afterSave?.(); }
  catch (e) { console.error(e); app.hooks.backupFailed?.(); } // the record is saved; only the backup copy failed
}
export async function commit(storeName, rec){
  rec.at ??= new Date().toISOString();
  rec.by ??= app.user?.id ?? '';
  rec.upd = nextStamp(app.db[storeName].find(x => x.id === rec.id)?.upd); rec.dev = app.db.settings.device;
  await store.put(storeName, rec); writes++;
  const arr = app.db[storeName], i = arr.findIndex(x => x.id === rec.id);
  if (i >= 0) arr[i] = rec; else arr.push(rec);
  await saved();
  return rec;
}
export async function setSetting(key, value){ await store.setSetting(key, value); writes++; app.db.settings[key] = value; }
// Settings every device shares are merged into the stored ones, so what has just arrived from another device is kept.
export async function saveShared(settings){
  await store.mergeIn([{data: {settings}}]);
  await reload();
  await saved();
}
export async function saveUser(u){
  const rec = {...u, upd: stamp(app.db.settings.users?.find(x => x.id === u.id)?.upd)};
  if (rec.id === app.user?.id) app.newHash = rec.hash; // this person's own new password: an entry arriving at this moment must not sign them out
  await saveShared({users: [rec]});
  return rec;
}
