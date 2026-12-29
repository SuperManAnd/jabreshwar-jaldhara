// App state, screen registry and the one place records are written.
import * as store from './store.js';
import { stamp, view } from './merge.js';

export const app = {db: null, user: null, screen: 'home', arg: null, F: null, hooks: {}};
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
// A driver is only a name to pick when an entry is saved: no password, so no way in.
export const drivers = () => (app.db.settings.users || []).filter(u => u.role === 'driver' && !u.off);

let writes = 0;
export async function reload(){
  let raw, seen;
  do { seen = writes; raw = await store.loadAll(); } while (seen !== writes); // something was saved while reading: read again, so it is not missing on screen
  app.db = view(raw);
  if (app.F?.cust) app.F.cust = app.db.alias(app.F.cust); // the customer may have been joined with an earlier one
  if (app.screen === 'customer') app.arg = app.db.alias(app.arg);
}
// Records changed underneath the screen: another window saved, or another device's entries came in from Google.
export async function refresh(){
  await reload();
  if (!app.user) return;
  const u = app.db.settings.users?.find(x => x.id === app.user.id);
  if (!u || u.off) { sessionStorage.removeItem('jj-user'); return location.reload(); } // the owner blocked this user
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
  rec.upd = stamp(app.db[storeName].find(x => x.id === rec.id)?.upd); rec.dev = app.db.settings.device;
  await store.put(storeName, rec); writes++;
  const arr = app.db[storeName], i = arr.findIndex(x => x.id === rec.id);
  if (i >= 0) arr[i] = rec; else arr.push(rec);
  await saved();
  return rec;
}
export async function setSetting(key, value){ await store.setSetting(key, value); writes++; app.db.settings[key] = value; }
// Users are shared between devices one by one: merged into the stored list, so a user who has just arrived from another device is kept.
export async function saveUser(u){
  const rec = {...u, upd: stamp(app.db.settings.users?.find(x => x.id === u.id)?.upd)};
  await store.mergeIn([{data: {settings: {users: [rec]}}}]);
  await reload();
  await saved();
  return rec;
}
