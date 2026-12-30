// Combining the records of several devices. Pure functions, tested in Node.
// Every record carries `upd` (last change) and `dev` (the device that changed it); the newest version of an id wins.
// A device only ever writes its own versions online, so no device can overwrite another one's entries.
import { STORES, validRecords, validSettings } from './ledger.js';

export const SHARED = ['users', 'prices', 'pricesAt', 'shop', 'saver', 'recovery']; // settings every device shares; the rest belong to one device
export const empty = () => ({...Object.fromEntries(STORES.map(s => [s, []])), settings: {}});

const when = r => r.upd ?? r.at ?? '';
export const newer = (a, b) => !b || when(a) > when(b) || (when(a) === when(b) && (a.dev ?? '') > (b.dev ?? ''));
// An edit must beat the version it replaces even if this device's clock is behind.
export const stamp = (prev, now = new Date().toISOString()) => prev && prev >= now ? new Date(Date.parse(prev) + 1).toISOString() : now;

export function pick(records){
  const best = new Map();
  for (const r of records) if (newer(r, best.get(r.id))) best.set(r.id, r);
  return [...best.values()];
}
const offTime = u => u.offAt ?? (u.off ? u.upd ?? '' : undefined); // a block without its own time counts from the change that set it
export function mergeSettings(a, b){
  const all = [...(a.users ?? []), ...(b.users ?? [])], out = {...a};
  // Block / Allow again has its own time: a password changed on a phone that had not heard of the block must not lift it.
  const users = pick(all).map(u => { const o = all.filter(x => x.id === u.id && offTime(x) !== undefined)
    .reduce((m, x) => !m || offTime(x) > offTime(m) || (offTime(x) === offTime(m) && x.off) ? x : m, null); return o ? {...u, off: o.off, offAt: offTime(o) || undefined} : u; }); // a tie stays blocked
  if (users.length) out.users = users;
  // Products one by one, the newest version of each, so two devices can add or change different ones at the same time.
  if (b.prices) {
    const later = !a.prices || (b.pricesAt ?? '') > (a.pricesAt ?? '');
    out.prices = {...a.prices};
    for (const [k, p] of Object.entries(b.prices)) {
      const o = out.prices[k];
      if (!o || (p.upd || o.upd ? (p.upd ?? '') > (o.upd ?? '') : later)) out.prices[k] = p; // no time of its own: not changed since version 1.2, which had one time for the whole list
    }
    if (later) out.pricesAt = b.pricesAt ?? '';
  }
  if (b.shop && (!a.shop || b.shop.upd > a.shop.upd)) out.shop = b.shop;
  if (b.saver && (!a.saver || b.saver.upd > a.saver.upd)) out.saver = b.saver; // the device that made the last daily backup file
  if (!a.recovery && b.recovery) out.recovery = b.recovery;
  return out;
}
export function mergeDb(raw, parts){
  const out = Object.fromEntries(STORES.map(s => [s, pick([...raw[s], ...parts.flatMap(p => p.data[s] ?? [])])]));
  return {...out, settings: parts.reduce((a, p) => p.data.settings ? mergeSettings(a, p.data.settings) : a, raw.settings)};
}

// ---- the online copy: one small text per record, kept under the device that changed it last ----
const safe = id => encodeURIComponent(id).replace(/\./g, '%2E'); // the database allows no dots or slashes in a key
export const keyOf = (dev, s, id = '') => [dev, s, safe(id)].join('~');
export const pack = (s, r) => JSON.stringify({s, r});
export const shared = settings => Object.fromEntries(SHARED.filter(k => settings[k] !== undefined).map(k => [k, settings[k]]));
export const signature = s => JSON.stringify([(s.users ?? []).map(u => u.id + (u.upd ?? '') + (u.offAt ?? '')).sort(), s.pricesAt ?? '', s.shop?.upd ?? '', s.saver?.upd ?? '', !!s.recovery]);
// What this device changed after `since`. Its own changes always carry a later time than the one before (state.js, nextStamp).
export const outgoing = (raw, dev, since) => STORES.flatMap(s => raw[s].filter(r => r.dev === dev && r.upd > since).map(r => ({key: keyOf(dev, s, r.id), s, r})));
// The texts come from outside the app, so each one must be exactly what the app writes; anything else is counted as bad and left out.
export function unpack(texts){
  const data = {}, parts = [{data}]; let bad = 0;
  for (const text of texts) {
    let x;
    try { x = JSON.parse(text); } catch { /* bad */ }
    if (x?.s === 'settings' && validSettings(x.r)) parts.push({data: {settings: x.r}});
    else if (STORES.includes(x?.s) && validRecords({[x.s]: [x.r]})) (data[x.s] ??= []).push(x.r);
    else bad++;
  }
  return {parts, bad};
}

// Records the online copy does not have yet although another device (or an older version of the app) made them,
// e.g. after restoring the backup of a broken phone: this device takes over writing them.
export function unshared(raw, parts, dev){
  const out = {}, now = new Date().toISOString();
  for (const s of STORES) {
    const there = new Map(pick(parts.flatMap(p => p.data[s] ?? [])).map(r => [r.id, r]));
    const mine = raw[s].filter(r => (r.dev !== dev || !r.upd) && newer(r, there.get(r.id))).map(r => ({...r, dev, upd: r.upd ?? r.at ?? now}));
    if (mine.length) out[s] = mine;
  }
  return out;
}

// ---- one mobile = one customer, also when two phones added the same person while offline ----
const older = (a, b) => (a.at ?? '') < (b.at ?? '') || ((a.at ?? '') === (b.at ?? '') && a.id < b.id) ? -1 : 1;
export function duplicates(raw){
  const first = new Map(), out = [];
  for (const c of raw.customers.filter(c => !c.joined).sort(older)) first.has(c.mobile) ? out.push({...c, joined: first.get(c.mobile)}) : first.set(c.mobile, c.id);
  return out;
}
// What the screens work with: joined customers replaced by the one they were joined to.
export function view(raw){
  const byId = new Map(raw.customers.map(c => [c.id, c])), aka = new Map();
  const real = id => { const been = new Set(); let c = byId.get(id); while (c?.joined && byId.has(c.joined)) { if (been.has(c.id)) return [...been].sort()[0]; been.add(c.id); c = byId.get(c.joined); } return c?.id; }; // our joins always end at the earliest customer; a damaged file could join in a circle
  const fix = list => list.flatMap(r => { if (!r.customerId) return [r]; const id = real(r.customerId); return !id ? [] : id === r.customerId ? [r] : [{...r, customerId: id}]; });
  for (const c of raw.customers) { const id = real(c.id), name = byId.get(id).name; if (id !== c.id && c.name !== name) aka.set(id, [...(aka.get(id) ?? []), c.name]); }
  return {...raw, customers: raw.customers.filter(c => real(c.id) === c.id), places: fix(raw.places), entries: fix(raw.entries), stock: fix(raw.stock), bookings: fix(raw.bookings),
    alias: id => real(id) ?? id, aka};
}
