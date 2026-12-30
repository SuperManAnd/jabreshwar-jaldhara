// Start-up, first-run setup, sign-in, the language switch and click routing.
import * as backup from './backup.js';
import * as cloud from './cloud.js';
import { DEFAULT_PRICES, dayKey } from './ledger.js';
import { app, S, A, IN, go, redraw, reload, refresh, uid, commit, setSetting, saveUser, chan, isOwner, remember, remembered } from './state.js';
import { t, lang, setLang, fmtLong, fmtWhen, itemsText, shopName } from './i18n.js';
import { ic, esc, toast } from './ui.js';
import { hashPassword, verify, recoveryCode } from './auth.js';
import { cust } from './flow.js';
import { cloudFailed, cloudMsg } from './screens.js';

const NAV = [['home', 'home', 'Home', 'હોમ'], ['customers', 'users', 'Customers', 'ગ્રાહકો'], ['bookings', 'book', 'Bookings', 'બુકિંગ'], ['accounts', 'ledger', 'Accounts', 'હિસાબ'], ['settings', 'sliders', 'Settings', 'સેટિંગ']];
app.hooks.name = () => { document.title = document.getElementById('shop').textContent = shopName(); };
function chrome(){
  document.documentElement.lang = lang();
  if (app.db) app.hooks.name();
  document.getElementById('date').textContent = fmtLong(new Date()) + (app.user ? ' · ' + app.user.name : '');
  const sw = document.getElementById('lang');
  sw.setAttribute('aria-checked', lang() === 'gu');
  sw.querySelector('.l-en').className = 'l-en ' + (lang() === 'en' ? 'on' : 'off');
  sw.querySelector('.l-gu').className = 'l-gu ' + (lang() === 'gu' ? 'on' : 'off');
  document.getElementById('upd').textContent = t('Update ready. Tap here.', 'નવું વર્ઝન તૈયાર છે. અહીં દબાવો.');
  document.getElementById('nav').innerHTML = app.user ? NAV.map(([k, i, e, g]) => `<button data-go="${k}">${ic(i)}<span>${t(e, g)}</span></button>`).join('') : '';
}

// ---------- first run, sign-in ----------
const field = (id, label, type = 'text', extra = '') => `<label for="${id}">${label}</label><input id="${id}" type="${type}" autocomplete="off" ${extra}>`;
const val = id => document.getElementById(id).value;
const ferr = m => { document.getElementById('ferr').textContent = m; };
S.welcome = () => `<div class="center card"><h1>${t('Welcome', 'સ્વાગત છે')}</h1>
  <p class="hint">${t('Is the shop already using this app?', 'દુકાનમાં આ એપ પહેલેથી વપરાય છે?')}</p>
  <button class="btn pri wide" data-a="join">${ic('cloud')} ${t("Yes, open the shop's register", 'હા, દુકાનનું રજિસ્ટર ખોલો')}</button>
  <p class="hint" style="margin:6px 0 16px">${t("Choose the same Google account the shop already uses.", 'દુકાન જે Google એકાઉન્ટ વાપરે છે તે જ પસંદ કરો.')}</p>
  <button class="btn wide" data-go="setup">${t('No, start a new register', 'ના, નવું રજિસ્ટર શરૂ કરો')}</button>
  <p class="hint" style="margin:6px 0 0">${t('Only once, for the owner.', 'ફક્ત એક જ વાર, માલિક માટે.')}</p>
  <div class="ferr" id="ferr" role="alert"></div></div>`;
