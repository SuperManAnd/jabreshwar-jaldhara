// Home, Customers, a customer, Bookings, Accounts (still out, day book, reports) and Settings.
import * as L from './ledger.js';
import * as backup from './backup.js';
import * as cloud from './cloud.js';
import { VERSION } from './config.js';
import { stamp } from './merge.js';
import { app, S, A, IN, go, redraw, uid, commit, saveShared, saveUser, isOwner, drivers, remember } from './state.js';
import { t, lang, pname, shopName, itemsText, rs, fmtDay, fmtWhen, fmtTime } from './i18n.js';
import { ic, sm, esc, two, balPills, toast, ask, confirmAsk, printDoc, download } from './ui.js';
import { startFlow, customerForm, placesOf, placeName, cust, kind, remindAt, prices, products, sold } from './flow.js';
import { hashPassword, verify } from './auth.js';

const ownerOnly = () => { if (isOwner()) return true; toast(t('Only the owner can do this.', 'આ ફક્ત માલિક કરી શકે.')); return false; };
const userName = id => app.db.settings.users?.find(u => u.id === id)?.name ?? id ?? '';
const yesterdayKey = now => L.dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
const bookingLines = b => Object.entries(b.qty).map(([p, qty]) => ({p, qty}));
export function entryText(e, l = lang()){
  const gu = l === 'gu', parts = [], tt = L.entryTotals(e);
  if (e.kind === 'opening') return gu ? `શરૂઆતનો હિસાબ: ${e.openJugs || 0} જગ, ${rs(e.openDue)} બાકી` : `Opening balance: ${e.openJugs || 0} jugs, ${rs(e.openDue)} due`;
  if (e.lines?.some(x => x.qty)) parts.push(gu ? `${itemsText(e.lines, l)} આપ્યા (${rs(tt.charge)})` : `gave ${itemsText(e.lines, l)} (${rs(tt.charge)})`);
  if (tt.back) parts.push(gu ? `${tt.back} ખાલી જગ પાછા` : `${tt.back} empty jugs back`);
  if (tt.paid) parts.push(`${rs(tt.paid)} ${e.method === 'cash' ? (gu ? 'રોકડા' : 'cash') : 'UPI'}`);
  return parts.join(', ');
}

// Who did it: the driver if there was one, and who typed it in.
const whoText = e => e.driver ? `${t('Driver', 'ડ્રાઇવર')} ${userName(e.driver)} (${t('entered by', 'લખ્યું')} ${userName(e.by)})` : userName(e.by);

// ---------- the shared register (cloud.js does the work; this is what people see) ----------
export const cloudMsg = code => ({
  tap: t("Tap Connect and choose the shop's Google account again", '"જોડો" દબાવો અને દુકાનનું Google એકાઉન્ટ ફરી પસંદ કરો'),
  offline: t('No internet. Everything is safe on this device', 'ઇન્ટરનેટ નથી. બધું આ ડિવાઇસ પર સલામત છે'),
  closed: t('Google sign-in was not finished. Try again', 'Google લોગિન પૂરું થયું નહીં. ફરી પ્રયત્ન કરો'),
  'wrong-account': t("That is a different Google account. Use the shop's account", 'આ બીજું Google એકાઉન્ટ છે. દુકાનનું એકાઉન્ટ વાપરો'),
  'no-register': t("No register in this Google account. Choose the shop's account", 'આ Google એકાઉન્ટમાં કોઈ રજિસ્ટર નથી. દુકાનનું એકાઉન્ટ પસંદ કરો'),
  'other-register': t('This Google account holds a different register', 'આ Google એકાઉન્ટમાં બીજું રજિસ્ટર છે'),
  'bad-file': t('One entry could not be read. Update the app on every device', 'એક એન્ટ્રી વાંચી શકાઈ નહીં. દરેક ડિવાઇસ પર એપ અપડેટ કરો'),
}[code] || t('The shared register did not answer. It will try again', 'સહિયારા રજિસ્ટર તરફથી જવાબ નથી. ફરી પ્રયત્ન થશે'));
// Connecting failed: shown long enough to read aloud on the phone, with the server's number when there is one.
export function cloudFailed(x){ if (!x.code) console.error(x); toast(cloudMsg(x.code) + (x.status || !x.code ? ` (${x.status || x.name})` : ''), 12e3); }
function gline(){
  const s = cloud.status(), wait = s.waiting ? ` · ${s.waiting} ${t('waiting', 'મોકલવાના બાકી')}` : '';
  if (s.state === 'off') return '';
  const text = s.state === 'busy' || (s.state === 'ok' && s.waiting) ? t('Updating all devices…', 'બધા ડિવાઇસ અપડેટ થાય છે…') : s.state === 'ok' ? `${t('Up to date with all devices ✓', 'બધા ડિવાઇસ સાથે અપ ટુ ડેટ ✓')} · ${fmtTime(new Date(s.okAt).toISOString())}` : cloudMsg(s.state) + wait;
  return `<div class="okline gline ${['ok', 'busy'].includes(s.state) ? '' : 'warn'}" role="status">${ic('cloud')}<span class="grow">${text}${s.clock ? `<br><b>${t("This device's clock is wrong. Fix the date and time.", 'આ ડિવાઇસની ઘડિયાળ ખોટી છે. તારીખ અને સમય સુધારો.')}</b>` : ''}</span>${s.state === 'tap' ? `<button class="btn sm" data-a="gConnect">${t('Connect', 'જોડો')}</button>` : ''}</div>`;
}
app.hooks.cloud = () => document.querySelectorAll('.gline').forEach(el => { el.outerHTML = gline(); });

// The same return or payment entered on two devices: people decide which one is right.
function checkCard(){
  const list = L.belowZero(app.db);
  return list.length ? `<section class="card" style="border:2px solid var(--bad)"><b style="color:var(--bad)">${t('Check these: probably entered twice', 'આ ચકાસો: કદાચ બે વાર લખાયું')}</b>
    <p class="hint" style="margin:4px 0 0">${isOwner() ? t('Open the customer and cancel the extra entry.', 'ગ્રાહક ખોલો અને વધારાની એન્ટ્રી રદ કરો.') : t('Tell the owner. They can cancel the extra entry.', 'માલિકને કહો. તે વધારાની એન્ટ્રી રદ કરી શકે.')}</p>
    <ul class="rows">${list.map(r => `<li><button class="row" data-a="openCust" data-id="${esc(r.customer.id)}"><b>${esc(r.customer.name)}</b><span class="pills">${r.jugs < 0 ? `<span class="pill jug">${r.jugs} ${t('jugs', 'જગ')}</span>` : ''}${r.due < 0 ? `<span class="pill money">${rs(r.due)}</span>` : ''}</span></button></li>`).join('')}</ul></section>` : '';
}
const visitRow = e => `<li><button class="row" data-a="openCust" data-id="${esc(e.customerId)}">${two(`<b>${esc(cust(e.customerId)?.name)}</b>`, esc(entryText(e)))}<span class="hint" style="margin:0;white-space:nowrap">${fmtTime(e.at)}</span></button></li>`;

