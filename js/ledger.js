// The register's rules. Pure functions over a plain `db` object, so Node tests can run them directly.
// db = {customers, places, entries, voids, stock, bookings, settings}
// Jugs owed and money owed are always computed separately, per scope (customer + place).

export const APP = 'jabreshwar-jaldhara-register';
export const PRODUCTS = ['cj', 'nj', 'cb', 'nb']; // every shop starts with these: cold jug, normal jug, cold bottle, normal bottle
// The products a shop adds itself have the ids j-… (a jug that comes back) or o-… (sold and gone). Being part of the id,
// this can never change later, so the jugs counted in old entries always stay right.
const isProduct = p => typeof p === 'string' && (PRODUCTS.includes(p) || /^[jo]-[a-z0-9]{1,40}$/.test(p));
export const isJug = p => p === 'cj' || p === 'nj' || p.startsWith('j-');
export const STORES = ['customers', 'places', 'entries', 'voids', 'stock', 'bookings'];
export const DEFAULT_PRICES = {cj: {shop: 25, own: 22}, nj: {shop: 20, own: 18}, cb: {shop: 20}, nb: {shop: 15}};

// ---- customers ----
export function normMobile(s){
  const d = String(s ?? '').replace(/\D/g, '');
  const m = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(m) ? m : '';
}
export const findByMobile = (db, mobile) => { const m = normMobile(mobile); return m ? db.customers.find(c => c.mobile === m) : undefined; };
export function search(db, q){
  q = String(q ?? '').trim().toLowerCase();
  if (!q) return [];
  const d = q.replace(/\D/g, '');
  const tries = [d, d.replace(/^91/, ''), d.replace(/^0/, '')].filter(x => x.length >= 3);
  return db.customers.filter(c => c.name.toLowerCase().includes(q) || (c.email && c.email.toLowerCase().includes(q)) || tries.some(x => c.mobile.includes(x)));
}

// ---- entries ----
export const scopeKey = (customerId, placeId = '') => customerId + '|' + (placeId || '');
export function entryTotals(e){
  let charge = 0, out = 0, sold = 0;
  if (e.kind === 'opening') { charge = e.openDue || 0; out = e.openJugs || 0; }
  for (const l of e.lines || []) {
    charge += l.qty * l.rate;
    if (isJug(l.p)) { sold += l.qty; if (!l.own) out += l.qty; }
  }
  return {charge, out, sold, back: e.back || 0, paid: e.paid || 0};
}
const before = (x, until) => !until || new Date(x.at) < until;
export function live(db, until){
  const voided = new Set(db.voids.map(v => v.entryId));
  return db.entries.filter(e => !voided.has(e.id) && before(e, until)).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
}

export function balances(db, until){
  const map = new Map();
  const get = (customerId, placeId = '') => {
    const k = scopeKey(customerId, placeId);
    if (!map.has(k)) map.set(k, {customerId, placeId: placeId || '', jugs: 0, due: 0, open: [], charges: [], paid: 0});
    return map.get(k);
  };
  for (const e of live(db, until)) {
    const s = get(e.customerId, e.placeId), t = entryTotals(e);
    s.jugs += t.out - t.back;
    if (t.charge) s.charges.push({at: e.at, amt: t.charge});
    s.paid += t.paid;
  }
  for (const x of db.stock) if (x.customerId && before(x, until)) get(x.customerId, x.placeId).jugs += x.delta; // jug lost or broken at a customer
  for (const s of map.values()) {
    let budget = s.paid; // payments settle the oldest charges first, so open charges keep their own dates
    for (const c of s.charges) { const use = Math.min(budget, c.amt); budget -= use; if (c.amt > use) s.open.push({at: c.at, amt: c.amt - use}); }
    s.due = s.charges.reduce((a, c) => a + c.amt, 0) - s.paid;
    delete s.charges; delete s.paid;
  }
  return map;
}
export function customerTotals(db, customerId, until){
  let jugs = 0, due = 0;
  for (const s of balances(db, until).values()) if (s.customerId === customerId) { jugs += s.jugs; due += s.due; }
  return {jugs, due};
}
export function shopCounts(db, until){
  const owned = db.stock.filter(x => before(x, until)).reduce((a, x) => a + x.delta, 0);
  let out = 0, due = 0;
  for (const s of balances(db, until).values()) { out += s.jugs; due += s.due; }
  return {owned, out, atShop: owned - out, due};
}

