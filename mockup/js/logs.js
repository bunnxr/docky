import { $, $$, esc, icon, calm } from './ui.js';
import { logSource } from './data.js';
import { jsonHtml } from './editor.js';

const MAX = 600;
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
      <button class="btn sm" data-pause ${running ? '' : 'disabled'}>${icon('pause')}<span>Pause</span></button>
    </div>
    <div class="logwrap"><div class="logs" tabindex="0" role="log" aria-live="off" aria-label="Logs of ${esc(svc.name)}"><div class="lines"></div></div><button class="btn primary sm jump" hidden></button></div>`;
  const box = $('.logs', host), lines = $('.lines', host), jump = $('.jump', host), count = $('[data-count]', host), pauseBtn = $('[data-pause]', host);
  const next = logSource(stack, svc);
  let q = '', level = '', paused = false, follow = true, held = [], unseen = 0, timer = 0;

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
      if (open) { const p = document.createElement('pre'); p.innerHTML = jsonHtml(JSON.stringify(j, null, 2)); el.append(p); if (el === lines.lastElementChild) stick(); }
    };
    return el;
  };
  const stick = () => { if (follow) box.scrollTop = box.scrollHeight; };
  // the lines slide up to make room, instead of jumping
  const glide = () => {
    const h = lines.lastElementChild.offsetHeight;
    if (h && !calm.matches) lines.animate([{ transform: `translateY(${h}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  };
  const label = () => {
    const k = paused ? held.length : unseen;
    jump.hidden = follow && !paused;
    jump.innerHTML = `${icon('arrd')}<span>${k ? `${k} new line${k > 1 ? 's' : ''}` : 'Go to the end'}</span>`;
  };
  const tally = () => { count.textContent = q || level ? `${$$('.log:not([hidden])', box).length} lines` : ''; };
  const add = (e) => {
    const el = row(e);
    if (!show(el)) { lines.append(el); return; }
    if (follow) el.classList.add('new'); else unseen++;
    lines.append(el);
    while (lines.children.length > MAX) lines.firstChild.remove();
  };

  let t = Date.now() - 1000 * 60 * 4;
  const back = [];
  for (let i = 0; i < 90; i++) { t += Math.random() * 5000; back.push({ ...next(), t: new Date(Math.min(t, Date.now())) }); }
  const f = document.createDocumentFragment(); back.forEach((e) => f.append(row(e))); lines.append(f);
  box.scrollTop = box.scrollHeight;

  const setPaused = (v) => {
    paused = v;
    pauseBtn.innerHTML = v ? `${icon('play')}<span>Resume</span>` : `${icon('pause')}<span>Pause</span>`;
    if (!v) { held.forEach(add); held = []; follow = true; unseen = 0; stick(); tally(); }
    label();
  };
  pauseBtn.onclick = () => setPaused(!paused);
  jump.onclick = () => { follow = true; unseen = 0; if (paused) setPaused(false); stick(); label(); box.focus(); };
  box.addEventListener('scroll', () => {
    const end = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    if (end === follow) return;
    follow = end; if (end) unseen = 0;
    label();
  }, { passive: true });
  const refilter = () => { for (const el of lines.children) show(el); tally(); stick(); };
  $('[data-search]', host).oninput = (e) => { q = e.target.value.trim().toLowerCase(); refilter(); };
  $$('[data-lv]', host).forEach((b) => (b.onclick = () => {
    level = b.dataset.lv;
    $$('[data-lv]', host).forEach((x) => x.setAttribute('aria-pressed', x === b));
    refilter();
  }));

  const tick = () => {
    const e = { ...next(), t: new Date() };
    if (paused) held.push(e); else { add(e); stick(); if (follow) glide(); if (q || level) tally(); }
    if (!follow || paused) label();
    timer = setTimeout(tick, 350 + Math.random() * 1500);
  };
  if (running) timer = setTimeout(tick, 700);
  return () => clearTimeout(timer);
}
const $text = (h) => h.replace(/<[^>]+>/g, '');