// ---------- Home ----------
S.home = () => {
  const db = app.db, now = new Date(), today = L.dayKey(now);
  const lastDay = L.dayBook(db).find(d => d.day < today)?.day, cur = L.shopCounts(db);
  const close = lastDay ? L.shopCounts(db, L.dayStart(today)) : cur; // first day: nothing closed yet, show the count now
  const fT = L.dayFigures(db, today), fY = L.dayFigures(db, yesterdayKey(now)), bs = backup.status();
  const due = db.bookings.filter(b => b.status === 'open' && new Date(b.remind) <= now).sort((a, b) => a.due < b.due ? -1 : 1);
  const bline = bs.needsTap
    ? `<span class="grow">${t(`Tap to allow today's backup to the folder "${esc(bs.folderName)}"`, `આજનું બેકઅપ "${esc(bs.folderName)}" ફોલ્ડરમાં સાચવવા દબાવો`)}</span><button class="btn sm" data-a="backupNow">${t('Allow', 'મંજૂરી')}</button>`
    : bs.last ? `<span class="grow">${bs.level !== 'ok' ? t('No backup for more than a day', 'એક દિવસથી વધુ સમયથી બેકઅપ નથી') : bs.via === 'download' ? t('Backup file sent to Downloads', 'બેકઅપ ફાઇલ Downloads માં મોકલી') : t('Backup saved by itself ✓', 'બેકઅપ આપમેળે થયું ✓')} · ${fmtWhen(bs.last)}</span>${bs.level === 'ok' ? '' : `<button class="btn sm" data-a="backupNow">${t('Back up now', 'હમણાં બેકઅપ')}</button>`}`
    : `<span class="grow">${t('No backup file yet', 'હજી બેકઅપ ફાઇલ નથી')}</span><button class="btn sm" data-a="backupNow">${t('Back up now', 'હમણાં બેકઅપ')}</button>`;
  return `<section class="card morning"><h2>${lastDay ? t(`Closing count · ${fmtDay(L.dayStart(lastDay))}`, `છેલ્લો હિસાબ · ${fmtDay(L.dayStart(lastDay))}`) : t('Count right now', 'અત્યારની ગણતરી')}</h2>
    <div class="trio"><div><b>${close.atShop}</b>${t('jugs at shop', 'દુકાનમાં જગ')}</div><div><b>${close.out}</b>${t('with customers', 'ગ્રાહક પાસે')}</div><div><b>${rs(close.due)}</b>${t('money due', 'પૈસા બાકી')}</div></div>
    ${backup.byOther() ? '' : `<div class="okline ${bs.needsTap ? 'warn' : bs.level === 'ok' ? '' : bs.level}">${ic('save')}${bline}</div>`}${gline()}</section>
    <div class="grid4">
      <button class="big water" data-a="start" data-flow="give">${ic('water')}${t('Give water', 'પાણી આપો')}</button>
      <button class="big back" data-a="start" data-flow="back">${ic('back')}${t('Take jugs back', 'જગ પાછા લો')}</button>
      <button class="big money" data-a="start" data-flow="pay">${ic('money')}${t('Take money', 'પૈસા લો')}</button>
      <button class="big book" data-a="start" data-flow="book">${ic('book')}${t('New booking', 'નવું બુકિંગ')}</button>
    </div>
    ${checkCard()}
    ${due.map(b => `<div class="remind">${ic('bell')}<span class="grow"><b>${esc(cust(b.customerId)?.name)}</b> · ${fmtWhen(b.due)} · ${esc(itemsText(bookingLines(b)))}${new Date(b.due) < now ? ` · <b>${t('time has passed', 'સમય વીતી ગયો')}</b>` : ''}</span><button class="btn sm" data-go="bookings">${t('Open', 'જુઓ')}</button></div>`).join('')}
    <section class="card"><div class="cmp"><span></span><span class="h">${t('today', 'આજે')}</span><span class="h">${t('yesterday', 'ગઈકાલે')}</span>
      <span>${t('Jugs sold', 'જગ વેચાયા')}</span><b>${fT.sold}</b><b style="color:var(--muted)">${fY.sold}</b>
      <span>${t('Jugs back', 'જગ પાછા આવ્યા')}</span><b>${fT.back}</b><b style="color:var(--muted)">${fY.back}</b>
      <span>${t('Money received', 'પૈસા મળ્યા')}</span><b>${rs(fT.cash + fT.upi)}</b><b style="color:var(--muted)">${rs(fY.cash + fY.upi)}</b></div></section>
    <section class="card"><ul class="rows">
      <li><button class="row" data-a="acc" data-tab="wanted">${t('Jugs now', 'અત્યારે જગ')}<span class="pills"><span class="pill ok">${cur.atShop} ${t('at shop', 'દુકાનમાં')}</span><span class="pill jug">${cur.out} ${t('out', 'બહાર')}</span></span></button></li>
      <li><button class="row" data-a="acc" data-tab="wanted">${t('Money still to collect', 'પૈસા લેવાના બાકી')}<span class="pill money">${rs(cur.due)} ›</span></button></li></ul></section>`;
};

// ---------- Customers ----------
const clist = list => list.map(c => `<li><button class="row" data-a="openCust" data-id="${esc(c.id)}">${two(`<b>${esc(c.name)}</b>`, kind(c) + ' · …' + esc(c.mobile.slice(-4)))}<span class="pills">${balPills(L.customerTotals(app.db, c.id))}</span></button></li>`).join('') || `<li class="empty">${t('No one found.', 'કોઈ મળ્યું નહીં.')}</li>`;
const byName = () => [...app.db.customers].sort((a, b) => a.name.localeCompare(b.name));
S.customers = () => `<h1>${t('Customers', 'ગ્રાહકો')}</h1><p class="hint">${t('Search by name, mobile (with or without +91) or email.', 'નામ, મોબાઇલ (+91 સાથે કે વગર) કે ઇમેઇલથી શોધો.')}</p>
  <input data-in="csearch" class="big-in" type="search" placeholder="${t('Name or mobile', 'નામ કે મોબાઇલ')}" aria-label="${t('Search customers', 'ગ્રાહક શોધો')}" autocomplete="off">
  <ul class="rows card" id="clist" style="padding:4px 12px;margin-top:10px">${clist(byName())}</ul>
  <button class="btn wide" data-go="newcust">+ ${t('New customer', 'નવો ગ્રાહક')}</button>`;
S.newcust = () => `<h1>${t('New customer', 'નવો ગ્રાહક')}</h1>${customerForm({}, 'screen')}`;
S.editcust = id => `<h1>${t('Edit customer', 'ગ્રાહક બદલો')}</h1>${customerForm(cust(id), 'edit')}`;

S.customer = id => {
  const c = cust(id);
  if (!c) return `<p class="empty">${t('Customer not found.', 'ગ્રાહક મળ્યો નહીં.')}</p>`;
  const x = L.customerTotals(app.db, id), places = placesOf(id), bal = L.balances(app.db), voids = new Map(app.db.voids.map(v => [v.entryId, v]));
  const hist = [...app.db.entries.filter(e => e.customerId === id).map(e => ({at: e.at, e})),
    ...app.db.stock.filter(s => s.customerId === id).map(s => ({at: s.at, s}))].sort((a, b) => a.at < b.at ? 1 : -1);
  const open = app.db.bookings.filter(b => b.customerId === id && b.status === 'open');
  return `<h1>${esc(c.name)}</h1><p class="hint">+91 ${esc(c.mobile.slice(0, 5))} ${esc(c.mobile.slice(5))}${c.email ? ' · ' + esc(c.email) : ''} · ${kind(c)}${app.db.aka.has(id) ? ' · ' + t('also saved as', 'આ નામે પણ') + ' ' + esc(app.db.aka.get(id).join(', ')) : ''}</p>
  <div class="bal"><div class="${x.jugs ? 'j' : 'z'}"><b>${x.jugs}</b>${t('of our jugs with them', 'અમારા જગ તેમની પાસે')}</div><div class="${x.due ? 'm' : 'z'}"><b>${x.due ? rs(x.due) : '₹0 ✓'}</b>${x.due ? t('money due', 'પૈસા બાકી') : t('all paid', 'ચૂકતે')}</div></div>
  <div class="acts"><button class="btn pri" data-a="start" data-flow="give" data-id="${esc(id)}">${ic('water')}${t('Give water', 'પાણી આપો')}</button><button class="btn" data-a="start" data-flow="back" data-id="${esc(id)}">${ic('back')}${t('Jugs back', 'જગ પાછા')}</button><button class="btn" data-a="start" data-flow="pay" data-id="${esc(id)}">${ic('money')}${t('Take money', 'પૈસા લો')}</button></div>
  ${places.length ? `<section class="card"><table><thead><tr><th>${t('Where', 'ક્યાં')}</th><th class="n">${t('Jugs', 'જગ')}</th><th class="n">${t('₹ due', '₹ બાકી')}</th></tr></thead><tbody>${['', ...places.map(p => p.id)].map(pid => { const s = bal.get(L.scopeKey(id, pid)) ?? {jugs: 0, due: 0};
    return `<tr><td>${esc(placeName(pid))}</td><td class="n">${s.jugs}</td><td class="n">${s.due ? rs(s.due) : '–'}</td></tr>`; }).join('')}<tr><td><b>${t('Total', 'કુલ')}</b></td><td class="n"><b>${x.jugs}</b></td><td class="n"><b>${rs(x.due)}</b></td></tr></tbody></table>
    <p class="hint" style="margin:8px 0 0">${t('Each place keeps its own count.', 'દરેક જગ્યાનો હિસાબ અલગ રહે છે.')}</p></section>` : ''}
  ${open.length ? `<section class="card"><b>${t('Bookings', 'બુકિંગ')}</b><ul class="rows">${open.map(b => `<li><div class="row"><span>${fmtWhen(b.due)} · ${esc(itemsText(bookingLines(b)))}</span></div></li>`).join('')}</ul></section>` : ''}
  <section class="card"><b>${t('History', 'ઇતિહાસ')}</b><ul class="rows">${hist.map(({e, s}) => {
    if (s) return `<li><div class="row"><span>${t(`${-s.delta} jug(s) lost or broken`, `${-s.delta} જગ ખોવાયા/તૂટ્યા`)}: ${esc(s.reason)}<span class="sub">${esc(placeName(s.placeId))} · ${esc(userName(s.by))}</span></span><span class="hint" style="margin:0;white-space:nowrap">${fmtWhen(s.at)}</span></div></li>`;
    const v = voids.get(e.id);
    return `<li><div class="row"><span class="${v ? 'void' : ''}">${esc(entryText(e))}<span class="sub">${places.length ? esc(placeName(e.placeId)) + ' · ' : ''}${esc(whoText(e))}</span></span>
      <span class="pills"><span class="hint" style="margin:0;white-space:nowrap">${fmtWhen(e.at)}</span>${!v && e.kind === 'visit' ? `<button class="btn sm" data-go="bill" data-arg="${esc(e.id)}">${t('Bill', 'બિલ')}</button>` : ''}${!v && isOwner() ? `<button class="btn sm" data-a="void" data-id="${esc(e.id)}">${t('Cancel entry', 'એન્ટ્રી રદ કરો')}</button>` : ''}</span></div>
      ${v ? `<div class="voidnote">${t('Cancelled', 'રદ')}: ${esc(v.reason)} · ${esc(userName(v.by))} · ${fmtWhen(v.at)}</div>` : ''}</li>`; }).join('') || `<li class="empty">${t('No visits yet.', 'હજી કોઈ મુલાકાત નથી.')}</li>`}</ul></section>
  <div class="acts"><button class="btn sm" data-a="statement" data-id="${esc(id)}">${ic('print')}${t('Statement (PDF)', 'સ્ટેટમેન્ટ (PDF)')}</button>${isOwner() ? `<button class="btn sm" data-a="lost" data-id="${esc(id)}">${t('Jug lost or broken', 'જગ ખોવાયો/તૂટ્યો')}</button>` : ''}<button class="btn sm" data-go="editcust" data-arg="${esc(id)}">${t('Edit', 'બદલો')}</button></div>`;
};