S.setup = () => `<div class="center card form"><h1>${t('Start a new register', 'નવું રજિસ્ટર શરૂ કરો')}</h1>
  <p class="hint">${t('Name the shop, create the owner\'s sign-in and say how many jugs the shop owns.', 'દુકાનનું નામ લખો, માલિકનું લોગિન બનાવો અને દુકાનના કુલ જગ લખો.')}</p>
  ${field('s-shop', t('Shop\'s name, as on the bill', 'દુકાનનું નામ, બિલ પર હોય તેવું'))}${field('s-name', t('Owner\'s name', 'માલિકનું નામ'))}${field('s-id', t('User ID', 'યુઝર ID'))}
  ${field('s-pw', t('Password (at least 6)', 'પાસવર્ડ (ઓછામાં ઓછા 6)'), 'password')}${field('s-pw2', t('Password again', 'પાસવર્ડ ફરી'), 'password')}
  ${field('s-jugs', t('How many jugs does the shop own?', 'દુકાન પાસે કુલ કેટલા જગ છે?'), 'text', 'inputmode="numeric"')}
  <div class="ferr" id="ferr" role="alert"></div><div class="actions"><button class="btn pri" data-a="setup">${t('Create', 'બનાવો')}</button></div></div>`;
S.code = code => `<div class="center card"><h1>${t('Write this code in the paper notebook', 'આ કોડ કાગળની નોટબુકમાં લખી લો')}</h1>
  <p class="hint">${t('If the owner forgets the password, this code sets a new one. It is shown only once.', 'માલિક પાસવર્ડ ભૂલી જાય તો આ કોડથી નવો બનાવી શકાય. આ ફક્ત એક જ વાર બતાવાશે.')}</p>
  <div class="code">${esc(code)}</div><button class="btn pri wide" data-a="codeDone">${t('I have written it down', 'મેં લખી લીધો')}</button></div>`;
S.login = () => `<div class="center card form"><h1>${ic('lock')} ${t('Sign in', 'લોગિન')}</h1>
  ${field('l-id', t('User ID', 'યુઝર ID'))}${field('l-pw', t('Password', 'પાસવર્ડ'), 'password')}
  <label class="check"><input type="checkbox" id="l-stay"><span>${t('Stay signed in', 'લોગિન ચાલુ રાખો')}<span class="sub">${t('Only on your own phone or computer', 'ફક્ત તમારા પોતાના ફોન કે કમ્પ્યુટર પર')}</span></span></label>
  <div class="ferr" id="ferr" role="alert"></div><div class="actions"><button class="btn pri" data-a="login">${t('Sign in', 'લોગિન')}</button></div>
  <p><button class="price-btn" data-go="forgot">${t('Forgot the owner\'s password?', 'માલિકનો પાસવર્ડ ભૂલી ગયા?')}</button></p></div>`;
S.forgot = () => `<div class="center card form"><h1>${t('Set a new owner password', 'માલિકનો નવો પાસવર્ડ')}</h1>
  <p class="hint">${t('Use the code written in the notebook when the app was set up.', 'એપ શરૂ કરતી વખતે નોટબુકમાં લખેલો કોડ વાપરો.')}</p>
  ${field('f-code', t('Code (XXXX-XXXX)', 'કોડ (XXXX-XXXX)'))}${field('f-pw', t('New password (at least 6)', 'નવો પાસવર્ડ (ઓછામાં ઓછા 6)'), 'password')}
  <div class="ferr" id="ferr" role="alert"></div><div class="actions"><button class="btn" data-go="login">${t('Back', 'પાછળ')}</button><button class="btn pri" data-a="reset">${t('Save', 'સાચવો')}</button></div></div>`;

