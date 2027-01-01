// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The start: which page is open, and what every page shares
import { $, $$, closePop, swap, settle } from './ui.js';
import { authState, begin, onChange, onFigures } from './store.js';
import { paintLive } from './stack.js';
import { home } from './home.js';
import { service } from './service.js';
import { deployPage } from './deploy.js';
import { diskPage } from './disk.js';
import { hostsPage } from './hosts.js';
import { settings } from './settings.js';

const read = () => { try { return JSON.parse(localStorage.getItem('docky') ?? '{}'); } catch { return {}; } };
export const S = { show: 'all', shut: [], ...read() };
export const keep = () => { try { localStorage.setItem('docky', JSON.stringify(S)); } catch { /* private window */ } };
export const main = $('#main');
export const go = (r) => { location.hash = r; };
// The open page: refresh draws it again, leave cleans up, within changes to another part of it
export const page = { refresh: null, leave: null, within: null };
export const redraw = () => page.refresh?.();
const top = $('#top');

function header(route) {
  // tall: big name with the menu under it. A container's page needs the height for logs, shell and files, so there it is one line
  document.documentElement.dataset.mast = route === 's' ? 'line' : 'tall';
  if (!top.hidden) { for (const a of $$('.nav', top)) a.dataset.to === `#/${route}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); return; }
  top.hidden = false;
  const link = (r, t) => `<a class="nav" tabindex="0" role="link" data-to="#/${r}" ${route === r ? 'aria-current="page"' : ''}>${t}</a>`;
  top.innerHTML = `<div class="bar">
    <a class="brand" tabindex="0" role="link" data-to="#/" aria-label="Docky, home">Docky</a>
    <nav aria-label="Main"><span class="navs">${link('new', 'New')}${link('disk', 'Disk')}${link('hosts', 'Hosts')}${link('settings', 'Settings')}</span></nav></div>`;
}


const isLink = (e) => e.target.closest?.('a[data-to]');
// A tab opened from here is the same visit: without noopener it gets a copy of the key
const openTab = (a) => a.dataset.to && window.open(a.dataset.to, '_blank', a.dataset.to.startsWith('https:') ? 'noopener' : '');
document.addEventListener('click', (e) => {
  const a = isLink(e);
  if (!a?.dataset.to) return;
  e.ctrlKey || e.metaKey || e.shiftKey || a.dataset.to.startsWith('https:') ? openTab(a) : (location.hash = a.dataset.to);
});
// The browser's right-click menu is off everywhere. Touch keeps its own, which is how a phone copies and pastes
document.addEventListener('contextmenu', (e) => { if (e.pointerType !== 'touch') e.preventDefault(); });
document.addEventListener('mousedown', (e) => { if (e.button === 1 && isLink(e)) e.preventDefault(); });
document.addEventListener('auxclick', (e) => { const a = isLink(e); if (a && e.button === 1) openTab(a); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('a[data-to]')) { e.preventDefault(); e.target.click(); } });

const scrolls = {}; // the list comes back where you left it
history.scrollRestoration = 'manual';
let at = location.hash;
const parts = () => location.hash.replace(/^#\/?/, '').split('/').map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
const newPage = () => import('./new.js').then((m) => { if (parts()[0] === 'new') m.newPage(); });
function render() {
  closePop();
  $$('dialog').forEach((d) => d.remove());
  const [r = '', a, b, c] = parts();
  if (page.within?.(r, a, b, c)) return scrollTo(0, 0);
  page.leave?.();
  page.refresh = page.leave = page.within = null;
  header(r);
  ({ '': home, s: () => service(a, b, c), new: newPage, disk: diskPage, hosts: hostsPage, settings, deploy: deployPage }[r] ?? home)();
  scrollTo(0, location.hash === '#/' || !location.hash ? scrolls['#/'] ?? 0 : 0);
}
$('[data-skip]').onclick = (e) => { e.preventDefault(); main.focus(); };
const start = (wait, show = (f) => f()) => begin(wait).then(() => {
  addEventListener('hashchange', () => { settle(); scrolls[at || '#/'] = scrollY; at = location.hash; swap(render); });
  let asked = 0;
  onChange(() => { asked ||= requestAnimationFrame(() => { asked = 0; redraw(); }); });
  // requestAnimationFrame rests in a hidden tab; the numbers can wait too
  onFigures(() => { if (!document.hidden) paintLive(); });
  setInterval(() => { if (!document.hidden) redraw(); }, 15000); // "Up 5 min"
  show(render);
});
if (authState === 'ok' || authState === 'key') start().catch((e) => { main.innerHTML = '<div class="page mid"><p class="empty"></p></div>'; $('.empty', main).textContent = e.message; });
else import('./auth.js').then((m) => m.auth(authState === 'setup', (show) => start(1500, show)));
(globalThis.requestIdleCallback ?? setTimeout)(() => import('./favicon.js'));

// Phone keyboard: the page shrinks to what is left above it, and the parts above the shell or editor make room
const vv = window.visualViewport;
if (vv) {
  let w = 0, full = 0;
  const fit = () => {
    if (innerWidth !== w) { w = innerWidth; full = 0; }
    const h = vv.height * vv.scale, root = document.documentElement;
    full = Math.max(full, h);
    const kb = full - h > 150 && !!document.activeElement?.matches('input, textarea');
    root.toggleAttribute('data-kb', kb);
    kb ? root.style.setProperty('--vh', `${h}px`) : root.style.removeProperty('--vh');
    if (!kb || !$('.snav')) return;
    scrollTo(0, 0);
    const t = $(".xterm-viewport"); if (t) t.scrollTop = t.scrollHeight;
    $('.cm-activeLineGutter')?.scrollIntoView({ block: 'nearest' });
  };
  vv.addEventListener('resize', fit);
  fit();
}
