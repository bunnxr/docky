// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The report of an update that runs, or of the last one
import { $, $$, esc, icon, spin, patch, toast } from './ui.js';
import { jobs, findStack, api } from './store.js';
import { job, link, outOf } from './stack.js';
import { main, page } from './app.js';

const SAY = { update: ['updated', 'Updating', 'Not updated'], deploy: ['recreated', 'Recreating', 'Not recreated'], start: ['started', 'Starting', 'Not started'], undo: ['put back', 'Putting back', 'Not put back'] };
export function deployPage() {
  document.title = 'Updates - Docky';
  main.innerHTML = '<div class="page"><div class="dep"></div></div>';
  const shut = new Map(); // which outputs the user opened or closed
  const box = $('.dep');
  page.refresh = () => {
    const l = jobs().filter((j) => j.action === 'update' || j.action === 'deploy'), j = l.find((x) => !x.finishedAt) ?? l.at(-1);
    if (!j) return patch(box, '<div class="dhead"><h1>Updates</h1><p>Nothing is being updated. Open the updates list on the first page.</p></div>');
    const [did, doing, not] = SAY[j.action], n = (...s) => j.items.filter((i) => s.includes(i.state)).length, done = n('done'), failed = n('failed'), run = !j.finishedAt;
    const title = run ? `${doing} ${Math.min(j.items.length, done + failed + 1)} of ${j.items.length}` : failed ? (done ? `${done} ${did}, ${failed} failed` : `${failed} failed`) : done ? `${done} ${did}` : 'Canceled';
    const sub = run ? 'You can leave this page. It keeps going.' : failed ? 'What failed is shown below. The others are not touched by it.' : n('canceled') ? 'The rest was left as it is.' : 'Everything is done.';
    const word = { queued: 'Waiting', done: 'Done', failed: 'Failed', canceled: not };
    patch(box, `<div class="dhead"><h1>${title}</h1><p>${sub}</p></div>
      <ol class="dlist">${j.items.map((it, i) => { const on = it.state === 'pulling' || it.state === 'working', st = findStack(it.stack), v = st?.services.find((x) => x.name === it.crash) ?? st?.services[0], k = `${j.id} ${i}`, op = shut.get(k) ?? (on || it.state === 'failed'); return `<li data-k="${k}" data-s="${it.state}">
        <div class="dline"><span class="dst">${on ? spin : it.state === 'done' ? icon('check') : it.state === 'failed' ? icon('x') : '<i class="dot none"></i>'}</span><span class="dname">${esc(it.stack)}</span><span class="dsvc">${esc(it.services.join(', '))}</span><span class="dsay">${on ? esc(it.step) : word[it.state]}${it.seconds ? ` in ${it.seconds.toFixed(1)} s` : ''}</span></div>
        ${on ? `<div class="bar2"><i style="transform:scaleX(${it.p.toFixed(3)})"></i></div>` : ''}${it.reason ? `<p class="reason"><b>${esc(it.reason.title)}</b> <span>${esc(it.reason.fix)}</span></p>` : ''}
        ${it.log.length ? `<details ${op ? 'open' : ''}><summary>Output</summary><pre class="out">${outOf(it)}</pre></details>` : ''}
        ${!run && it.state === 'failed' ? `<div class="rowbtns">${v ? `<a class="btn sm" tabindex="0" role="link" data-to="${esc(link(st, v, it.crash ? 'logs' : 'files'))}">${it.crash ? 'Open logs' : 'Open files'}</a>` : ''}<button class="btn sm" data-again="${i}">Try again</button></div>` : ''}</li>`; }).join('')}</ol>
      <div class="dend">${run ? `<button class="btn" data-halt>${j.items.length > 1 ? 'Cancel the rest' : 'Cancel'}</button>` : '<a class="btn primary" tabindex="0" role="link" data-to="#/">Back to services</a>'}</div>`);
    box._j = j;
    $$('.out', box).forEach((o) => { if (o._n !== o.textContent.length) { o._n = o.textContent.length; o.scrollTop = o.scrollHeight; } });
  };
  box.addEventListener('click', (e) => {
    const s = e.target.closest('summary'), again = e.target.closest('[data-again]'), j = box._j;
    if (s) { const d = s.parentElement; shut.set(d.closest('li').dataset.k, !d.open); }
    if (again) { const it = j.items[again.dataset.again]; job(j.action, [{ stack: it.stack, services: it.services }]).catch((x) => toast(x.message, { bad: true })); }
    if (e.target.closest('[data-halt]')) api('POST', `jobs/${j.id}/cancel`).catch(() => {});
  });
  page.refresh();
}