// ---------- Kachu bill: a simple slip, not a tax invoice ----------
const billNo = e => L.dayKey(e.at).slice(5).replace('-', '') + '-' + e.id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase();
function billParts(e){
  const f = L.billFigures(app.db, e), c = cust(e.customerId);
  const items = e.lines.filter(l => l.qty).map(l => [itemsText([l]), l.rate, l.qty * l.rate]);
  const sums = [[t('Total', 'કુલ'), rs(f.charge), items.length], [t('Earlier due', 'જૂના બાકી'), rs(f.earlier), f.earlier > 0], [`${t('Paid', 'મળ્યા')} (${e.method === 'upi' ? 'UPI' : t('cash', 'રોકડા')})`, rs(f.paid), f.paid],
    [t('Due now', 'હવે બાકી'), rs(Math.max(0, f.due)), true], [t('Empty jugs returned', 'ખાલી જગ પાછા'), f.back, f.back], [t('Our jugs with you', 'તમારી પાસે અમારા જગ'), Math.max(0, f.jugs), true]].filter(x => x[2]);
  return {c, items, sums, head: `${t('Kachu bill', 'કાચું બિલ')} ${billNo(e)}`, who: c.name + (e.placeId ? ' · ' + placeName(e.placeId) : '')};
}
const billHtml = b => `<p><b>${esc(b.who)}</b><br>+91 ${esc(b.c.mobile)}</p>
  <table>${b.items.length ? `<thead><tr><th>${t('Item', 'વસ્તુ')}</th><th class="n">${t('Rate', 'ભાવ')}</th><th class="n">₹</th></tr></thead>` : ''}<tbody>${b.items.map(([n, r, a]) => `<tr><td>${esc(n)}</td><td class="n">${rs(r)}</td><td class="n">${rs(a)}</td></tr>`).join('')}
  ${b.sums.map(([n, v]) => `<tr><td colspan="2">${esc(n)}</td><td class="n"><b>${esc(v)}</b></td></tr>`).join('')}</tbody></table>
  <p class="hint" style="margin:8px 0 0">${t('Not a tax invoice', 'આ ટેક્સ ઇન્વૉઇસ નથી')}</p>`;
const billText = (b, e) => [`*${shopName()}*`, `${b.head} · ${fmtWhen(e.at)}`, b.who, '',
  ...b.items.map(([n, r, a]) => `${n} × ${rs(r)} = ${rs(a)}`), ...b.sums.map(([n, v]) => `${n}: ${v}`)].join('\n');
const billEntry = id => app.db.entries.find(e => e.id === id && !app.db.voids.some(v => v.entryId === id));
S.bill = id => {
  const e = billEntry(id);
  if (!e) return `<p class="empty">${t('This entry was cancelled, so it has no bill.', 'આ એન્ટ્રી રદ થઈ છે, તેથી તેનું બિલ નથી.')}</p>`;
  const b = billParts(e);
  return `<h1>${esc(b.head)}</h1><p class="hint">${fmtWhen(e.at)}</p><section class="card">${billHtml(b)}</section>
  <div class="acts" style="grid-template-columns:1fr 1fr"><button class="btn pri" data-a="billSend" data-id="${esc(id)}">${ic('send')}WhatsApp</button><button class="btn" data-a="billPrint" data-id="${esc(id)}">${ic('print')}${t('Print', 'પ્રિન્ટ')}</button></div>
  <button class="btn wide" data-a="openCust" data-id="${esc(e.customerId)}">${t('Open customer', 'ગ્રાહક જુઓ')}</button>`;
};
Object.assign(A, {
  billSend: d => { const e = billEntry(d.id), b = billParts(e); window.open(`https://wa.me/91${b.c.mobile}?text=${encodeURIComponent(billText(b, e))}`, '_blank', 'noopener'); },
  billPrint: d => { const e = billEntry(d.id), b = billParts(e); printDoc(b.head, `<div class="slip">${billHtml(b)}</div>`, fmtWhen(e.at)); },
});

// ---------- Bookings ----------
S.bookings = () => {
  const open = app.db.bookings.filter(b => b.status === 'open').sort((a, b) => a.due < b.due ? -1 : 1), now = new Date();
  const canNotify = 'Notification' in window && Notification.permission === 'default';
  return `<h1>${t('Bookings', 'બુકિંગ')}</h1><p class="hint">${t('Future orders, with a reminder inside the app.', 'ભવિષ્યના ઓર્ડર, એપમાં યાદ કરાવવા સાથે.')}</p>
  <button class="btn pri wide" data-a="start" data-flow="book" style="margin-bottom:14px">${ic('book')} ${t('New booking', 'નવું બુકિંગ')}</button>
  ${canNotify ? `<button class="btn wide" data-a="notify" style="margin-bottom:14px">${ic('bell')} ${t('Also show reminders as pop-ups', 'રીમાઇન્ડર પોપ-અપમાં પણ બતાવો')}</button>` : ''}
  ${open.map(b => { const c = cust(b.customerId), dueNow = new Date(b.remind) <= now;
    return `<section class="card">${dueNow ? `<div class="remind" style="margin-bottom:10px">${ic('bell')}<span class="grow">${new Date(b.due) < now ? t('Time has passed: deliver or change the date', 'સમય વીતી ગયો: ડિલિવરી નોંધો કે તારીખ બદલો') : t('Reminder', 'રીમાઇન્ડર')}</span></div>` : ''}
    <div class="sentence" style="font-size:19px">${fmtWhen(b.due)} · ${esc(c?.name)}</div>
    <div>${esc(itemsText(bookingLines(b)))}${b.placeId ? ' · ' + esc(placeName(b.placeId)) : ''}${b.note ? ' · ' + esc(b.note) : ''}</div>
    <div class="hint" style="margin:0">${t('Reminder', 'રીમાઇન્ડર')}: ${fmtWhen(b.remind)}</div>
    <div class="acts" style="margin:12px 0 0"><button class="btn sm" data-a="rebook" data-id="${esc(b.id)}">${t('Change date', 'તારીખ બદલો')}</button><button class="btn sm danger" data-a="cancelBook" data-id="${esc(b.id)}">${t('Cancel', 'રદ કરો')}</button><button class="btn sm pri" data-a="deliver" data-id="${esc(b.id)}">${t('Record delivery', 'ડિલિવરી નોંધો')}</button></div></section>`; }).join('') || `<p class="empty">${t('No bookings.', 'કોઈ બુકિંગ નથી.')}</p>`}`;
};

// ---------- Accounts ----------
app.accTab = 'wanted';
const wantedRows = () => L.wantedList(app.db).map(r => [r.customer.name, r.customer.mobile, r.placeId ? placeName(r.placeId) : '', r.jugs, r.due, r.since ? L.dayKey(r.since) : '']);
const wantedHead = () => [t('Customer', 'ગ્રાહક'), t('Mobile', 'મોબાઇલ'), t('Place', 'જગ્યા'), t('Jugs out', 'જગ બહાર'), t('Money due', 'પૈસા બાકી'), t('Due since', 'ક્યારથી બાકી')];
const bookRows = () => L.dayBook(app.db).map(d => [d.day, d.sold, d.back, d.charged, d.cash, d.upi, d.atShop, d.out, d.due]);
const bookHead = () => [t('Date', 'તારીખ'), t('Jugs sold', 'જગ વેચાયા'), t('Jugs back', 'જગ પાછા'), t('Charged', 'વેચાણ'), t('Cash', 'રોકડા'), 'UPI', t('Jugs at shop', 'દુકાનમાં જગ'), t('Jugs out', 'જગ બહાર'), t('Money due', 'પૈસા બાકી')];
function entryRows(from, to){
  const voided = new Map(app.db.voids.map(v => [v.entryId, v]));
  return app.db.entries.filter(e => e.kind === 'visit' && L.dayKey(e.at) >= from && L.dayKey(e.at) <= to).sort((a, b) => a.at < b.at ? -1 : 1).map(e => {
    const c = cust(e.customerId), tt = L.entryTotals(e);
    const v = voided.get(e.id), n = x => v ? 0 : x; // a cancelled row adds nothing to Excel sums
    return [L.dayKey(e.at), fmtTime(e.at), c?.name, c?.mobile, e.placeId ? placeName(e.placeId) : '', itemsText(e.lines || []), n(tt.out), n(tt.back), n(tt.charge), n(tt.paid), e.method, userName(e.by), e.driver ? userName(e.driver) : '', v ? t('cancelled: ', 'રદ: ') + v.reason : ''];
  });
}
const entryHead = () => [t('Date', 'તારીખ'), t('Time', 'સમય'), t('Customer', 'ગ્રાહક'), t('Mobile', 'મોબાઇલ'), t('Place', 'જગ્યા'), t('Items', 'વસ્તુ'), t('Our jugs given', 'અમારા જગ આપ્યા'), t('Jugs back', 'જગ પાછા'), t('Charged', 'વેચાણ'), t('Paid', 'મળ્યા'), t('Method', 'રીત'), t('By', 'કોણે'), t('Driver', 'ડ્રાઇવર'), t('Note', 'નોંધ')];
const driverName = id => id ? userName(id) : t('At the shop', 'દુકાન પર');
const driverDate = () => app.ddate || L.dayKey(new Date());
const driverHead = () => [t('Driver', 'ડ્રાઇવર'), t('Items given', 'શું આપ્યું'), t('Visits', 'મુલાકાત'), t('Jugs back', 'જગ પાછા'), t('Cash', 'રોકડા'), 'UPI'];
const driverRows = () => L.driverDay(app.db, driverDate()).map(d => [driverName(d.driver), itemsText(d.lines), d.visits.length, d.back, d.cash, d.upi]);
const table = (head, rows, numFrom = 99) => `<table><thead><tr>${head.map((h, i) => `<th class="${i >= numFrom ? 'n' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((v, i) => `<td class="${i >= numFrom ? 'n' : ''}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

