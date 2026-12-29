// The four step-by-step entries: Give water, Take jugs back, Take money, New booking.
import * as L from './ledger.js';
import { app, S, A, IN, go, redraw, uid, commit, drivers } from './state.js';
import { t, pname, itemsText, rs, fmtDay, fmtWhen } from './i18n.js';
import { ic, sm, esc, two, balPills, toast, ask } from './ui.js';

const FLOWS = {
  give: {e: 'Give water', g: 'પાણી આપો', steps: ['who', 'what', 'backpay', 'check']},
  back: {e: 'Take jugs back', g: 'જગ પાછા લો', steps: ['who', 'backonly', 'check']},
  pay: {e: 'Take money', g: 'પૈસા લો', steps: ['who', 'payonly', 'check']},
  book: {e: 'New booking', g: 'નવું બુકિંગ', steps: ['who', 'bookwhat', 'check']},
};
const HINT = {
  who: ['Who is it?', 'કોણ આવ્યું?', 'Type a name or mobile, or tap a regular.', 'નામ કે મોબાઇલ લખો, અથવા નિયમિત ગ્રાહક પર દબાવો.'],
  what: ['What did they take?', 'શું આપ્યું?', 'Press + on each item.', 'દરેક વસ્તુ પર + દબાવો.'],
  backpay: ['Jugs back and money', 'જગ પાછા અને પૈસા', 'Count empty jugs that came back, then the money.', 'પાછા આવેલા ખાલી જગ ગણો, પછી પૈસા.'],
  backonly: ['Jugs back', 'જગ પાછા', 'Count the empty jugs that came back.', 'પાછા આવેલા ખાલી જગ ગણો.'],
  payonly: ['Money', 'પૈસા', 'How much did they pay, cash or UPI?', 'કેટલા પૈસા આપ્યા, રોકડા કે UPI?'],
  bookwhat: ['What and when?', 'શું અને ક્યારે?', 'What to deliver, and when.', 'શું પહોંચાડવું અને ક્યારે.'],
  check: ['Check and save', 'ચકાસો અને સાચવો', 'Read it once, then save.', 'એક વાર વાંચો, પછી સાચવો.'],
};
const REMIND = [['2', 'Two hours before', '2 કલાક પહેલાં'], ['eve', 'Evening before', 'આગલી સાંજે'], ['0', 'At the time', 'સમયે']];

// ---- helpers shared with the screens ----
export const prices = () => ({...L.DEFAULT_PRICES, ...app.db.settings.prices});
// The four every shop starts with, then its own in the order they were added (their id starts with the time).
const rank = k => L.PRODUCTS.includes(k) ? String(L.PRODUCTS.indexOf(k)) : k.slice(2);
export const products = () => Object.keys(prices()).sort((a, b) => rank(a) < rank(b) ? -1 : 1);
// What can be sold now, and whatever is already in this entry, for example booked before the owner stopped selling it.
export const sold = (q = {}) => { const p = prices(); return [...new Set([...products(), ...Object.keys(q)])].filter(k => q[k] || (p[k] && !p[k].off)); };
export const placesOf = cid => app.db.places.filter(p => p.customerId === cid);
export const placeName = pid => pid ? (app.db.places.find(p => p.id === pid)?.name ?? '?') : t('Usual account', 'રોજનો હિસાબ');
export const cust = id => app.db.customers.find(c => c.id === id);
export const kind = c => c.regular ? t('regular', 'નિયમિત') : t('occasional', 'ક્યારેક');
export function remindAt(dueIso, k){
  const d = new Date(dueIso);
  if (k === '2') return new Date(d.getTime() - 2 * 36e5).toISOString();
  if (k === 'eve') return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 18).toISOString();
  return d.toISOString();
}
const localInput = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

