// Small shared pieces: icons, escaping, pills, toast, dialogs, print and file download.
import { t, rs } from './i18n.js';

const I = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 010 7M18 14.7c1.8.7 3 2.5 3.5 5.3"/>',
  ledger: '<path d="M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3z"/><path d="M9 9h6M9 13h6"/>',
  sliders: '<path d="M4 6h9M19 6h1M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="16" cy="6" r="2.2"/><circle cx="9" cy="12" r="2.2"/><circle cx="17" cy="18" r="2.2"/>',
  water: '<path d="M12 3s7 7.5 7 12a7 7 0 01-14 0c0-4.5 7-12 7-12z"/>',
  back: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>',
  money: '<path d="M6 4h12M6 9h12M6 4h4a5 5 0 010 10H6l8 7"/>',
  book: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  jug: '<path d="M8 3h8M9.5 3v3M14.5 3v3"/><rect x="5" y="6" width="14" height="15" rx="3"/><path d="M5 11h14"/>',
  bottle: '<path d="M10 2h4v4l2 3v12a1 1 0 01-1 1H9a1 1 0 01-1-1V9l2-3z"/>',
  cold: '<path d="M12 2v20M4 7l16 10M20 7L4 17"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h8V3M8 21v-7h8v7"/>',
  bell: '<path d="M6 16v-5a6 6 0 0112 0v5l2 2H4z"/><path d="M10 21a2 2 0 004 0"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  file: '<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5"/>',
  cloud: '<path d="M7 19a5 5 0 01-.5-9.97A6 6 0 0118 10.5 4.3 4.3 0 0117.5 19z"/>',
  send: '<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/>',
};
export const ic = (k, extra = '') => `<svg class="i" ${extra} viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;
export const sm = 'style="width:16px;height:16px;vertical-align:-3px"';
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const two = (a, b) => `<span>${a}<span class="sub">${b}</span></span>`;
export const balPills = ({jugs, due}) =>
  (jugs ? `<span class="pill jug">${ic('jug', sm)}${jugs} ${t('jugs', 'જગ')}</span>` : '') +
  (due ? `<span class="pill money">${rs(due)} ${t('due', 'બાકી')}</span>` : '') +
  (!jugs && !due ? `<span class="pill ok">${t('All clear', 'બધું ચૂકતે')}</span>` : '');

export function toast(m){
  const el = document.getElementById('toast');
  el.textContent = m; el.classList.remove('hide');
  clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.add('hide'), 3000);
}

// A small form in a <dialog>. fields: [{name, label, type, value, inputmode, options:[[value,label]]}]. Resolves to values or null.
export function ask({title, text = '', fields = [], ok = t('Save', 'સાચવો'), danger = false, check}){
  const dlg = document.getElementById('dlg');
  dlg.innerHTML = `<form method="dialog" class="form" novalidate><h2>${esc(title)}</h2>${text ? `<p class="hint">${text}</p>` : ''}
    ${fields.map(f => `<label for="dlg-${f.name}">${esc(f.label)}</label>${f.options
      ? `<select id="dlg-${f.name}" name="${f.name}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${v === f.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
      : `<input id="dlg-${f.name}" name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.inputmode ? `inputmode="${f.inputmode}"` : ''} autocomplete="off">`}`).join('')}
    <div class="ferr" role="alert"></div>
    <div class="actions"><button class="btn" value="cancel" formnovalidate>${t('Cancel', 'રદ કરો')}</button><button class="btn pri ${danger ? 'danger' : ''}" value="ok">${esc(ok)}</button></div></form>`;
  return new Promise(resolve => {
    const form = dlg.querySelector('form');
    form.onsubmit = e => {
      if (e.submitter?.value !== 'ok') return; // cancel closes the dialog
      const vals = Object.fromEntries(new FormData(form));
      const err = check?.(vals);
      if (err) { e.preventDefault(); form.querySelector('.ferr').textContent = err; return; }
      dlg.returnValue = 'ok'; dlg.vals = vals;
    };
    dlg.onclose = () => resolve(dlg.returnValue === 'ok' ? dlg.vals : null);
    dlg.returnValue = ''; dlg.showModal();
    dlg.querySelector('input,select,button')?.focus(); // not a link in the text
  });
}
export const confirmAsk = (title, text, ok, danger = false) => ask({title, text, ok, danger}).then(v => v !== null);

export function printDoc(title, html, when = new Date().toLocaleString()){
  const p = document.getElementById('print');
  p.innerHTML = `<h1>${esc(title)}</h1><p>${t('Jabreshwar Jaldhara', 'જબરેશ્વર જળધારા')} · ${esc(when)}</p>${html}`;
  window.print();
}
export function download(name, text, type = 'text/csv;charset=utf-8'){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type}));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