S.accounts = () => {
  const tab = app.accTab, now = new Date();
  let body;
  if (tab === 'wanted') {
    const rows = L.wantedList(app.db), done = L.allReturned(app.db), away = L.regularsAway(app.db, now);
    body = `${checkCard()}<p class="hint">${t('Who still has our jugs or owes money.', 'કોની પાસે અમારા જગ કે પૈસા બાકી છે.')}</p>
      <section class="card">${rows.length ? `<table><thead><tr><th>${t('Customer · mobile', 'ગ્રાહક · મોબાઇલ')}</th><th class="n">${t('Jugs', 'જગ')}</th><th class="n">${t('₹ due', '₹ બાકી')}</th></tr></thead><tbody>${rows.map(r =>
        `<tr><td><button class="row" style="min-height:44px;padding:0" data-a="openCust" data-id="${esc(r.customer.id)}">${two(`<b>${esc(r.customer.name)}</b>`, '+91 ' + esc(r.customer.mobile) + (r.placeId ? ' · ' + esc(placeName(r.placeId)) : ''))}</button></td><td class="n">${r.jugs || '–'}</td><td class="n">${r.due ? rs(r.due) + (r.since ? `<span class="sub">${t('since', 'થી')} ${fmtDay(r.since)}</span>` : '') : '–'}</td></tr>`).join('')}</tbody></table>` : `<p class="empty">${t('Nothing is out. Every jug and rupee is back.', 'કંઈ બાકી નથી.')}</p>`}</section>
      <div class="acts" style="grid-template-columns:1fr 1fr"><button class="btn sm" data-a="report" data-r="wanted" data-f="pdf">${ic('print')}PDF</button><button class="btn sm" data-a="report" data-r="wanted" data-f="csv">${ic('file')}Excel (CSV)</button></div>
      <section class="card"><b>${t('Returned every jug ✓', 'બધા જગ પાછા આપ્યા ✓')}</b><ul class="rows">${done.map(c => `<li><button class="row" data-a="openCust" data-id="${esc(c.id)}">${two(esc(c.name), '+91 ' + esc(c.mobile))}<span class="pill ok">${t('All clear', 'ચૂકતે')}</span></button></li>`).join('') || `<li class="empty">–</li>`}</ul></section>
      <section class="card"><b>${t('Regulars not seen for a week', 'એક અઠવાડિયાથી ન આવેલા નિયમિત ગ્રાહકો')}</b><ul class="rows">${away.map(c => `<li><button class="row" data-a="openCust" data-id="${esc(c.id)}">${two(esc(c.name), t('last visit', 'છેલ્લી મુલાકાત') + ' ' + fmtDay(L.lastVisit(app.db, c.id).at))}<span class="pills">${balPills(L.customerTotals(app.db, c.id))}</span></button></li>`).join('') || `<li class="empty">–</li>`}</ul></section>`;
  } else if (tab === 'day') {
    const f = L.dayFigures(app.db, L.dayKey(now)), book = L.dayBook(app.db).filter(d => d.day !== L.dayKey(now));
    body = `<p class="hint">${t('Every day is kept automatically.', 'દરેક દિવસનો હિસાબ આપમેળે સચવાય છે.')}</p><section class="card" style="overflow-x:auto"><table><thead><tr><th>${t('Day', 'દિવસ')}</th><th class="n">${t('Sold', 'વેચાયા')}</th><th class="n">${t('Back', 'પાછા')}</th><th class="n">${t('Received', 'મળ્યા')}</th><th class="n">${t('At shop', 'દુકાનમાં')}</th><th class="n">${t('Out', 'બહાર')}</th><th class="n">${t('₹ due', '₹ બાકી')}</th></tr></thead><tbody>
      <tr><td><b>${t('Today so far', 'આજે અત્યાર સુધી')}</b></td><td class="n">${f.sold}</td><td class="n">${f.back}</td><td class="n">${rs(f.cash + f.upi)}</td><td class="n" colspan="3">–</td></tr>
      ${book.map(d => `<tr><td>${fmtDay(L.dayStart(d.day))}</td><td class="n">${d.sold}</td><td class="n">${d.back}</td><td class="n">${rs(d.cash + d.upi)}</td><td class="n">${d.atShop}</td><td class="n">${d.out}</td><td class="n">${rs(d.due)}</td></tr>`).join('')}</tbody></table></section>
      <div class="acts" style="grid-template-columns:1fr 1fr"><button class="btn sm" data-a="report" data-r="daybook" data-f="pdf">${ic('print')}PDF</button><button class="btn sm" data-a="report" data-r="daybook" data-f="csv">${ic('file')}Excel (CSV)</button></div>`;
  } else if (tab === 'driver') {
    const day = driverDate(), isToday = day === L.dayKey(now), list = L.driverDay(app.db, day);
    body = `<p class="hint">${t('Who delivered what, and the money each driver should hand over.', 'કોણે શું પહોંચાડ્યું અને દરેક ડ્રાઇવરે કેટલા પૈસા આપવાના.')}</p>
      <div class="acts"><button class="btn sm" data-a="dday" data-v="-1">‹ ${t('Day before', 'આગલો દિવસ')}</button><b style="align-self:center;text-align:center">${fmtDay(L.dayStart(day))}</b><button class="btn sm" data-a="dday" data-v="1" ${isToday ? 'disabled' : ''}>${t('Next day', 'પછીનો દિવસ')} ›</button></div>
      ${list.map(d => `<section class="card"><b>${esc(driverName(d.driver))}</b><p style="margin:4px 0">${esc(itemsText(d.lines)) || t('No water given', 'પાણી આપ્યું નથી')}</p>
        <div class="pills" style="justify-content:flex-start"><span class="pill jug">${d.back} ${t('jugs back', 'જગ પાછા')}</span><span class="pill ok">${rs(d.cash)} ${t('cash', 'રોકડા')}</span><span class="pill ok">${rs(d.upi)} UPI</span></div>
        ${d.driver ? `<ul class="rows">${d.visits.map(visitRow).join('')}</ul>` : ''}</section>`).join('') || `<p class="empty">${t('No entries on this day.', 'આ દિવસે કોઈ એન્ટ્રી નથી.')}</p>`}
      ${drivers().length ? '' : `<p class="hint">${t('Add drivers in Settings → Users.', 'સેટિંગ → યુઝરમાં ડ્રાઇવર ઉમેરો.')}</p>`}
      ${list.length ? `<div class="acts" style="grid-template-columns:1fr 1fr"><button class="btn sm" data-a="report" data-r="drivers" data-f="pdf">${ic('print')}PDF</button><button class="btn sm" data-a="report" data-r="drivers" data-f="csv">${ic('file')}Excel (CSV)</button></div>` : ''}`;
  } else {
    const today = L.dayKey(now);
    body = `<section class="card form"><b>${t('Every entry between two dates', 'બે તારીખ વચ્ચેની બધી એન્ટ્રી')}</b>
      <div class="row2"><div><label for="rfrom">${t('From', 'થી')}</label><input id="rfrom" type="date" value="${app.rfrom || today}" data-in="rfrom"></div><div><label for="rto">${t('To', 'સુધી')}</label><input id="rto" type="date" value="${app.rto || today}" data-in="rto"></div></div>
      <div class="actions"><button class="btn" data-a="report" data-r="entries" data-f="pdf">${ic('print')}PDF</button><button class="btn" data-a="report" data-r="entries" data-f="csv">${ic('file')}Excel (CSV)</button></div></section>
      <p class="hint">${t('A customer statement is on each customer page. PDF opens the print window: choose "Save as PDF". Share the saved file from the phone or PC as usual.', 'ગ્રાહકનું સ્ટેટમેન્ટ દરેક ગ્રાહકના પેજ પર છે. PDF માટે પ્રિન્ટ ખૂલશે: "Save as PDF" પસંદ કરો. સાચવેલી ફાઇલ ફોન કે PC માંથી મોકલો.')}</p>`;
  }
  return `<h1>${t('Accounts', 'હિસાબ')}</h1>
    <div class="tabs">${[['wanted', 'Still out', 'બાકી યાદી'], ['driver', 'Drivers', 'ડ્રાઇવર'], ['day', 'Day book', 'રોજમેળ'], ['rep', 'Reports', 'રિપોર્ટ']].map(([k, e, g]) => `<button data-a="acc" data-tab="${k}" aria-pressed="${tab === k}">${t(e, g)}</button>`).join('')}</div>${body}`;
};