export function validateEntry(db, e){
  if (!db.customers.some(c => c.id === e.customerId)) return {code: 'customer'};
  const whole = v => Number.isInteger(v) && v >= 0;
  for (const l of e.lines || []) if (!isProduct(l.p) || !whole(l.qty) || !whole(l.rate)) return {code: 'badNumber'};
  if (!whole(e.back ?? 0) || !whole(e.paid ?? 0)) return {code: 'badNumber'};
  if (e.kind === 'opening') return whole(e.openJugs ?? 0) && whole(e.openDue ?? 0) ? null : {code: 'badNumber'};
  const t = entryTotals(e);
  if (!(e.lines || []).some(l => l.qty) && !t.back && !t.paid) return {code: 'empty'};
  const s = balances(db).get(scopeKey(e.customerId, e.placeId)) ?? {jugs: 0, due: 0};
  if (t.back && t.back > s.jugs + t.out) return {code: 'tooManyBack', has: Math.max(0, s.jugs + t.out)};
  if (t.paid && t.paid > s.due + t.charge) return {code: 'overpaid', due: Math.max(0, s.due + t.charge)};
  if (t.paid && !['cash', 'upi'].includes(e.method)) return {code: 'method'};
  return null;
}

// A cancel is refused when it would leave any of that customer's balances below zero
// (e.g. cancelling a sale whose jugs were already returned): cancel the newer entries first.
export function voidProblem(db, entryId){
  const e = db.entries.find(x => x.id === entryId);
  if (!e) return {code: 'missing'};
  const now = balances(db), after = balances({...db, voids: [...db.voids, {entryId}]});
  const worse = (k, s) => s[k] < 0 && s[k] < (now.get(scopeKey(s.customerId, s.placeId))?.[k] ?? 0); // two phones may already have pushed it below zero; repairing that is allowed
  for (const s of after.values()) if (s.customerId === e.customerId && (worse('jugs', s) || worse('due', s))) return {code: 'negative', jugs: s.jugs, due: s.due, placeId: s.placeId};
  return null;
}

// ---- days ----
const pad = v => String(v).padStart(2, '0');
export const dayKey = x => { const d = new Date(x); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const dayStart = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
export const dayEnd = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d + 1); };
export function dayFigures(db, day){
  const f = {sold: 0, back: 0, charged: 0, cash: 0, upi: 0};
  for (const e of live(db)) {
    if (e.kind !== 'visit' || dayKey(e.at) !== day) continue;
    const t = entryTotals(e);
    f.sold += t.sold; f.back += t.back; f.charged += t.charge;
    if (t.paid) f[e.method] += t.paid;
  }
  return f;
}
export function dayBook(db){
  const days = [...new Set(live(db).filter(e => e.kind === 'visit').map(e => dayKey(e.at)))].sort().reverse();
  return days.map(day => ({day, ...dayFigures(db, day), ...shopCounts(db, dayEnd(day))}));
}