Object.assign(A, {
  setup: async () => {
    const shop = val('s-shop').trim(), name = val('s-name').trim(), id = val('s-id').trim(), pw = val('s-pw'), jugs = val('s-jugs').trim();
    if (!shop) return ferr(t("Type the shop's name.", 'દુકાનનું નામ લખો.'));
    if (!name || !id) return ferr(t('Fill in the name and user ID.', 'નામ અને યુઝર ID લખો.'));
    if (pw.length < 6) return ferr(t('Password needs at least 6 characters.', 'પાસવર્ડમાં ઓછામાં ઓછા 6 અક્ષર.'));
    if (pw !== val('s-pw2')) return ferr(t('The two passwords differ.', 'બંને પાસવર્ડ અલગ છે.'));
    if (!/^\d+$/.test(jugs)) return ferr(t('Type the number of jugs, e.g. 40.', 'જગની સંખ્યા લખો, જેમ કે 40.'));
    const code = recoveryCode();
    await setSetting('reg', uid());
    await setSetting('recovery', await hashPassword(code));
    await setSetting('prices', DEFAULT_PRICES); await setSetting('pricesAt', new Date().toISOString());
    await setSetting('shop', {name: shop, gu: '', upd: new Date().toISOString()});
    const user = await saveUser({id, name, role: 'owner', ...(await hashPassword(pw))});
    remember(user);
    if (Number(jugs)) await commit('stock', {id: uid(), delta: Number(jugs), reason: t('Opening count', 'શરૂઆતની ગણતરી')});
    go('code', code);
  },
  codeDone: () => start(),
  join: async (d, b) => {
    b.disabled = true; ferr('');
    try { await cloud.connect(); chrome(); go('login'); }
    catch (x) { if (!x.code) console.error(x); b.disabled = false; ferr(cloudMsg(x.code)); }
  },
  login: async () => {
    const id = val('l-id').trim().toLowerCase(), u = app.db.settings.users.find(x => x.role !== 'driver' && x.id.toLowerCase() === id);
    if (!u || !await verify(val('l-pw'), u)) return ferr(t('User ID or password is wrong.', 'યુઝર ID કે પાસવર્ડ ખોટો છે.'));
    if (u.off) return ferr(t('This user is blocked. Ask the owner.', 'આ યુઝર બંધ છે. માલિકને પૂછો.'));
    remember(u, document.getElementById('l-stay').checked); start();
  },
  reset: async () => {
    const pw = val('f-pw');
    if (!await verify(val('f-code').trim().toUpperCase(), app.db.settings.recovery)) return ferr(t('That code is not right.', 'આ કોડ સાચો નથી.'));
    if (pw.length < 6) return ferr(t('Password needs at least 6 characters.', 'પાસવર્ડમાં ઓછામાં ઓછા 6 અક્ષર.'));
    const rec = await hashPassword(pw), owner = app.db.settings.users.find(u => u.role === 'owner');
    await saveUser({...owner, ...rec});
    toast(t('New password saved. Sign in with it.', 'નવો પાસવર્ડ સચવાયો. તેનાથી લોગિન કરો.')); go('login');
  },
});

// ---------- running ----------
let today = dayKey(new Date());
const notified = new Set();
async function start(){
  chrome(); go('home');
  const synced = cloud.halfway() && isOwner() ? A.gConnect() : cloud.start(); // halfway: back from Google, so finish connecting before anything else
  backup.persist().then(x => { app.persisted = x; }, () => {}); // not waited for: some browsers ask the user first, or never answer
  await Promise.race([synced, new Promise(r => setTimeout(r, 10e3))]); // first hear what the other devices entered, and which one makes the backup files
  await backup.daily();
  if (app.screen === 'home') redraw();
}
function tick(){
  if (!app.user) return;
  cloud.tick();
  const now = new Date();
  if (dayKey(now) !== today) { today = dayKey(now); chrome(); backup.daily().then(() => app.screen === 'home' && redraw()); }
  for (const b of app.db.bookings) {
    if (b.status !== 'open' || new Date(b.remind) > now || notified.has(b.id)) continue;
    notified.add(b.id);
    if ('Notification' in window && Notification.permission === 'granted')
      navigator.serviceWorker?.ready.then(r => r.showNotification(`${shopName()}: ${t('delivery', 'ડિલિવરી')}`, {body: `${cust(b.customerId)?.name ?? ''} · ${fmtWhen(b.due)} · ${itemsText(Object.entries(b.qty).map(([p, qty]) => ({p, qty})))}`})).catch(() => {}); // the way phones accept too
    if (app.screen === 'home') redraw();
  }
}