// ---------- Settings ----------
const ROLE = r => r === 'owner' ? t('owner', 'માલિક') : r === 'driver' ? t('driver', 'ડ્રાઇવર') : t('staff', 'સ્ટાફ');
function googleCard(){
  if (!cloud.configured()) return '';
  const s = cloud.status(), on = s.state !== 'off';
  if (!on && !isOwner()) return '';
  return `<section class="card"><b>${ic('cloud', 'style="vertical-align:-6px"')} ${t('Same register on every device', 'દરેક ડિવાઇસ પર એક જ રજિસ્ટર')}</b>
    <p>${on ? t(`Connected to <b>${esc(s.email)}</b>. Every phone and computer connected to this account shows the same register.`, `<b>${esc(s.email)}</b> સાથે જોડાયેલ. આ એકાઉન્ટ સાથે જોડાયેલા દરેક ફોન અને કમ્પ્યુટર પર એક જ રજિસ્ટર દેખાય છે.`)
      : t('Connect any Google account you choose. Then connect the same account on the other phones and computers: a new entry shows on all of them within seconds.', 'તમને ગમે તે Google એકાઉન્ટ જોડો. પછી બીજા ફોન અને કમ્પ્યુટર પર એ જ એકાઉન્ટ જોડો: નવી એન્ટ્રી થોડી સેકન્ડમાં બધા પર દેખાશે.')}</p>
    ${on ? `<div class="gbox">${gline()}</div>` : ''}
    ${isOwner() ? `<div class="acts" style="margin:10px 0 0">${on ? `<button class="btn sm" data-a="gOff">${t('Disconnect', 'જોડાણ કાઢો')}</button><button class="btn sm danger" data-a="gCut">${t('Disconnect all devices', 'બધા ડિવાઇસ કાઢો')}</button>` : `<button class="btn sm pri" data-a="gConnect">${t('Connect Google', 'Google જોડો')}</button>`}</div>` : ''}</section>`;
}
S.settings = () => {
  const bs = backup.status(), owner = isOwner(), p = prices(), cnt = L.shopCounts(app.db), users = app.db.settings.users || [];
  return `<h1>${t('Settings', 'સેટિંગ')}</h1>
  <section class="card"><b>${ic('save', 'style="vertical-align:-6px"')} ${t('Backup', 'બેકઅપ')}</b>
    <p>${backup.byOther() ? t(`Another device saves the daily backup files, last on ${fmtWhen(app.db.settings.saver.upd)}. This device also keeps a copy of every day inside the app.`, `રોજની બેકઅપ ફાઇલ બીજું ડિવાઇસ સાચવે છે, છેલ્લે ${fmtWhen(app.db.settings.saver.upd)}. આ ડિવાઇસ પણ એપમાં દરેક દિવસની કોપી રાખે છે.`) : backup.canFolder()
      ? (bs.folderName ? t(`A backup file saves itself to the folder "<b>${esc(bs.folderName)}</b>" when the app opens each day and after every entry.`, `દરરોજ એપ ખોલતાં અને દરેક એન્ટ્રી પછી બેકઅપ આપમેળે "<b>${esc(bs.folderName)}</b>" ફોલ્ડરમાં સચવાય છે.`)
        : t('Choose a backup folder. A folder inside Google Drive (with Google Drive for desktop installed) or on a USB drive is best. Until then, one backup file goes to Downloads each day.', 'બેકઅપ ફોલ્ડર પસંદ કરો. Google Drive ની અંદરનું ફોલ્ડર (Google Drive for desktop સાથે) કે USB ડ્રાઇવ સૌથી સારું. ત્યાં સુધી દરરોજ એક ફાઇલ Downloads માં જશે.'))
      : t('On this device a backup file goes to Downloads the first time the app opens each day. Copy it to Google Drive or another phone now and then.', 'આ ડિવાઇસ પર દરરોજ પહેલી વાર એપ ખોલતાં બેકઅપ ફાઇલ Downloads માં જાય છે. ક્યારેક તેને Google Drive કે બીજા ફોનમાં કોપી કરો.')}</p>
    <ul class="rows">${backup.byOther() ? '' : `<li><div class="row">${t('Last backup file', 'છેલ્લી બેકઅપ ફાઇલ')}<span class="pill ${bs.level === 'ok' ? 'ok' : 'money'}">${bs.last ? fmtWhen(bs.last) : t('none yet', 'હજી નથી')}</span></div></li>`}
      <li><button class="row" data-go="copies">${two(t('Copies kept inside the app', 'એપમાં સાચવેલી કોપી'), t('one per day, last 14 days', 'દરરોજ એક, છેલ્લા 14 દિવસ'))}<span class="pill jug">${t('Show ›', 'જુઓ ›')}</span></button></li>
      <li><div class="row">${two(t('Browser keeps the data safe', 'બ્રાઉઝર ડેટા સાચવી રાખે છે'), app.persisted ? '' : t('Not promised, so keep the daily backups', 'ખાતરી નથી, તેથી રોજ બેકઅપ રાખો'))}<span class="pill ${app.persisted ? 'ok' : 'money'}">${app.persisted ? t('Yes ✓', 'હા ✓') : t('No', 'ના')}</span></div></li></ul>
    <div class="acts" style="margin:10px 0 0"><button class="btn sm" data-a="backupNow">${t('Back up now', 'હમણાં બેકઅપ')}</button>${backup.canFolder() && owner ? `<button class="btn sm" data-a="folder">${bs.folderName ? t('Change folder', 'ફોલ્ડર બદલો') : t('Choose folder', 'ફોલ્ડર પસંદ કરો')}</button>` : ''}${owner ? `<button class="btn sm" data-a="restore">${t('Restore', 'પાછું લાવો')}</button>` : ''}</div>
    <input type="file" id="restoreFile" accept=".json,application/json" class="hide" data-in="restoreFile"></section>
  ${googleCard()}
  <section class="card"><b>${ic('users', 'style="vertical-align:-6px"')} ${t('Users', 'યુઝર')}</b><ul class="rows">
    ${users.map(u => `<li><div class="row">${two(esc(u.name), `${u.role === 'driver' ? '' : esc(u.id) + ' · '}${ROLE(u.role)}${u.off ? ' · ' + (u.role === 'driver' ? t('removed', 'કાઢેલ') : t('blocked', 'બંધ')) : ''}`)}${owner && u.role !== 'owner' ? `<button class="btn sm ${u.off ? '' : 'danger'}" data-a="blockUser" data-id="${esc(u.id)}">${u.role === 'driver' ? (u.off ? t('Add back', 'ફરી ઉમેરો') : t('Remove', 'કાઢો')) : u.off ? t('Allow again', 'ફરી ચાલુ કરો') : t('Block', 'બંધ કરો')}</button>` : ''}</div></li>`).join('')}</ul>
    <div class="acts" style="margin:10px 0 0">${owner ? `<button class="btn sm" data-a="addDriver">+ ${t('Driver', 'ડ્રાઇવર')}</button><button class="btn sm" data-a="addUser">+ ${t('Staff', 'સ્ટાફ')}</button>` : ''}<button class="btn sm" data-a="changePw">${t('My password', 'મારો પાસવર્ડ')}</button></div></section>
  <section class="card"><b>${t('Products and prices', 'વસ્તુ અને ભાવ')}</b>${owner ? `<p class="hint" style="margin:4px 0 0">${t('Tap one to change its name or price.', 'નામ કે ભાવ બદલવા તેના પર દબાવો.')}</p>` : ''}<ul class="rows">
    ${products().map(k => { const row = two(esc(pname(k)), p[k].off ? t('not sold now', 'હમણાં વેચાતું નથી') : L.isJug(k) ? `${t('in their own jug', 'ગ્રાહકના જગમાં')} ${rs(p[k].own ?? p[k].shop)}` : t('does not come back', 'પાછું આવતું નથી')) + `<b>${rs(p[k].shop)}${owner ? ' ›' : ''}</b>`;
      return `<li>${owner ? `<button class="row" data-a="product" data-id="${esc(k)}">${row}</button>` : `<div class="row">${row}</div>`}</li>`; }).join('')}</ul>
    ${owner ? `<div class="acts" style="margin:10px 0 0"><button class="btn sm" data-a="product" data-kind="j">+ ${t('Jug that comes back', 'પાછો આવતો જગ')}</button><button class="btn sm" data-a="product" data-kind="o">+ ${t('Other item', 'બીજી વસ્તુ')}</button></div>` : ''}</section>
  <section class="card"><ul class="rows">
    <li><div class="row">${two(t("Shop's name", 'દુકાનનું નામ'), esc(shopName()))}${owner ? `<button class="btn sm" data-a="shop">${t('Change', 'બદલો')}</button>` : ''}</div></li>
    <li><div class="row"><span>${t('Jugs the shop owns', 'દુકાનના કુલ જગ')}<span class="sub">${cnt.atShop} ${t('at shop', 'દુકાનમાં')} · ${cnt.out} ${t('out', 'બહાર')}</span></span><span class="pills"><b style="font-size:20px">${cnt.owned}</b>${owner ? `<button class="btn sm" data-a="stock" data-v="1">+ ${t('Add', 'ઉમેરો')}</button><button class="btn sm" data-a="stock" data-v="-1">− ${t('Remove', 'ઓછા')}</button>` : ''}</span></div></li>
    ${owner ? `<li><button class="row" data-a="opening">${two(t('Opening balance for a customer', 'ગ્રાહકનો શરૂઆતનો હિસાબ'), t('Jugs and money already out before using this app', 'એપ પહેલાં બહાર ગયેલા જગ અને બાકી પૈસા'))}<span class="pill jug">+</span></button></li>` : ''}
    <li><div class="row">${t('Language', 'ભાષા')}<span>${t('Use the switch at the top', 'ઉપરનું બટન વાપરો')}</span></div></li>
    <li><div class="row">${t('App version', 'એપનું વર્ઝન')}<b>${VERSION}</b></div></li>
    <li><button class="row" data-a="signOut"><span>${ic('lock', sm)} ${t('Sign out', 'બહાર નીકળો')} · ${esc(app.user.name)}</span><span>›</span></button></li></ul></section>`;
};