export function startFlow(flow, customerId, booking){
  const F = app.F = {flow, i: 0, cust: customerId || null, place: null, q: {}, own: {}, rate: {},
    back: 0, paid: '', method: 'cash', when: localInput(new Date(Date.now() + 864e5)), remind: '2', note: '', bookingId: null, newc: false, newp: false, busy: false,
    driver: null, // must be answered when the shop has drivers: a forgotten tap would put a driver's cash on the shop
    // one id per flow: a retry after an error overwrites instead of adding a second entry;
    // a booking's delivery always has the same id, so two phones recording it count once
    saveId: booking ? 'd-' + booking.id : uid()};
  if (booking) { F.cust = booking.customerId; F.place = booking.placeId || ''; Object.assign(F.q, booking.qty); F.bookingId = booking.id; F.i = 1; }
  else if (customerId && !placesOf(customerId).length) { F.place = ''; F.i = 1; }
  go('flow');
}

const rateOf = k => { const p = prices()[k] ?? {shop: 0}; return app.F.rate[k] ?? (L.isJug(k) && app.F.own[k] ? p.own ?? p.shop : p.shop); };
const lastSold = () => { const now = sold(); return L.lastLines(app.db, app.F.cust).filter(l => now.includes(l.p)); };
const scope = () => L.balances(app.db).get(L.scopeKey(app.F.cust, app.F.place)) ?? {jugs: 0, due: 0, open: []};
function entry(){
  const F = app.F, paid = F.flow === 'back' || F.paid === '' ? 0 : Number(F.paid);
  return {kind: 'visit', customerId: F.cust, placeId: F.place || '',
    lines: F.flow === 'give' ? sold(F.q).filter(k => F.q[k]).map(k => ({p: k, own: L.isJug(k) && !!F.own[k], qty: F.q[k], rate: rateOf(k)})) : [],
    back: F.flow === 'pay' ? 0 : F.back, paid, method: paid ? F.method : '', note: '', ...(F.driver ? {driver: F.driver} : {}), ...(F.bookingId ? {bookingId: F.bookingId} : {})};
}
const noWho = () => app.F.driver === null && drivers().length > 0;
function problem(step){
  const F = app.F;
  if (step === 'who') return !F.cust ? t('Choose a customer.', 'ગ્રાહક પસંદ કરો.') : F.place === null ? t('Choose where.', 'ક્યાં? તે પસંદ કરો.') : '';
  if (step === 'what' || step === 'bookwhat') {
    if (!Object.values(F.q).some(v => v > 0)) return t('Press + to add at least one item.', 'ઓછામાં ઓછી એક વસ્તુ માટે + દબાવો.');
    if (step === 'bookwhat' && !(new Date(F.when) > new Date())) return t('Choose a delivery time in the future.', 'ભવિષ્યનો સમય પસંદ કરો.');
    return '';
  }
  if (F.flow === 'book') return '';
  const err = L.validateEntry(app.db, entry());
  if (!err) return step === 'check' && noWho() ? (F.flow === 'give' ? t('Tap who delivered it.', 'કોણે પહોંચાડ્યું તે દબાવો.') : t('Tap who collected it.', 'કોણ લાવ્યું તે દબાવો.')) : '';
  const name = esc(cust(F.cust).name), where = esc(placeName(F.place));
  return {
    empty: F.flow === 'back' ? t('Press + to count the jugs that came back.', 'પાછા આવેલા જગ ગણવા + દબાવો.') : t('Enter the amount received.', 'મળેલી રકમ લખો.'),
    tooManyBack: t(`${name} has only ${err.has} of our jugs at ${where}.`, `${name} પાસે ${where} માં ફક્ત ${err.has} અમારા જગ છે.`),
    overpaid: t(`Only ${rs(err.due)} is due here. Enter a smaller amount.`, `અહીં ફક્ત ${rs(err.due)} બાકી છે. ઓછી રકમ લખો.`),
    badNumber: t('Use whole numbers only.', 'ફક્ત પૂરા આંકડા લખો.'),
    method: t('Choose cash or UPI.', 'રોકડા કે UPI પસંદ કરો.'),
    customer: t('Choose a customer.', 'ગ્રાહક પસંદ કરો.'),
  }[err.code];
}