// Each driver's day: what they gave, took back and collected. '' is the shop counter, listed last.
export function driverDay(db, day){
  const map = new Map(), name = id => db.settings.users?.find(u => u.id === id)?.name ?? id;
  for (const e of live(db)) {
    if (e.kind !== 'visit' || dayKey(e.at) !== day) continue;
    const k = e.driver || '', t = entryTotals(e);
    if (!map.has(k)) map.set(k, {driver: k, visits: [], lines: [], back: 0, charged: 0, cash: 0, upi: 0});
    const d = map.get(k);
    d.visits.push(e); d.back += t.back; d.charged += t.charge;
    if (t.paid) d[e.method] += t.paid;
    for (const l of e.lines || []) { const x = d.lines.find(y => y.p === l.p && y.own === l.own); x ? x.qty += l.qty : d.lines.push({p: l.p, own: l.own, qty: l.qty}); }
  }
  return [...map.values()].sort((a, b) => !a.driver ? 1 : !b.driver ? -1 : name(a.driver).localeCompare(name(b.driver)));
}
// The figures of one kachu bill, as they stood right after that entry.
export function billFigures(db, e){
  const t = entryTotals(e), s = balances(db, new Date(new Date(e.at).getTime() + 1)).get(scopeKey(e.customerId, e.placeId)) ?? {jugs: 0, due: 0};
  return {...t, earlier: s.due - t.charge + t.paid, due: s.due, jugs: s.jugs};
}

// ---- lists ----
// Below zero can only come from two devices entering the same return or payment: people must decide which one is right.
export function belowZero(db){
  const byId = new Map(db.customers.map(c => [c.id, c]));
  return [...balances(db).values()].filter(s => s.jugs < 0 || s.due < 0).map(s => ({customer: byId.get(s.customerId), placeId: s.placeId, jugs: s.jugs, due: s.due}));
}
export function wantedList(db){
  const byId = new Map(db.customers.map(c => [c.id, c]));
  return [...balances(db).values()].filter(s => s.jugs > 0 || s.due > 0)
    .map(s => ({customer: byId.get(s.customerId), placeId: s.placeId, jugs: s.jugs, due: s.due, since: s.open[0]?.at ?? null}))
    .sort((a, b) => (a.since ?? '~').localeCompare(b.since ?? '~') || b.jugs - a.jugs); // oldest unpaid first
}
export function allReturned(db){
  const seen = new Set(live(db).map(e => e.customerId));
  return db.customers.filter(c => seen.has(c.id) && Object.values(customerTotals(db, c.id)).every(v => v === 0));
}
export function lastVisit(db, customerId){ return live(db).filter(e => e.customerId === customerId && e.kind === 'visit').at(-1); }
export function regularsAway(db, now, days = 7){
  const cutoff = now.getTime() - days * 864e5;
  return db.customers.filter(c => { const v = c.regular && lastVisit(db, c.id); return v && new Date(v.at).getTime() < cutoff; });
}
export function lastLines(db, customerId){
  const v = live(db).filter(e => e.customerId === customerId && e.kind === 'visit' && (e.lines || []).some(l => l.qty)).at(-1);
  return v ? v.lines.filter(l => l.qty) : [];
}

