// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
import { $, $$, esc, icon, calm } from './ui.js';
import { api, socket } from './store.js';
import { jsonHtml } from './format.js';
import { levelOf, parse, belongs, colour, clean } from './levels.js';

const MAX = 1000, MAX_PAUSED = 6000;
const clock = (d) => d.toTimeString().slice(0, 8);

// key=value on one line, the whole object when opened
const flat = (o, pre = '') => Object.entries(o).filter(([k]) => (k !== 'level' && k !== 'time' && k !== 'ts' && k !== 'timestamp') || pre).map(([k, v]) =>
  v && typeof v === 'object' ? flat(v, `${pre}${k}.`) : `<span class="kv"><span class="k">${esc(pre + k)}=</span><span class="${typeof v === 'number' ? 't-num' : 'v'}">${esc(v)}</span></span>`).join(' ');

export function mountLogs(host, stack, svc) {
  const running = svc.alive, where = `hosts/${stack.host.id}/containers/${svc.cid}/logs`;
  if (!svc.cid) {
    host.innerHTML = `<p class="empty">No container yet, so there are no logs. Start ${esc(svc.name)} to see them here.</p>`;
    return () => {};
  }
  host.innerHTML = `<div class="tools">
      <label class="find">${icon('search')}<input type="search" placeholder="Search logs" aria-label="Search logs" data-search></label>
      <div class="seg" role="group" aria-label="Level">${[['', 'All'], ['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Info'], ['debug', 'Debug']].map(([v, t]) => `<button data-lv="${v}" aria-pressed="${!v}">${v ? `<i class="lv ${v}"></i>` : ''}${t}</button>`).join('')}</div>
      <span class="count" data-count></span>
    </div>
    <div class="logwrap"><div class="logs" tabindex="0" role="log" aria-live="off" aria-label="Logs of ${esc(svc.name)}"><div class="lines"></div><p class="empty" data-none hidden>Nothing in the logs yet.</p></div><button class="jump" aria-label="${running ? 'Back to live' : 'To the last line'}" title="${running ? 'Back to live' : 'To the last line'}" inert>${icon('arrd')}</button></div>`;
  const box = $('.logs', host), lines = $('.lines', host), jump = $('.jump', host), count = $('[data-count]', host);
  let q = '', level = '', live = true, hint = 0;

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
  let group = null; // the error the next lines may belong to
  const row = ([at, , text]) => {
    const el = document.createElement('div'), j = parse(text), t = new Date(at);
    let l = levelOf(text, j), more = false;
    if (group && !l && !j && group.n < 500 && belongs(text, group)) { l = group.l; group.n++; more = true; } else group = l === 'error' || l === 'warn' ? { l, n: 0, py: /^Traceback/.test(text), trace: true } : null;
    el.className = more ? 'log more' : 'log'; el.dataset.l = l; el._at = at;
    el._html = j ? flat(j) : colour(text);
    el._text = (j ? text + $text(el._html) : clean(text)).toLowerCase();
    el.innerHTML = `<i class="lv ${l}" ${l ? `title="${l}"` : ''}></i><time title="${esc(t.toLocaleString())}">${clock(t)}</time>${j ? `<button class="m" aria-expanded="false" title="Show the whole object">${el._html}</button>` : `<div class="m">${el._html || ' '}</div>`}`;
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
    const n = lines.children.length - (live ? MAX : MAX_PAUSED + extra);
    if (n <= 0) return;
    if (live) { extra = 0; all = false; }
    const h = lines.children[n].offsetTop - lines.children[0].offsetTop;
    const y = box.scrollTop;
    for (let i = 0; i < n; i++) lines.firstChild.remove();
    measure(); put(Math.max(0, y - h));
  };
  const tally = () => { count.textContent = q || level ? `${$$('.log:not([hidden])', box).length} lines` : ''; };

  // Lines come in bundles: all of a bundle goes in at once, and the view moves once
  const take = (l) => {
    const f = document.createDocumentFragment(), calmNow = l.length > 20 || !live;
    for (const x of l) { const el = row(x); show(el); if (!calmNow && !el.hidden) el.classList.add('new'); f.append(el); last_ = x[0]; }
    lines.append(f);
    none.hidden = true;
    trim();
    if (live) { if (fresh || l.length > 300) snap(); else chase(); }
    fresh = false;
    if (q || level) tally();
  };
  const none = $('[data-none]', host);
  let ws, again = 0, fresh = true, last_ = '', wait = 500, over = false, seen = null;
  const open = () => {
    ws = socket(`${where}/stream${last_ ? `?since=${encodeURIComponent(last_)}` : ''}`);
    // after a reconnect Docker repeats the last moment: drop what is here already
    seen = last_ ? new Set([...lines.children].slice(-200).map((el) => el._at)) : null;
    ws.onopen = () => { if (!last_) setTimeout(() => { none.hidden = !!lines.children.length; }, 300); };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type !== 'lines') return;
      wait = 500;
      const l = seen ? m.lines.filter((x) => !seen.has(x[0]) && x[0] > last_) : m.lines;
      if (l.length) take(l);
    };
    // the container stopped, or the line was cut. If it runs again the page asks anew
    ws.onclose = (e) => { if (over || e.code === 4404 || e.code === 4401) return; again = setTimeout(() => { if (svc.alive || e.code !== 1000) open(); }, wait); wait = Math.min(wait * 2, 10000); };
  };
  // Older lines, when you reach the top
  let asking = false, all = false, extra = 0;
  const older = async () => {
    const top = lines.firstElementChild;
    if (asking || all || !top) return;
    asking = true;
    try {
      const d = await api('GET', `${where}?before=${encodeURIComponent(top._at)}`);
      all = !d.more && !d.lines.length;
      if (d.lines.length && top.isConnected) {
        const keep = group, f = document.createDocumentFragment(); group = null;
        for (const x of d.lines) { const el = row(x); show(el); f.append(el); }
        group = keep; extra += d.lines.length;
        const h = lines.offsetHeight, y = box.scrollTop;
        lines.prepend(f);
        measure(); put(y + lines.offsetHeight - h);
        if (q || level) tally();
      }
    } catch { /* tried again at the next scroll */ }
    asking = false;
  };

  jump.onclick = () => { goLive(); box.focus({ preventScroll: true }); };
  box.addEventListener('scroll', () => {
    if (raf && Math.abs(box.scrollTop - pos) < 2) return; // our own motion
    measure();
    const y = Math.min(box.scrollTop, end); // iPhones bounce past the end
    if (live) { if (y < last - 1 && end - y > 2) pause(); } else if (y > last && end - y < 24) goLive();
    else if (y > last + 1) arrow(true); else if (y < last - 1) arrow(false);
    last = y;
    if (!live && y < 400) older();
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

  open();
  return () => { over = true; ws.close(); clearTimeout(again); clearTimeout(hint); halt(); ro.disconnect(); document.removeEventListener('selectionchange', selecting); };
}
const $text = (h) => h.replace(/<[^>]+>/g, '');