// ---- customer form (also used by the Customers screen) ----
export function customerForm(v = {}, where = 'flow'){
  return `<div class="form card" id="cform"><b>${v.id ? t('Edit customer', 'ગ્રાહક બદલો') : t('New customer', 'નવો ગ્રાહક')}</b>
    <label for="c-name">${t('Name', 'નામ')} *</label><input id="c-name" value="${esc(v.name)}" autocomplete="off">
    <label for="c-mobile">${t('Mobile', 'મોબાઇલ')} *</label><input id="c-mobile" inputmode="tel" value="${esc(v.mobile)}" placeholder="98250 14821" autocomplete="off">
    <label for="c-email">${t('Email (optional)', 'ઇમેઇલ (મરજિયાત)')}</label><input id="c-email" type="email" value="${esc(v.email)}" autocomplete="off">
    <label>${t('Comes', 'કેટલી વાર આવે છે?')}</label><div class="seg lg" role="group" id="c-kind">
      <button type="button" data-a="ckind" data-v="1" aria-pressed="${v.regular !== false}">${t('Regularly', 'નિયમિત')}</button><button type="button" data-a="ckind" data-v="0" aria-pressed="${v.regular === false}">${t('Now and then', 'ક્યારેક')}</button></div>
    <div class="ferr" role="alert" id="c-err"></div>
    <div class="actions"><button class="btn" data-a="cformCancel" data-where="${where}" data-id="${esc(v.id || '')}">${t('Cancel', 'રદ કરો')}</button><button class="btn pri" data-a="cformSave" data-where="${where}" data-id="${esc(v.id || '')}">${t('Save customer', 'ગ્રાહક સાચવો')}</button></div></div>`;
}
A.ckind = (d, b) => b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
export async function saveCustomerForm(id){
  const q = s => document.getElementById(s), err = q('c-err');
  const name = q('c-name').value.trim(), mobile = L.normMobile(q('c-mobile').value), email = q('c-email').value.trim();
  const regular = q('c-kind').querySelector('[aria-pressed=true]')?.dataset.v !== '0';
  if (!name) { err.textContent = t('Type the name.', 'નામ લખો.'); return null; }
  if (!mobile) { err.textContent = t('Type a 10-digit mobile number (with or without +91).', '10 આંકડાનો મોબાઇલ નંબર લખો (+91 સાથે કે વગર).'); return null; }
  const dup = L.findByMobile(app.db, mobile);
  if (dup && dup.id !== id) {
    err.innerHTML = `${t('This mobile is already saved for', 'આ મોબાઇલ પહેલેથી આ ગ્રાહક માટે છે:')} <b>${esc(dup.name)}</b>. <button class="btn sm" data-a="useDup" data-id="${esc(dup.id)}">${t('Use', 'વાપરો')} ${esc(dup.name)}</button>`;
    return null;
  }
  const old = id ? cust(id) : {};
  return commit('customers', {...old, id: id || uid(), name, mobile, email, regular});
}

// ---- steps ----
const counter = (key, val, label) => `<div class="count" role="group" aria-label="${esc(label)}"><button data-a="dec" data-k="${key}" aria-label="${t('less', 'ઓછું')}">−</button><b aria-live="polite">${val}</b><button class="plus" data-a="inc" data-k="${key}" aria-label="${t('more', 'વધારે')}">+</button></div>`;
const pickRows = L2 => L2.map(c => `<li><button class="row" data-a="pick" data-id="${esc(c.id)}">${two(`<b>${esc(c.name)}</b>`, kind(c) + ' · …' + esc(c.mobile.slice(-4)))}<span class="pills">${balPills(L.customerTotals(app.db, c.id))}</span></button></li>`).join('');
const quickPicks = () => app.db.customers.filter(c => c.regular).map(c => [c, L.lastVisit(app.db, c.id)?.at ?? '']).sort((a, b) => a[1] < b[1] ? 1 : -1).slice(0, 6).map(x => x[0]);

