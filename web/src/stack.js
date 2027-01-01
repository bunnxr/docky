// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// What a stack or a container is doing, and everything that can be done to it
import { $, $$, esc, icon, spin, toast, ask, pop, closePop, bubble, mb, rate, pct, calm } from './ui.js';
import { api, q, busy, takeJob, finished, dismiss, findStack, figure, hosts } from './store.js';
import { ago, when } from './format.js';
import { go, redraw } from './app.js';

export const dir = (st) => `${st.host.dir}/${st.name}`;
export const isUp = (v) => v.up;
export const canStop = (v) => v.alive;
export const cname = (st, v) => v.cname ?? `${st.project ?? st.name}-${v.name}-1`;
const D = ({ host: h }) => (h.files ? 'docker' : `docker -H ${h.kind === 'tcp' ? 'tcp' : 'unix'}://${h.addr}`);
const inDir = (st) => `cd ${dir(st)} && docker compose`;
export const link = (st, v, tab) => `#/s/${q(st.id)}/${q(v.name)}/${tab}`;

export function status(v, st) {
  if (v.busy) return v.busy;
  if (st.broken && !v.cid) return 'Compose file invalid';
  if (v.state === 'none') return 'Not created';
  if (v.raw === 'restarting') return `Exited (${v.code}), restarting`;
  if (v.raw === 'paused') return 'Paused';
  if (v.sick) return 'Unhealthy';
  if (v.up) { const a = ago(v.from); return /^\d s$/.test(a) ? 'Just started' : `Up ${a}`; }
  if (v.raw === 'created' || !v.to) return 'Created';
  const a = ago(v.to);
  if (v.bad) return `Exited (${v.code}) ${a}`;
  return /^\d s$/.test(a) ? 'Just stopped' : `Stopped ${a}`;
}
export const dotState = (v, st) => (v.busy ? 'busy' : st.broken || v.bad ? 'error' : v.state);
// Running, partly running and stopped need no mark. Only trouble gets one, after the name: yellow is a warning, red is a problem.
// What the check of a stack's file warns about: a port that is taken, containers started from another folder
export const warning = (st) => st.problems.filter((p) => p.severity === 'warning').map((p) => p.message).join(' ');
export const flag = (s, why = '') => (s === 'busy' ? spin : s === 'warn' || s === 'error' ? `<i class="dot ${s}" ${why ? `role="img" title="${esc(why)}" aria-label="${esc(why)}"` : ''}></i>` : '');

// ---- actions ----
const VERB = { start: 'Starting', stop: 'Stopping', restart: 'Restarting', delete: 'Deleting' };
// Compose does whole stacks with a file here; single containers and everything else go to Docker directly, which is faster
const viaCompose = (st, v, verb) => st.managed && !st.broken && (verb === 'start' || !v);
function command(verb, st, list, v) {
  if (viaCompose(st, v, verb)) return `${inDir(st)} ${verb === 'delete' ? 'down' : verb === 'start' ? 'up -d' : verb}${v && st.services.length > 1 ? ` ${v.name}` : verb === 'restart' && list.length < st.services.length ? ` ${list.map((x) => x.name).join(' ')}` : ''}`;
  return `${D(st)} ${verb === 'delete' ? 'rm -f' : verb} ${list.map((x) => cname(st, x)).join(' ')}`;
}
export async function act(verb, st, v) {
  if (st.self) return;
  if (!v && st.services.length === 1) v = st.services[0];
  const list = (v ? [v] : st.services).filter((x) => (verb === 'start' ? !x.alive && (st.managed || x.cid) : verb === 'delete' ? x.cid : x.alive));
  if (!list.length || list.some((x) => x.busy)) return;
  if (verb === 'start' && viaCompose(st, v, verb)) return startHere(st, v);
  dismiss(st);
  const cmd = command(verb, st, list, v);
  if (verb === 'delete') {
    const on = st.host.local ? '' : ` on ${esc(st.host.name)}`; // the list does not say it
    const files = st.managed ? `<p>The folder <code>${esc(dir(st))}</code> and its data stay where they are.</p>` : '<p>Its volumes stay.</p>';
    const many = list.length > 1;
    const ok = await ask({ title: v && st.services.length > 1 ? `Delete ${esc(st.name)} / ${esc(v.name)}${on}?` : `Delete ${esc(st.name)}${on}?`, body: `<p>This removes the ${many ? `${list.length} containers` : 'container'}.${st.managed ? ` You can start ${many ? 'them' : 'it'} again later.` : ' There is no compose file for it here, so Docky cannot make it again.'}</p>${files}`, cmd, ok: 'Delete', danger: true });
    if (!ok) return;
  }
  const end = busy(list.map((x) => [st, x]), VERB[verb]);
  const one = (x) => (verb === 'delete' ? api('DELETE', `hosts/${st.host.id}/containers/${x.cid}?force=true`) : api('POST', `hosts/${st.host.id}/containers/${x.cid}/${verb}`));
  const work = viaCompose(st, v, verb) ? job(verb === 'delete' ? 'down' : verb, [{ stack: st.id, services: [] }]).then((j) => finished(j.id)) : Promise.all(list.map(one));
  return toast(cmd, { work: work.finally(() => setTimeout(end, 120)) }); // the new state is on its way
}
export const job = (action, items) => api('POST', 'jobs', { action, items }).then(takeJob);