// ---------- actions ----------
// Shared entries would come straight back from the other devices, so a restore needs the link off first.
const notShared = () => { if (!cloud.conf()) return true; toast(t('Disconnect Google first, then restore. For one wrong entry, cancel that entry instead.', 'પહેલાં Google નું જોડાણ કાઢો, પછી પાછું લાવો. એક ખોટી એન્ટ્રી માટે તે એન્ટ્રી રદ કરો.')); return false; };
const numOk = (v, min = 0) => /^\d+$/.test(String(v).trim()) && Number(v) >= min;
Object.assign(A, {
  start: d => startFlow(d.flow, d.id),
  openCust: d => go('customer', d.id),
  acc: d => { app.accTab = d.tab; go('accounts'); },
  dday: d => { const x = L.dayStart(driverDate()); x.setDate(x.getDate() + Number(d.v)); app.ddate = L.dayKey(x); redraw(); },
  statement: d => {
    const c = cust(d.id), x = L.customerTotals(app.db, d.id), voided = new Set(app.db.voids.map(v => v.entryId));
    const rows = app.db.entries.filter(e => e.customerId === d.id && !voided.has(e.id)).sort((a, b) => a.at < b.at ? -1 : 1).map(e => [fmtWhen(e.at), e.placeId ? placeName(e.placeId) : '', entryText(e)]);
    printDoc(t('Statement', 'સ્ટેટમેન્ટ') + ' · ' + c.name, `<p>+91 ${esc(c.mobile)} · <b>${x.jugs} ${t('of our jugs with them', 'અમારા જગ તેમની પાસે')}</b> · <b>${rs(x.due)} ${t('due', 'બાકી')}</b></p>${table([t('When', 'ક્યારે'), t('Place', 'જગ્યા'), t('What', 'શું')], rows)}`);
  },
  void: async d => {
    if (!ownerOnly()) return;
    const e = app.db.entries.find(x => x.id === d.id), stop = L.voidProblem(app.db, e.id);
    if (stop) return toast(t('Later entries depend on this one (it would leave a balance below zero). Cancel the newer entries first, newest first.', 'પછીની એન્ટ્રી આના પર આધારિત છે (હિસાબ શૂન્યથી ઓછો થઈ જાય). પહેલાં નવી એન્ટ્રી રદ કરો, સૌથી નવી પહેલાં.'));
    const v = await ask({title: t('Cancel this entry?', 'આ એન્ટ્રી રદ કરવી છે?'), text: esc(entryText(e)) + '<br>' + t('It stays in the history, crossed out. Balances leave it out.', 'તે ઇતિહાસમાં લીટી સાથે રહેશે. હિસાબમાં નહીં ગણાય.'),
      fields: [{name: 'reason', label: t('Why? (required)', 'કેમ? (ફરજિયાત)')}], ok: t('Cancel entry', 'એન્ટ્રી રદ કરો'), danger: true, check: x => x.reason.trim() ? '' : t('Write the reason.', 'કારણ લખો.')});
    if (!v) return;
    await commit('voids', {id: uid(), entryId: e.id, reason: v.reason.trim()});
    toast(t('Entry cancelled', 'એન્ટ્રી રદ થઈ')); redraw();
  },
  lost: async d => {
    if (!ownerOnly()) return;
    const places = placesOf(d.id), bal = L.balances(app.db);
    const v = await ask({title: t('Jug lost or broken', 'જગ ખોવાયો કે તૂટ્યો'), text: t('Lowers this customer\'s jugs and the jugs the shop owns. No charge is added.', 'ગ્રાહકના જગ અને દુકાનના કુલ જગ ઓછા થશે. કોઈ ચાર્જ નહીં ઉમેરાય.'),
      fields: [...(places.length ? [{name: 'place', label: t('Where', 'ક્યાં'), options: ['', ...places.map(p => p.id)].map(pid => [pid, placeName(pid)]), value: ''}] : []),
        {name: 'qty', label: t('How many jugs', 'કેટલા જગ'), inputmode: 'numeric', value: '1'}, {name: 'reason', label: t('What happened', 'શું થયું')}],
      ok: t('Save', 'સાચવો'), check: x => { const has = bal.get(L.scopeKey(d.id, x.place || ''))?.jugs ?? 0;
        return !numOk(x.qty, 1) ? t('Whole number, at least 1.', 'પૂરો આંકડો, ઓછામાં ઓછો 1.') : Number(x.qty) > has ? t(`They have only ${has} of our jugs there.`, `ત્યાં તેમની પાસે ફક્ત ${has} અમારા જગ છે.`) : !x.reason.trim() ? t('Write what happened.', 'શું થયું તે લખો.') : ''; }});
    if (!v) return;
    await commit('stock', {id: uid(), delta: -Number(v.qty), reason: v.reason.trim(), customerId: d.id, placeId: v.place || ''});
    toast(t('Saved', 'સચવાયું')); redraw();
  },
  rebook: async d => {
    const b = app.db.bookings.find(x => x.id === d.id), local = new Date(new Date(b.due).getTime() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    const v = await ask({title: t('New delivery date and time', 'નવી તારીખ અને સમય'), fields: [{name: 'when', label: t('When', 'ક્યારે'), type: 'datetime-local', value: local}],
      check: x => new Date(x.when) > new Date() ? '' : t('Choose a time in the future.', 'ભવિષ્યનો સમય પસંદ કરો.')});
    if (!v) return;
    const due = new Date(v.when).toISOString();
    await commit('bookings', {...b, due, remind: remindAt(due, b.remindKind)}); redraw();
  },
  cancelBook: async d => {
    const b = app.db.bookings.find(x => x.id === d.id);
    if (!await confirmAsk(t('Cancel this booking?', 'આ બુકિંગ રદ કરવું છે?'), esc(cust(b.customerId)?.name) + ' · ' + fmtWhen(b.due), t('Cancel booking', 'બુકિંગ રદ કરો'), true)) return;
    await commit('bookings', {...b, status: 'cancelled'}); toast(t('Booking cancelled', 'બુકિંગ રદ થયું')); redraw();
  },
  deliver: d => { startFlow('give', null, app.db.bookings.find(x => x.id === d.id)); toast(t('Check the actual quantity before saving', 'સાચવતાં પહેલાં સાચી સંખ્યા ચકાસો')); },
  notify: async () => { await Notification.requestPermission(); redraw(); },
  report: d => {
    const day = L.dayKey(new Date());
    const [head, rows, title, num] = d.r === 'wanted' ? [wantedHead(), wantedRows(), t('Still out', 'બાકી યાદી'), 3]
      : d.r === 'drivers' ? [driverHead(), driverRows(), t('Drivers', 'ડ્રાઇવર') + ' ' + driverDate(), 2]
      : d.r === 'daybook' ? [bookHead(), bookRows(), t('Day book', 'રોજમેળ'), 1]
      : [entryHead(), entryRows(app.rfrom || day, app.rto || day), t('Entries', 'એન્ટ્રી') + ` ${app.rfrom || day} – ${app.rto || day}`, 6];
    if (d.f === 'csv') { download(`register-${d.r}-${d.r === 'drivers' ? driverDate() : day}.csv`, L.toCSV([head, ...rows])); toast(t('CSV saved. It opens in Excel.', 'CSV સચવાઈ. Excel માં ખૂલશે.')); }
    else printDoc(title, rows.length ? table(head, rows, num) : `<p>${t('Nothing to show.', 'બતાવવા કંઈ નથી.')}</p>`);
  },
  backupNow: async () => { await backup.run('tap'); toast(t('Backup saved ✓', 'બેકઅપ સચવાયું ✓')); redraw(); },
  folder: async () => { if (!ownerOnly()) return; try { await backup.chooseFolder(); toast(t('Backup folder set ✓', 'બેકઅપ ફોલ્ડર નક્કી ✓')); redraw(); } catch { /* the user closed the picker */ } },
  restore: () => ownerOnly() && notShared() && document.getElementById('restoreFile').click(),
  product: async d => { // data-id: change this one; data-kind: add one, j = a jug that comes back, o = sold and gone
    if (!ownerOnly()) return;
    const k = d.id, p = k ? prices()[k] : {}, jug = k ? L.isJug(k) : d.kind === 'j', was = k ? {name: pname(k, 'en'), gu: p.name ? p.gu : pname(k, 'gu')} : {};
    const v = await ask({title: k ? pname(k) : jug ? t('Add a jug that comes back', 'પાછો આવતો જગ ઉમેરો') : t('Add another item', 'બીજી વસ્તુ ઉમેરો'),
      text: k ? t('Old sales keep their price, but show the new name. For a different product, add a new one.', 'જૂના વેચાણનો ભાવ એ જ રહેશે, પણ નામ નવું દેખાશે. બીજી વસ્તુ માટે નવી ઉમેરો.') : jug ? '' : t('Sold and gone: nothing comes back, like a bottle.', 'વેચાઈ ગઈ, પાછી ન આવે, જેમ કે બોટલ.'),
      fields: [{name: 'name', label: t('Name', 'નામ'), value: was.name}, {name: 'gu', label: t('Name in Gujarati (optional)', 'ગુજરાતીમાં નામ (મરજિયાત)'), value: was.gu},
        {name: 'shop', label: t('Price ₹', 'ભાવ ₹'), inputmode: 'numeric', value: p.shop}, ...(jug ? [{name: 'own', label: t("Price in the customer's own jug ₹", 'ગ્રાહકના પોતાના જગમાં ભાવ ₹'), inputmode: 'numeric', value: p.own ?? p.shop}] : []),
        ...(k ? [{name: 'off', label: t('Sell it now?', 'હમણાં વેચવું છે?'), options: [['', t('Yes', 'હા')], ['1', t('No, hide it', 'ના, છુપાવો')]], value: p.off ? '1' : ''}] : [])],
      check: x => !x.name.trim() ? t('Write the name.', 'નામ લખો.') : products().some(o => o !== k && pname(o, 'en').toLowerCase() === x.name.trim().toLowerCase()) ? t('There is already a product with this name.', 'આ નામની વસ્તુ પહેલેથી છે.')
        : !numOk(x.shop) || (jug && !numOk(x.own)) ? t('Prices must be whole rupees.', 'ભાવ પૂરા રૂપિયામાં લખો.') : x.off && !sold().some(o => o !== k) ? t('Keep at least one product.', 'ઓછામાં ઓછી એક વસ્તુ રાખો.') : ''});
    if (!v) return;
    const name = v.name.trim(), gu = v.gu.trim(), upd = stamp(app.db.settings.pricesAt);
    await saveShared({pricesAt: upd, prices: {[k || `${d.kind}-${Date.now().toString(36)}${uid().slice(0, 4)}`]: {shop: Number(v.shop), ...(jug ? {own: Number(v.own)} : {}),
      ...(p.name || name !== was.name || gu !== was.gu ? {name, gu} : {}), ...(v.off ? {off: true} : {}), upd}}}); // a built-in name that was not touched keeps its own words for one and many
    toast(t('Saved', 'સચવાયું')); redraw();
  },
  shop: async () => {
    if (!ownerOnly()) return;
    const s = app.db.settings.shop ?? {name: 'Jabreshwar Jaldhara', gu: 'જબરેશ્વર જળધારા'};
    const v = await ask({title: t("Shop's name", 'દુકાનનું નામ'), text: t('Shown at the top and on every bill, on all devices.', 'ઉપર અને દરેક બિલ પર, બધા ડિવાઇસમાં દેખાશે.'),
      fields: [{name: 'name', label: t('Name', 'નામ'), value: s.name}, {name: 'gu', label: t('Name in Gujarati (optional)', 'ગુજરાતીમાં નામ (મરજિયાત)'), value: s.gu}], check: x => x.name.trim() ? '' : t('Write the name.', 'નામ લખો.')});
    if (!v) return;
    await saveShared({shop: {name: v.name.trim(), gu: v.gu.trim(), upd: stamp(app.db.settings.shop?.upd)}});
    toast(t('Saved', 'સચવાયું')); redraw();
  },
  stock: async d => {
    if (!ownerOnly()) return;
    const add = d.v === '1', out = L.shopCounts(app.db);
    const v = await ask({title: add ? t('Add jugs', 'જગ ઉમેરો') : t('Remove jugs from the shop', 'દુકાનમાંથી જગ ઓછા કરો'),
      fields: [{name: 'qty', label: t('How many', 'કેટલા'), inputmode: 'numeric', value: ''}, {name: 'reason', label: add ? t('Why (e.g. new jugs bought)', 'કેમ (જેમ કે નવા જગ ખરીદ્યા)') : t('Why (e.g. 1 broken at the shop)', 'કેમ (જેમ કે દુકાનમાં 1 તૂટ્યો)')}],
      check: x => !numOk(x.qty, 1) ? t('Whole number, at least 1.', 'પૂરો આંકડો, ઓછામાં ઓછો 1.') : !add && Number(x.qty) > out.atShop ? t(`Only ${out.atShop} jugs are at the shop. For a jug lost at a customer, use their page.`, `દુકાનમાં ફક્ત ${out.atShop} જગ છે. ગ્રાહક પાસે ખોવાયેલા જગ માટે તેમનું પેજ વાપરો.`) : !x.reason.trim() ? t('Write the reason.', 'કારણ લખો.') : ''});
    if (!v) return;
    await commit('stock', {id: uid(), delta: (add ? 1 : -1) * Number(v.qty), reason: v.reason.trim()}); redraw();
  },
  opening: async () => {
    if (!ownerOnly()) return;
    if (!app.db.customers.length) { toast(t('Add the customer first (Customers → New customer).', 'પહેલાં ગ્રાહક ઉમેરો (ગ્રાહકો → નવો ગ્રાહક).')); return go('newcust'); }
    const opts = [];
    for (const c of byName()) { opts.push([c.id + '|', c.name]); for (const p of placesOf(c.id)) opts.push([c.id + '|' + p.id, c.name + ' · ' + p.name]); }
    const v = await ask({title: t('Opening balance', 'શરૂઆતનો હિસાબ'), text: t('Jugs and money that were already out before this app. They count in balances but not as sales.', 'આ એપ પહેલાં બહાર ગયેલા જગ અને બાકી પૈસા. હિસાબમાં ગણાશે, વેચાણમાં નહીં.'),
      fields: [{name: 'who', label: t('Customer', 'ગ્રાહક'), options: opts, value: opts[0][0]}, {name: 'jugs', label: t('Our jugs with them', 'તેમની પાસે અમારા જગ'), inputmode: 'numeric', value: '0'},
        {name: 'due', label: t('Money due ₹', 'બાકી પૈસા ₹'), inputmode: 'numeric', value: '0'}, {name: 'since', label: t('Since (date)', 'ક્યારથી (તારીખ)'), type: 'date', value: L.dayKey(new Date())}],
      check: x => !numOk(x.jugs) || !numOk(x.due) ? t('Whole numbers only.', 'ફક્ત પૂરા આંકડા.') : (Number(x.jugs) + Number(x.due) === 0 ? t('Enter jugs or money.', 'જગ કે પૈસા લખો.') : !x.since ? t('Choose the date.', 'તારીખ પસંદ કરો.') : '')});
    if (!v) return;
    const [customerId, placeId] = v.who.split('|');
    await commit('entries', {id: uid(), kind: 'opening', at: L.dayStart(v.since).toISOString(), customerId, placeId, lines: [], back: 0, paid: 0, method: '', openJugs: Number(v.jugs), openDue: Number(v.due), note: ''});
    toast(t('Opening balance saved', 'શરૂઆતનો હિસાબ સચવાયો')); redraw();
  },
  addDriver: async () => {
    if (!ownerOnly()) return;
    const v = await ask({title: t('Add a driver', 'ડ્રાઇવર ઉમેરો'), text: t('Only a name to pick when you save an entry. Drivers do not sign in.', 'એન્ટ્રી સાચવતી વખતે પસંદ કરવાનું ફક્ત નામ. ડ્રાઇવર લોગિન કરતા નથી.'),
      fields: [{name: 'name', label: t('Name', 'નામ')}],
      check: x => !x.name.trim() ? t('Write the name.', 'નામ લખો.') : drivers().some(u => u.name.toLowerCase() === x.name.trim().toLowerCase()) ? t('There is already a driver with this name.', 'આ નામનો ડ્રાઇવર પહેલેથી છે.') : ''});
    if (!v) return;
    await saveUser({id: uid(), name: v.name.trim(), role: 'driver'});
    toast(t('Driver added', 'ડ્રાઇવર ઉમેરાયો')); redraw();
  },
  addUser: async () => {
    if (!ownerOnly()) return;
    const users = app.db.settings.users;
    const v = await ask({title: t('Add a staff user', 'સ્ટાફ યુઝર ઉમેરો'), text: t('Staff can enter visits and bookings. Only the owner can cancel entries, change prices or restore.', 'સ્ટાફ એન્ટ્રી અને બુકિંગ કરી શકે. એન્ટ્રી રદ, ભાવ બદલવા કે પાછું લાવવું ફક્ત માલિક કરી શકે.'),
      fields: [{name: 'name', label: t('Name', 'નામ')}, {name: 'id', label: t('User ID', 'યુઝર ID')}, {name: 'pw', label: t('Password (at least 6)', 'પાસવર્ડ (ઓછામાં ઓછા 6)'), type: 'password'}],
      check: x => !x.name.trim() || !x.id.trim() ? t('Fill in name and user ID.', 'નામ અને યુઝર ID લખો.') : users.some(u => u.id.toLowerCase() === x.id.trim().toLowerCase()) ? t('That user ID is taken.', 'આ યુઝર ID પહેલેથી છે.') : x.pw.length < 6 ? t('Password needs at least 6 characters.', 'પાસવર્ડમાં ઓછામાં ઓછા 6 અક્ષર.') : ''});
    if (!v) return;
    await saveUser({id: v.id.trim(), name: v.name.trim(), role: 'staff', ...(await hashPassword(v.pw))});
    toast(t('Staff user added', 'સ્ટાફ યુઝર ઉમેરાયો')); redraw();
  },
  blockUser: async d => {
    if (!ownerOnly()) return;
    const u = app.db.settings.users.find(x => x.id === d.id);
    if (!u.off && !await (u.role === 'driver'
      ? confirmAsk(t(`Remove ${u.name}?`, `${u.name} ને યાદીમાંથી કાઢવા છે?`), t('Their name no longer shows for new entries. Old entries stay.', 'નવી એન્ટ્રીમાં તેમનું નામ નહીં દેખાય. જૂની એન્ટ્રી રહેશે.'), t('Remove', 'કાઢો'), true)
      : confirmAsk(t(`Block ${u.name}?`, `${u.name} ને બંધ કરવા છે?`), t('They can no longer sign in. Their old entries stay. If they have a connected device of their own, also press Disconnect all devices in Settings.', 'તે હવે લોગિન કરી શકશે નહીં. જૂની એન્ટ્રી રહેશે. જો તેમના પોતાના ડિવાઇસ પર એપ જોડાયેલી હોય, તો સેટિંગમાં "બધા ડિવાઇસ કાઢો" પણ દબાવો.'), t('Block', 'બંધ કરો'), true))) return;
    await saveUser({...u, off: !u.off, offAt: stamp(u.offAt)}); redraw();
  },
  gConnect: async () => {
    try { await cloud.connect(); }
    catch (x) {
      if (x.code !== 'other-register') { cloudFailed(x); return redraw(); }
      if (!ownerOnly() || !await confirmAsk(t('This Google account already has a register', 'આ Google એકાઉન્ટમાં પહેલેથી રજિસ્ટર છે'), t('Use that one on this device? What is on this device now is replaced. A copy of it is kept first.', 'આ ડિવાઇસ પર Google વાળું રજિસ્ટર વાપરવું છે? હાલ અહીં જે છે તે બદલાઈ જશે. પહેલાં તેની કોપી સચવાશે.'), t('Use that one', 'તે વાપરો'), true)) { if (cloud.halfway()) await cloud.disconnect(); return redraw(); }
      try { await cloud.connect(true); } catch (y) { cloudFailed(y); return redraw(); }
      sessionStorage.removeItem('jj-user'); localStorage.removeItem('jj-user'); return location.reload(); // different users now: sign in again
    }
    redraw(); toast(t('Connected to Google ✓', 'Google સાથે જોડાયું ✓'));
  },
  gCut: async () => {
    if (!ownerOnly() || !await confirmAsk(t('Disconnect all devices?', 'બધા ડિવાઇસ કાઢવા છે?'), t('For a lost phone, or when someone leaves. Every device must choose the Google account again, this one now. No entry is lost.<br><br>Lost phone? Also <a href="https://myaccount.google.com/device-activity" target="_blank" rel="noopener">sign it out of Google</a>.', 'ફોન ખોવાય કે કોઈ કામ છોડે ત્યારે. દરેક ડિવાઇસે Google એકાઉન્ટ ફરી પસંદ કરવું પડશે, આ ડિવાઇસે હમણાં જ. કોઈ એન્ટ્રી જતી નથી.<br><br>ફોન ખોવાયો છે? <a href="https://myaccount.google.com/device-activity" target="_blank" rel="noopener">તેને Google માંથી પણ સાઇન આઉટ કરો</a>.'), t('Disconnect all', 'બધા કાઢો'), true)) return;
    try { await cloud.cutOff(); } catch { toast(t('No device was disconnected. Check the internet, then press it again.', 'કોઈ ડિવાઇસ કાઢ્યું નથી. ઇન્ટરનેટ ચકાસો, પછી ફરી દબાવો.')); }
  },
  gOff: async () => {
    if (!ownerOnly() || !await confirmAsk(t('Disconnect Google?', 'Google નું જોડાણ કાઢવું છે?'), t('This device keeps everything it has, but stops sending and receiving entries.', 'આ ડિવાઇસ પર બધું રહેશે, પણ એન્ટ્રી મોકલવાનું અને મેળવવાનું બંધ થશે.'), t('Disconnect', 'જોડાણ કાઢો'), true)) return;
    await cloud.disconnect(); redraw();
  },
  changePw: async () => {
    const v = await ask({title: t('Change my password', 'મારો પાસવર્ડ બદલો'), fields: [{name: 'old', label: t('Current password', 'હાલનો પાસવર્ડ'), type: 'password'}, {name: 'pw', label: t('New password (at least 6)', 'નવો પાસવર્ડ (ઓછામાં ઓછા 6)'), type: 'password'}, {name: 'pw2', label: t('New password again', 'નવો પાસવર્ડ ફરી'), type: 'password'}],
      check: x => x.pw.length < 6 ? t('Password needs at least 6 characters.', 'પાસવર્ડમાં ઓછામાં ઓછા 6 અક્ષર.') : x.pw !== x.pw2 ? t('The two new passwords differ.', 'બંને નવા પાસવર્ડ અલગ છે.') : ''});
    if (!v) return;
    const users = app.db.settings.users, me = users.find(u => u.id === app.user.id);
    if (!await verify(v.old, me)) return toast(t('Current password is wrong.', 'હાલનો પાસવર્ડ ખોટો છે.'));
    remember(await saveUser({...me, ...(await hashPassword(v.pw))})); toast(t('Password changed', 'પાસવર્ડ બદલાયો'));
  },
  signOut: () => { sessionStorage.removeItem('jj-user'); localStorage.removeItem('jj-user'); location.reload(); },
});
Object.assign(IN, {
  csearch: el => { document.getElementById('clist').innerHTML = clist(el.value.trim() ? L.search(app.db, el.value) : byName()); },
  rfrom: el => { app.rfrom = el.value; },
  rto: el => { app.rto = el.value; },
  restoreFile: async el => {
    const file = el.files[0]; el.value = '';
    if (!file || !ownerOnly()) return;
    let r;
    try { r = await backup.readFile(file); } catch { return toast(t('This is not a backup file of this app. Nothing was changed.', 'આ એપની બેકઅપ ફાઇલ નથી. કંઈ બદલાયું નથી.')); }
    await confirmRestore(r.data);
  },
});
async function confirmRestore(data){
    if (!notShared()) return;
    const r = {data, theirs: L.summary(data), ours: L.summary(app.db)};
    const row = (label, k, f = v => v) => `<tr><td>${label}</td><td class="n">${f(r.ours[k])}</td><td class="n"><b>${f(r.theirs[k])}</b></td></tr>`;
    const ok = await confirmAsk(t('Restore this backup?', 'આ બેકઅપ પાછું લાવવું છે?'),
      `<table><thead><tr><th></th><th class="n">${t('Now', 'હાલ')}</th><th class="n">${t('In the file', 'ફાઇલમાં')}</th></tr></thead><tbody>${row(t('Customers', 'ગ્રાહકો'), 'customers')}${row(t('Entries', 'એન્ટ્રી'), 'entries')}${row(t('Jugs out', 'જગ બહાર'), 'jugsOut')}${row(t('Money due', 'પૈસા બાકી'), 'due', rs)}</tbody></table>
      ${t('Everything now on this device is replaced. A copy of it is kept inside the app first.', 'આ ડિવાઇસ પરનું બધું બદલાઈ જશે. પહેલાં તેની કોપી એપમાં સચવાશે.')}`, t('Restore', 'પાછું લાવો'), true);
    if (!ok) return;
    await backup.restore(r.data);
    app.user = app.db.settings.users?.find(u => u.id === app.user.id) || app.user;
    toast(t('Backup restored ✓', 'બેકઅપ પાછું આવ્યું ✓')); go('home');
}
// The copies are read from IndexedDB after the screen draws, so the list fills in a moment later.
async function fillCopies(){
  const list = await backup.copies(), el = document.getElementById('copies');
  if (!el) return;
  el.innerHTML = list.map(c => `<li><div class="row">${two(c.day.startsWith('before-restore-') ? t('Before a restore', 'પાછું લાવતાં પહેલાં') + ' · ' + fmtWhen(c.at) : fmtDay(L.dayStart(c.day)) + ' · ' + fmtTime(c.at),
    `${c.sum.customers} ${t('customers', 'ગ્રાહકો')} · ${c.sum.jugsOut} ${t('jugs out', 'જગ બહાર')} · ${rs(c.sum.due)} ${t('due', 'બાકી')}`)}${isOwner() ? `<button class="btn sm" data-a="copyRestore" data-day="${esc(c.day)}">${t('Restore this', 'આ પાછું લાવો')}</button>` : ''}</div></li>`).join('')
    || `<li class="empty">${t('No copies yet.', 'હજી કોઈ કોપી નથી.')}</li>`;
}
S.copies = () => { setTimeout(fillCopies); return `<h1>${t('Copies inside the app', 'એપમાં સાચવેલી કોપી')}</h1><p class="hint">${t('Made by themselves: one per day, plus one before each restore. They live in this browser, so keep the backup files too.', 'આપમેળે બને છે: દરરોજ એક, અને દરેક પાછું લાવતાં પહેલાં એક. તે આ બ્રાઉઝરમાં રહે છે, તેથી બેકઅપ ફાઇલો પણ રાખો.')}</p>
  <ul class="rows card" id="copies" style="padding:4px 12px"><li class="empty">…</li></ul>`; };
A.copyRestore = async d => { if (!ownerOnly()) return; const c = (await backup.copies()).find(x => x.day === d.day); if (c) await confirmRestore(c.data); };
