// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const paths = {
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  restart: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 3v4.5h-4.5"/>',
  undo: '<path d="M8.5 4.5 4 9l4.5 4.5"/><path d="M4 9h10a5.5 5.5 0 0 1 0 11h-3"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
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

// ---- smooth changes ----
export const calm = matchMedia('(prefers-reduced-motion: reduce)');
const isLive = (a, b) => a.dataset?.m && a.dataset.m === b.dataset?.m && a.dataset.id === b.dataset.id && a.dataset.sum === b.dataset.sum;
// Changes `from` into `to` and touches only what differs, so focus, hover and running transitions survive.
// Children with data-k are matched by that key, the others by position.
function morph(from, to) {
  if (from.nodeName !== to.nodeName || from.nodeType !== to.nodeType) return from.replaceWith(to);
  if (from.nodeType !== 1) { if (from.data !== to.data) from.data = to.data; return; }
  if (isLive(from, to)) return; // the live numbers fill these
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of to.attributes) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  delete from._h;
  morphKids(from, to);
}
function morphKids(from, to) {
  const kids = [...to.childNodes], keys = new Set(kids.map((n) => n.dataset?.k).filter(Boolean)), old = new Map();
  for (const n of [...from.children]) if (n.dataset.k) keys.has(n.dataset.k) ? old.set(n.dataset.k, n) : n.remove();
  let at = from.firstChild;
  for (const n of kids) {
    const k = n.dataset?.k, hit = k ? old.get(k) : at && !at.dataset?.k ? at : null;
    if (!hit) { from.insertBefore(n, at); continue; }
    if (hit === at) at = at.nextSibling; else from.insertBefore(hit, at);
    morph(hit, n);
  }
  while (at) { const n = at; at = at.nextSibling; n.remove(); }
}
export function patch(el, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  morphKids(el, t.content);
}
// Like patch, for a list: rows that moved slide to their new place, new ones fade in.
export function patchList(el, html) {
  const place = () => new Map([...el.children].map((n) => [n.dataset.k, n.getBoundingClientRect().top]));
  if (calm.matches || !el.children.length) return patch(el, html);
  const was = place();
  patch(el, html);
  const kids = [...el.children];
  if (kids.length === was.size && kids.every((n) => was.has(n.dataset.k))) return;
  const now = place();
  for (const n of kids) {
    const a = was.get(n.dataset.k), b = now.get(n.dataset.k);
    if (b > innerHeight && !(a < innerHeight)) continue;
    if (a === undefined) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    else if (Math.abs(a - b) > 1) n.animate([{ transform: `translateY(${a - b}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  }
}
// Cross-fade from one page to the next. The change itself is done at once.
export function swap(change) {
  if (!document.startViewTransition || calm.matches || document.hidden) return void change();
  document.startViewTransition(change).ready.catch(() => {});
}
// After signing in, as in Windows 8: the login page slides up like a sheet, and what is under it flies in from the right
let flying = [];
export const settle = () => { for (const f of flying.splice(0)) f(); };
export function enter(main, change) {
  const old = $('.auth', main), box = old?.getBoundingClientRect(), peak = $('.peak:not([hidden])', old), at = peak?.getBoundingClientRect();
  if (!old || calm.matches || document.hidden) return change();
  settle();
  document.activeElement?.blur();
  const sheet = document.createElement('div'), root = document.documentElement;
  sheet.className = 'sheet'; sheet.inert = true;
  const put = (el, r) => { el.style.cssText += `;position:absolute;animation:none;min-height:0;margin:0;right:auto;bottom:auto;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`; };
  change();
  if (peak) put(peak, { left: at.left - box.left, top: at.top - box.top, width: at.width, height: at.height });
  put(old, box); sheet.append(old); document.body.append(sheet); root.classList.add('enter');
  const all = [], end = () => { sheet.remove(); root.classList.remove('enter'); for (const a of all) a.cancel(); };
  const up = sheet.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }], { duration: 480, easing: 'cubic-bezier(.7, 0, .3, 1)', fill: 'forwards' });
  up.onfinish = () => sheet.remove();
  all.push(up);
  // the name, the menu, then the rows or parts of the page that can be seen; a large part counts as what is in it
  const seen = (el) => { const r = el.getBoundingClientRect(); return r.width && r.height && r.bottom > 0 && r.top < innerHeight; };
  const parts = (el) => [...el.children].filter(seen).flatMap((x) => (x.children.length > 1 && !x.matches('.pane, .row, form') && x.offsetHeight > innerHeight * .3 ? parts(x) : [x]));
  const far = Math.min(1, innerWidth / 1100), list = [$('.brand'), $('#top nav'), ...parts($('.page', main) ?? main)].filter((x) => x && seen(x));
  list.forEach((el, i) => all.push(el.animate( // `translate`, because rows use transform themselves
    [{ translate: `${Math.round(Math.min(600, 220 + i * 22) * far)}px 0`, opacity: 0 }, { opacity: 1, offset: .35 }, { translate: '0 0', opacity: 1 }],
    { delay: 170 + Math.min(i, 15) * 38, duration: 800, easing: 'cubic-bezier(.1, .9, .2, 1)', fill: 'backwards' })));
  flying.push(end);
  Promise.allSettled(all.map((a) => a.finished)).then(() => { if (flying.includes(end)) settle(); });
}
// Fade something out, then remove it
const fadeOut = (el) => { if (calm.matches) return el.remove(); el.inert = true; el.classList.add('out'); setTimeout(() => el.remove(), 110); };

// ---- numbers ----
const u = (v, unit) => `${v}<small>${unit}</small>`;
export const mb = (v) => (v < 0.1 ? u('20', 'KB') : v >= 1000 ? u((v / 1000).toFixed(v >= 10000 ? 1 : 2), 'GB') : u(Math.round(v), 'MB'));
export const rate = (kb) => (kb >= 1000 ? u((kb / 1000).toFixed(1), 'MB/s') : u(Math.round(kb), 'KB/s'));
export const pct = (v) => u(v.toFixed(1), '%');
export const plain = (html) => html.replace(/<small>/g, ' ').replace(/<\/small>/g, '');

// ---- the command that ran, bottom of the screen ----
// work: a promise; the message turns while it runs and says so when it fails
export function toast(cmd, { work, action, bad } = {}) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `${work ? spin : icon(bad ? 'warn' : 'check')}<code>${esc(cmd)}</code>`;
  if (bad) el.classList.add('bad');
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
  const leave = (ms) => setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 200); }, ms);
  if (!work) { leave(bad || action ? 6000 : 2600); return Promise.resolve(); }
  return work.then(
    (x) => { el.firstChild.outerHTML = icon('check'); leave(2200); return x; },
    (e) => { el.classList.add('bad'); el.innerHTML = `${icon('warn')}<span>${esc(e.message)}</span>`; leave(8000); return null; });
}

// ---- dialog ----
// Resolves with the form's data, or null when it is closed.
export function ask({ title, body = '', cmd, ok = 'OK', alone, danger, okDisabled, wide, onOpen, check, send }) {
  const d = document.createElement('dialog');
  if (wide) d.className = 'wide';
  d.innerHTML = `<form method="dialog"><h2>${title}</h2>${body}
    ${cmd ? `<pre class="cmd">${esc(cmd)}</pre>` : ''}
    <p class="err" role="alert" hidden></p>
    <div class="end"><button type="button" class="btn" data-no ${alone ? 'hidden' : ''}>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" ${okDisabled ? 'disabled' : ''} data-yes>${ok}</button></div></form>`;
  document.body.append(d);
  d.showModal();
  ($('input:not([type=checkbox]),textarea', d) ?? $(danger ? '[data-no]' : '[data-yes]', d)).focus();
  onOpen?.(d);
  return new Promise((resolve) => {
    const close = (v) => { fadeOut(d); resolve(v); };
    $('[data-no]', d).onclick = () => close(null);
    d.addEventListener('cancel', () => close(null));
    d.addEventListener('pointerdown', (e) => { if (e.target === d) close(null); });
    $('form', d).onsubmit = (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      const say = (bad) => { const p = $('.err', d); p.textContent = bad; p.hidden = !bad; };
      const bad = check?.(data);
      if (bad) return say(bad);
      if (!send) return close(data);
      const yes = $('[data-yes]', d);
      yes.disabled = true; say('');
      send(data).then(() => close(data), (x) => { yes.disabled = false; say(x.message); });
    };
  });
}

// ---- pop-up menu under a button, or at a point (`at`: right click, hold) ----
let openPop = null;
export function pop(anchor, build, { cls = '', align = 'start', at, onClose } = {}) {
  if (!at && openPop?.anchor === anchor) { openPop.close(); return null; }
  openPop?.close();
  const el = document.createElement('div');
  el.className = `pop ${cls}`;
  build(el);
  document.body.append(el);
  if (!at) anchor.setAttribute('aria-expanded', 'true');
  const place = () => {
    const r = at ? { left: at.x, right: at.x, top: at.y + 6, bottom: at.y - 6 } : anchor.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    let x = align === 'end' && !at ? r.right - w : r.left;
    x = Math.max(12, Math.min(x, innerWidth - w - 12));
    if (at?.up) x = Math.max(8, Math.min(at.x - w / 2, innerWidth - w - 8));
    let y = at?.up ? (at.y - h - at.gap > 8 ? at.y - h - at.gap : at.y + at.gap + 8) : r.bottom + 8;
    if (y + h > innerHeight - 12) y = r.top - h - 8 > 12 ? r.top - h - 8 : Math.max(12, innerHeight - h - 12);
    if (at) el.style.transformOrigin = `${at.x - x}px ${y < at.y ? '100%' : '0'}`;
    el.style.left = `${x}px`; el.style.top = `${y}px`;
  };
  place();
  const close = (focus) => {
    if (openPop?.el !== el) return;
    openPop = null;
    fadeOut(el);
    if (!at) anchor.setAttribute('aria-expanded', 'false');
    removeEventListener('wheel', out, true);
    removeEventListener('pointerdown', out, true);
    removeEventListener('keydown', key, true);
    removeEventListener('resize', place);
    if (focus && anchor.isConnected) anchor.focus();
    onClose?.();
  };
  const out = (e) => {
    if (el.contains(e.target) || (!at && anchor.contains(e.target))) return;
    close();
    if (at && e.type === 'pointerdown' && e.button === 0) eatClick();
  };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    if (e.key === 'Tab' || /^Arrow(Up|Down|Left|Right)$/.test(e.key) && !e.target.matches('input')) {
      const items = $$('button:not([disabled]),input:not([disabled]),a', el).filter((x) => x.offsetParent);
      const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey);
      const i = items.indexOf(document.activeElement);
      e.preventDefault();
      items[i < 0 ? (back ? items.length - 1 : 0) : (i + (back ? -1 : 1) + items.length) % items.length]?.focus();
    }
  };
  addEventListener('pointerdown', out, true);
  if (at) addEventListener('wheel', out, { capture: true, passive: true });
  addEventListener('keydown', key, true);
  addEventListener('resize', place);
  openPop = { el, anchor, close };
  // opened with a finger or the mouse: focus the box itself, or a ring shows around the first button
  if (at && !at.key) { el.tabIndex = -1; el.focus({ preventScroll: true }); } else ($('[data-first]', el) ?? $('button:not([disabled]),input', el))?.focus({ preventScroll: true });
  return openPop;
}
// The click that closes a right-click menu must not also open the row below it
function eatClick() {
  const eat = (e) => { if (e.detail) { e.preventDefault(); e.stopPropagation(); } end(); };
  const end = () => { removeEventListener('click', eat, true); removeEventListener('pointerdown', end, true); removeEventListener('pointercancel', end, true); };
  addEventListener('click', eat, true);
  setTimeout(() => addEventListener('pointerdown', end, true)); addEventListener('pointercancel', end, true);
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

// ---- a row's actions: a bubble above the finger or the mouse. Slide onto one and let go, or let go first and pick ----
const buzz = (ms) => { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(ms); };
export function bubble(anchor, items, at) {
  let on = null, was = false, spots, box;
  const p = pop(anchor, (el) => {
    el.oncontextmenu = (e) => e.preventDefault();
    el.setAttribute('role', 'menu');
    items.forEach((it, i) => {
      const b = document.createElement('button');
      b.setAttribute('role', 'menuitem');
      b.setAttribute('aria-label', it.label);
      b.className = it.danger ? 'danger' : '';
      b.dataset.i = it.icon;
      b.style.setProperty('--i', i);
      b.innerHTML = `<i>${icon(it.icon)}</i><span>${esc(it.short ?? it.label)}</span>`;
      b.onclick = () => { closePop(); it.run(); };
      el.append(b);
    });
  }, { cls: 'bub', at: { ...at, up: true, gap: at.touch ? 26 : 18 } });
  if (at.touch) buzz(12);
  const mark = (b) => { if (b === on) return; on?.classList.remove('on'); on = b; if (b) { b.classList.add('on'); was = true; if (at.touch) buzz(6); } };
  return {
    // Positions are read once: they do not change while the finger is down
    move(x, y) {
      if (openPop !== p) return;
      if (!box) { const l = p.el.offsetLeft, t = p.el.offsetTop; box = { l, t, r: l + p.el.offsetWidth, b: t + p.el.offsetHeight }; spots = [...p.el.children].map((b) => [b, l + b.offsetLeft + b.offsetWidth / 2]); }
      const near = y > box.t - 44 && y < box.b + 14 && x > box.l - 24 && x < box.r + 24;
      mark(near ? spots.reduce((a, b) => (Math.abs(b[1] - x) < Math.abs(a[1] - x) ? b : a))[0] : null);
    },
    up() { if (openPop !== p) return; if (on) on.click(); else if (was) closePop(); },
  };
}

// Opens a row's bubble: hold the right button (or the menu key) on a PC, hold on a phone. iPhones send no contextmenu event, so the hold is timed here.
// rowAt(event) finds the row; openMenu(row, x, y, touch, key) opens it and returns the bubble.
export function holdMenu(box, rowAt, openMenu) {
  let hold = 0, held = false, from, press, slide;
  const drop = () => { clearTimeout(hold); press?.classList.remove('press'); press = null; };
  const holdAt = (row, x, y) => { drop(); held = true; slide = openMenu(row, x, y, true); };
  const isRight = (e) => e.pointerType === 'mouse' && (e.button === 2 || (e.button === 0 && e.ctrlKey && /Mac/.test(navigator.platform)));
  // A right click does nothing, only holding does. Here: the menu key, and Android's own hold.
  box.oncontextmenu = (e) => {
    const row = rowAt(e);
    if (!row) return;
    e.preventDefault();
    if (held) return;
    if (e.pointerType === 'touch') holdAt(row, e.clientX, e.clientY);
    else if (!e.pointerType && e.button !== 2 && !e.ctrlKey) openMenu(row, 0, 0, false, true);
  };
  box.onpointerdown = (e) => {
    if (!e.isPrimary) return;
    drop(); held = false; slide = null;
    const row = rowAt(e), mouse = isRight(e);
    if (!row || !(mouse || e.pointerType === 'touch')) return;
    from = e; press = row;
    row.classList.add('press');
    if (mouse) box.setPointerCapture(e.pointerId);
    hold = setTimeout(() => {
      if (!row.isConnected) return drop();
      if (!mouse) return holdAt(row, from.clientX, from.clientY);
      drop(); slide = openMenu(row, from.clientX, from.clientY);
    }, mouse ? 200 : 380);
  };
  box.onpointermove = (e) => {
    if (!from || !e.isPrimary || !(slide || press)) return;
    if (press && e.pointerType === 'mouse') { from = e; return; } // the bubble opens where the mouse is by then
    if (Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) < 10) return;
    if (slide) slide.move(e.clientX, e.clientY); else if (!held) drop();
  };
  box.onpointerup = (e) => { if (!e.isPrimary) return; drop(); const s = slide; slide = null; s?.up(); };
  box.onpointercancel = () => { drop(); slide = null; };
  // the list stays still while the finger slides over the bubble
  box.addEventListener('touchmove', (e) => { if (held && e.cancelable) e.preventDefault(); }, { passive: false });
  // letting go after a hold is not a tap
  box.addEventListener('click', (e) => { if (held && e.detail) { held = false; e.preventDefault(); e.stopPropagation(); } }, true);
}
