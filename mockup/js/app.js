import { $, $$, esc, wait, icon, spin, mb, rate, pct, plain, toast, ask, pop, closePop, menu, bubble, patch, patchList, swap, calm } from './ui.js';
import { hosts, DIR, unusedImages, disk, filesOf } from './data.js';
import { createEditor, kindOf } from './editor.js';
import { convert } from './convert.js';
import { mountLogs } from './logs.js';
import { mountShell, cname } from './terminal.js';

// ---------------------------------------------------------------- state
const saved = JSON.parse(localStorage.getItem('docky-mock') ?? '{}');
const S = { setup: false, authed: false, login: true, show: 'all', view: 'stacks', ...saved, shut: new Set(['nextcloud', 'paperless']) };
const keep = () => localStorage.setItem('docky-mock', JSON.stringify({ setup: S.setup, authed: S.authed, login: S.login, show: S.show, view: S.view }));
// every stack knows its machine; its id is unique across machines
const allStacks = () => hosts.flatMap((h) => h.stacks.map((st) => { st.host = h; return st; }));
const shown = () => hosts.filter((h) => S.show === 'all' || h.id === S.show);
const stacks = () => { const hs = shown(); return allStacks().filter((st) => hs.includes(st.host)); };
const sid = (st) => (st.host.local ? st.name : `${st.host.id}:${st.name}`);
const findStack = (id) => allStacks().find((x) => sid(x) === id);
const homeHost = () => hosts.find((h) => h.local);
const main = $('#main'), top = $('#top');
const go = (r) => { location.hash = r; };
let leave = null; // the open page's clean-up
let refresh = null; // redraws the open page after a container changed

const isUp = (v) => v.state === 'running';
const canStop = (v) => v.state === 'running' || v.state === 'error';
const inDir = (st) => `cd ${DIR}/${st.name} && docker compose`;
const composePath = (st) => `${DIR}/${st.name}/compose.yml`;
const D = ({ host: h }) => (h.local ? 'docker' : `docker -H ${h.kind === 'tcp' ? 'tcp' : 'unix'}://${h.addr}`);

function status(v, st) {
  if (v.busy) return `${v.busy}`;
  if (st.broken) return 'Compose file invalid';
  if (v.state === 'running') return v.since === 'now' ? 'Just started' : `Up ${v.since}`;
  if (v.state === 'stopped') return v.since === 'now' ? 'Just stopped' : `Stopped ${v.since}`;
  if (v.state === 'none') return 'Not created';
  return v.note;
}
const dotState = (v, st) => (v.busy ? 'busy' : st.broken ? 'error' : v.state);
// Running and stopped need no mark. Only trouble gets one, after the name: yellow is partly running, red is a problem.
const flag = (s) => (s === 'busy' ? spin : s === 'part' || s === 'error' ? `<i class="dot ${s}"></i>` : '');

// ---------------------------------------------------------------- actions
const VERB = { start: 'Starting', stop: 'Stopping', restart: 'Restarting', delete: 'Deleting' };
function command(verb, st, v) {
  if (v) return { start: `${D(st)} start ${cname(st, v)}`, stop: `${D(st)} stop ${cname(st, v)}`, restart: `${D(st)} restart ${cname(st, v)}`, delete: `${D(st)} rm -f ${cname(st, v)}` }[verb];
  if (!st.host.local) return `${D(st)} ${verb === 'delete' ? 'rm -f' : verb} ${st.services.map((x) => cname(st, x)).join(' ')}`;
  return `${inDir(st)} ${verb === 'delete' ? 'down' : verb === 'start' ? 'up -d' : verb}`;
}
async function act(verb, st, v) {
  if (st.self) return;
  const list = (v ? [v] : st.services).filter((x) => (verb === 'start' ? !isUp(x) : verb === 'delete' ? x.state !== 'none' : verb === 'stop' ? canStop(x) : canStop(x)));
  if (!list.length) return;
  if (list.some((x) => x.busy)) return;
  if (verb === 'start') return startHere(st, v);
  delete st.run;
  if (verb === 'delete') {
    const on = st.host.local ? '' : ` on ${esc(st.host.name)}`; // the list does not say it
    const files = st.host.local ? `<p>The folder <code>${DIR}/${esc(st.name)}</code> and its data stay where they are.</p>` : '';
    const ok = await ask({ title: v && st.services.length > 1 ? `Delete ${esc(st.name)} / ${esc(v.name)}${on}?` : `Delete ${esc(st.name)}${on}?`, body: `<p>This removes the ${list.length > 1 ? `${list.length} containers` : 'container'}. You can start ${list.length > 1 ? 'them' : 'it'} again later.</p>${files}`, cmd: command(verb, st, v), ok: 'Delete', danger: true });
    if (!ok) return;
  }
  list.forEach((x) => (x.busy = VERB[verb]));
  refresh?.();
  return toast(command(verb, st, v), {
    busy: 900 + Math.random() * 700,
    done: () => {
      for (const x of list) {
        delete x.busy;
        x.since = 'now';
        x.state = verb === 'stop' ? 'stopped' : verb === 'delete' ? 'none' : st.name === 'vaultwarden' ? 'error' : 'running';
      }
      if (verb === 'delete' && !st.host.local) { st.services = st.services.filter((x) => x.state !== 'none'); if (!st.services.length) st.host.stacks = st.host.stacks.filter((x) => x !== st); }
      refresh?.();
    },
  });
}
async function deleteFolder(st) {
  const ok = await ask({
    title: `Delete the ${esc(st.name)} folder?`, danger: true, ok: 'Delete folder',
    body: `<p>This erases <code>${DIR}/${esc(st.name)}</code> with its compose file and all data in it. It cannot be undone.</p><label class="field"><span>Type ${esc(st.name)} to confirm</span><input name="n" autocomplete="off"></label>`,
    cmd: `rm -r ${DIR}/${st.name}`, check: (d) => (d.n === st.name ? '' : 'The name does not match.'),
  });
  if (!ok) return;
  st.host.stacks = st.host.stacks.filter((x) => x !== st);
  toast(`rm -r ${DIR}/${st.name}`);
  location.hash === '#/' ? refresh?.() : go('/');
}
const SELF_CMD = `cd ${DIR}/docky && docker compose restart`;
// The clipboard of the browser works only on https and localhost, so plain http needs the old way
async function toClipboard(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* below */ }
  const a = document.createElement('textarea'), had = document.activeElement;
  a.value = t; a.readOnly = true; a.className = 'sr'; document.body.append(a);
  a.select(); a.setSelectionRange(0, t.length);
  const ok = document.execCommand('copy');
  a.remove(); had?.focus?.({ preventScroll: true });
  return ok;
}
async function copy(t, b) {
  b.textContent = (await toClipboard(t)) ? 'Copied' : 'Not copied'; setTimeout(() => (b.textContent = 'Copy'), 1500);
}
// A port copies the machine's address with it, without http: Tailscale's address if the machine has one, else the local one
const address = (h) => h.tailscale || h.ip;
const portBtn = (st, p) => { const [out, inside] = p.split(':'), a = `${address(st.host)}:${out}`; return `<button class="port" data-copy="${esc(a)}" aria-label="Copy ${esc(a)}" title="Copy ${esc(a)}${inside ? `. Port ${esc(inside)} in the container` : ''}">${esc(out)}</button>`; };
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-copy]');
  if (b) toast((await toClipboard(b.dataset.copy)) ? `Copied ${b.dataset.copy}` : `Could not copy ${b.dataset.copy}`);
});
// Docky would die halfway through, so it only shows what to type
function selfMenu(row, st, at) {
  pop(row, (el) => {
    el.innerHTML = `<p>Docky cannot stop, restart or update itself. Run this on the server:</p>${[['Restart', SELF_CMD], ['Update', `cd ${DIR}/docky && docker compose pull && docker compose up -d`]].map(([t, c]) => `<div class="selfl"><b>${t}</b><button class="link" data-c="${esc(c)}">Copy</button></div><pre class="cmd">${esc(c)}</pre>`).join('')}<a class="item" tabindex="0" role="link" data-to="#/s/docky/docky/logs">${icon('file')}Logs</a><a class="item" tabindex="0" role="link" data-to="#/s/docky/docky/files">${icon('pen')}Files</a>`;
    el.onclick = (e) => { const c = e.target.closest('[data-c]'); if (c) copy(c.dataset.c, c); };
  }, { cls: 'self', at });
}
function rowMenu(row, st, v, at) {
  const one = v ?? (st.services.length === 1 ? st.services[0] : null);
  const some = (f) => (v ? f(v) : st.services.some(f));
  const items = [];
  if (st.self) return selfMenu(row, st, at);
  if (st.broken) items.push({ icon: 'pen', label: 'Fix compose file', short: 'Fix', run: () => go(`/s/${sid(st)}/${st.services[0].name}/files`) });
  else {
    items.push({ icon: 'play', label: 'Start', disabled: !some((x) => !isUp(x)), run: () => act('start', st, v) });
    items.push({ icon: 'stop', label: 'Stop', disabled: !some(canStop), run: () => act('stop', st, v) });
    items.push({ icon: 'restart', label: 'Restart', disabled: !some(canStop), run: () => act('restart', st, v) });
  }
  if (undoable(st).length) items.push({ icon: 'undo', label: 'Undo update', short: 'Undo', run: () => undoUpdate(st) });
  if (!st.broken) items.push({ icon: 'file', label: 'Logs', run: () => go(`/s/${sid(st)}/${(one ?? st.services[0]).name}/logs`) });
  if (st.host.local && !st.broken) items.push({ icon: 'pen', label: 'Files', run: () => go(`/s/${st.name}/${(one ?? st.services[0]).name}/files`) });
  if (some((x) => x.state !== 'none')) items.push({ icon: 'trash', label: 'Delete container' + (one ? '' : 's'), short: 'Delete', danger: true, run: () => act('delete', st, v) });
  else if (st.host.local && st.services.every((x) => x.state === 'none')) items.push({ icon: 'trash', label: 'Delete folder', short: 'Delete', danger: true, run: () => deleteFolder(st) });
  return bubble(row, items.filter((x) => !x.disabled), at);
}

// ---------------------------------------------------------------- top bar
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