// Start from a row or an app's page: you stay there and the output opens under it
export async function startHere(st, v) {
  if (st.self || st.run?.live) return;
  dismiss(st);
  const what = (v && st.services.length > 1 ? [v] : st.services).filter((x) => !x.alive), end = busy(what.map((x) => [st, x]), 'Waiting');
  try { await job('start', [{ stack: st.id, services: v && st.services.length > 1 ? [v.name] : [] }]); } catch (e) { toast(e.message, { bad: true }); }
  end();
  // the row may have moved up out of the Inactive group
  requestAnimationFrame(() => $(`[data-k="run ${CSS.escape(st.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' }));
}
export async function undoUpdate(st) {
  const u = st.undo;
  if (!u || st.services.some((v) => v.busy)) return;
  const names = u.services;
  const ok = await ask({
    title: `Undo the update of ${esc(st.name)}?`, ok: 'Undo update', cmd: [...u.commands, `${inDir(st)} up -d --pull never`].join('\n'),
    body: `<p>${names.length > 1 ? `${esc(names.join(' and '))} go` : 'It goes'} back to the image from before the update (${esc(when(u.at))}).</p><p>Its data stays as it is now. If the new version changed its database, the old one may not start.</p>`,
  });
  if (ok) job('undo', [{ stack: st.id, services: [] }]).catch((e) => toast(e.message, { bad: true }));
}
// The first click asks, in the row itself; the second within 5 s erases the folder
export let armed = null;
let quiet = 0;
const arm = (id) => { clearTimeout(quiet); armed = id; if (id) quiet = setTimeout(() => arm(null), 5000); redraw(); };
export function deleteFolder(st) {
  if (armed !== st.id) return arm(st.id);
  arm(null);
  return toast(`rm -r ${dir(st)}`, { work: api('DELETE', `stacks/${q(st.id)}`, { confirm: st.name }) });
}

// ---- copying ----
// The clipboard of the browser works only on https and localhost, so plain http needs the old way
export async function toClipboard(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* below */ }
  const a = document.createElement('textarea'), had = document.activeElement, box = had?.closest?.('dialog') ?? document.body;
  a.value = t; a.readOnly = true; a.className = 'sr'; box.append(a);
  a.select(); a.setSelectionRange(0, t.length);
  const ok = document.execCommand('copy');
  a.remove(); had?.focus?.({ preventScroll: true });
  return ok;
}
async function copy(t, b) { b.textContent = (await toClipboard(t)) ? 'Copied' : 'Not copied'; setTimeout(() => (b.textContent = 'Copy'), 1500); }
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-copy]');
  if (b) (await toClipboard(b.dataset.copy)) ? toast(`Copied ${b.dataset.copy}`) : toast(`Could not copy ${b.dataset.copy}`, { bad: true });
});
// A port copies the machine's address with it, without http
const portBtn = (st, p) => {
  const [out, inside, ...ip] = p.split(':'), host = ip.join(':') || st.host.ip || location.hostname, a = `${host.includes(':') ? `[${host}]` : host}:${out}`;
  return `<button class="port" data-copy="${esc(a)}" aria-label="Copy ${esc(a)}" title="Copy ${esc(a)}${inside ? `. Port ${esc(inside)} in the container` : ''}">${esc(out)}</button>`;
};
const numbers = (v) => [...new Set(v.ports.map((p) => p.split(':')[0]))];
export const portsHtml = (st, v, most = 99) => {
  const seen = new Set(), l = v.ports.filter((p) => { const n = p.split(':')[0]; return !seen.has(n) && seen.add(n); });
  return v.up ? l.slice(0, most).map((p) => portBtn(st, p)).join('') : numbers(v).slice(0, most).join(' ');
};

// ---- a row's menu ----
// Docky would die halfway through, so it only shows what to type
export function selfMenu(row, st, at) {
  const v = st.services.find((x) => x.cid) ?? st.services[0], d = st.managed ? dir(st) : 'the folder with its compose file', cmds = st.managed ? [['Restart', `cd ${d} && docker compose restart`], ['Update', `cd ${d} && docker compose pull && docker compose up -d`]] : [['Restart', `docker restart ${cname(st, v)}`], ['Update, in its folder', 'docker compose pull && docker compose up -d']];
  pop(row, (el) => {
    el.innerHTML = `<p>Docky cannot stop, restart or update itself. Run this on the server:</p>${cmds.map(([t, c]) => `<div class="selfl"><b>${t}</b><button class="link" data-c="${esc(c)}">Copy</button></div><pre class="cmd">${esc(c)}</pre>`).join('')}<a class="item" tabindex="0" role="link" data-to="${esc(link(st, v, 'logs'))}">${icon('file')}Logs</a>${st.managed ? `<a class="item" tabindex="0" role="link" data-to="${esc(link(st, v, 'files'))}">${icon('pen')}Files</a>` : ''}`;
    el.onclick = (e) => { const c = e.target.closest('[data-c]'); if (c) copy(c.dataset.c, c); };
  }, { cls: 'self', at });
}
export function rowMenu(row, st, v, at) {
  if (st.self) return selfMenu(row, st, at);
  const one = v ?? st.services.find((x) => x.cid) ?? st.services[0], some = (f) => (v ? f(v) : st.services.some(f));
  const items = [], add = (ok, x) => ok && items.push(x);
  add(st.broken, { icon: 'pen', label: 'Fix compose file', short: 'Fix', run: () => go(link(st, one, 'files')) });
  add(!st.broken && some((x) => !x.alive && (st.managed || x.cid)), { icon: 'play', label: 'Start', run: () => act('start', st, v) });
  add(some(canStop), { icon: 'stop', label: 'Stop', run: () => act('stop', st, v) });
  add(some(canStop), { icon: 'restart', label: 'Restart', run: () => act('restart', st, v) });
  add(st.undo, { icon: 'undo', label: 'Undo update', short: 'Undo', run: () => undoUpdate(st) });
  add(one.cid, { icon: 'file', label: 'Logs', run: () => go(link(st, one, 'logs')) });
  add(st.managed && !st.broken, { icon: 'pen', label: 'Files', run: () => go(link(st, one, 'files')) });
  if (some((x) => x.cid)) items.push({ icon: 'trash', label: v || st.services.length === 1 ? 'Delete container' : 'Delete containers', short: 'Delete', danger: true, run: () => act('delete', st, v) });
  else add(st.managed && st.services.every((x) => !x.cid), { icon: 'trash', label: 'Delete folder', short: 'Delete', danger: true, run: () => deleteFolder(st) });
  return bubble(row, items, at);
}

// ---- the output box under a row ----
export const outHtml = (it) => it.log.map((l) => (l.startsWith('$') ? `<b>${esc(l)}</b>` : /\berror\b|denied|not found|^Warning/i.test(l) ? `<span class="err">${esc(l)}</span>` : esc(l))).join('\n');
export const reasonHtml = (r) => (r ? `<p class="reason"><b>${esc(r.title)}</b> <span>${esc(r.fix)}</span></p>` : '');
export const outOf = (it) => outHtml(it) + (it.reason?.lines?.length ? `\n\n${it.reason.lines.map(esc).join('\n')}` : '');
export const runBox = (st) => {
  const it = st.run, b = (k, t) => `<button class="link" data-rx="${k}" data-id="${esc(st.id)}">${t}</button>`;
  return `<div class="runbox" data-k="run ${esc(st.id)}" data-s="${it.state}"><div class="rhead"><span role="status">${esc(it.step ?? '')}</span>${it.live ? b('cancel', 'Cancel') : it.state === 'failed' ? `${it.crash ? b('logs', 'Open logs') : b('files', 'Open files')}${b('again', 'Try again')}${b('close', 'Close')}` : ''}</div>
    ${it.live ? `<div class="bar2"><i style="transform:scaleX(${it.p.toFixed(3)})"></i></div>` : ''}${it.reason ? `<p class="reason">${esc(it.reason.fix)}</p>` : ''}<pre class="out">${outOf(it)}</pre></div>`;
};
export const outEnd = () => $$('.runbox .out').forEach((o) => { if (o._n !== o.textContent.length) { o._n = o.textContent.length; o.scrollTop = o.scrollHeight; } });
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-rx]'), st = b && findStack(b.dataset.id), it = st?.run;
  if (!it) return;
  const k = b.dataset.rx, v = st.services.find((x) => x.name === (it.crash ?? it.only)) ?? st.services[0];
  if (k === 'cancel') return api('POST', `jobs/${it.job}/cancel`).catch(() => {});
  dismiss(st);
  if (k === 'again') return it.action === 'undo' ? undoUpdate(st) : it.apply ? job('apply', [{ stack: st.id, services: [] }]).catch((x) => toast(x.message, { bad: true })) : startHere(st, st.services.find((x) => x.name === it.only));
  redraw();
  if (k !== 'close') go(link(st, v, k));
});

// ---- live numbers ----
export function paintLive() {
  for (const el of $$('[data-m]')) {
    const m = el.dataset.m;
    let val;
    if (el.dataset.sum) { val = null; for (const v of findStack(el.dataset.sum)?.services ?? []) { const x = v.up && figure(v)?.[m]; if (typeof x === 'number') val = (val ?? 0) + x; } }
    else { const i = el.dataset.id.lastIndexOf('/'), v = findStack(el.dataset.id.slice(0, i))?.services.find((x) => x.name === el.dataset.id.slice(i + 1)), f = v?.up && figure(v); val = f ? f[m] : null; if (f && val === null && m === 'ram') val = undefined; }
    if (val === null) { if (el._h !== '' || el.firstChild) { el.textContent = ''; el._h = ''; el._u = null; } continue; }
    const html = val === undefined ? '&ndash;' : m === 'cpu' ? pct(val) : m === 'ram' ? mb(val / 1048576) : rate(val / 1000);
    if (el._h === html && el.firstChild) continue; // a redraw may have emptied it
    // same unit: only the text changes, no elements are made
    const cut = html.indexOf('<'), unit = cut < 0 ? null : html.slice(cut);
    if (unit && el._u === unit && el.firstChild) el.firstChild.data = html.slice(0, cut); else el.innerHTML = html;
    el._h = html; el._u = unit;
    el.classList.toggle('low', m === 'cpu' ? val < 1 : m === 'ram' ? false : val < 10000);
  }
}
// The choice of machines, shared by the list and the Disk page
export const hostBtn = (id) => { const h = hosts.find((x) => x.id === id); return `<button class="hostbtn" aria-haspopup="menu" aria-expanded="false" aria-label="Machine: ${h ? esc(h.name) : 'all'}">${h ? `<i class="dot ${h.online ? 'running' : 'error'}"></i>` : ''}<span>${h ? esc(h.name) : 'All machines'}</span>${icon('down')}</button>`; };
export function hostMenu(btn, cur, all, pick, list = hosts) {
  pop(btn, (el) => {
    el.setAttribute('role', 'menu');
    for (const h of [...(all ? [{ id: 'all', name: 'All machines' }] : []), ...list]) {
      const b = document.createElement('button');
      b.className = 'item';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', h.id === cur);
      b.setAttribute('aria-pressed', h.id === cur);
      if (h.id === cur) b.dataset.first = '';
      b.innerHTML = `<i class="dot ${h.id === 'all' ? 'blank' : h.online ? 'running' : 'error'}"></i><span>${esc(h.name)}</span><em>${h.id === 'all' ? '' : h.online ? esc(h.local ? h.ip ?? '' : h.addr) : 'offline'}</em>`;
      b.onclick = () => { closePop(); pick(h.id); $('.hostbtn')?.focus(); };
      el.append(b);
    }
  }, { cls: 'menu hosts' });
}
