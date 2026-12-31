import { $, $$, esc, icon, calm } from './ui.js';
import { logSource } from './data.js';
import { jsonHtml } from './editor.js';

const MAX = 600, MAX_PAUSED = 4000;
const clock = (d) => d.toTimeString().slice(0, 8);

// key=value on one line, the whole object when opened
const flat = (o, pre = '') => Object.entries(o).filter(([k]) => k !== 'level' || pre).map(([k, v]) =>
  v && typeof v === 'object' ? flat(v, `${pre}${k}.`) : `<span class="kv"><span class="k">${esc(pre + k)}=</span><span class="${typeof v === 'number' ? 't-num' : 'v'}">${esc(v)}</span></span>`).join(' ');

export function mountLogs(host, stack, svc) {
  const running = svc.state === 'running' || svc.state === 'error';
  if (svc.state === 'none') {
    host.innerHTML = `<p class="empty">No container yet, so there are no logs. Start ${esc(svc.name)} to see them here.</p>`;
    return () => {};
  }
  host.innerHTML = `<div class="tools">
      <label class="find">${icon('search')}<input type="search" placeholder="Search logs" aria-label="Search logs" data-search></label>
      <div class="seg" role="group" aria-label="Level">${[['', 'All'], ['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Info'], ['debug', 'Debug']].map(([v, t]) => `<button data-lv="${v}" aria-pressed="${!v}">${v ? `<i class="lv ${v}"></i>` : ''}${t}</button>`).join('')}</div>
      <span class="count" data-count></span>
    </div>
    <div class="logwrap"><div class="logs" tabindex="0" role="log" aria-live="off" aria-label="Logs of ${esc(svc.name)}"><div class="lines"></div></div><button class="jump" aria-label="${running ? 'Back to live' : 'To the last line'}" title="${running ? 'Back to live' : 'To the last line'}" inert>${icon('arrd')}</button></div>`;
  const box = $('.logs', host), lines = $('.lines', host), jump = $('.jump', host), count = $('[data-count]', host);
  const next = logSource(stack, svc);
  let q = '', level = '', live = true, timer = 0, hint = 0;

  const show = (el) => {
    const ok = (!level || el.dataset.l === level) && (!q || el._text.includes(q));
    el.hidden = !ok;
    const m = $('.m', el);
    if (ok && (q || el._marked)) {
      m.innerHTML = el._html;
      el._marked = !!q;
      if (q) mark(m);
    }
    return ok;
  };
  const mark = (root) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    for (const node of nodes) {
      const low = node.data.toLowerCase();
      if (!low.includes(q)) continue;
      const f = document.createDocumentFragment();
      let at = 0, i;
      while ((i = low.indexOf(q, at)) >= 0) {
        f.append(node.data.slice(at, i));
        const hit = document.createElement('mark'); hit.textContent = node.data.slice(i, i + q.length); f.append(hit);
        at = i + q.length;
      }
      f.append(node.data.slice(at));
      node.replaceWith(f);
    }
  };
  const row = ({ l, m, j, t }) => {
    const el = document.createElement('div');
    el.className = 'log'; el.dataset.l = l;
    el._html = j ? flat(j) : esc(m);
    el._text = (j ? JSON.stringify(j) + $text(el._html) : m).toLowerCase();
    el.innerHTML = `<i class="lv ${l}" title="${l}"></i><time title="${t.toLocaleString()}">${clock(t)}</time>${j ? `<button class="m" aria-expanded="false" title="Show the whole object">${el._html}</button>` : `<div class="m">${el._html}</div>`}`;
    if (j) $('.m', el).onclick = (e) => {
      if (getSelection().toString()) return;
      const open = e.currentTarget.getAttribute('aria-expanded') === 'false';
      e.currentTarget.setAttribute('aria-expanded', open);
      $('pre', el)?.remove();
      if (open) { const p = document.createElement('pre'); p.innerHTML = jsonHtml(JSON.stringify(j, null, 2)); el.append(p); if (el === lines.lastElementChild && live) chase(); }
    };
    return el;
  };

  // ---- live or paused. There is no button: scrolling up pauses, coming back to the end goes on ----
  // Live: one motion eases the view to the end, for new lines and for the way back alike. Paused: nothing moves.
  let pos = 0, speed = 0, last = 0, end = 0, raf = 0, before = 0, finger = false;
  const measure = () => (end = Math.max(0, box.scrollHeight - box.clientHeight));
  const put = (y) => { pos = y; box.scrollTop = y; last = Math.min(box.scrollTop, end); };
  const halt = () => { cancelAnimationFrame(raf); raf = speed = 0; };
  const snap = () => { halt(); measure(); put(end); };
  const step = (now) => {
    raf = 0;
    if (!live || finger) return;
    if (box.scrollTop < last - 2) return pause(); // the user moved it, by any means
    // a spring without bounce: starts gently, and a new line on the way only adds to the same motion
    const t = Math.min(now - before, 40) / 1000, d = end - pos, k = 15, c = k * d - speed, e = Math.exp(-k * t);
    if (d < 0.4 && speed < 12) { speed = 0; return put(end); }
    speed = (speed + k * c * t) * e;
    put(Math.min(end, end - (d + c * t) * e));
    before = now;
    raf = requestAnimationFrame(step);
  };
  const chase = () => {
    if (!live || finger) return;
    measure();
    if (calm.matches || document.hidden) return snap();
    if (raf) return;
    pos = Math.min(box.scrollTop, end);
    if (end - pos < 0.6) return;
    if (end - pos > box.clientHeight) put(end - box.clientHeight); // from far away only the last screen glides by
    before = performance.now() - 16;
    raf = requestAnimationFrame(step);
  };
  // The arrow is there only while you scroll towards the end, and for a moment after
  const arrow = (on) => {
    clearTimeout(hint);
    if (on) hint = setTimeout(() => (jump.matches(':hover') ? arrow(true) : arrow(false)), 1400);
    if (jump.inert !== on) return;
    jump.toggleAttribute('data-on', on); jump.inert = !on;
  };
  const pause = () => { if (!live) return; halt(); live = false; last = box.scrollTop; };
  const goLive = () => { live = true; arrow(false); trim(); chase(); };
  // Old lines go from the top; the view is moved by the same amount, so nothing jumps
  const trim = () => {
    const n = lines.children.length - (live ? MAX : MAX_PAUSED);
    if (n <= 0) return;
    const h = lines.children[n].offsetTop - lines.children[0].offsetTop;
    const y = box.scrollTop;
    for (let i = 0; i < n; i++) lines.firstChild.remove();
    measure(); put(Math.max(0, y - h));
  };
  const tally = () => { count.textContent = q || level ? `${$$('.log:not([hidden])', box).length} lines` : ''; };
  const add = (e) => {
    const el = row(e);
    if (!show(el)) { lines.append(el); return; }
    if (live) el.classList.add('new');
    lines.append(el);
  };

  let t = Date.now() - 1000 * 60 * 4;
  const back = [];
  for (let i = 0; i < 90; i++) { t += Math.random() * 5000; back.push({ ...next(), t: new Date(Math.min(t, Date.now())) }); }
  const f = document.createDocumentFragment(); back.forEach((e) => f.append(row(e))); lines.append(f);

  jump.onclick = () => { goLive(); box.focus({ preventScroll: true }); };
  box.addEventListener('scroll', () => {
    if (raf && Math.abs(box.scrollTop - pos) < 2) return; // our own motion
    measure();
    const y = Math.min(box.scrollTop, end); // iPhones bounce past the end
    if (live) { if (y < last - 1 && end - y > 2) pause(); } else if (y > last && end - y < 24) goLive();
    else if (y > last + 1) arrow(true); else if (y < last - 1) arrow(false);
    last = y;
  }, { passive: true });
  // Pause before the first pixel moves, so a new line cannot pull the other way
  const canUp = () => box.scrollTop > 0;
  box.addEventListener('wheel', (e) => { if (e.deltaY < 0 && !e.ctrlKey && canUp()) pause(); else if (e.deltaY > 0 && !live && measure() - box.scrollTop < 24) goLive(); }, { passive: true });
  box.addEventListener('keydown', (e) => { if (e.target === box && (/^(ArrowUp|PageUp|Home)$/.test(e.key) || (e.key === ' ' && e.shiftKey)) && canUp()) pause(); });
  // A finger on the lines holds them still; without a swipe they go on when it lifts
  box.addEventListener('touchstart', () => { finger = true; halt(); last = Math.min(box.scrollTop, measure()); }, { passive: true });
  const lift = (e) => { if (e.touches.length) return; finger = false; chase(); };
  box.addEventListener('touchend', lift, { passive: true }); box.addEventListener('touchcancel', lift, { passive: true });
  // selecting text to copy it
  const selecting = () => { const g = getSelection(); if (live && !g.isCollapsed && box.contains(g.anchorNode)) pause(); };
  document.addEventListener('selectionchange', selecting);
  // fonts, the phone keyboard, a turned phone
  let size = '';
  const ro = new ResizeObserver(() => { const now = `${box.clientHeight} ${box.clientWidth}`; if (live && !finger) { if (now !== size || performance.now() < born + 800) snap(); else chase(); } size = now; });
  const born = performance.now();
  snap(); ro.observe(box); ro.observe(lines);
  const refilter = () => {
    // paused: the line at the top of the view stays there, or the next one that is still shown
    const all = [...lines.children], y = box.scrollTop, i = live ? -1 : all.findIndex((el) => !el.hidden && el.offsetTop + el.offsetHeight > y), off = i < 0 ? 0 : all[i].offsetTop - y;
    for (const el of all) show(el);
    tally();
    if (live) return snap();
    measure();
    const at = all.slice(Math.max(0, i)).find((el) => !el.hidden);
    if (!at || end < 24) return goLive();
    put(Math.min(end, Math.max(0, at.offsetTop - off)));
  };
  $('[data-search]', host).oninput = (e) => { q = e.target.value.trim().toLowerCase(); refilter(); };
  $$('[data-lv]', host).forEach((b) => (b.onclick = () => {
    level = b.dataset.lv;
    $$('[data-lv]', host).forEach((x) => x.setAttribute('aria-pressed', x === b));
    refilter();
  }));

  const tick = () => {
    const e = { ...next(), t: new Date() };
    add(e); trim();
    if (live) chase();
    if (q || level) tally();
    timer = setTimeout(tick, 350 + Math.random() * 1500);
  };
  if (running) timer = setTimeout(tick, 700);
  return () => { clearTimeout(timer); clearTimeout(hint); halt(); ro.disconnect(); document.removeEventListener('selectionchange', selecting); };
}
const $text = (h) => h.replace(/<[^>]+>/g, '');