// ---- files ----
export function toCSV(rows){
  const cell = v => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s; // keep Excel from running a name as a formula
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n');
}
// The backup folder, this device's id and its online link belong to one device, never to a file.
const shopSettings = ({backupDir, device, cloud, ...rest}) => rest;
export function makeBackup(db, now = new Date()){
  const settings = shopSettings(db.settings);
  return {app: APP, version: 1, savedAt: now.toISOString(), data: {...Object.fromEntries(STORES.map(s => [s, db[s]])), settings}};
}
// A backup file comes from outside the app, so every record must look exactly like one the app writes:
// screens print numbers, mobiles, dates and fixed choices as they are, and only free text is escaped.
const isStr = v => typeof v === 'string', optStr = v => v === undefined || isStr(v);
const isInt = v => Number.isInteger(v) && v >= 0, optInt = v => v === undefined || isInt(v);
const isDate = v => isStr(v) && !isNaN(Date.parse(v)), optDate = v => v === undefined || isDate(v);
// times that decide which version wins are compared as text, so they must be in the one form the app writes
const optStamp = v => v === undefined || (isStr(v) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && isDate(v));
// every record may also say who made it and which device changed it last
const common = r => optDate(r.at) && optStamp(r.upd) && optStr(r.by) && optStr(r.dev);
const VALID = {
  customers: r => isStr(r.id) && isStr(r.name) && /^[6-9]\d{9}$/.test(r.mobile) && optStr(r.email) && optStr(r.joined) && typeof r.regular === 'boolean',
  places: r => isStr(r.id) && isStr(r.customerId) && isStr(r.name),
  entries: r => isStr(r.id) && isDate(r.at) && ['visit', 'opening'].includes(r.kind) && isStr(r.customerId) && optStr(r.placeId) && optStr(r.note) && optStr(r.driver)
    && Array.isArray(r.lines) && r.lines.every(l => isProduct(l.p) && typeof l.own === 'boolean' && isInt(l.qty) && isInt(l.rate))
    && optInt(r.back) && optInt(r.paid) && optInt(r.openJugs) && optInt(r.openDue) && [undefined, '', 'cash', 'upi'].includes(r.method),
  voids: r => isStr(r.id) && isStr(r.entryId) && isStr(r.reason),
  stock: r => isStr(r.id) && isDate(r.at) && Number.isInteger(r.delta) && isStr(r.reason) && optStr(r.customerId) && optStr(r.placeId),
  bookings: r => isStr(r.id) && isStr(r.customerId) && optStr(r.placeId) && isDate(r.due) && isDate(r.remind) && optStr(r.note) && optStr(r.remindKind)
    && ['open', 'done', 'cancelled'].includes(r.status) && r.qty !== null && typeof r.qty === 'object' && Object.entries(r.qty).every(([k, v]) => isProduct(k) && isInt(v)),
};
export const validRecords = d => STORES.every(s => d[s] === undefined || (Array.isArray(d[s]) && d[s].every(r => r !== null && typeof r === 'object' && common(r) && VALID[s](r))));
export const validSettings = s => s !== null && typeof s === 'object' && optStr(s.reg) && optStamp(s.pricesAt || undefined) && (s.prices === undefined || (typeof s.prices === 'object' && s.prices !== null && Object.entries(s.prices).every(([k, p]) => isProduct(k) && isInt(p?.shop) && optInt(p.own) && optStr(p.name) && optStr(p.gu) && optStamp(p.upd) && [undefined, true, false].includes(p.off))))
  && (s.shop === undefined || (isStr(s.shop?.name) && optStr(s.shop.gu) && isStr(s.shop.upd) && optStamp(s.shop.upd)))
  && (s.saver === undefined || (isStr(s.saver?.dev) && isStr(s.saver.upd) && optStamp(s.saver.upd)))
  && Array.isArray(s.users) && s.users.every(u => isStr(u.id) && ['owner', 'staff', 'driver'].includes(u.role) && optStr(u.name) && optStr(u.salt) && optStr(u.hash) && optStamp(u.upd) && optStamp(u.offAt) && [undefined, true, false].includes(u.off));
export function readBackup(obj){
  const d = obj && obj.app === APP && obj.version === 1 && obj.data;
  if (!d || !STORES.every(s => Array.isArray(d[s])) || typeof d.settings !== 'object' || d.settings === null) throw new Error('not-a-backup');
  if (!validRecords(d) || !validSettings(d.settings)) throw new Error('not-a-backup');
  if (!d.settings.users?.some(u => u.role === 'owner')) throw new Error('not-a-backup'); // or the next opening would offer to set up a new owner
  const ids = new Set(d.customers.map(c => c.id));
  for (const s of ['places', 'entries', 'bookings']) if (d[s].some(r => !ids.has(r.customerId))) throw new Error('not-a-backup');
  if (d.stock.some(r => r.customerId && !ids.has(r.customerId))) throw new Error('not-a-backup');
  return {...Object.fromEntries(STORES.map(s => [s, d[s]])), settings: shopSettings(d.settings)};
}
export function summary(db){
  const s = shopCounts(db);
  return {customers: db.customers.length, entries: live(db).length, jugsOut: s.out, due: s.due};
}
