// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// What Docker stores on a machine, and cleaning it up
import { $, $$, esc, icon, spin, mb, plain, toast, ask } from './ui.js';
import { api, hosts } from './store.js';
import { hostBtn, hostMenu } from './stack.js';
import { S, main, page } from './app.js';

const last = new Map(); // the last answer of each machine: shown at once, then asked again
let on = null, filter = '';
const MB = 1e6;
const split = (r) => { const k = r.lastIndexOf(':'), d = r.indexOf('@'); return d > 0 ? [r.slice(0, d), ''] : k > r.lastIndexOf('/') ? [r.slice(0, k), r.slice(k + 1)] : [r, '']; };
const short = (id) => id.replace('sha256:', '').slice(0, 12);
const gb = (n) => { const x = n / 1e9; return x >= 100 ? Math.round(x) : x.toFixed(1).replace(/\.0$/, ''); };
const refs = (i) => (i.refs.length ? i.refs : [i.id]);
const cmdName = (i) => (i.refs.length ? i.refs.join(' ') : short(i.id));

export function diskPage() {
  document.title = 'Disk - Docky';
  let off = false, d, h;
  page.leave = () => { off = true; };
  const pick = () => { h = hosts.find((x) => x.id === (on ?? S.show)) ?? hosts[0]; d = last.get(h?.id); };
  const load = async (id = h.id) => {
    try { last.set(id, await api('GET', `hosts/${id}/disk`)); } catch (e) { if (off || id !== h.id) return; if (!last.has(id)) return void draw(e.message); return void toast(e.message, { bad: true }); }
    if (!off && id === h.id) { d = last.get(id); draw(); }
  };
  const draw = (err) => {
    const sw = () => { const b = $('.hostbtn', main); if (b) b.onclick = () => hostMenu(b, h.id, false, (id) => { on = id; pick(); draw(); if (h.online) load(); }); };
    const title = `<div class="dtitle"><h1>Disk</h1>${hosts.length > 1 ? hostBtn(h.id) : ''}</div>`;
    if (!h.online || err || !d) { main.innerHTML = `<div class="page mid">${title}<p class="empty">${!h.online ? `${esc(h.name)} is not answering.` : err ? esc(err) : `${spin} Asking Docker, this takes a moment`}</p></div>`; return sw(); }
    const un = d.imageItems.filter((i) => !i.usedBy.length), used = d.imageItems.filter((i) => i.usedBy.length);
    const some = un.length || d.cache.reclaimable || d.stopped.length || d.unused.length || d.leases?.count || d.logItems.some((l) => l.size >= MB);
    const free = d.images.reclaimable + d.cache.reclaimable + (d.leases?.reclaimable ?? 0), f0 = d.free?.at(-1), fill = f0 ? (f0.total - f0.free) / f0.total : 0;
    const row = (i) => {
      const [n, tag] = i.refs.length ? split(i.refs[0]) : ['Untagged image', short(i.id)], by = i.usedBy.join(', ');
      const why = by ? esc(by) : i.undo ? `Undo for ${esc(i.undo)}` : i.stacks.length ? `For ${esc([...new Set(i.stacks)].join(', '))}, not running` : 'Not used';
      return `<div class="irow ${by ? '' : 'un'}" role="row"><span role="cell"><b>${esc(n)}</b><em>${esc(tag)}</em></span><span role="cell">${why}</span><span class="n" role="cell">${mb(i.size / MB)}</span>${by ? '<span></span>' : `<button class="ib" data-rmi="${esc(i.id)}" aria-label="Delete ${esc(n)} ${esc(tag)}" title="Delete image">${icon('trash')}</button>`}</div>`;
    };
    const disks = (d.free ?? []).map((f) => `${d.free.length > 1 ? `<code>${esc(f.path)}</code> ` : ''}${gb(f.total - f.free)} GB used of ${gb(f.total)} GB, ${gb(f.free)} GB free.`).join(' ');
    main.innerHTML = `<div class="page mid"><div class="dkhead"><div>${title}<p>${f0 ? disks : `Docker on ${esc(h.name)}. Free disk space shows for this machine only.`} ${free > MB ? `${plain(mb(free / MB))} can be reclaimed.` : ''}</p></div>
      <button class="btn primary" data-clean ${some ? '' : 'disabled'}>${some ? 'Clean up' : 'Nothing to clean up'}</button></div>
      ${f0 ? `<div class="meter" role="img" aria-label="${Math.round(fill * 100)} percent used"><i style="transform:scaleX(${fill.toFixed(4)})"></i></div>` : ''}
      <div class="sum" role="table" aria-label="Docker storage"><div class="srow th" role="row"><span role="columnheader">Docker uses</span><span class="n" role="columnheader">Count</span><span class="n" role="columnheader">Size</span><span class="n" role="columnheader">Reclaimable</span></div>
      ${[['Images', d.images], ['Build cache', d.cache], ['Volumes', d.volumes], ['Containers', d.containers], ...(d.logs ? [['Container logs', d.logs]] : []), ...(d.leases ? [['Leftovers', d.leases]] : [])].map(([a, u]) => { const r = ['Images', 'Build cache', 'Leftovers'].includes(a) ? u.reclaimable : 0; return `<div class="srow" role="row"><span role="cell">${a}</span><span class="n" role="cell">${u.count}</span><span class="n" role="cell">${u.size ? mb(u.size / MB) : '0'}</span><span class="n ${r ? '' : 'dim'}" role="cell">${r ? mb(r / MB) : '0'}</span></div>`; }).join('')}</div>
      <div class="ihead"><h2>Images</h2><div class="seg" role="group" aria-label="Show">${[['', `All <small>${d.imageItems.length}</small>`], ['un', `Unused <small>${un.length}</small>`]].map(([k, t]) => `<button data-if="${k}" aria-pressed="${filter === k}">${t}</button>`).join('')}</div></div>
      <div class="images" role="table" aria-label="Images"></div></div>`;
    sw();
    const list = () => { $('.images').innerHTML = [...un, ...(filter ? [] : used)].map(row).join('') || `<p class="empty">${filter ? 'No unused images.' : 'No images.'}</p>`; };
    list();
    $$('[data-if]').forEach((b) => (b.onclick = () => { filter = b.dataset.if; $$('[data-if]').forEach((x) => x.setAttribute('aria-pressed', x === b)); list(); }));
    $('.images').onclick = async (e) => {
      const b = e.target.closest('[data-rmi]'), i = b && d.imageItems.find((x) => x.id === b.dataset.rmi);
      if (!i) return;
      const cmd = `docker image rm ${cmdName(i)}`;
      const ok = await ask({ title: 'Delete this image?', body: `<p>${esc(i.refs[0] ?? short(i.id))}, ${plain(mb(i.size / MB))}. ${i.undo ? `It is the version from before the last update of ${esc(i.undo)}. Without it you cannot undo that update.` : i.refs.length ? 'Nothing uses it. Docker can pull it again later.' : 'Nothing uses it.'}</p>`, cmd, ok: 'Delete', danger: true });
      if (ok) clean(cmd, { images: refs(i) });
    };
    $('[data-clean]').onclick = () => cleanUp(un);
  };
  const clean = (cmd, body) => toast(cmd, { work: api('POST', `hosts/${h.id}/cleanup`, body).then(async (r) => { const bad = r.results.filter((x) => x.error); if (!off) await load(); if (bad.length) throw new Error(`${bad.length} could not be deleted. ${bad[0].ref.startsWith('sha256:') ? short(bad[0].ref) : bad[0].ref}: ${bad[0].error}`); }) });
  // Ticked at the start: build cache, leftovers and untagged images. Images that are kept for an undo are not.
  const cleanUp = async (un) => {
    const mine = h;
    const items = [
      ...(d.cache.reclaimable ? [['cache', 'Build cache', `${d.cache.count} layers`, d.cache.reclaimable, true]] : []),
      ...(d.leases?.count ? [['left', 'Leftovers', `${d.leases.count} from containers that are gone`, d.leases.reclaimable, true]] : []),
      ...un.map((i, k) => [`i${k}`, i.refs.length ? split(i.refs[0])[0] : 'Untagged image', i.undo ? `undo for ${i.undo}` : i.refs.length ? split(i.refs[0])[1] : short(i.id), i.size, !i.refs.length && !i.undo]).sort((a, b) => b[4] - a[4]),
      ...d.stopped.map((c, k) => [`c${k}`, c.name, 'stopped container', c.size, false]),
      ...d.logItems.filter((l) => l.size >= MB).map((l) => [l, d.logItems.indexOf(l)]).map(([l, k]) => [`l${k}`, l.name, 'log, emptied', l.size, false]),
      ...d.unused.map((v, k) => [`v${k}`, v.name.length > 40 ? v.name.slice(0, 12) : v.name, `volume with data${v.name.startsWith(`${v.stack}_`) || !v.stack ? '' : ` of ${v.stack}`}, no container`, v.size, false])];
    const of = (names) => ({ im: names.filter((n) => /^i\d/.test(n)).map((n) => un[+n.slice(1)]), co: names.filter((n) => /^c\d/.test(n)).map((n) => d.stopped[+n.slice(1)]), lo: names.filter((n) => /^l\d/.test(n)).map((n) => d.logItems[+n.slice(1)]), vo: names.filter((n) => /^v\d/.test(n)).map((n) => d.unused[+n.slice(1)]), cache: names.includes('cache'), left: names.includes('left') });
    const cmdFor = (names) => { const { im, co, lo, vo, cache, left } = of(names); return [co.length && `docker rm ${co.map((c) => c.name).join(' ')}`, im.length && `docker image rm ${im.map(cmdName).join(' ')}`, vo.length && `docker volume rm ${vo.map((v) => v.name).join(' ')}`, cache && 'docker builder prune -af', left && `ctr -n moby leases delete --sync  (${d.leases.count})`, lo.length && `truncate -s 0  (logs of ${lo.map((l) => l.name).join(', ')})`].filter(Boolean).join('\n'); };
    const x = await ask({
      title: 'Clean up', wide: true, danger: true, ok: 'Delete', cmd: ' ',
      body: `<p>Only what is ticked goes. A deleted volume takes its data with it, so tick volumes one by one.</p><div class="ctop"><label class="tick"><input type="checkbox" data-every><span>Everything</span></label></div><div class="clist">${items.map(([k, a, b, s, t]) => `<label class="tick"><input type="checkbox" name="${k}" ${t ? 'checked' : ''} data-size="${s}"><span><b>${esc(a)}</b> <em>${esc(b)}</em></span><span class="n">${s ? mb(s / MB) : '0'}</span></label>`).join('')}</div>`,
      onOpen: (el) => {
        const every = $('[data-every]', el), boxes = $$('.clist input', el), most = boxes.filter((b) => !/^v\d/.test(b.name)); // Everything leaves volumes alone
        const upd = () => {
          const t = boxes.filter((b) => b.checked), yes = $('[data-yes]', el), n = t.reduce((a, b) => a + +b.dataset.size, 0);
          every.checked = most.length > 0 && most.every((b) => b.checked); every.indeterminate = t.length > 0 && !every.checked;
          yes.textContent = !t.length ? 'Nothing ticked' : n > MB / 10 ? `Delete ${plain(mb(n / MB))}` : 'Delete'; yes.disabled = !t.length;
          $('.cmd', el).textContent = cmdFor(t.map((b) => b.name)) || ' ';
        };
        el.addEventListener('change', (e) => { if (e.target === every) most.forEach((b) => (b.checked = every.checked)); upd(); });
        upd();
      },
    });
    if (!x || off || h !== mine) return;
    const names = Object.keys(x), { im, co, lo, vo, cache, left } = of(names), lines = cmdFor(names).split('\n');
    clean(lines[0].slice(0, 90) + (lines.length > 1 ? `  and ${lines.length - 1} more` : ''), { images: im.flatMap(refs), containers: co.map((c) => c.id), volumes: vo.map((v) => v.name), logs: lo.map((l) => l.id), leases: left, buildCache: cache });
  };
  pick();
  draw();
  if (h?.online) load();
  let was = h?.online;
  page.refresh = () => { if (h && was !== h.online) { was = h.online; draw(); if (h.online) load(); } };
}
