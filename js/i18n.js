// English first; the switch at the top turns every screen into Gujarati. The choice stays on this device.
import { JUGS } from './ledger.js';

let LANG = localStorage.getItem('jj-lang') === 'gu' ? 'gu' : 'en';
export const lang = () => LANG;
export function setLang(l){ LANG = l === 'gu' ? 'gu' : 'en'; localStorage.setItem('jj-lang', LANG); document.documentElement.lang = LANG; }
export const t = (e, g) => LANG === 'gu' ? g : e;

export const PNAMES = {
  cj: {e: 'Cold jug', e1: 'cold jug', ep: 'cold jugs', g: 'ઠંડો જગ', gp: 'ઠંડા જગ'},
  nj: {e: 'Normal jug', e1: 'normal jug', ep: 'normal jugs', g: 'સાદો જગ', gp: 'સાદા જગ'},
  cb: {e: 'Cold bottle', e1: 'cold bottle', ep: 'cold bottles', g: 'ઠંડી બોટલ', gp: 'ઠંડી બોટલ'},
  nb: {e: 'Normal bottle', e1: 'normal bottle', ep: 'normal bottles', g: 'સાદી બોટલ', gp: 'સાદી બોટલ'},
};
export const pname = k => t(PNAMES[k].e, PNAMES[k].g);
export function itemsText(lines, l = LANG){
  const gu = l === 'gu';
  return lines.filter(x => x.qty).map(x => { const n = PNAMES[x.p];
    return `${x.qty} ${gu ? n.gp : x.qty === 1 ? n.e1 : n.ep}${JUGS.has(x.p) && x.own ? (gu ? ' (ગ્રાહકના જગમાં)' : ' (their own jug)') : ''}`; }).join(', ');
}
export const rs = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const loc = () => LANG === 'gu' ? 'gu-IN' : 'en-IN';
export const fmtDay = x => new Date(x).toLocaleDateString(loc(), {weekday: 'short', day: 'numeric', month: 'short'});
export const fmtLong = x => new Date(x).toLocaleDateString(loc(), {weekday: 'long', day: 'numeric', month: 'long'});
export const fmtTime = x => new Date(x).toLocaleTimeString(loc(), {hour: 'numeric', minute: '2-digit'});
export const fmtWhen = x => fmtDay(x) + ', ' + fmtTime(x);