// Machine picker: a button that opens the list of machines
const hostBtn = (id) => { const h = hosts.find((x) => x.id === id); return `<button class="hostbtn" aria-haspopup="menu" aria-expanded="false" aria-label="Machine: ${h ? esc(h.name) : 'all'}">${h ? `<i class="dot ${h.online ? 'running' : 'error'}"></i>` : ''}<span>${h ? esc(h.name) : 'All machines'}</span>${icon('down')}</button>`; };
// Newer images found by the nightly check (03:00 IST), for the machines shown. Counted per app, so a stack counts once.
const updatesOf = (st) => st.services.filter((v) => v.update && v.state !== 'none');
const updBtn = () => { const n = stacks().filter((st) => st.host.online && updatesOf(st).length).length; return `<button class="upd" data-upd aria-haspopup="menu" aria-expanded="false" ${n ? '' : 'data-none'}>${n ? `${n} update${n > 1 ? 's' : ''}` : 'Up to date'}</button>`; };
// Everything is ticked, so one click updates all of it. Other machines have no compose file here, and Docky cannot replace itself.
function updMenu(btn) {
  const apps = stacks().filter((st) => st.host.online && updatesOf(st).length);
  const can = (st) => st.host.local && !st.self && !st.broken, undone = (st) => updatesOf(st).every((v) => v.undone);
  pop(btn, (el) => {
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Updates');
    el.innerHTML = apps.map((st, i) => {
      const note = st.self ? 'update it on the server' : st.broken ? 'compose file invalid' : !can(st) ? `update it on ${st.host.name}` : undone(st) ? 'undone' : st.services.length > 1 ? updatesOf(st).map((v) => v.name).join(', ') : '';
      return `<label class="uprow"><input type="checkbox" value="${i}" ${!can(st) ? 'disabled' : undone(st) ? '' : 'checked'}><span>${esc(st.name)}</span><em>${esc(note)}</em></label>`;
    }).join('') + `<div class="upfoot"><span class="when">Checked today at 03:00</span>${apps.some(can) ? '<button class="btn primary sm" data-go></button>' : ''}</div>`;
    const go1 = $('[data-go]', el), boxes = $$('input', el).filter((x) => !x.disabled);
    if (!go1) return;
    const label = () => { const n = boxes.filter((x) => x.checked).length; go1.disabled = !n; go1.textContent = n === boxes.length && n > 1 ? `Update all ${n}` : n ? `Update ${n}` : 'Update'; };
    el.onchange = label;
    go1.dataset.first = '';
    go1.onclick = () => {
      const items = boxes.filter((x) => x.checked).map((x) => { const st = apps[x.value], vs = updatesOf(st); return { st, svcs: vs.length === st.services.length ? null : vs.map((v) => v.name) }; });
      closePop();
      deploy(items, 'update');
    };
    label();
  }, { cls: 'upd-menu' });
}
function hostMenu(btn, cur, all, pick) {
  pop(btn, (el) => {
    for (const h of [...(all ? [{ id: 'all', name: 'All machines' }] : []), ...hosts]) {
      const b = document.createElement('button');
      b.className = 'item';
      b.setAttribute('aria-pressed', h.id === cur);
      if (h.id === cur) b.dataset.first = '';
      b.innerHTML = `<i class="dot ${h.id === 'all' ? 'blank' : h.online ? 'running' : 'error'}"></i><span>${esc(h.name)}</span><em>${h.id === 'all' ? '' : h.online ? esc(h.addr) : 'offline'}</em>`;
      b.onclick = () => { closePop(); pick(h.id); $('.hostbtn')?.focus(); };
      el.append(b);
    }
  }, { cls: 'menu hosts' });
}

// ---------------------------------------------------------------- home
// Only a folder with a compose file: nothing created yet, nothing being started, nothing wrong with it
const inactive = (st) => !st.broken && !st.run && st.services.every((v) => v.state === 'none' && !v.busy);
function home() {
  let open = false; // the Inactive group; always closed when you come back
  const bar = () => `${hostBtn(S.show)}${updBtn()}<button class="link" data-all></button>`;
  document.title = 'Docky';
  main.innerHTML = `<div class="page"><h1 class="sr">Containers</h1>
    <div class="tools home">${bar()}</div>
    <div class="table" role="table" aria-label="Containers"></div></div>`;
  $('.hostbtn', main).onclick = (e) => hostMenu(e.currentTarget, S.show, true, (id) => { S.show = id; keep(); refresh(); });
  $('.tools.home').addEventListener('click', (e) => { const b = e.target.closest('[data-upd]'); if (b) updMenu(b); });
  const table = $('.table');

  const ports = (v, st) => {
    if (v.net === 'host') return '<span class="dim" title="Uses the host network">host</span>';
    if (!v.ports.length) return '';
    const shown = v.ports.slice(0, 2).map((p) => portBtn(st, p)).join('');
    return isUp(v) ? shown : `<span class="dim">${v.ports.map((p) => p.split(':')[0]).join(' ')}</span>`;
  };
  const metrics = (v, key) => {
    if (!isUp(v)) return `<span class="c n"></span><span class="c n"></span><span class="c n img">${v.size ? mb(v.size) : ''}</span><span class="c n"></span><span class="c n"></span>`;
    const net = v.net === 'host' ? '<span class="dim" title="Uses the host network, so Docker cannot count its traffic">&ndash;</span>' : null;
    return `<span class="c n" role="cell" data-m="cpu" data-id="${key}"></span><span class="c n" role="cell" data-m="ram" data-id="${key}"></span><span class="c n img" role="cell">${mb(v.size)}</span>
      <span class="c n dn" role="cell" ${net ? '' : `data-m="down" data-id="${key}"`}>${net ?? ''}</span><span class="c n upn" role="cell" ${net ? '' : `data-m="up" data-id="${key}"`}>${net ?? ''}</span>`;
  };
  const buttons = (st, v, key) => {
    const some = (f) => (v ? f(v) : st.services.some(f));
    const b = (verb, ic, label, dis, why) => `<button class="ib" data-act="${verb}" data-row="${key}" aria-label="${label} ${esc(key)}" title="${why || label}" ${dis ? 'disabled' : ''}>${icon(ic)}</button>`;
    return `<span class="acts" role="cell">${st.broken || st.self ? '' : `<span class="quick">${some(canStop) ? b('stop', 'stop', 'Stop') : b('start', 'play', 'Start')}${b('restart', 'restart', 'Restart', !some(canStop))}${b('delete', 'trash', 'Delete', !some((x) => x.state !== 'none'))}</span>`}</span>`;
  };
  const line = (st, v, sub, name = sub ? v.name : st.name) => {
    const key = `${sid(st)}/${v.name}`, s = dotState(v, st);
    if (st.broken) return `<div class="row" role="row" data-k="${esc(key)}" data-s="error"><a class="name" role="cell" tabindex="0" role="link" data-to="#/s/${key}/files"><span>${esc(st.name)}</span>${flag('error')}</a><span class="c st err" role="cell">Compose file invalid</span><span class="why" role="cell">Line ${st.broken.line}: ${esc(st.broken.msg)} <a tabindex="0" role="link" data-to="#/s/${key}/files">Fix it</a></span>${buttons(st, v, key)}</div>`;
    return `<div class="row ${sub ? 'sub' : ''} ${inactive(st) ? 'idle' : ''}" role="row" data-k="${esc(key)}" data-s="${s}"><a class="name" role="cell" tabindex="0" role="link" data-to="#/s/${key}/logs"><span>${esc(name)}</span>${flag(s)}${st.self ? '<em>this app</em>' : ''}</a><span class="c st ${v.state === 'error' ? 'err' : ''}" role="cell">${inactive(st) ? (sub ? '' : esc(st.host.name)) : esc(status(v, st))}</span>${metrics(v, key)}<span class="c ports" role="cell">${ports(v, st)}</span>${buttons(st, v, key)}</div>`;
  };
  const group = (st) => {
    const vs = st.services;
    const box = st.run ? runBox(st) : '';
    if (vs.length === 1) return line(st, vs[0]) + box;
    const shut = S.shut.has(sid(st));
    const up = st.services.filter(isUp).length, busy = st.services.some((v) => v.busy);
    const s = busy ? 'busy' : st.services.some((v) => v.state === 'error') ? 'error' : up === st.services.length ? 'running' : up ? 'part' : st.services.every((v) => v.state === 'none') ? 'none' : 'stopped';
    const agg = shut && up ? ['cpu', 'ram', 'img', 'down', 'up'].map((m) => (m === 'img' ? `<span class="c n img">${mb(st.services.reduce((a, v) => a + v.size, 0))}</span>` : `<span class="c n" data-m="${m}" data-sum="${esc(sid(st))}"></span>`)).join('') : '<span class="gap"></span>';
    return `<div class="row head ${inactive(st) ? 'idle' : ''}" role="row" data-k="${esc(sid(st))}" data-s="${s}"><button class="name" role="cell" data-fold="${esc(sid(st))}" aria-expanded="${!shut}"><span>${esc(st.name)}</span>${flag(s)}${icon('chev')}</button><span class="c st" role="cell">${busy ? esc(st.services.find((v) => v.busy && v.busy !== 'Waiting')?.busy ?? 'Waiting') : up === st.services.length ? `${up} running` : up ? `${up} of ${st.services.length} running` : inactive(st) ? esc(st.host.name) : st.services.every((v) => v.state === 'none') ? 'Not created' : `Stopped`}</span>${agg}${shut && up ? '<span></span>' : ''}${buttons(st, null, sid(st))}</div>${shut ? '' : vs.map((v) => line(st, v, true) + (st.run?.only === v.name ? box : '')).join('')}${shut || !st.run?.only ? box : ''}`;
  };
  // Every container on its own row, by container name. The output box goes under the row it belongs to.
  const flat = (sts) => sts.flatMap((st) => {
    const vs = st.services.filter((v) => st.broken || v.busy || v.state !== 'none' || st.run?.only === v.name || (st.run && st.services.every((x) => x.state === 'none')));
    const at = st.run?.only ?? vs[0]?.name;
    return vs.map((v) => [cname(st, v), line(st, v, false, cname(st, v)) + (st.run && v.name === at ? runBox(st) : '')]);
  }).sort((a, b) => a[0].localeCompare(b[0])).map((x) => x[1]).join('');
  refresh = () => {
    const f = document.activeElement?.dataset, fk = f?.row ? [f.act, f.row] : f?.fold ? ['fold', f.fold] : null;
    const multi = stacks().filter((x) => S.view === 'stacks' && x.services.length > 1 && !inactive(x));
    const allShut = multi.every((x) => S.shut.has(sid(x)));
    patch($('.tools.home'), bar());
    $('[data-all]').textContent = allShut ? 'Expand all' : 'Collapse all';
    $('[data-all]').hidden = !multi.length;
    $('[data-all]').onclick = () => { multi.forEach((x) => (allShut ? S.shut.delete(sid(x)) : S.shut.add(sid(x)))); refresh(); };
    const hs = shown();
    // One list, whatever machine a container is on. Machines that do not answer are named at the end.
    const mine = stacks().filter((st) => st.host.online).sort((a, b) => a.name.localeCompare(b.name));
    const idle = mine.filter(inactive), act = mine.filter((st) => !inactive(st)), off = hs.filter((h) => !h.online);
    const more = idle.length ? `<div class="row inact" role="row" data-k="inactive" data-s="none"><button class="name" role="cell" data-idle aria-expanded="${open}"><span>Inactive</span><em>${idle.length}</em>${icon('chev')}</button></div>${open ? idle.map(group).join('') : ''}` : '';
    const down = off.map((h) => (hs.length > 1 ? `<div class="mach" role="row" data-k="m ${esc(h.id)}"><b role="cell">${esc(h.name)}</b><span class="err" role="cell">${esc(h.error)}</span></div>` : `<p class="empty" data-k="e ${esc(h.id)}"><b>${esc(h.name)} is not answering.</b> ${esc(h.error)} on ${esc(h.addr)}. <a tabindex="0" role="link" data-to="#/hosts">Open Hosts</a></p>`)).join('');
    const rows = ((S.view === 'stacks' ? act.map(group).join('') : flat(act)) + more || (off.length < hs.length ? '<p class="empty" data-k="e">No containers here yet.</p>' : '')) + down;
    patchList(table, `${hs.some((h) => h.online) ? `<div class="row th" role="row" data-k="th"><span role="columnheader">Name</span><span role="columnheader">Status</span><span class="n" role="columnheader">CPU</span><span class="n" role="columnheader">RAM</span><span class="n" role="columnheader">Image</span><span class="n" role="columnheader">Down</span><span class="n" role="columnheader">Up</span><span class="ports" role="columnheader">Ports</span><span></span></div>` : ''}${rows}`);
    outEnd();
    paintLive();
    if (fk) (fk[0] === 'fold' ? $(`[data-fold="${fk[1]}"]`) : $(`[data-act="${fk[0]}"][data-row="${fk[1]}"]:not([disabled])`) ?? $(`.row[data-k="${fk[1]}"] .name`))?.focus({ preventScroll: true });
  };
  refresh();
  const of = (key) => { const [a, b] = key.split('/'); const st = findStack(a); return [st, b ? st.services.find((v) => v.name === b) : null]; };
  table.onclick = (e) => {
    const f = e.target.closest('[data-fold]');
    if (f) { S.shut.has(f.dataset.fold) ? S.shut.delete(f.dataset.fold) : S.shut.add(f.dataset.fold); return refresh(); }
    const i = e.target.closest('[data-idle]');
    if (i) { open = !open; return refresh(); }
    const a = e.target.closest('[data-act]');
    if (a) return act(a.dataset.act, ...of(a.dataset.row));
    // the whole row opens the service
    const r = e.target.closest('.row:not(.th)');
    if (r && !e.target.closest('a,button') && !getSelection().toString()) $('.name', r).click();
  };
  // A row's menu: hold the right button (or the menu key) on a PC, hold on a phone. iPhones send no contextmenu event, so the hold is timed here.
  const openMenu = (row, x, y, touch, key) => {
    const n = $('.name', row), b = row.getBoundingClientRect();
    if (key || y < b.top || y > b.bottom || !x) { const q = n.getBoundingClientRect(); x = q.left + 40; y = q.top; }
    return rowMenu(n, ...of(row.dataset.k), { x, y, touch, key });
  };
  const rowAt = (e) => e.target.closest('.row:not(.th, .inact)');
  let hold = 0, held = false, from, press, slide;
  const drop = () => { clearTimeout(hold); press?.classList.remove('press'); press = null; };
  const holdAt = (row, x, y) => { drop(); held = true; slide = openMenu(row, x, y, true); };
  const isRight = (e) => e.pointerType === 'mouse' && (e.button === 2 || (e.button === 0 && e.ctrlKey && /Mac/.test(navigator.platform)));
  // A right click does nothing, only holding does. Here: the menu key, and Android's own hold.
  table.oncontextmenu = (e) => {
    const row = rowAt(e);
    if (!row) return;
    e.preventDefault();
    if (held) return;
    if (e.pointerType === 'touch') holdAt(row, e.clientX, e.clientY);
    else if (!e.pointerType && e.button !== 2 && !e.ctrlKey) openMenu(row, 0, 0, false, true);
  };
  table.onpointerdown = (e) => {
    if (!e.isPrimary) return;
    drop(); held = false; slide = null;
    const row = rowAt(e), mouse = isRight(e);
    if (!row || !(mouse || e.pointerType === 'touch')) return;
    from = e; press = row;
    row.classList.add('press');
    if (mouse) table.setPointerCapture(e.pointerId);
    hold = setTimeout(() => {
      if (!row.isConnected) return drop();
      if (!mouse) return holdAt(row, from.clientX, from.clientY);
      drop(); slide = openMenu(row, from.clientX, from.clientY);
    }, mouse ? 200 : 380);
  };
  table.onpointermove = (e) => {
    if (!from || !e.isPrimary || !(slide || press)) return;
    if (press && e.pointerType === 'mouse') { from = e; return; } // the bubble opens where the mouse is by then
    if (Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) < 10) return;
    if (slide) slide.move(e.clientX, e.clientY); else if (!held) drop();
  };
  table.onpointerup = (e) => { if (!e.isPrimary) return; drop(); const s = slide; slide = null; s?.up(); };
  table.onpointercancel = () => { drop(); slide = null; };
  // the list stays still while the finger slides over the bubble
  table.addEventListener('touchmove', (e) => { if (held && e.cancelable) e.preventDefault(); }, { passive: false });
  // letting go after a hold is not a tap
  table.addEventListener('click', (e) => { if (held && e.detail) { held = false; e.preventDefault(); e.stopPropagation(); } }, true);
  // arrow keys walk the rows
  table.onkeydown = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const names = $$('.name', table), i = names.indexOf(document.activeElement.closest('.row')?.querySelector('.name'));
    e.preventDefault();
    names[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  };
}

