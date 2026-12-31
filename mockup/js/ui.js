export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const paths = {
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  restart: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 3v4.5h-4.5"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7"/>',
  more: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  file: '<path d="M13.5 3.5h-7v17h11V8zM13.5 3.5V8h4"/>',
  folder: '<path d="M3.5 6.5h6l2 2.5h9v10h-17z"/>',
  pen: '<path d="M4 20l1-4L16.5 4.5l3 3L8 19z"/>',
  grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
  warn: '<path d="M12 4 2.8 19.5h18.4zM12 10v4.5M12 17h.01"/>',
  arrd: '<path d="M12 5v14M7 14l5 5 5-5"/>',
  arru: '<path d="M12 19V5M7 10l5-5 5 5"/>',
};
export const icon = (name) => `<svg class="i i-${name}" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
export const spin = '<i class="spin" aria-hidden="true"></i>';

// ---- numbers ----
const u = (v, unit) => `${v}<small>${unit}</small>`;
export const mb = (v) => (v < 0.1 ? u('20', 'KB') : v >= 1000 ? u((v / 1000).toFixed(v >= 10000 ? 1 : 2), 'GB') : u(Math.round(v), 'MB'));
export const rate = (kb) => (kb >= 1000 ? u((kb / 1000).toFixed(1), 'MB/s') : u(Math.round(kb), 'KB/s'));
export const pct = (v) => u(v.toFixed(1), '%');
export const plain = (html) => html.replace(/<small>/g, ' ').replace(/<\/small>/g, '');

// ---- the command that ran, bottom of the screen ----
export function toast(cmd, { busy = 0, done, action } = {}) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `${busy ? spin : icon('check')}<code>${esc(cmd)}</code>`;
  if (action) {
    const b = document.createElement('button');
    b.className = 'link';
    b.textContent = action[0];
    b.onclick = () => { el.remove(); action[1](); };
    el.append(b);
  }
  const box = $('#toasts');
  while (box.children.length > 2) box.firstChild.remove();
  box.append(el);
  const leave = () => { el.classList.add('out'); setTimeout(() => el.remove(), 200); };
  return new Promise((resolve) => setTimeout(() => {
    if (busy) el.firstChild.outerHTML = icon('check');
    done?.();
    resolve();
    setTimeout(leave, action ? 6000 : 2600);
  }, busy));
}

// ---- dialog ----
// Resolves with the form's data, or null when it is closed.
export function ask({ title, body = '', cmd, ok = 'OK', danger, okDisabled, wide, onOpen, check }) {
  const d = document.createElement('dialog');
  if (wide) d.className = 'wide';
  d.innerHTML = `<form method="dialog"><h2>${title}</h2>${body}
    ${cmd ? `<pre class="cmd">${esc(cmd)}</pre>` : ''}
    <p class="err" role="alert" hidden></p>
    <div class="end"><button type="button" class="btn" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" ${okDisabled ? 'disabled' : ''} data-yes>${ok}</button></div></form>`;
  document.body.append(d);
  d.showModal();
  ($('input:not([type=checkbox]),textarea', d) ?? $(danger ? '[data-no]' : '[data-yes]', d)).focus();
  onOpen?.(d);
  return new Promise((resolve) => {
    const close = (v) => { d.remove(); resolve(v); };
    $('[data-no]', d).onclick = () => close(null);
    d.addEventListener('cancel', () => close(null));
    d.addEventListener('pointerdown', (e) => { if (e.target === d) close(null); });
    $('form', d).onsubmit = (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      const bad = check?.(data);
      if (bad) { const p = $('.err', d); p.textContent = bad; p.hidden = false; return; }
      close(data);
    };
  });
}

// ---- pop-up menu under a button ----
let openPop = null;
export function pop(anchor, build, { cls = '', align = 'start', onClose } = {}) {
  if (openPop?.anchor === anchor) { openPop.close(); return null; }
  openPop?.close();
  const el = document.createElement('div');
  el.className = `pop ${cls}`;
  build(el);
  document.body.append(el);
  anchor.setAttribute('aria-expanded', 'true');
  const place = () => {
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    let x = align === 'end' ? r.right - w : r.left;
    x = Math.max(12, Math.min(x, innerWidth - w - 12));
    let y = r.bottom + 8;
    if (y + h > innerHeight - 12) y = r.top - h - 8 > 12 ? r.top - h - 8 : Math.max(12, innerHeight - h - 12);
    el.style.left = `${x}px`; el.style.top = `${y}px`;
  };
  place();
  const close = (focus) => {
    if (openPop?.el !== el) return;
    openPop = null;
    el.remove();
    anchor.setAttribute('aria-expanded', 'false');
    removeEventListener('pointerdown', out, true);
    removeEventListener('keydown', key, true);
    removeEventListener('resize', place);
    if (focus && anchor.isConnected) anchor.focus();
    onClose?.();
  };
  const out = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    if (e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = $$('button:not([disabled]),input:not([disabled]),a', el).filter((x) => x.offsetParent);
      const back = e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey);
      const i = items.indexOf(document.activeElement);
      e.preventDefault();
      items[(i + (back ? -1 : 1) + items.length) % items.length]?.focus();
    }
  };
  addEventListener('pointerdown', out, true);
  addEventListener('keydown', key, true);
  addEventListener('resize', place);
  openPop = { el, anchor, close };
  ($('[data-first]', el) ?? $('button:not([disabled]),input', el))?.focus({ preventScroll: true });
  return openPop;
}
export const closePop = () => openPop?.close();

export function menu(anchor, items) {
  pop(anchor, (el) => {
    el.setAttribute('role', 'menu');
    for (const it of items) {
      const b = document.createElement('button');
      b.setAttribute('role', 'menuitem');
      b.className = `item ${it.danger ? 'danger' : ''}`;
      b.innerHTML = `${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span>${it.hint ? `<em>${esc(it.hint)}</em>` : ''}`;
      b.disabled = !!it.disabled;
      b.onclick = () => { closePop(); it.run(); };
      el.append(b);
    }
  }, { cls: 'menu', align: 'end' });
}
