// English first; the switch at the top turns every screen into Gujarati. The choice stays on this device.
import { isJug } from './ledger.js';
import { app } from './state.js';

let LANG = localStorage.getItem('jj-lang') === 'gu' ? 'gu' : 'en';
export const lang = () => LANG;
export function setLang(l){ LANG = l === 'gu' ? 'gu' : 'en'; localStorage.setItem('jj-lang', LANG); document.documentElement.lang = LANG; }
export const t = (e, g) => LANG === 'gu' ? g : e;

const PNAMES = {
  cj: {e: 'Cold jug', e1: 'cold jug', ep: 'cold jugs', g: 'ઠંડો જગ', gp: 'ઠંડા જગ'},
  nj: {e: 'Normal jug', e1: 'normal jug', ep: 'normal jugs', g: 'સાદો જગ', gp: 'સાદા જગ'},
  cb: {e: 'Cold bottle', e1: 'cold bottle', ep: 'cold bottles', g: 'ઠંડી બોટલ', gp: 'ઠંડી બોટલ'},
  nb: {e: 'Normal bottle', e1: 'normal bottle', ep: 'normal bottles', g: 'સાદી બોટલ', gp: 'સાદી બોટલ'},
};
// Names typed by the owner. They are plain text: put them through esc() wherever they go into HTML.
const typed = k => { const p = app.db?.settings.prices?.[k]; return p?.name ? p : null; };
export function pname(k, l = LANG){
  const p = typed(k), n = PNAMES[k] ?? {e: 'Item', g: 'વસ્તુ'};
  return p ? (l === 'gu' && p.gu) || p.name : l === 'gu' ? n.g : n.e;
}
export function shopName(){
  const s = app.db?.settings.shop;
  if (s) return (LANG === 'gu' && s.gu) || s.name;
  return app.db?.settings.users?.length ? t('Jabreshwar Jaldhara', 'જબરેશ્વર જળધારા') : t('Jug register', 'જગ રજિસ્ટર'); // set up before version 1.3, which asks for the name
}
export function itemsText(lines, l = LANG){
  const gu = l === 'gu';
  return lines.filter(x => x.qty).map(x => { const n = !typed(x.p) && PNAMES[x.p];
    return `${x.qty} ${!n ? '× ' + pname(x.p, l) : gu ? n.gp : x.qty === 1 ? n.e1 : n.ep}${isJug(x.p) && x.own ? (gu ? ' (ગ્રાહકના જગમાં)' : ' (their own jug)') : ''}`; }).join(', ');
}
export const rs = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const loc = () => LANG === 'gu' ? 'gu-IN' : 'en-IN';
export const fmtDay = x => new Date(x).toLocaleDateString(loc(), {weekday: 'short', day: 'numeric', month: 'short'});
export const fmtLong = x => new Date(x).toLocaleDateString(loc(), {weekday: 'long', day: 'numeric', month: 'long'});
export const fmtTime = x => new Date(x).toLocaleTimeString(loc(), {hour: 'numeric', minute: '2-digit'});
export const fmtWhen = x => fmtDay(x) + ', ' + fmtTime(x);