// The browser's own right-click menu is off everywhere. Not for touch: on Android that would also stop selecting and pasting.
addEventListener('contextmenu', (e) => { if (e.pointerType !== 'touch') e.preventDefault(); });

// ---------------------------------------------------------------- live numbers
const base = new WeakMap();
function drift() {
  for (const st of allStacks()) for (const v of st.services) {
    if (!isUp(v)) continue;
    if (!base.has(v)) base.set(v, { cpu: v.cpu ?? 0.4, ram: v.ram ?? 90, down: v.down, up: v.up });
    const b = base.get(v), j = (x, a) => Math.max(0, x * (1 + (Math.random() - 0.5) * a));
    v.cpu = j(b.cpu, 0.5); v.ram = j(b.ram, 0.03); v.down = j(b.down, 0.6); v.up = j(b.up, 0.6);
    if (v.net === 'service') { const g = st.services.find((x) => x.name === 'gluetun'); v.down = isUp(g) ? g.down : 0; v.up = isUp(g) ? g.up : 0; }
  }
}
function paintLive() {
  for (const el of $$('[data-m]')) {
    const m = el.dataset.m;
    let val;
    if (el.dataset.sum) val = findStack(el.dataset.sum).services.filter(isUp).reduce((a, v) => a + v[m], 0);
    else { const [a, b] = el.dataset.id.split('/'); const v = findStack(a)?.services.find((x) => x.name === b); if (!v || !isUp(v)) continue; val = v[m]; }
    const html = m === 'cpu' ? pct(val) : m === 'ram' ? mb(val) : rate(val);
    if (el._h === html) continue;
    // same unit: only the text changes, no elements are made
    const cut = html.indexOf('<'), unit = html.slice(cut);
    if (el._h && el._u === unit) el.firstChild.data = html.slice(0, cut); else el.innerHTML = html;
    el._h = html; el._u = unit;
    el.classList.toggle('low', m === 'cpu' ? val < 1 : m === 'ram' ? false : val < 10);
  }
}
setInterval(() => { if (!document.hidden && !top.hidden) { drift(); paintLive(); } }, 1600);

