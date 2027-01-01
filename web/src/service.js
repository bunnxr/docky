// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// One container: logs, shell and files, with its state on top
import { $, $$, esc, icon, mb, patch } from './ui.js';
import { findStack, q } from './store.js';
import { act, startHere, undoUpdate, selfMenu, status, dotState, flag, isUp, canStop, cname, link, portsHtml, runBox, outEnd, paintLive } from './stack.js';
import { mountLogs } from './logs.js';
import { S, go, main, page } from './app.js';

const note = (pane, html) => { pane.innerHTML = `<p class="empty">${html}</p>`; };
// The shell and the editor are big, so they come when they are opened
const load = (pane, file, mount) => {
  let end = null, off = false;
  file().then((m) => { if (!off) end = mount(m); }, () => note(pane, 'This part did not load. <a href="">Load the page again</a>'));
  return () => { off = true; end?.(); };
};
export function service(name, svcName, tab = 'logs') {
  let st = findStack(name), v = st?.services.find((x) => x.name === svcName);
  if (!v) return go('/');
  document.title = `${st.name} - Docky`;
  const fix = (t) => (['logs', 'shell', 'files'].includes(t) ? t : 'logs');
  tab = st.broken && !v.cid ? 'files' : fix(tab);
  const links = () => st.services.map((x) => `<a tabindex="0" role="link" data-to="${esc(link(st, x, tab))}" class="${isUp(x) || x.busy || x.bad ? '' : 'off'}" ${x === v ? 'aria-current="page"' : ''}><span>${esc(x.name)}</span>${flag(dotState(x, st))}</a>`).join('');
  const nav = () => `${st.services.length > 1 ? `<div class="seg svcs" role="group" aria-label="Service">${links()}</div>` : ''}
    <div class="stabs"><nav class="tabs" aria-label="Service pages">${[['logs', 'Logs'], ['shell', 'Shell'], ['files', 'Files']].map(([k, t]) => `<a tabindex="0" role="link" data-to="${esc(link(st, v, k))}" ${k === tab ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav><dl class="mets"></dl></div>`;
  main.innerHTML = `<div class="page full"><div class="shead"><a class="ib" tabindex="0" role="link" data-to="#/" aria-label="Back to all services">${icon('back')}</a><h1>${esc(st.name)}</h1>${st.host.local ? '' : `<span class="onhost">on ${esc(st.host.name)}</span>`}<span class="sstat"></span><code class="simg"></code><button class="link" data-undo hidden>Undo update</button><span class="sacts"></span></div><div class="snav">${nav()}</div><div class="srun"></div></div>`;
  let pane, was, count = st.services.length;
  const key = () => `${v.cid} ${v.alive}`;
  const mount = () => {
    page.leave?.();
    const el = document.createElement('section'), x = v;
    el.className = `pane p-${tab}`; el.setAttribute('aria-label', tab);
    pane ? pane.replaceWith(el) : $('.page').append(el);
    pane = el;
    page.leave = tab === 'logs' ? mountLogs(el, st, x) : tab === 'shell' ? load(el, () => import('./terminal.js'), (m) => m.mountShell(el, st, x, () => act('start', st, x))) : load(el, () => import('./files.js'), (m) => m.mountFiles(el, st));
    was = key();
  };
  page.refresh = () => {
    // deleted somewhere else, or the only thing left of it is gone
    if (findStack(name) !== st || !st.services.includes(v)) { const n = findStack(name)?.services.find((x) => x.name === v.name); return n ? go(link(findStack(name), n, tab).slice(1)) : go('/'); }
    const f = document.activeElement?.dataset?.act;
    patch($('.sstat'), `${flag(dotState(v, st))}<span class="${v.bad || (st.broken && !v.cid) ? 'err' : ''}">${esc(status(v, st))}</span>`);
    $('.simg').textContent = $('.simg').title = v.image;
    $('[data-undo]').hidden = !st.undo?.services.includes(v.name) || !!v.busy;
    if (st.services.length !== count) { count = st.services.length; const live = $('.mets').outerHTML; patch($('.snav'), nav().replace('<dl class="mets"></dl>', live)); } else if ($('.svcs')) patch($('.svcs'), links());
    patch($('.srun'), st.run ? runBox(st) : ''); outEnd();
    const b = (verb, ic, t, dis, cls = '') => `<button class="btn sm ${cls}" data-act="${verb}" ${dis || v.busy ? 'disabled' : ''}>${icon(ic)}<span>${t}</span></button>`;
    patch($('.sacts'), st.self ? '<button class="btn sm" data-self aria-expanded="false">Restart or update</button>' : st.broken && !v.cid ? '' : `${canStop(v) ? b('stop', 'stop', 'Stop') : b('start', 'play', 'Start', !v.cid && !st.managed)}${b('restart', 'restart', 'Restart', !canStop(v))}${b('delete', 'trash', 'Delete', !v.cid, 'quiet')}`);
    if (f) $(`.sacts [data-act="${f}"]:not([disabled])`)?.focus();
    const id = esc(`${st.id}/${v.name}`), m = (l, html, attr = '') => `<div><dt>${l}</dt><dd ${attr}>${html}</dd></div>`, blind = v.net === 'host' || v.net === 'none';
    patch($('.mets'), (isUp(v) ? m('CPU', '', `data-m="cpu" data-id="${id}"`) + m('RAM', '', `data-m="ram" data-id="${id}"`) + (blind ? m('Network', '&ndash;') : m('Down', '', `data-m="down" data-id="${id}"`) + m('Up', '', `data-m="up" data-id="${id}"`)) : '') + (v.size ? m('Image', mb(v.size), `title="${esc(v.image)}"`) : '') + (v.net === 'host' ? m('Ports', 'host', 'data-ports') : v.ports.length ? m('Ports', portsHtml(st, v), 'data-ports') : ''));
    paintLive();
    if (was !== undefined && was !== key() && tab !== 'files' && !v.busy) mount();
  };
  page.refresh();
  $('[data-undo]').onclick = () => undoUpdate(st);
  $('.sacts').onclick = (e) => { const sb = e.target.closest('[data-self]'); if (sb) return selfMenu(sb, st); const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act, st, v); };
  mount();
  // Another tab or service of the same stack keeps the page and changes only what differs
  page.within = (r, a, n, t) => {
    const to = st.services.find((x) => x.name === n);
    if (r !== 's' || a !== name || !to || findStack(a) !== st) return false;
    v = to; tab = st.broken && !v.cid ? 'files' : fix(t);
    const live = $('.mets').outerHTML;
    was = undefined;
    patch($('.snav'), nav().replace('<dl class="mets"></dl>', live));
    page.refresh(); mount();
    return true;
  };
}