// ---------- a new version of the app ----------
// sw.js fetches a new version by itself, but this window runs the old one until it is loaded again.
let swReg, checkedAt = 0;
function watchUpdates(){
  const sw = navigator.serviceWorker;
  let had = !!sw?.controller; // the very first install is not an update
  sw?.addEventListener('controllerchange', () => { if (had) document.getElementById('upd').classList.remove('hide'); had = true; });
  sw?.register('sw.js').then(r => { swReg = r; checkedAt = Date.now(); }).catch(() => {});
}
// An installed window can stay open for days, and the browser only looks for a new version when the app is opened.
function checkUpdate(){
  if (!swReg || !navigator.onLine || Date.now() - checkedAt < 3600e3) return;
  checkedAt = Date.now(); swReg.update().catch(() => {});
}
A.update = () => app.screen === 'flow' ? toast(t('Finish or cancel this entry first.', 'પહેલાં આ એન્ટ્રી પૂરી કરો કે રદ કરો.')) : location.reload();

// Every button: a second press while it is still working does nothing, and a failure is said instead of leaving the screen as it was.
async function press(d, b){
  if (b.working) return;
  const html = b.innerHTML, slow = b.matches('.center .btn, [data-a="gConnect"]') && setTimeout(() => { b.textContent = t('Please wait…', 'થોડી રાહ જુઓ…'); }, 300); // working out a password or opening Google's page takes seconds on a weak tablet
  b.working = true;
  try { await A[d.a](d, b); }
  catch (x) { console.error(x); (document.getElementById('ferr') ? ferr : toast)(`${t('That did not work. Please try again.', 'આ થયું નહીં. ફરી પ્રયત્ન કરો.')} (${x.name})`); }
  finally { b.working = false; if (slow) { clearTimeout(slow); b.innerHTML = html; } }
}
document.addEventListener('click', e => {
  const b = e.target.closest('button, [data-go]');
  if (!b) return;
  if (b.id === 'lang') { setLang(lang() === 'en' ? 'gu' : 'en'); chrome(); return redraw(); }
  const d = b.dataset;
  if (d.go) { e.preventDefault(); return go(d.go, d.arg); }
  if (d.a && A[d.a]) { e.preventDefault(); press(d, b); }
});
document.addEventListener('input', e => { const el = e.target;
  if (/numeric|tel/.test(el.inputMode) && /[૦-૯]/.test(el.value)) el.value = el.value.replace(/[૦-૯]/g, c => c.charCodeAt(0) - 0x0AE6); // a Gujarati keyboard types ૪૦ for 40
  if (el.type !== 'file') IN[el.dataset.in]?.(el); });
document.addEventListener('change', e => { const el = e.target; if (el.type === 'file') IN[el.dataset.in]?.(el); });
document.addEventListener('keydown', e => { // Enter in a sign-in field presses its main button
  if (e.key === 'Enter' && e.target.matches('.center input')) document.querySelector('.center .btn.pri')?.click();
});

(async function boot(){
  watchUpdates();
  chrome();
  try { await reload(); }
  catch { document.getElementById('main').innerHTML = `<p class="err">${t('This browser cannot store data here (private window?). Open the installed app instead.', 'આ બ્રાઉઝર અહીં ડેટા સાચવી શકતું નથી (પ્રાઇવેટ વિન્ડો?). ઇન્સ્ટોલ કરેલી એપ ખોલો.')}</p>`; return; }
  if (!app.db.settings.device) await setSetting('device', uid());
  if (app.db.settings.users?.length && !app.db.settings.reg) await setSetting('reg', uid()); // set up before registers had an id
  app.hooks.afterSave = () => { cloud.soon(); return backup.run('save'); };
  app.hooks.backupFailed = () => toast(t('Saved. But the backup copy failed: press Back up now in Settings.', 'સચવાયું. પણ બેકઅપ કોપી ન થઈ: સેટિંગમાં "હમણાં બેકઅપ" દબાવો.'));
  if (chan) chan.onmessage = e => { if (e.data !== 'signout') return refresh(); sessionStorage.removeItem('jj-user'); if (app.user) location.reload(); }; // another window saved: work from the same records
  let back = false;
  try { back = cloud.configured() && await cloud.returned(); } catch (x) { cloudFailed(x); }
  if (!app.db.settings.users?.length) { go(cloud.configured() ? 'welcome' : 'setup'); if (back) document.querySelector('[data-a="join"]').click(); return; }
  app.user = remembered();
  if (!app.user) return go('login');
  start(); tick();
})();
setInterval(() => { tick(); checkUpdate(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