// ---------------------------------------------------------------- one service
// Going to another tab or service of the open stack keeps the page and changes only what differs
let page = null;
function moveWithin() {
  const [r, a, b, c] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (r !== 's' || page?.name !== a || !page.st.services.some((x) => x.name === b) || findStack(a) !== page.st) return false;
  page.show(b, c);
  return true;
}
function service(name, svcName, tab = 'logs') {
  const st = findStack(name);
  let v = st?.services.find((x) => x.name === svcName);
  if (!v) return go('/');
  document.title = `${st.name} - Docky`;
  if (st.broken) tab = 'files';
  const head = `<div class="shead"><a class="ib" tabindex="0" role="link" data-to="#/" aria-label="Back to all services">${icon('back')}</a><h1>${esc(st.name)}</h1>${st.host.local ? '' : `<span class="onhost">on ${esc(st.host.name)}</span>`}<span class="sstat"></span><code class="simg"></code><button class="link" data-undo hidden>Undo update</button><span class="sacts"></span></div>`;
  const links = () => st.services.map((x) => `<a tabindex="0" role="link" data-to="#/s/${name}/${x.name}/${tab}" class="${isUp(x) || x.busy || x.state === 'error' ? '' : 'off'}" ${x === v ? 'aria-current="page"' : ''}><span>${esc(x.name)}</span>${flag(dotState(x, st))}</a>`).join('');
  const nav = () => `${st.services.length > 1 ? `<div class="seg svcs" role="group" aria-label="Service">${links()}</div>` : ''}
    <div class="stabs"><nav class="tabs" aria-label="Service pages">${[['logs', 'Logs'], ['shell', 'Shell'], ['files', 'Files']].map(([k, t]) => `<a tabindex="0" role="link" data-to="#/s/${name}/${v.name}/${k}" ${k === tab ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav><dl class="mets"></dl></div>`;
  main.innerHTML = `<div class="page full">${head}<div class="snav">${nav()}</div><div class="srun"></div></div>`;
  let pane, was;
  const mount = () => {
    leave?.();
    const el = document.createElement('section');
    el.className = `pane p-${tab}`; el.setAttribute('aria-label', tab);
    pane ? pane.replaceWith(el) : $('.page').append(el);
    pane = el;
    leave = tab === 'logs' ? mountLogs(pane, st, v) : tab === 'shell' ? mountShell(pane, st, v, () => act('start', st, v)) : mountFiles(pane, st);
  };
  was = v.state;
  refresh = () => {
    const f = document.activeElement?.dataset?.act;
    patch($('.sstat'), `${flag(dotState(v, st))}<span class="${v.state === 'error' || st.broken ? 'err' : ''}">${esc(status(v, st))}</span>`);
    $('.simg').textContent = $('.simg').title = v.image;
    $('[data-undo]').hidden = !undoable(st).length || !v.prev || !!v.busy;
    if ($('.svcs')) patch($('.svcs'), links());
    patch($('.srun'), st.run ? runBox(st) : ''); outEnd();
    const b = (verb, ic, t, dis, cls = '') => `<button class="btn sm ${cls}" data-act="${verb}" ${dis || v.busy ? 'disabled' : ''} >${icon(ic)}<span>${t}</span></button>`;
    patch($('.sacts'), st.self ? `<button class="btn sm" data-self aria-expanded="false">Restart or update</button>` : st.broken ? '' : `${canStop(v) ? b('stop', 'stop', 'Stop') : b('start', 'play', 'Start')}${b('restart', 'restart', 'Restart', !canStop(v))}${b('delete', 'trash', 'Delete', v.state === 'none', 'quiet')}`);
    if (f) $(`.sacts [data-act="${f}"]:not([disabled])`)?.focus();
    const key = `${name}/${v.name}`, m = (l, html, attr = '') => `<div><dt>${l}</dt><dd ${attr}>${html}</dd></div>`;
    patch($('.mets'), (isUp(v) ? m('CPU', '', `data-m="cpu" data-id="${key}"`) + m('RAM', '', `data-m="ram" data-id="${key}"`) + (v.net === 'host' ? m('Network', '&ndash;') : m('Down', '', `data-m="down" data-id="${key}"`) + m('Up', '', `data-m="up" data-id="${key}"`)) : '') + (v.size ? m('Image', mb(v.size), `title="${esc(v.image)}"`) : '') + (v.net === 'host' ? m('Ports', 'host', 'data-ports') : v.ports.length ? m('Ports', isUp(v) ? v.ports.map((p) => portBtn(st, p)).join('') : v.ports.map((p) => p.split(':')[0]).join(' '), 'data-ports') : ''));
    paintLive();
    if (was !== v.state && !v.busy) { was = v.state; if (tab !== 'files') mount(); }
  };
  refresh();
  $('[data-undo]').onclick = () => undoUpdate(st);
  $('.sacts').onclick = (e) => { const sb = e.target.closest('[data-self]'); if (sb) return selfMenu(sb, st); const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act, st, v); };
  mount();
  page = { name, st, show(n, t = 'logs') {
    v = st.services.find((x) => x.name === n); tab = st.broken ? 'files' : t; was = v.state;
    const live = $('.mets');
    patch($('.snav'), nav().replace('<dl class="mets"></dl>', live.outerHTML));
    refresh(); mount();
  } };
}

// ---------------------------------------------------------------- files
// Lines that go (-), come (+) or stay, and the same with only 2 lines around each change
function diff(a, b) {
  a = a.replace(/\n$/, '').split('\n'); b = b.replace(/\n$/, '').split('\n');
  const t = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)), out = [];
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  for (let i = 0, j = 0; i < a.length || j < b.length;) out.push(i < a.length && j < b.length && a[i] === b[j] ? [' ', a[i++], j++] : i < a.length && (j === b.length || t[i + 1][j] >= t[i][j + 1]) ? ['-', a[i++]] : ['+', b[j++]]);
  return out;
}
const near = (d) => { const keep = d.map((_, i) => d.slice(Math.max(0, i - 2), i + 3).some((x) => x[0] !== ' ')); return d.flatMap((x, i) => (keep[i] ? [x] : keep[i - 1] && keep.slice(i).includes(true) ? [null] : [])); };
function mountFiles(pane, st) {
  if (!st.host.local) {
    pane.innerHTML = `<p class="empty"><b>Files are on ${esc(st.host.name)}.</b> Docky edits compose files on this machine only. Logs, shell, metrics and images of this container work as usual.</p>`;
    return null;
  }
  const files = filesOf(st);
  const drafts = (st.drafts ??= {});
  // Every save of a compose file keeps the version from before, the last 10
  const hist = (st.hist ??= st.name === 'immich' ? { 'compose.yml': [{ at: '28 Dec, 19:12', text: files['compose.yml'].replace('    shm_size: 128mb\n', '').replace('"2283:2283"', '"2284:2283"') }] } : {});
  const keepVersion = (p) => { if (kindOf(p) !== 'compose') return; const t = new Date(); hist[p] = [{ at: `Today, ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`, text: files[p] }, ...(hist[p] ?? [])].slice(0, 10); };
  const saved = (p) => toast(`saved ${DIR}/${st.name}/${p}`, st.self || !st.services.some(canStop) ? {} : kindOf(p) === 'compose' ? { action: ['Start to apply', () => startHere(st)] } : { action: ['Restart to apply', () => act('restart', st)] });
  let cur = 'compose.yml', ed = null;
  pane.innerHTML = `<div class="tree"><div class="treehead"><code>${DIR}/${esc(st.name)}</code><button class="ib" data-new aria-label="New file" title="New file">${icon('plus')}</button></div><ul></ul></div>
    <div class="edit"><div class="edhead"><code data-path></code><button class="link" data-hist aria-haspopup="menu" aria-expanded="false">History</button><button class="link" data-ren>Rename</button><button class="link" data-del>Delete</button></div><div class="edhost"></div><div class="edfoot"><button class="problem" data-prob></button><button class="btn sm" data-dep>Start</button><button class="btn primary sm" data-save>Save</button></div></div>`;
  const tree = $('.tree ul', pane), save = $('[data-save]', pane), prob = $('[data-prob]', pane), dep = $('[data-dep]', pane);
  const drawTree = () => {
    const dirs = new Map(); const root = [];
    for (const p of Object.keys(files).sort()) { const i = p.lastIndexOf('/'); if (i < 0) root.push(p); else (dirs.get(p.slice(0, i)) ?? dirs.set(p.slice(0, i), []).get(p.slice(0, i))).push(p); }
    root.sort((a, b) => (b === 'compose.yml') - (a === 'compose.yml') || a.localeCompare(b));
    const f = (p) => `<li><button data-f="${esc(p)}" ${p === cur ? 'aria-current="true"' : ''}>${icon('file')}<span>${esc(p.split('/').pop())}</span>${p in drafts ? '<i class="dirty" title="Not saved"></i>' : ''}</button></li>`;
    tree.innerHTML = root.map(f).join('') + [...dirs].map(([d, ps]) => `<li class="dir"><span>${icon('folder')}${esc(d)}</span><ul>${ps.map(f).join('')}</ul></li>`).join('') + (st.name === 'immich' ? `<li class="dir"><span title="Database files, not text">${icon('folder')}postgres<em>data</em></span></li>` : '');
  };
  const state = () => {
    const bad = ed.problems[0], dirty = cur in drafts, isC = kindOf(cur) === 'compose';
    save.disabled = !!bad || !dirty;
    dep.hidden = !isC || st.self; dep.disabled = !!bad || dirty || !!st.broken;
    dep.title = dirty ? 'Save first' : '';
    prob.className = `problem ${bad ? 'bad' : ''}`;
    prob.disabled = !bad;
    prob.innerHTML = bad ? `${icon('warn')}<span>Line ${bad.line + 1}: ${esc(bad.msg)}${ed.problems.length > 1 ? `, and ${ed.problems.length - 1} more` : ''}</span>` : `<span>${dirty ? 'Not saved' : isC ? 'Valid compose file' : ''}</span>`;
  };
  const openFile = (p, focus) => {
    cur = p;
    $('[data-path]', pane).textContent = p;
    const isC = p === 'compose.yml';
    $('[data-hist]', pane).hidden = !hist[p]?.length;
    for (const b of [$('[data-ren]', pane), $('[data-del]', pane)]) { b.hidden = isC; }
    ed = null;
    ed = createEditor($('.edhost', pane), {
      text: drafts[p] ?? files[p], kind: kindOf(p), label: p, onSave: () => save.click(),
      onChange: ({ text }) => { if (!ed) return; const had = p in drafts; if (text === files[p]) delete drafts[p]; else drafts[p] = text; if (had !== p in drafts) drawTree(); state(); },
    });
    drawTree(); state();
    if (focus) ed.focus();
  };
  save.onclick = () => {
    if (save.disabled) return;
    keepVersion(cur);
    files[cur] = drafts[cur]; delete drafts[cur];
    if (kindOf(cur) === 'compose' && st.broken) { delete st.broken; refresh?.(); }
    drawTree(); state();
    $('[data-hist]', pane).hidden = !hist[cur]?.length;
    saved(cur);
  };
  $('[data-hist]', pane).onclick = (e) => {
    const p = cur;
    menu(e.currentTarget, hist[p].map((h) => {
      const d = diff(files[p], h.text), n = (c) => d.filter((x) => x[0] === c).length;
      return { label: h.at, hint: d.some((x) => x[0] !== ' ') ? `+${n('+')} \u2212${n('-')}` : 'same', run: async () => {
        const ok = await ask({ title: 'Put back this version?', wide: true, ok: 'Put back', body: `<p>${esc(p)} as it was before the save of ${esc(h.at)}.${p in drafts ? ' Your changes that are not saved are lost.' : ' The version you have now goes into the history.'}</p><pre class="diff">${near(d).map((x) => (x ? `<span ${x[0] === '+' ? 'class="add"' : x[0] === '-' ? 'class="del"' : ''}>${x[0]} ${esc(x[1])}</span>` : '<span class="dots">\u2026</span>')).join('') || 'No difference'}</pre>` });
        if (!ok) return;
        keepVersion(p); files[p] = h.text; delete drafts[p];
        openFile(p); saved(p);
      } };
    }));
  };
  dep.onclick = () => startHere(st);
  prob.onclick = () => ed.problems[0] && ed.goto(ed.problems[0].line);
  tree.onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) openFile(b.dataset.f, matchMedia('(hover: hover)').matches); };
  const nameOk = (old) => (d) => { const n = d.n.trim(); return !n ? 'Give it a name.' : /(^|\/)\.\.?(\/|$)|^\/|\/$|[^\w./ -]/.test(n) ? 'Use letters, numbers, dots, dashes and / for a folder.' : n !== old && n in files ? 'That file already exists.' : ''; };
  $('[data-new]', pane).onclick = async () => {
    const d = await ask({ title: 'New file', body: `<label class="field"><span>Name</span><input name="n" placeholder="config/app.conf" autocomplete="off"></label><p class="hint">In ${DIR}/${esc(st.name)}/. A / makes a folder.</p>`, ok: 'Create', check: nameOk() });
    if (d) { files[d.n.trim()] = ''; openFile(d.n.trim(), true); }
  };
  $('[data-ren]', pane).onclick = async () => {
    const old = cur;
    const d = await ask({ title: 'Rename file', body: `<label class="field"><span>Name</span><input name="n" value="${esc(old)}" autocomplete="off"></label>`, ok: 'Rename', check: nameOk(old) });
    const n = d?.n.trim();
    if (!n || n === old) return;
    files[n] = files[old]; delete files[old];
    if (old in drafts) { drafts[n] = drafts[old]; delete drafts[old]; }
    openFile(n);
  };
  $('[data-del]', pane).onclick = async () => {
    if (!(await ask({ title: `Delete ${esc(cur)}?`, body: '<p>The file is erased from the folder. It cannot be undone.</p>', cmd: `rm ${DIR}/${st.name}/${cur}`, ok: 'Delete', danger: true }))) return;
    delete files[cur]; delete drafts[cur];
    openFile('compose.yml');
  };
  openFile(cur);
  return null;
}

// ---------------------------------------------------------------- deploy
let job = null;
// kind: 'start' is up -d, 'deploy' pulls and recreates, 'update' pulls and replaces what changed
function deploy(items, kind = 'start', order) {
  job = { items: items.map((it) => ({ ...it, state: 'wait', p: 0, log: [] })), kind, phase: 'order' };
  if (location.hash === '#/deploy') render(); else go('/deploy');
  if (!order) setTimeout(runJob, 60);
}
const target = (it) => (it.svcs ? ` ${it.svcs.join(' ')}` : '');
const cmdsOf = (it, kind = job.kind) => (kind === 'start' ? [`${inDir(it.st)} up -d${target(it)}`]
  // up replaces only what changed; services that are stopped stay stopped
  : kind === 'update' ? [`${inDir(it.st)} pull${target(it)}`, `${inDir(it.st)} up ${!it.st.services.some(isUp) ? '--no-start' : it.st.services.every(isUp) ? '-d' : `-d ${it.st.services.filter(isUp).map((v) => v.name).join(' ')}`}`]
  : [`${inDir(it.st)} pull${target(it)}`, `${inDir(it.st)} up -d --force-recreate${it.svcs ? target(it) : ' --remove-orphans'}`]);
function deployPage() {
  document.title = 'Start - Docky';
  if (!job) { main.innerHTML = '<div class="page"><h1>Start</h1><p class="empty">Nothing is starting. Use Start on a stack or container in the list.</p></div>'; return; }
  main.innerHTML = '<div class="page"><div class="dep"></div></div>';
  drawJob();
}
function drawJob() {
  const box = $('.dep');
  if (!box) return;
  const f = document.activeElement?.dataset, fk = f?.mv ? `[data-mv="${f.mv}"][data-n="${f.n}"]` : null;
  const { items, phase } = job;
  const done = items.filter((i) => i.state === 'done').length, failed = items.filter((i) => i.state === 'failed').length, now = items.findIndex((i) => i.state === 'pull' || i.state === 'up');
  const upd = job.kind === 'update', pull = job.kind === 'deploy', did = upd ? 'updated' : pull ? 'recreated' : 'started', doing = upd ? 'Updating' : pull ? 'Recreating' : 'Starting';
  const title = phase === 'order' ? (pull ? 'Pull and recreate' : 'Start') : phase === 'run' ? `${doing} ${Math.max(1, now + 1)} of ${items.length}` : failed ? (done ? `${done} ${did}, ${failed} failed` : `${failed} failed`) : `${done} ${did}`;
  const sub = phase === 'order' ? 'One after the other, from the top. If one fails, the rest still go on.' : phase === 'run' ? 'You can leave this page. It keeps going.' : failed ? `${failed > 1 ? 'The failed ones were' : 'The failed one was'} skipped, with nothing changed there.` : 'Everything is up.';
  const say = { wait: 'Waiting', pull: 'Pulling images', up: doing, done: 'Done', failed: 'Failed', skip: upd ? 'Not updated' : 'Not started' };
  patch(box, `<div class="dhead"><h1>${title}</h1><p>${sub}</p></div>
    <ol class="dlist">${items.map((it, i) => `<li data-i="${i}" data-s="${it.state}" ${phase === 'order' && items.length > 1 ? 'draggable="true"' : ''}>
      <div class="dline">${phase === 'order' ? (items.length > 1 ? `<span class="grip" aria-hidden="true">${icon('grip')}</span>` : '') : `<span class="dst">${it.state === 'pull' || it.state === 'up' ? spin : it.state === 'done' ? icon('check') : it.state === 'failed' ? icon('x') : '<i class="dot none"></i>'}</span>`}
      <span class="dname">${esc(it.st.name)}</span><span class="dsvc">${it.svcs ? esc(it.svcs.join(', ')) : it.st.services.length > 1 ? `all ${it.st.services.length} services` : ''}</span>
      ${phase === 'order' ? `<span class="dbtn">${items.length > 1 ? `<button class="ib" data-mv="-1" data-n="${it.st.name}" ${i ? '' : 'disabled'} aria-label="Move ${esc(it.st.name)} up">${icon('up')}</button><button class="ib" data-mv="1" data-n="${it.st.name}" ${i < items.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(it.st.name)} down">${icon('down')}</button><button class="ib" data-rm="${i}" aria-label="Leave out ${esc(it.st.name)}">${icon('x')}</button>` : ''}</span>` : `<span class="dsay">${(it.state === 'pull' || it.state === 'up') && it.step ? esc(it.step) : say[it.state]}${it.time ? ` in ${it.time} s` : ''}</span>`}</div>
      ${phase !== 'order' && (it.state === 'pull' || it.state === 'up') ? `<div class="bar2"><i style="transform:scaleX(${it.p})"></i></div>` : ''}
      ${phase === 'order' ? `<pre class="cmd">${esc(cmdsOf(it).join('\n'))}</pre>` : it.state === 'wait' || it.state === 'skip' ? '' : `<details ${it.state === 'failed' || it.state === 'pull' || it.state === 'up' ? 'open' : ''}><summary>${it.state === 'done' ? 'Show output' : 'Output'}</summary><pre class="out">${outHtml(it)}</pre></details>`}
      ${phase === 'end' && it.state === 'failed' ? `<div class="rowbtns"><a class="btn sm" tabindex="0" role="link" data-to="#/s/${it.st.name}/${it.st.services[0].name}/files">Open files</a><button class="btn sm" data-again="${i}">Try again</button></div>` : ''}</li>`).join('')}</ol>
    <div class="dend">${phase === 'order' ? `<a class="btn" tabindex="0" role="link" data-to="#/">Cancel</a><button class="btn primary" data-run>${pull ? 'Pull and recreate' : 'Start'} ${items.length === 1 ? esc(items[0].st.name) : `${items.length} stacks`}</button>` : phase === 'run' ? `<button class="btn" data-halt ${job.halt ? 'disabled' : ''}>${job.halt ? 'Stopping after this one' : 'Stop after this one'}</button>` : '<a class="btn primary" tabindex="0" role="link" data-to="#/">Back to services</a>'}</div>`);
  for (const b of $$('button', box)) b.onclick = null;
  const outs = $$('.out', box); outs.forEach((o) => (o.scrollTop = o.scrollHeight));
  if (fk) ($(`${fk}:not([disabled])`) ?? $(`[data-n="${f.n}"]:not([disabled])`))?.focus();
  if ($('[data-run]')) $('[data-run]').onclick = runJob;
  if ($('[data-halt]')) $('[data-halt]').onclick = () => { job.halt = true; drawJob(); };
  $$('[data-mv]').forEach((b) => (b.onclick = () => { const i = +b.closest('li').dataset.i, [x] = items.splice(i, 1); items.splice(i + +b.dataset.mv, 0, x); drawJob(); }));
  $$('[data-rm]').forEach((b) => (b.onclick = () => { items.splice(+b.dataset.rm, 1); drawJob(); }));
  $$('[data-again]').forEach((b) => (b.onclick = () => deploy([{ st: items[+b.dataset.again].st, svcs: items[+b.dataset.again].svcs }], job.kind)));
  if (phase === 'order') $$('li[draggable]').forEach((li) => {
    li.ondragstart = (e) => { e.dataTransfer.setData('text', li.dataset.i); e.dataTransfer.effectAllowed = 'move'; li.classList.add('drag'); };
    li.ondragend = () => li.classList.remove('drag');
    li.ondragover = (e) => { e.preventDefault(); li.classList.add('over'); };
    li.ondragleave = () => li.classList.remove('over');
    li.ondrop = (e) => { e.preventDefault(); const [x] = items.splice(+e.dataTransfer.getData('text'), 1); items.splice(+li.dataset.i, 0, x); drawJob(); };
  });
}
const outHtml = (it) => it.log.map((l) => (l.startsWith('$') ? `<b>${esc(l)}</b>` : /error|denied|not found/i.test(l) ? `<span class="err">${esc(l)}</span>` : esc(l))).join('\n');
// Does the work for one stack and reports every step: into the output, into it.step and into each row's status
async function work(it, kind, cmds, show) {
  const { st } = it, vs = st.services.filter((v) => !it.svcs || it.svcs.includes(v.name));
  const todo = kind === 'start' ? vs.filter((v) => !isUp(v)) : vs, need = kind === 'start' ? vs.filter((v) => v.state === 'none') : vs;
  const off = kind === 'update' || kind === 'undo' ? vs.filter((v) => !isUp(v)).map((v) => [v, v.state]) : [];
  const fresh = st.services.every((v) => v.state === 'none'), part = need.length && kind !== 'undo' ? 0.75 : 0, keys = {};
  const log = (t, k) => { if (k in keys) it.log[keys[k]] = t; else { if (k) keys[k] = it.log.length; it.log.push(t); } };
  const tick = async (ms) => { show(); await wait(ms); if (it.cancel) throw new Error('canceled'); };
  const say = (step, v, short) => { it.step = step; if (v) v.busy = short; };
  it.log = []; it.p = 0; it.state = part ? 'pull' : 'up';
  todo.forEach((v) => (v.busy = 'Waiting'));
  try {
    log(`$ ${cmds[0]}`);
    if (kind !== 'undo') for (const [k, v] of need.entries()) {
      const size = v.size || 380, key = `pull ${v.name}`;
      say(`Looking for the ${v.name} image`, v, 'Looking up'); log(` ${v.name} Pulling  ${v.image}`, key); await tick(320);
      if (st.failDeploy && !k) {
        log(` ${v.name} Error`, key); log(`Error response from daemon: manifest for ${v.image} not found: manifest unknown`);
        it.step = `The ${v.name} image was not found`; return false;
      }
      for (let n = 1; n <= 10; n++) {
        const got = Math.round((size * n) / 10);
        say(`Fetching ${v.name}, ${got} of ${size} MB`, v, `Fetching ${n * 10} %`); log(` ${v.name} Downloading  ${got} of ${size} MB`, key);
        it.p = ((k + n / 12) / need.length) * part; await tick(70 + Math.random() * 90);
      }
      say(`Unpacking ${v.name}`, v, 'Unpacking'); log(` ${v.name} Extracting`, key); await tick(380);
      log(` ${v.name} Pulled`, key); v.busy = 'Waiting'; it.p = ((k + 1) / need.length) * part;
    }
    it.state = 'up';
    if (cmds[1]) log(`$ ${cmds[1]}`);
    if (fresh) { say('Creating the network'); log(` Network ${st.name}_default  Creating`, 'net'); await tick(200); log(` Network ${st.name}_default  Created`, 'net'); }
    for (const v of vs) if (!todo.includes(v)) log(` Container ${cname(st, v)}  Running`);
    if (need.length) for (const v of need) {
      const n = cname(st, v), again = v.state !== 'none';
      say(`${again ? 'Replacing' : 'Creating'} ${v.name}`, v, again ? 'Replacing' : 'Creating'); log(` Container ${n}  ${again ? 'Recreate' : 'Creating'}`, n); await tick(160);
      log(` Container ${n}  ${again ? 'Recreated' : 'Created'}`, n); v.busy = 'Waiting';
    }
    for (const [k, v] of todo.entries()) {
      const n = cname(st, v);
      if (off.some(([x]) => x === v)) continue;
      say(`Starting ${v.name}`, v, 'Starting'); log(` Container ${n}  Starting`, `up ${n}`); await tick(420);
      log(` Container ${n}  Started`, `up ${n}`);
      delete v.busy; v.size ||= 380; v.ram ??= 90; v.cpu ??= 0.4; v.since = 'now'; v.state = st.name === 'vaultwarden' ? 'error' : 'running';
      it.p = part + ((k + 1) / todo.length) * (1 - part); await tick(120);
      if (v.state === 'error') { log(` Container ${n}  Error: exited (1)`, `up ${n}`); it.step = `${v.name} started and stopped again`; it.crash = v.name; return false; }
    }
    if (kind === 'update') vs.forEach((v) => { if (v.update) keepOld(st, v); });
    if (need.length) vs.forEach((v) => { delete v.update; delete v.undone; });
    if (kind === 'undo') vs.forEach((v) => { imgs = imgs.filter((x) => x !== v.prev.img); delete v.prev; v.update = v.undone = true; });
    for (const [v, was] of off) v.state = was;
    it.p = 1; it.step = kind === 'undo' ? 'Update undone' : 'Started';
    return true;
  } catch (e) {
    if (e.message !== 'canceled') throw e;
    log('Canceled'); it.step = 'Canceled'; return false;
  } finally { vs.forEach((v) => delete v.busy); }
}
// Start from a row or an app's page: you stay there and the output opens under it
// An update leaves the image from before on the disk, without a tag. While it is there, the update can be undone.
const hex = () => Array.from({ length: 12 }, () => '0123456789abcdef'[Math.random() * 16 | 0]).join('');
function keepOld(st, v, when = 'just now') {
  if (v.prev) delete v.prev.img.undo;
  const img = { name: v.image.slice(0, v.image.lastIndexOf(':')), tag: hex(), id: true, size: Math.round((v.size || 380) * 0.98), undo: st.name };
  v.prev = { img, when };
  imgs = [img, ...imgs];
}
const undoable = (st) => { const p = st.services.filter((v) => v.prev); return st.host.local && !st.self && !st.broken && p.length && p.every((v) => imgs.includes(v.prev.img)) ? p : []; };
async function undoUpdate(st) {
  const vs = undoable(st);
  if (!vs.length || st.services.some((v) => v.busy)) return;
  const all = vs.length === st.services.length, cmds = [vs.map((v) => `docker tag ${v.prev.img.tag} ${v.image}`).join('\n'), `${inDir(st)} up -d --pull never${all ? '' : ` ${vs.map((v) => v.name).join(' ')}`}`];
  const ok = await ask({
    title: `Undo the update of ${esc(st.name)}?`, ok: 'Undo update', cmd: cmds.join('\n'),
    body: `<p>${vs.length > 1 ? `${esc(vs.map((v) => v.name).join(' and '))} go` : 'It goes'} back to the image from before the update (${esc(vs[0].prev.when)}).</p><p>Its data stays as it is now. If the new version changed its database, the old one may not start.</p>`,
  });
  if (!ok) return;
  const it = { st, svcs: all ? null : vs.map((v) => v.name), log: [], p: 0 };
  st.run = it;
  const good = await work(it, 'undo', cmds, () => refresh?.());
  it.state = good ? 'done' : 'failed';
  refresh?.();
  if (good) { await wait(2200); if (st.run === it) { delete st.run; refresh?.(); } }
}
async function startHere(st, v) {
  if (st.self || st.run?.state === 'pull' || st.run?.state === 'up') return;
  const it = { st, only: v?.name, svcs: v && st.services.length > 1 ? [v.name] : null, log: [], p: 0 };
  st.run = it;
  const made = (v ? [v] : st.services).every((x) => x.state !== 'none');
  const going = work(it, 'start', [made ? command('start', st, v) : cmdsOf(it, 'start')[0]], () => refresh?.());
  // the row may have moved up out of the Inactive group
  $(`[data-k="run ${CSS.escape(sid(st))}"]`)?.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  const ok = await going;
  it.state = ok ? 'done' : 'failed';
  refresh?.();
  if (ok) { await wait(2200); if (st.run === it) { delete st.run; refresh?.(); } }
}
// The output box under a row
const runBox = (st) => {
  const it = st.run, live = it.state === 'pull' || it.state === 'up', b = (k, t) => `<button class="link" data-rx="${k}" data-id="${esc(sid(st))}">${t}</button>`;
  return `<div class="runbox" data-k="run ${esc(sid(st))}" data-s="${it.state}"><div class="rhead"><span role="status">${esc(it.step ?? '')}</span>${live ? b('cancel', 'Cancel') : it.state === 'failed' ? `${it.crash ? b('logs', 'Open logs') : st.host.local ? b('files', 'Open files') : ''}${b('again', 'Try again')}${b('close', 'Close')}` : ''}</div>
    ${live ? `<div class="bar2"><i style="transform:scaleX(${it.p.toFixed(3)})"></i></div>` : ''}<pre class="out">${outHtml(it)}</pre></div>`;
};
const outEnd = () => $$('.runbox .out').forEach((o) => (o.scrollTop = o.scrollHeight));
// Links without href, so the browser shows no address bar at the bottom while hovering. This gives them back what links do.
const isLink = (e) => e.target.closest?.('a[data-to]');
const openTab = (a) => a.dataset.to && window.open(a.dataset.to, '_blank', 'noopener');
document.addEventListener('click', (e) => {
  const a = isLink(e);
  if (!a?.dataset.to) return;
  e.ctrlKey || e.metaKey || e.shiftKey || a.dataset.to.startsWith('https:') ? openTab(a) : (location.hash = a.dataset.to);
});
document.addEventListener('mousedown', (e) => { if (e.button === 1 && isLink(e)) e.preventDefault(); });
document.addEventListener('auxclick', (e) => { const a = isLink(e); if (a && e.button === 1) openTab(a); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('a[data-to]')) { e.preventDefault(); e.target.click(); } });
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-rx]'), st = b && findStack(b.dataset.id), it = st?.run;
  if (!it) return;
  const k = b.dataset.rx, v = st.services.find((x) => x.name === (it.crash ?? it.only)) ?? st.services[0];
  if (k === 'cancel') { it.cancel = true; return; }
  delete st.run;
  if (k === 'again') return startHere(st, st.services.find((x) => x.name === it.only));
  refresh?.();
  if (k !== 'close') go(`/s/${sid(st)}/${v.name}/${k}`);
});
async function runJob() {
  const j = job;
  if (!j || j.phase !== 'order') return;
  j.phase = 'run';
  const draw = () => { if (job === j) drawJob(); refresh?.(); };
  for (const it of j.items) {
    if (j.halt) { it.state = 'skip'; continue; }
    const t0 = Date.now(), ok = await work(it, j.kind, cmdsOf(it, j.kind), draw);
    it.state = ok ? 'done' : 'failed';
    it.time = ((Date.now() - t0) / 1000).toFixed(1);
    draw();
  }
  j.phase = 'end';
  draw();
  if (location.hash !== '#/deploy') { refresh?.(); toast(`${j.items.filter((i) => i.state === 'done').length} done, ${j.items.filter((i) => i.state === 'failed').length} failed`, { action: ['Open report', () => go('/deploy')] }); }
}

// ---------------------------------------------------------------- new
const BLANK = `services:
  app:
    image: nginx:alpine
    restart: unless-stopped
    ports:
      - "8088:80"
    volumes:
      - ./data:/usr/share/nginx/html
`;
const SAMPLE = `docker run -d --rm \\
  --name=navidrome \\
  --user 1000:1000 \\
  -p 4533:4533 \\
  -e ND_LOGLEVEL=info \\
  -e ND_SCANSCHEDULE="@every 1h" \\
  -v ./data:/data \\
  -v /mnt/music:/music:ro \\
  --memory 512m \\
  deluan/navidrome:latest`;
const N = { mode: 'blank', run: SAMPLE, blank: BLANK, name: '', typed: false };
function newPage() {
  document.title = 'New - Docky';
  main.innerHTML = `<div class="page full newp"><div class="nhead"><h1>New</h1><div class="seg" role="group" aria-label="Start from"><button data-mode="blank">Blank compose</button><button data-mode="run">From docker run</button></div></div>
    <div class="ncols"><div class="nleft"><label class="cap" for="run">docker run command</label><textarea id="run" class="paste" spellcheck="false" autocapitalize="off" placeholder="Paste a docker run command"></textarea></div>
    <div class="nright"><span class="cap">compose.yml</span><div class="edhost"></div></div></div><div class="warns" role="status"></div>
    <div class="edfoot"><label class="folder"><span>${DIR}/</span><input aria-label="Folder name" data-name placeholder="name" autocomplete="off" spellcheck="false"><span>/compose.yml</span></label><button class="problem" data-prob></button><button class="btn sm" data-mk>Create</button><button class="btn primary sm" data-mkgo>Create and start</button></div></div>`;
  const nameIn = $('[data-name]'), prob = $('[data-prob]'), run = $('#run');
  let ed;
  const err = () => {
    const n = nameIn.value.trim();
    if (ed.problems[0]) return `Line ${ed.problems[0].line + 1}: ${ed.problems[0].msg}`;
    if (!n) return 'Give the folder a name';
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(n)) return 'Lower case letters, numbers and dashes only';
    if (findStack(n)) return `${n} already exists`;
    return '';
  };
  const state = () => {
    if (!ed) return;
    const e = N.mode === 'run' && !run.value.trim() ? ' ' : err();
    prob.className = `problem ${e.trim() ? 'bad' : ''}`; prob.disabled = !ed.problems[0];
    prob.innerHTML = e.trim() ? `${icon('warn')}<span>${esc(e)}</span>` : e ? '' : '<span>Valid compose file</span>';
    $('[data-mk]').disabled = $('[data-mkgo]').disabled = !!e;
  };
  const conv = () => {
    const r = convert(run.value);
    ed.text = r.yaml || '\n';
    if (!N.typed) nameIn.value = r.name;
    $('.warns').innerHTML = r.error ? `<p class="bad">${icon('warn')}<span>${esc(r.error)}</span></p>` : r.warn.map((w) => `<p>${icon('warn')}<span><code>${esc(w.flag)}</code> was left out. ${esc(w.why)}</span></p>`).join('');
    state();
  };
  const setMode = (m) => {
    N.mode = m; N.typed = false;
    $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === m));
    $('.newp').dataset.mode = m;
    $('.warns').innerHTML = '';
    ed = null;
    ed = createEditor($('.edhost'), { text: m === 'blank' ? N.blank : '', onChange: ({ text }) => { if (N.mode === 'blank') N.blank = text; state(); } });
    if (m === 'run') { run.value = N.run; conv(); } else { nameIn.value = ''; state(); }
  };
  run.oninput = () => { N.run = run.value; conv(); };
  nameIn.oninput = () => { N.typed = !!nameIn.value; state(); };
  prob.onclick = () => ed.problems[0] && ed.goto(ed.problems[0].line);
  $$('[data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  const create = (start) => {
    const n = nameIn.value.trim(), text = ed.text;
    const names = [...(text.split(/^services:\s*$/m)[1] ?? '').split(/^\S/m)[0].matchAll(/^ {2}([\w-]+):\s*$/gm)].map((m) => m[1]);
    const st = { name: n, files: { 'compose.yml': text }, services: (names.length ? names : [n]).map((x) => { const part = text.split(new RegExp(`^  ${x}:\\s*$`, 'm'))[1]?.split(/^ {0,2}\S/m)[0] ?? ''; return { name: x, image: part.match(/image:\s*(\S+)/)?.[1] ?? '', size: 142, state: 'none', since: '', cpu: 0.6, ram: 71, down: 3, up: 2, ports: [...part.matchAll(/"(\d+:\d+)"/g)].map((m) => m[1]) }; }) };
    homeHost().stacks.push(st); st.host = homeHost(); homeHost().stacks.sort((a, b) => a.name.localeCompare(b.name));
    toast(`saved ${composePath(st)}`);
    N.run = ''; N.blank = BLANK;
    go(`/s/${n}/${st.services[0].name}/${start ? 'logs' : 'files'}`);
    if (start) startHere(st);
  };
  $('[data-mk]').onclick = () => create(false);
  $('[data-mkgo]').onclick = () => create(true);
  setMode(N.mode);
}

// ---------------------------------------------------------------- disk
let imgs = unusedImages.slice();
let diskOn = null;
const asked = new Set(); // machines whose disk use is known; the real app asks again behind the scenes
async function diskPage() {
  document.title = 'Disk - Docky';
  const here = location.hash, h = hosts.find((x) => x.id === (diskOn ?? S.show)) ?? homeHost();
  const sw = () => { const b = $('.hostbtn', main); if (b) b.onclick = () => hostMenu(b, h.id, false, (id) => { diskOn = id; diskPage(); }); };
  if (!asked.has(h.id)) {
  main.innerHTML = `<div class="page mid"><div class="dtitle"><h1>Disk</h1>${hostBtn(h.id)}</div><p class="empty">${spin} Asking Docker, this takes a moment</p></div>`;
  await wait(550);
  if (location.hash !== here || top.hidden) return;
  asked.add(h.id);
  return swap(() => location.hash === here && diskPage());
  }
  if (!h.online) { main.innerHTML = `<div class="page mid"><div class="dtitle"><h1>Disk</h1>${hostBtn(h.id)}</div><p class="empty">${esc(h.name)} is not answering.</p></div>`; return sw(); }
  const used = new Map();
  for (const st of h.stacks) for (const v of st.services) if (v.state !== 'none' && v.size) (used.get(v.image) ?? used.set(v.image, { size: v.size, by: [] }).get(v.image)).by.push(st.services.length > 1 ? `${st.name} / ${v.name}` : st.name);
  const local = h.local, un = local ? imgs : [], cache = local ? disk.cache.size : 0;
  const sum = (a) => a.reduce((x, y) => x + y.size, 0);
  const usedSize = sum([...used.values()]), unSize = sum(un), free = unSize + cache;
  const ref = (i) => (i.id ? i.tag : `${i.name}:${i.tag}`);
  const imageRow = (name, tag, size, by, undo) => `<div class="irow ${by ? '' : 'un'}" role="row"><span role="cell"><b>${esc(name)}</b><em>${esc(tag)}</em></span><span role="cell">${by ? esc(by) : undo ? `Undo for ${esc(undo)}` : 'Not used'}</span><span class="n" role="cell">${mb(size)}</span>${by ? '<span></span>' : `<button class="ib" data-rmi="${esc(name)}:${esc(tag)}" aria-label="Delete ${esc(name)} ${esc(tag)}" title="Delete image">${icon('trash')}</button>`}</div>`;
  const usedGb = disk.total - disk.free;
  main.innerHTML = `<div class="page mid"><div class="dkhead"><div><div class="dtitle"><h1>Disk</h1>${hostBtn(h.id)}</div><p>${local ? `${usedGb} GB used of ${disk.total} GB, ${disk.free} GB free. ${plain(mb(free))} can be reclaimed.` : `Docker on ${esc(h.name)}. Free disk space shows for this machine only.`}</p></div>
    <button class="btn primary" data-clean ${free ? '' : 'disabled'}>${free ? 'Clean up' : 'Nothing to clean up'}</button></div>
    ${local ? `<div class="meter" role="img" aria-label="${Math.round((usedGb / disk.total) * 100)} percent used"><i style="transform:scaleX(${usedGb / disk.total})"></i></div>` : ''}
    <div class="sum" role="table" aria-label="Docker storage"><div class="srow th" role="row"><span role="columnheader">Docker uses</span><span class="n" role="columnheader">Count</span><span class="n" role="columnheader">Size</span><span class="n" role="columnheader">Reclaimable</span></div>
    ${[['Images', used.size + un.length, usedSize + unSize, unSize], ['Build cache', local && cache ? disk.cache.n : 0, cache, cache], ['Volumes', local ? disk.volumes.n : 3, (local ? disk.volumes.size : 4.6) * 1000, 0], ['Containers', local ? disk.containers.n : 6, local ? disk.containers.size * 1000 : 210, 0]].map(([a, b, c, d]) => `<div class="srow" role="row"><span role="cell">${a}</span><span class="n" role="cell">${b}</span><span class="n" role="cell">${c ? mb(c) : '0'}</span><span class="n ${d ? '' : 'dim'}" role="cell">${d ? mb(d) : '0'}</span></div>`).join('')}</div>
    <div class="ihead"><h2>Images</h2><div class="seg" role="group" aria-label="Show">${[['', `All <small>${used.size + un.length}</small>`], ['un', `Unused <small>${un.length}</small>`]].map(([k, t]) => `<button data-if="${k}" aria-pressed="${(diskPage.f ?? '') === k}">${t}</button>`).join('')}</div></div>
    <div class="images" role="table" aria-label="Images"></div></div>`;
  sw();
  const list = () => {
    const split = (i) => { const k = i.lastIndexOf(':'); return [i.slice(0, k), i.slice(k + 1)]; };
    const rows = un.map((i) => imageRow(i.name, i.tag, i.size, '', i.undo)).join('') + (diskPage.f ? '' : [...used].sort((a, b) => b[1].size - a[1].size).map(([n, u]) => imageRow(...split(n), u.size, u.by.join(', '))).join(''));
    $('.images').innerHTML = rows || '<p class="empty">No unused images.</p>';
  };
  list();
  $$('[data-if]').forEach((b) => (b.onclick = () => { diskPage.f = b.dataset.if; $$('[data-if]').forEach((x) => x.setAttribute('aria-pressed', x === b)); list(); }));
  $('.images').onclick = async (e) => {
    const b = e.target.closest('[data-rmi]'); if (!b) return;
    const i = imgs.find((x) => `${x.name}:${x.tag}` === b.dataset.rmi);
    if (await ask({ title: 'Delete this image?', body: `<p>${esc(i.name)} ${esc(i.tag)}, ${plain(mb(i.size))}. ${i.undo ? `It is the version from before the last update of ${esc(i.undo)}. Without it you cannot undo that update.` : 'Nothing uses it. Docker can pull it again later.'}</p>`, cmd: `docker image rm ${ref(i)}`, ok: 'Delete', danger: true })) { imgs = imgs.filter((x) => x !== i); toast(`docker image rm ${ref(i)}`); diskPage(); }
  };
  $('[data-clean]').onclick = async () => {
    const off = local ? h.stacks.flatMap((st) => st.services.filter((v) => v.state === 'stopped').map((v) => cname(st, v))) : [];
    const loose = (i) => i.name === '<none>' || (i.id && !i.undo), none = (i) => i.name === '<none>'; // images kept for an undo are not ticked
    const items = [
      ...(cache ? [['cache', 'Build cache', `${disk.cache.n} layers`, cache, true]] : []),
      ...un.map((i, k) => [`i${k}`, none(i) ? 'Untagged image' : i.name, none(i) ? '4f1c9a07be21' : i.undo ? `undo for ${i.undo}` : i.tag, i.size, loose(i)]).sort((a, b) => b[4] - a[4]),
      ...off.map((n) => [`c:${n}`, n, 'stopped container', 2, false])];
    const cmdFor = (names) => {
      const im = names.filter((n) => /^i\d/.test(n)).map((n) => un[+n.slice(1)]).map((i) => (none(i) ? '4f1c9a07be21' : ref(i))), co = names.filter((n) => n.startsWith('c:')).map((n) => n.slice(2));
      return [names.includes('cache') && 'docker builder prune -af', im.length && `docker image rm ${im.join(' ')}`, co.length && `docker rm ${co.join(' ')}`].filter(Boolean).join('\n');
    };
    const d = await ask({
      title: 'Clean up', wide: true, danger: true, ok: 'Delete', cmd: ' ',
      body: `<p>Only what is ticked goes. Volumes are never deleted.</p><div class="ctop"><label class="tick"><input type="checkbox" data-every><span>Everything</span></label></div><div class="clist">${items.map(([k, a, b, s, on]) => `<label class="tick"><input type="checkbox" name="${esc(k)}" ${on ? 'checked' : ''} data-size="${s}"><span><b>${esc(a)}</b> <em>${esc(b)}</em></span><span class="n">${mb(s)}</span></label>`).join('')}</div>`,
      onOpen: (el) => {
        const every = $('[data-every]', el), boxes = $$('.clist input', el);
        const upd = () => {
          const on = boxes.filter((x) => x.checked), yes = $('[data-yes]', el);
          every.checked = on.length === boxes.length; every.indeterminate = on.length > 0 && !every.checked;
          yes.textContent = on.length ? `Delete ${plain(mb(on.reduce((a, x) => a + +x.dataset.size, 0)))}` : 'Nothing ticked'; yes.disabled = !on.length;
          $('.cmd', el).textContent = cmdFor(on.map((x) => x.name)) || ' ';
        };
        el.addEventListener('change', (e) => { if (e.target === every) boxes.forEach((x) => (x.checked = every.checked)); upd(); });
        upd();
      },
    });
    if (!d) return;
    const names = Object.keys(d), shown = cmdFor(names).split('\n');
    imgs = imgs.filter((_, k) => !names.includes(`i${k}`));
    if (d.cache) disk.cache.size = 0;
    for (const st of stacks()) for (const v of st.services) if (names.includes(`c:${cname(st, v)}`)) v.state = 'none';
    await toast(shown[0] + (shown.length > 1 ? `  and ${shown.length - 1} more` : ''), { busy: 1100 });
    if (location.hash === '#/disk') diskPage();
  };
}

// ---------------------------------------------------------------- hosts
function hostsPage() {
  document.title = 'Hosts - Docky';
  main.innerHTML = `<div class="page mid"><div class="dkhead"><div><h1>Hosts</h1><p>Remote hosts get containers, logs, shell, metrics and images. Compose files are edited on this machine only.</p></div><button class="btn primary" data-add>Add host</button></div><ul class="hlist"></ul><div class="soon"><b>Agents</b><span>Coming soon</span><p>A small helper you run on another host, so its compose files and inactive apps show up here too.</p></div></div>`;
  const list = () => {
    $('.hlist').innerHTML = hosts.map((h) => `<li><i class="dot ${h.online ? 'running' : 'error'}"></i><div><b>${esc(h.name)}</b><code>${h.kind === 'tcp' ? 'tcp://' : ''}${esc(h.addr)}</code></div><span class="hinfo">${h.online ? `Docker ${h.version}, ${h.stacks.reduce((a, s) => a + s.services.filter((v) => v.state !== 'none').length, 0)} containers` : `<span class="err">${esc(h.error)}</span>`}${h.kind === 'tcp' ? (h.tls ? ', TLS' : ', no TLS') : ''}${h.online ? `<span class="hres">${h.cpus} cores, ${h.ram} GB RAM${h.local ? `, ${disk.total} GB disk` : ''}</span>` : ''}</span><span class="hbtn">${h.local ? '' : `<button class="ib" data-ed="${h.id}" aria-label="Edit ${esc(h.name)}" title="Edit">${icon('pen')}</button><button class="ib" data-rm="${h.id}" aria-label="Remove ${esc(h.name)}" title="Remove">${icon('trash')}</button>`}</span></li>`).join('');
  };
  list();
  const form = async (h) => {
    const d = await ask({
      title: h ? `Edit ${esc(h.name)}` : 'Add host', wide: true, ok: h ? 'Save' : 'Add host',
      body: `<label class="field"><span>Name</span><input name="name" value="${esc(h?.name ?? '')}" placeholder="nas" autocomplete="off"></label>
        <div class="seg" role="radiogroup" aria-label="Connect by"><label><input type="radio" name="kind" value="tcp" ${h?.kind === 'socket' ? '' : 'checked'}>TCP</label><label><input type="radio" name="kind" value="socket" ${h?.kind === 'socket' ? 'checked' : ''}>Socket</label></div>
        <label class="field"><span data-al>Address</span><input name="addr" value="${esc(h?.addr ?? '')}" autocomplete="off" spellcheck="false"></label>
        <div data-tcp><label class="tick"><input type="checkbox" name="tls" ${h?.tls ? 'checked' : ''}><span>Use TLS</span></label><p class="hint warn" data-plain>${icon('warn')}<span>Without TLS anyone who can reach this port controls Docker. Use it on a private network only.</span></p>
        <div data-tls class="tls">${[['ca', 'CA certificate'], ['cert', 'Client certificate'], ['key', 'Client key']].map(([k, t]) => `<label class="field"><span>${t}</span><textarea name="${k}" rows="2" spellcheck="false" placeholder="-----BEGIN"></textarea></label>`).join('')}</div></div>
        <p class="hint" data-sock>The socket has to be mounted into the Docky container.</p>
        <div class="testline"><button type="button" class="btn sm" data-test>Test connection</button><span data-res role="status"></span></div>`,
      check: (x) => (!x.name.trim() ? 'Give it a name.' : !x.addr.trim() ? 'Where is it?' : x.kind === 'tcp' && !/^[\w.\-[\]:]+:\d+$/.test(x.addr.trim()) ? 'Write the address as host:port, such as 10.0.0.20:2376.' : x.kind === 'socket' && !x.addr.startsWith('/') ? 'The socket path starts with /.' : hosts.some((o) => o !== h && o.name === x.name.trim()) ? 'That name is taken.' : ''),
      onOpen: (el) => {
        const upd = () => {
          const f = new FormData($('form', el)), tcp = f.get('kind') === 'tcp', tls = f.has('tls');
          $('[data-tcp]', el).hidden = !tcp; $('[data-sock]', el).hidden = tcp; $('[data-tls]', el).hidden = !tls; $('[data-plain]', el).hidden = tls;
          $('[data-al]', el).textContent = tcp ? 'Address' : 'Socket path';
          $('[name=addr]', el).placeholder = tcp ? (tls ? '10.0.0.20:2376' : '10.0.0.20:2375') : '/var/run/other-docker.sock';
        };
        el.addEventListener('change', upd); upd();
        $('[data-test]', el).onclick = async () => { const r = $('[data-res]', el); if (!$('[name=addr]', el).value.trim()) { r.className = 'err'; r.textContent = 'Fill in the address first'; return; } r.className = ''; r.innerHTML = `${spin} Connecting`; await wait(900); r.innerHTML = `${icon('check')} Docker 29.10.2 answered in 4 ms`; };
      },
    });
    if (!d) return;
    const v = { name: d.name.trim(), addr: d.addr.trim(), kind: d.kind, tls: d.kind === 'tcp' && !!d.tls };
    if (h) Object.assign(h, v); else hosts.push({ id: v.name, ...v, version: '29.10.2', online: true, stacks: [{ name: 'portal', services: [{ name: 'portal', image: 'nginx:alpine', size: 52, state: 'running', since: '3 d', cpu: 0.2, ram: 11, down: 2, up: 8, ports: ['80:80'] }] }] });
    header('hosts'); list();
  };
  $('[data-add]').onclick = () => form();
  $('.hlist').onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const h = hosts.find((x) => x.id === (b.dataset.ed ?? b.dataset.rm));
    if (b.dataset.ed) return form(h);
    if (await ask({ title: `Remove ${esc(h.name)}?`, body: '<p>Docky forgets this host. Nothing on it changes.</p>', ok: 'Remove', danger: true })) { hosts.splice(hosts.indexOf(h), 1); if (S.show === h.id) { S.show = 'all'; keep(); } if (diskOn === h.id) diskOn = null; list(); }
  };
}

// ---------------------------------------------------------------- settings
function settings() {
  document.title = 'Settings - Docky';
  main.innerHTML = `<div class="page mid"><h1>Settings</h1>
    <div class="set"><div><h2 id="lv">Home list</h2><p data-vt></p></div><div class="seg" role="group" aria-labelledby="lv"><button data-view="stacks">Stacks</button><button data-view="containers">Containers</button></div></div>
    <div class="set"><div><h2 id="ll">Login</h2><p data-lt></p></div><button class="switch" role="switch" aria-labelledby="ll" data-login><i></i></button></div>
    <div class="set" data-pw><div><h2>Password</h2><p>One password for everyone who uses Docky.</p></div><span class="rowbtns"><button class="btn sm" data-chg>Change password</button><button class="btn sm" data-out>Log out</button></span></div>
    <div class="set"><div><h2>Docker folder</h2><p>Set with <code>DOCKY_DIR</code> in Docky's own compose file, so it cannot be changed here.</p></div><code class="ro">${DIR}</code></div>
    <div class="set"><div><h2>Version</h2><p>Docky 0.1.0, Docker 29.10.2, Compose 5.8.1</p></div></div>
    <p class="by">Made by <a tabindex="0" role="link" data-to="https://bunnxr.com">@bunnxr</a></p></div>`;
  const view = () => {
    $$('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === S.view));
    $('[data-vt]').textContent = S.view === 'stacks' ? 'Containers are grouped under their stack.' : 'Every container has its own row, without stacks.';
  };
  $$('[data-view]').forEach((b) => (b.onclick = () => { S.view = b.dataset.view; keep(); view(); }));
  view();
  const sw = $('[data-login]');
  const draw = () => { sw.setAttribute('aria-checked', S.login); $('[data-lt]').textContent = S.login ? 'Docky asks for the password.' : 'Off. Anyone who can open this page controls Docker.'; $('[data-lt]').className = S.login ? '' : 'warn'; $('[data-pw]').hidden = !S.login; };
  draw();
  sw.onclick = async () => {
    if (S.login) {
      const ok = await ask({ title: 'Turn login off?', danger: true, ok: 'Turn off', body: '<p>Anyone who can open this page will be able to control Docker on every host.</p><label class="field"><span>Password</span><input type="password" name="p" autocomplete="current-password"></label>', check: (d) => (d.p ? '' : 'Enter your password.') });
      if (!ok) return;
    }
    S.login = !S.login; keep(); draw(); sw.focus();
  };
  $('[data-chg]').onclick = async () => {
    const ok = await ask({ title: 'Change password', ok: 'Change', body: `<label class="field"><span>Current password</span><input type="password" name="o" autocomplete="current-password"></label><label class="field"><span>New password</span><input type="password" name="a" autocomplete="new-password"></label>`, check: (d) => (!d.o ? 'Enter your current password.' : d.a.length < 4 ? 'Use at least 4 characters.' : '') });
    if (ok) toast('password changed');
  };
  $('[data-out]').onclick = () => { S.authed = false; keep(); go('/login'); };
}

// ---------------------------------------------------------------- login and first visit
function auth(first) {
  top.hidden = true;
  document.title = first ? 'Welcome - Docky' : 'Log in - Docky';
  main.innerHTML = `<div class="auth"><form novalidate><h1>Docky</h1>
    <label class="field"><span>${first ? 'Choose a password' : 'Password'}</span><input name="p" type="password" autocomplete="${first ? 'new-password' : 'current-password'}" autofocus></label>
    <p class="err" role="alert" hidden></p><button class="btn primary">${first ? 'Start' : 'Log in'}</button></form>
    <p class="mock">Mock-up: ${first ? 'any 4 characters will do. <a tabindex="0" role="link" data-to="#/login">See the normal login</a>' : 'any password works. <a tabindex="0" role="link" data-to="#/setup">See the first visit</a>'}</p>
    <canvas class="peak" aria-hidden="true" hidden></canvas></div>`;
  const form = $('form', main);
  $('[name=p]', form).focus({ preventScroll: true });
  // The mountain: only on wide screens, after the form is there, drawn once for this window size
  const peak = $('.peak', main); let had = 0;
  const paint = async () => {
    if (innerWidth < 1000) { peak.hidden = true; return; }
    const { W, H, draw } = await import('./peak.js'), dpr = devicePixelRatio || 1;
    const n = Math.max(2, Math.floor(Math.min((innerWidth - 400) * dpr / W, innerHeight * dpr * 1.12 / H)));
    if (!peak.isConnected) return;
    if (n !== had) { draw(peak, had = n); peak.style.width = `${W * n / dpr}px`; }
    peak.hidden = false;
  };
  requestAnimationFrame(() => setTimeout(paint));
  addEventListener('resize', paint); leave = () => removeEventListener('resize', paint);
  form.onsubmit = (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const bad = !d.p ? 'Enter the password.' : first && d.p.length < 4 ? 'Use at least 4 characters.' : '';
    const p = $('.err', form); p.textContent = bad; p.hidden = !bad;
    if (bad) return;
    S.setup = S.authed = true; S.login = first ? true : S.login; keep();
    go('/');
  };
}

// ---------------------------------------------------------------- router
const scrolls = {}; // the list comes back where you left it
history.scrollRestoration = 'manual';
let at = location.hash;
function render() {
  closePop();
  $$('dialog').forEach((d) => d.remove());
  if (!moveWithin()) { leave?.(); leave = null; refresh = null; page = null; } else return scrollTo(0, 0);
  const [r = '', a, b, c] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (r === 'setup' || r === 'login') return auth(r === 'setup');
  if (!S.setup) return location.replace('#/setup');
  if (S.login && !S.authed) return location.replace('#/login');
  header(r);
  ({ '': home, s: () => service(a, b, c), new: newPage, disk: diskPage, hosts: hostsPage, settings, deploy: deployPage }[r] ?? home)();
  scrollTo(0, location.hash === '#/' || !location.hash ? scrolls['#/'] ?? 0 : 0);
}
addEventListener('hashchange', () => { scrolls[at || '#/'] = scrollY; at = location.hash; swap(render); });
addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest?.('input,textarea') && !$('dialog')) { const s = $('.page input[type=search]'); if (s) { e.preventDefault(); s.focus(); s.select(); } }
  if (e.key === 'Escape' && e.target.matches?.('.tools input[type=search]') && !e.target.value) e.target.blur();
});
$('[data-skip]').onclick = (e) => { e.preventDefault(); main.focus(); };
for (const st of homeHost().stacks) if (st.name === 'homeassistant') keepOld(st, st.services[0], '6 days ago'); // sample of an earlier update
drift();
render();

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
    const t = $('.term'); if (t) t.scrollTop = t.scrollHeight;
    const ed = $('.ed'), on = $('.ln.on'); // up and down only
    if (ed && on) { const x = ed.scrollLeft; on.scrollIntoView({ block: 'nearest' }); ed.scrollLeft = x; }
  };
  vv.addEventListener('resize', fit);
  fit();
}