const STEP = {
  who(){
    const F = app.F, c = F.cust && cust(F.cust);
    if (!c) return F.newc ? customerForm({}, 'flow') : `<input id="who" data-in="who" class="big-in" type="search" placeholder="${t('Name or mobile', 'નામ કે મોબાઇલ')}" aria-label="${t('Search customer', 'ગ્રાહક શોધો')}" autocomplete="off">
      <ul class="rows card" id="whores" style="padding:4px 12px;margin-top:10px">${pickRows(quickPicks()) || `<li class="empty">${t('No customers yet. Add the first one.', 'હજી કોઈ ગ્રાહક નથી. પહેલો ઉમેરો.')}</li>`}</ul>
      <button class="btn wide" data-a="newc">+ ${t('New customer', 'નવો ગ્રાહક')}</button>`;
    const places = placesOf(c.id), bal = L.balances(app.db);
    const opt = pid => { const s = bal.get(L.scopeKey(c.id, pid)) ?? {jugs: 0, due: 0};
      return `<li><button class="row" data-a="place" data-id="${esc(pid)}" aria-pressed="${F.place === pid}" style="${F.place === pid ? 'background:var(--brand-soft);font-weight:700' : ''}">${esc(placeName(pid))}<span class="pills">${s.jugs ? `<span class="pill jug">${s.jugs} ${t('jugs', 'જગ')}</span>` : ''}${s.due ? `<span class="pill money">${rs(s.due)}</span>` : ''}</span></button></li>`; };
    return `<div class="card"><div class="row" style="min-height:0">${two(`<b>${esc(c.name)}</b>`, '+91 ' + esc(c.mobile.slice(0, 5)) + ' ' + esc(c.mobile.slice(5)))}<div class="pills">${balPills(L.customerTotals(app.db, c.id))}</div></div>
      <button class="btn sm" data-a="unpick" style="margin-top:8px">${t('Change', 'બદલો')}</button></div>
      ${places.length ? `<label class="f">${t('Where? Each place keeps its own count.', 'ક્યાં? દરેક જગ્યાનો હિસાબ અલગ.')}</label><ul class="rows card" style="padding:4px 12px">${['', ...places.map(p => p.id)].map(opt).join('')}</ul>` : ''}
      ${F.newp ? `<div class="form card"><label for="newplace">${t('Name of the event or place', 'પ્રસંગ કે જગ્યાનું નામ')}</label><input id="newplace" placeholder="${t('e.g. Wedding · Shreeji Party Plot', 'જેમ કે લગ્ન · શ્રીજી પાર્ટી પ્લોટ')}" autocomplete="off">
        <div class="actions"><button class="btn" data-a="cancelp">${t('Cancel', 'રદ કરો')}</button><button class="btn pri" data-a="addp">${t('Add', 'ઉમેરો')}</button></div></div>`
        : `<button class="btn sm" data-a="newp">+ ${t('New event or place (e.g. a wedding)', 'નવો પ્રસંગ કે જગ્યા (જેમ કે લગ્ન)')}</button>`}`;
  },
  what(){
    const F = app.F, last = lastSold();
    return `<div class="tiles">${sold(F.q).map(k => { const jug = L.isJug(k); return `<div class="tile ${F.q[k] ? 'has' : ''}">
      <div class="top">${ic(jug ? 'jug' : 'bottle')}${esc(pname(k))}</div>
      <div class="price"><button class="price-btn" data-a="rate" data-k="${k}" aria-label="${t('Change the price for this sale', 'આ વેચાણનો ભાવ બદલો')}">${rs(rateOf(k))}</button> ${k[0] === 'c' && !prices()[k].name ? ic('cold', sm) : ''}</div>
      ${counter(k, F.q[k] || 0, pname(k))}
      ${jug ? `<div class="seg" role="group" aria-label="${t('Whose jug?', 'કોનો જગ?')}"><button data-a="own" data-k="${k}" data-v="0" aria-pressed="${!F.own[k]}">${t('Our jug', 'અમારો')}</button><button data-a="own" data-k="${k}" data-v="1" aria-pressed="${!!F.own[k]}">${t('Their jug', 'ગ્રાહકનો')}</button></div>` : ''}
      </div>`; }).join('')}</div>
      ${last.length ? `<div class="quick"><button class="btn sm" data-a="last">${t('Same as last time', 'છેલ્લી વાર જેવું')} (${esc(itemsText(last))})</button></div>` : ''}
      <div class="total"><span>${t('Total', 'કુલ')}</span><span>${rs(L.entryTotals(entry()).charge)}</span></div>`;
  },
  backpay(){
    const s = scope(), out = L.entryTotals(entry()).out;
    return `<div class="card"><label class="f" style="margin-top:0">${t('Empty jugs brought back', 'ખાલી જગ પાછા આવ્યા')}</label>${counter('back', app.F.back, t('Empty jugs', 'ખાલી જગ'))}
      <div class="info">${ic('jug', sm)} ${t(`${s.jugs + out} of our jugs with them now`, `હમણાં ${s.jugs + out} અમારા જગ તેમની પાસે`)}</div></div>
      ${moneyBlock(s.due + L.entryTotals(entry()).charge, s)}`;
  },
  backonly(){ const s = scope(), name = esc(cust(app.F.cust).name), where = esc(placeName(app.F.place));
    return `<div class="card"><label class="f" style="margin-top:0">${t('How many empty jugs came back?', 'કેટલા ખાલી જગ પાછા આવ્યા?')}</label>${counter('back', app.F.back, t('Empty jugs', 'ખાલી જગ'))}
      <div class="info">${t(`${name} has ${s.jugs} of our jugs (${where})`, `${name} પાસે ${s.jugs} અમારા જગ (${where})`)}</div></div>`; },
  payonly(){ const s = scope(); return moneyBlock(s.due, s); },
  bookwhat(){
    const F = app.F, all = sold(F.q), jugs = all.filter(L.isJug);
    return `<div class="tiles">${(jugs.length ? jugs : all).map(k => `<div class="tile ${F.q[k] ? 'has' : ''}"><div class="top">${ic(L.isJug(k) ? 'jug' : 'bottle')}${esc(pname(k))}</div>${counter(k, F.q[k] || 0, pname(k))}</div>`).join('')}</div>
      <label class="f" for="bw">${t('Delivery date and time', 'ક્યારે જોઈએ?')}</label><input id="bw" data-in="when" class="big-in" type="datetime-local" value="${esc(F.when)}">
      <label class="f">${t('Remind me', 'યાદ ક્યારે કરાવું?')}</label>
      <div class="seg lg" role="group">${REMIND.map(([v, e, g]) => `<button data-a="remind" data-v="${v}" aria-pressed="${F.remind === v}">${t(e, g)}</button>`).join('')}</div>
      <label class="f" for="bn">${t('Contact or note (optional)', 'સંપર્ક કે નોંધ (મરજિયાત)')}</label><input id="bn" data-in="note" class="big-in" value="${esc(F.note)}" autocomplete="off">`;
  },
  check(){
    const F = app.F, c = cust(F.cust), where = placesOf(c.id).length ? ' · ' + esc(placeName(F.place)) : '';
    if (F.flow === 'book') {
      const lines = Object.entries(F.q).filter(e => e[1]).map(([p, qty]) => ({p, qty}));
      return `<div class="card sentence">${esc(c.name)}${where} · ${fmtWhen(new Date(F.when))}<br>${esc(itemsText(lines))}</div>
        <div class="hint">${t('Reminder', 'રીમાઇન્ડર')}: ${t(...REMIND.find(r => r[0] === F.remind).slice(1))}</div>
        <div class="info">${t('A booking changes no jugs or money until you record the delivery.', 'બુકિંગથી જગ કે પૈસાનો હિસાબ બદલાતો નથી. ડિલિવરી વખતે નોંધો.')}</div>`;
    }
    const e = entry(), tt = L.entryTotals(e), s = scope(), err = problem('check');
    const parts = [];
    if (tt.charge || e.lines.length) parts.push(t(`gave ${itemsText(e.lines)}`, `${itemsText(e.lines)} આપ્યા`));
    if (tt.back) parts.push(t(`${tt.back} empty jugs back`, `${tt.back} ખાલી જગ પાછા આવ્યા`));
    if (tt.paid) parts.push(t(`received ${rs(tt.paid)} ${e.method === 'cash' ? 'cash' : 'UPI'}`, `${rs(tt.paid)} ${e.method === 'cash' ? 'રોકડા' : 'UPI'} મળ્યા`));
    const jugs = s.jugs + tt.out - tt.back, due = s.due + tt.charge - tt.paid, applied = Math.min(tt.paid, Math.max(s.due, 0)), extra = tt.paid - applied;
    const who = drivers();
    return `<div class="card sentence">${esc(c.name)}${where}: ${esc(parts.join(', '))}.</div>
      ${who.length ? `<label class="f">${F.flow === 'give' ? t('Who delivered it?', 'કોણે પહોંચાડ્યું?') : t('Who collected it?', 'કોણ લાવ્યું?')}</label>
      <div class="tabs" role="group">${[{id: '', name: t('At the shop', 'દુકાન પર')}, ...who].map(u => `<button data-a="driver" data-v="${esc(u.id)}" aria-pressed="${F.driver === u.id}">${esc(u.name)}</button>`).join('')}</div>` : ''}
      <p class="hint" style="margin:0">${t('After saving', 'સાચવ્યા પછી')}</p>
      <div class="after"><div class="${jugs ? 'j' : 'z'}"><b>${jugs}</b>${t('of our jugs still out', 'જગ બાકી')}</div>
      <div class="${due > 0 ? 'm' : 'z'}"><b>${due > 0 ? rs(due) : '₹0'}</b>${due > 0 ? t('money due', 'પૈસા બાકી') : t('all paid ✓', 'ચૂકતે ✓')}</div></div>
      ${applied ? `<div class="info">${t(`${rs(applied)} clears the earlier amount${extra > 0 ? `, ${rs(extra)} pays today's` : ''}.`, `${rs(applied)} જૂના બાકીમાં જમા${extra > 0 ? ` + ${rs(extra)} આજના` : ''}.`)}</div>` : ''}
      ${err ? `<div class="${noWho() ? 'info' : 'err'}" role="alert">${err}</div>` : ''}`;
  },
};
function moneyBlock(full, s){
  const F = app.F, charge = L.entryTotals(entry()).charge;
  return `<div class="card"><label class="f" for="paid" style="margin-top:0">${t('How much was received?', 'કેટલા પૈસા મળ્યા?')}</label>
    <input id="paid" data-in="paid" class="big-in" inputmode="numeric" value="${esc(F.paid)}" placeholder="₹" autocomplete="off">
    <div class="quick">${full > 0 ? `<button class="btn sm" data-a="paidq" data-v="${full}">${t('Full', 'પૂરા')} ${rs(full)}</button>` : ''}${charge && s.due > 0 ? `<button class="btn sm" data-a="paidq" data-v="${charge}">${t("Today's only", 'ફક્ત આજના')} ${rs(charge)}</button>` : ''}<button class="btn sm" data-a="paidq" data-v="">${t('Nothing', 'કંઈ નહીં')}</button></div>
    <label class="f">${t('How?', 'કેવી રીતે?')}</label>
    <div class="seg lg" role="group"><button data-a="method" data-v="cash" aria-pressed="${F.method === 'cash'}">${t('Cash', 'રોકડા')}</button><button data-a="method" data-v="upi" aria-pressed="${F.method === 'upi'}">UPI</button></div>
    ${s.due > 0 ? `<div class="info m">${t('Earlier amount still due', 'જૂના બાકી')}: ${s.open.map(o => rs(o.amt) + ' · ' + fmtDay(o.at)).join(', ')}</div>` : ''}</div>`;
}

S.flow = () => {
  const F = app.F, fl = FLOWS[F.flow], steps = fl.steps, step = steps[F.i], h = HINT[step];
  const err = step !== 'check' && F.touched ? problem(step) : '';
  return `<div class="stepper-top"><div class="dots" aria-hidden="true">${steps.map((s, j) => `<span class="${j <= F.i ? 'on' : ''}"></span>`).join('')}</div>
    <span class="stepno">${t(`Step ${F.i + 1} of ${steps.length}`, `પગલું ${F.i + 1} / ${steps.length}`)} · ${t(fl.e, fl.g)}</span>
    <button class="btn sm x" data-a="cancel" aria-label="${t('Cancel', 'રદ કરો')}">${ic('x')}</button></div>
    <h1>${t(h[0], h[1])}</h1><p class="hint">${t(h[2], h[3])}</p>
    <div>${STEP[step]()}</div>
    ${err ? `<div class="err" role="alert">${err}</div>` : ''}
    <div class="nextbar">${F.i ? `<button class="btn" data-a="prev">‹ ${t('Back', 'પાછળ')}</button>` : ''}
    ${step === 'check' ? `<button class="btn pri" data-a="save" ${problem('check') || F.busy ? 'disabled' : ''}>${ic('check')} ${t('Save', 'સાચવો')}</button>` : `<button class="btn pri" data-a="next">${t('Next', 'આગળ')} ›</button>`}</div>`;
};
S.saved = () => { const r = app.F.result, c = cust(app.F.cust);
  return `<div class="done"><div class="tick">${ic('check')}</div><h1>${t('Saved ✓', 'સચવાયું ✓')}</h1>
  <p class="hint">${r.booking ? t('Booking saved. No jugs have left the shop yet.', 'બુકિંગ સચવાયું. હજી કોઈ જગ દુકાનમાંથી ગયા નથી.')
    : esc(c.name) + ': ' + t(`${r.jugs} of our jugs out, ${r.due > 0 ? rs(r.due) + ' due' : 'nothing due'}.`, `${r.jugs} જગ બાકી, ${r.due > 0 ? rs(r.due) + ' બાકી' : 'પૈસા ચૂકતે'}.`)}</p>
  <div class="acts" style="${r.booking ? 'grid-template-columns:1fr 1fr;' : ''}max-width:480px;margin:0 auto"><button class="btn pri" data-go="home">${t('Home', 'હોમ')}</button>${r.booking ? '' : `<button class="btn" data-go="bill" data-arg="${esc(r.entryId)}">${t('Kachu bill', 'કાચું બિલ')}</button>`}<button class="btn" data-a="openCust" data-id="${esc(c.id)}">${t('Open customer', 'ગ્રાહક જુઓ')}</button></div></div>`; };

// ---- actions ----
const F = () => app.F;
Object.assign(A, {
  pick: d => { F().cust = d.id; F().place = placesOf(d.id).length ? null : ''; F().touched = false; redraw(); },
  unpick: () => { F().cust = null; F().place = null; if (F().bookingId) { F().bookingId = null; F().saveId = uid(); } redraw(); },
  place: d => { F().place = d.id; redraw(); },
  newp: () => { F().newp = true; redraw(); document.getElementById('newplace')?.focus(); },
  cancelp: () => { F().newp = false; redraw(); },
  addp: async () => {
    const name = document.getElementById('newplace').value.trim();
    if (!name) return toast(t('Type the name of the event or place.', 'પ્રસંગ કે જગ્યાનું નામ લખો.'));
    const p = await commit('places', {id: uid(), customerId: F().cust, name});
    F().place = p.id; F().newp = false; redraw();
  },
  newc: () => { F().newc = true; redraw(); document.getElementById('c-name')?.focus(); },
  useDup: d => { if (app.screen === 'flow') A.pick(d); else A.openCust(d); },
  cformCancel: d => { if (d.where === 'flow') { F().newc = false; return redraw(); } d.id ? go('customer', d.id) : go('customers'); },
  cformSave: async d => {
    const c = await saveCustomerForm(d.id);
    if (!c) return;
    if (d.where === 'flow') { F().newc = false; F().cust = c.id; F().place = ''; redraw(); toast(t('Customer saved', 'ગ્રાહક સચવાયો')); }
    else go('customer', c.id);
  },
  inc: d => { d.k === 'back' ? F().back++ : F().q[d.k] = (F().q[d.k] || 0) + 1; redraw(); },
  dec: d => { if (d.k === 'back') F().back = Math.max(0, F().back - 1); else F().q[d.k] = Math.max(0, (F().q[d.k] || 0) - 1); redraw(); },
  own: d => { F().own[d.k] = d.v === '1'; delete F().rate[d.k]; redraw(); },
  rate: async d => {
    const v = await ask({title: t(`Price for this sale: ${pname(d.k)}`, `આ વેચાણનો ભાવ: ${pname(d.k)}`), text: t('Only this sale changes. Prices for every sale are in Settings.', 'ફક્ત આ વેચાણ બદલાશે. બધાના ભાવ સેટિંગમાં છે.'),
      fields: [{name: 'rate', label: '₹', inputmode: 'numeric', value: rateOf(d.k)}], check: x => /^\d+$/.test(x.rate.trim()) ? '' : t('Whole rupees only.', 'ફક્ત પૂરા રૂપિયા.')});
    if (v) { F().rate[d.k] = Number(v.rate.trim()); redraw(); }
  },
  last: () => {
    F().q = {}; F().rate = {};
    for (const l of lastSold()) { F().q[l.p] = (F().q[l.p] || 0) + l.qty; if (L.isJug(l.p)) F().own[l.p] = l.own; }
    toast(t("Filled like last time, at today's price", 'છેલ્લી વાર જેવું ભર્યું, આજના ભાવે')); redraw();
  },
  paidq: d => { F().paid = d.v; redraw(); },
  method: d => { F().method = d.v; redraw(); },
  driver: d => { F().driver = d.v; redraw(); },
  remind: d => { F().remind = d.v; redraw(); },
  next: () => { const step = FLOWS[F().flow].steps[F().i]; if (problem(step)) { F().touched = true; return redraw(); } F().touched = false; F().i++; go('flow'); },
  prev: () => { F().touched = false; F().i--; go('flow'); },
  cancel: () => { app.F = null; go('home'); },
  save: async () => {
    const f = F();
    if (f.busy || problem('check')) return; // ignore a second tap while saving
    f.busy = true; document.querySelector('[data-a="save"]')?.setAttribute('disabled', '');
    try {
      if (f.flow === 'book') {
        const due = new Date(f.when).toISOString();
        await commit('bookings', {id: f.saveId, customerId: f.cust, placeId: f.place || '', due, remindKind: f.remind, remind: remindAt(due, f.remind),
          qty: Object.fromEntries(Object.entries(f.q).filter(e => e[1])), note: f.note.trim(), status: 'open'});
        f.result = {booking: true};
      } else {
        const e = await commit('entries', {...entry(), id: f.saveId});
        if (f.bookingId) { const b = app.db.bookings.find(x => x.id === f.bookingId); if (b) await commit('bookings', {...b, status: 'done', entryId: e.id}); }
        const s = L.balances(app.db).get(L.scopeKey(f.cust, f.place)); f.result = {jugs: s?.jugs ?? 0, due: s?.due ?? 0, entryId: e.id};
      }
      go('saved');
    } catch (x) {
      f.busy = false; redraw();
      toast(t('Could not save. Nothing was changed. Try again.', 'સાચવી શકાયું નહીં. કંઈ બદલાયું નથી. ફરી પ્રયત્ન કરો.'));
      console.error(x);
    }
  },
});
Object.assign(IN, {
  who: el => { const r = el.value.trim() ? L.search(app.db, el.value) : quickPicks();
    document.getElementById('whores').innerHTML = pickRows(r) || `<li class="empty">${t('No one found. Add a new customer.', 'કોઈ મળ્યું નહીં. નવો ગ્રાહક ઉમેરો.')}</li>`; },
  paid: el => { el.value = el.value.replace(/\D/g, ''); F().paid = el.value; },
  when: el => { F().when = el.value; },
  note: el => { F().note = el.value; },
});
