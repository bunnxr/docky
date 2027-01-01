// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The list of everything
import { $, $$, esc, icon, spin, pop, closePop, mb, patch, patchList, toast } from './ui.js';
import { api, app, hosts, allStacks, findStack, connected } from './store.js';
import { act, armed, deleteFolder, dir, rowMenu, runBox, outEnd, paintLive, portsHtml, status, dotState, flag, warning, isUp, canStop, cname, link, hostBtn, hostMenu, job } from './stack.js';
import { when } from './format.js';
import { S, keep, go, main, page, redraw } from './app.js';

// A folded stack is remembered by this browser
const fold = (id, to = !S.shut.includes(id)) => { S.shut = S.shut.filter((x) => x !== id); if (to) S.shut.push(id); keep(); };
const shown = () => hosts.filter((h) => S.show === 'all' || h.id === S.show);
const stacks = () => shown().flatMap((h) => h.stacks);

// ---- newer images ----
const updatesOf = (st) => st.services.filter((v) => v.update && v.cid);
const withUpdates = () => stacks().filter((st) => st.host.online && updatesOf(st).length).sort((a, b) => a.name.localeCompare(b.name));
const updBtn = () => { const n = withUpdates().length; return `<button class="upd" data-upd aria-haspopup="menu" aria-expanded="false" ${n ? '' : 'data-none'}>${n ? `${n} update${n > 1 ? 's' : ''}` : app().checkedAt ? 'Up to date' : 'Not checked yet'}</button>`; };
// Everything is ticked, so one click updates all of it. Other machines have no compose file here, and Docky cannot replace itself.
function updMenu(btn) {
  const apps = withUpdates(), can = (st) => st.managed && !st.self && !st.broken, undone = (st) => updatesOf(st).every((v) => v.undone), failed = app().checkFailed;
  pop(btn, (el) => {
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Updates');
    el.innerHTML = apps.map((st, i) => {
      const note = st.self ? 'update it on the server' : st.broken ? 'compose file invalid' : !st.host.local ? `update it on ${st.host.name}` : !can(st) ? 'no compose file here' : undone(st) ? 'undone' : st.services.length > 1 ? updatesOf(st).map((v) => v.name).join(', ') : '';
      return `<label class="uprow"><input type="checkbox" value="${i}" ${!can(st) ? 'disabled' : undone(st) ? '' : 'checked'}><span>${esc(st.name)}</span><em>${esc(note)}</em></label>`;
    }).join('') + `<div class="upfoot"><span class="when">${app().checkedAt ? `Checked ${when(app().checkedAt).replace(/^[TY]/, (c) => c.toLowerCase())}` : 'Docky checks once a day, at night.'}${failed ? `<br>${failed} could not be checked` : ''}<button class="link now" data-now>Check now</button></span>${apps.some(can) ? '<button class="btn primary sm" data-go></button>' : ''}</div>`;
    const now = $('[data-now]', el);
    now.onclick = async () => {
      now.disabled = true; now.innerHTML = `${spin} Checking`;
      try { await api('POST', 'updates/check'); } catch (e) { toast(e.message, { bad: true }); }
      if (!el.isConnected) return;
      closePop(); // open it again with what was found
      setTimeout(() => { const b = $('[data-upd]'); if (b) updMenu(b); }, 200);
    };
    const go1 = $('[data-go]', el), boxes = $$('input', el).filter((x) => !x.disabled);
    if (!go1) return;
    const label = () => { const n = boxes.filter((x) => x.checked).length; go1.disabled = !n; go1.textContent = n === boxes.length && n > 1 ? `Update all ${n}` : n ? `Update ${n}` : 'Update'; };
    el.onchange = label;
    go1.dataset.first = '';
    go1.onclick = () => {
      const items = boxes.filter((x) => x.checked).map((x) => { const st = apps[x.value], vs = updatesOf(st); return { stack: st.id, services: vs.length === st.services.length ? [] : vs.map((v) => v.name) }; });
      closePop();
      job('update', items).then(() => go('/deploy'), (e) => toast(e.message, { bad: true }));
    };
    label();
  }, { cls: 'upd-menu' });
}

// ---- the list ----
// Only a folder with a compose file: nothing created yet, nothing being started, nothing wrong with it
const inactive = (st) => !st.broken && !st.run && st.services.every((v) => !v.cid && !v.busy);
export function home() {
  let open = false; // the Inactive group; always closed when you come back
  const bar = () => `${hostBtn(S.show)}${updBtn()}${connected ? '' : '<span class="lost err" role="status">Not connected, trying again</span>'}<button class="link" data-all></button>`;
  document.title = 'Docky';
  main.innerHTML = `<div class="page"><h1 class="sr">Containers</h1>
    <div class="notices"></div><div class="tools home">${bar()}</div>
    <div class="table" role="table" aria-label="Containers"></div></div>`;
  $('.tools.home').addEventListener('click', (e) => {
    const u = e.target.closest('[data-upd]'), h = e.target.closest('.hostbtn');
    if (u) updMenu(u);
    if (h) hostMenu(h, S.show, true, (id) => { S.show = id; keep(); redraw(); });
  });
  const table = $('.table');

  const ports = (v, st) => (v.net === 'host' ? '<span class="dim" title="Uses the host network">host</span>' : !v.ports.length ? '' : v.up ? portsHtml(st, v, 2) : `<span class="dim">${esc(portsHtml(st, v, 2))}</span>`);
  const metrics = (v, key) => {
    if (!v.up) return `<span class="c n"></span><span class="c n"></span><span class="c n img">${v.size ? mb(v.size) : ''}</span><span class="c n"></span><span class="c n"></span>`;
    const net = v.net === 'host' || v.net === 'none' ? `<span class="dim" title="${v.net === 'host' ? 'Uses the host network, so Docker cannot count its traffic' : 'Has no network'}">&ndash;</span>` : null;
    return `<span class="c n" role="cell" data-m="cpu" data-id="${key}"></span><span class="c n" role="cell" data-m="ram" data-id="${key}"></span><span class="c n img" role="cell">${v.size ? mb(v.size) : ''}</span>
      <span class="c n dn" role="cell" ${net ? '' : `data-m="down" data-id="${key}"`}>${net ?? ''}</span><span class="c n upn" role="cell" ${net ? '' : `data-m="up" data-id="${key}"`}>${net ?? ''}</span>`;
  };
  // An inactive one has no container to delete, so its bin deletes the folder
  const erasable = (st, v) => st.managed && inactive(st) && (!v || st.services.length === 1);
  const sure = (st, key) => `<button class="c st err sure" role="cell" data-act="delete" data-row="${key}">Click again to delete</button><span class="why" role="cell">Erases ${esc(dir(st))} and all data in it</span>`;
  const buttons = (st, v, key) => {
    const some = (f) => (v ? f(v) : st.services.some(f)), busy = some((x) => x.busy);
    const b = (verb, ic, label, dis) => `<button class="ib" data-act="${verb}" data-row="${key}" aria-label="${label} ${key}" title="${label}" ${dis || busy ? 'disabled' : ''}>${icon(ic)}</button>`;
    return `<span class="acts" role="cell">${(st.broken && !some((x) => x.cid)) || st.self ? '' : `<span class="quick">${some(canStop) ? b('stop', 'stop', 'Stop') : b('start', 'play', 'Start', st.broken)}${b('restart', 'restart', 'Restart', !some(canStop))}${erasable(st, v) ? b('delete', 'trash', 'Delete folder') : b('delete', 'trash', 'Delete', !some((x) => x.cid))}</span>`}</span>`;
  };
  // a warning is about the whole stack, so it shows once, and not on stacks nobody uses
  const mark = (st, s, sub) => { const w = sub || inactive(st) || s === 'busy' || s === 'error' ? '' : warning(st); return w ? flag('warn', w) : flag(s); };
  const line = (st, v, sub, name = sub ? v.name : st.name) => {
    const key = esc(`${st.id}/${v.name}`), s = dotState(v, st);
    if (st.broken && !v.cid) return `<div class="row" role="row" data-k="${key}" data-s="error"><a class="name" role="cell" tabindex="0" role="link" data-to="${esc(link(st, v, 'files'))}"><span>${esc(name)}</span>${flag('error')}</a>${armed === st.id && !sub ? sure(st, key) : `<span class="c st err" role="cell">Compose file invalid</span><span class="why" role="cell">${st.broken.line ? `Line ${st.broken.line}: ` : ''}${esc(st.broken.msg)} <a tabindex="0" role="link" data-to="${esc(link(st, v, 'files'))}">Fix it</a></span>`}${buttons(st, v, key)}</div>`;
    return `<div class="row ${sub ? 'sub' : ''} ${inactive(st) ? 'idle' : ''}" role="row" data-k="${key}" data-s="${s}"><a class="name" role="cell" tabindex="0" role="link" data-to="${esc(link(st, v, v.cid || !st.managed ? 'logs' : 'files'))}"><span>${esc(name)}</span>${mark(st, s, sub)}${st.self ? '<em>this app</em>' : ''}</a>${armed === st.id && !sub ? sure(st, key) : `<span class="c st ${v.bad && !v.busy ? 'err' : ''}" role="cell">${inactive(st) ? (sub ? '' : esc(st.host.name)) : esc(status(v, st))}</span>${metrics(v, key)}<span class="c ports" role="cell">${ports(v, st)}</span>`}${buttons(st, v, key)}</div>`;
  };
  const group = (st) => {
    const vs = st.services, box = st.run ? runBox(st) : '', id = esc(st.id);
    if (vs.length === 1) return line(st, vs[0]) + box;
    // services with a profile are extras: they do not count as missing
    const need = vs.filter((v) => !v.optional || v.cid), shut = S.shut.includes(st.id), up = vs.filter(isUp).length, busy = vs.some((v) => v.busy);
    const s = busy ? 'busy' : st.broken || vs.some((v) => v.bad) ? 'error' : up ? 'running' : vs.every((v) => !v.cid) ? 'none' : 'stopped';
    const agg = shut && up ? ['cpu', 'ram', 'img', 'down', 'up'].map((m) => (m === 'img' ? `<span class="c n img">${mb(vs.reduce((a, v) => a + v.size, 0))}</span>` : `<span class="c n" data-m="${m}" data-sum="${id}"></span>`)).join('') : '<span class="gap"></span>';
    const word = busy ? esc(vs.find((v) => v.busy && v.busy !== 'Waiting')?.busy ?? 'Waiting') : st.broken && !up ? 'Compose file invalid' : up >= need.length && up ? `${up} running` : up ? `${up} of ${need.length} running` : inactive(st) ? esc(st.host.name) : vs.every((v) => !v.cid) ? 'Not created' : 'Stopped';
    return `<div class="row head ${inactive(st) ? 'idle' : ''}" role="row" data-k="${id}" data-s="${s}"><button class="name" role="cell" data-fold="${id}" aria-expanded="${!shut}"><span>${esc(st.name)}</span>${mark(st, s)}${st.self ? '<em>this app</em>' : ''}${icon('chev')}</button>${armed === st.id ? sure(st, id) : `<span class="c st ${st.broken && !busy ? 'err' : ''}" role="cell">${word}</span>${agg}${shut && up ? '<span></span>' : ''}`}${buttons(st, null, id)}</div>${shut ? '' : vs.map((v) => line(st, v, true) + (st.run?.only === v.name ? box : '')).join('')}${shut || !st.run?.only ? box : ''}`;
  };
  // Every container on its own row, by container name. The output box goes under the row it belongs to.
  const flat = (sts) => sts.flatMap((st) => {
    const vs = st.services.filter((v) => st.broken || v.busy || v.cid || st.run?.only === v.name || (st.run && st.services.every((x) => !x.cid)));
    const at = st.run?.only ?? vs[0]?.name;
    return vs.map((v) => [cname(st, v), line(st, v, false, cname(st, v)) + (st.run && v.name === at ? runBox(st) : '')]);
  }).sort((a, b) => a[0].localeCompare(b[0])).map((x) => x[1]).join('');
  page.refresh = () => {
    const f = document.activeElement?.dataset, fk = f?.row ? [f.act, f.row] : f?.fold ? ['fold', f.fold] : null, view = app().homeView;
    const multi = stacks().filter((x) => view === 'stacks' && x.services.length > 1 && !inactive(x)), allShut = multi.every((x) => S.shut.includes(x.id));
    if (S.show !== 'all' && !hosts.some((h) => h.id === S.show)) S.show = 'all';
    patch($('.notices'), app().notices.filter((n) => n.severity === 'error').map((n) => `<p class="notice">${icon('warn')}<span>${esc(n.message)}</span></p>`).join(''));
    patch($('.tools.home'), bar());
    const all = $('[data-all]');
    all.textContent = allShut ? 'Expand all' : 'Collapse all'; all.hidden = !multi.length;
    all.onclick = () => { multi.forEach((x) => fold(x.id, !allShut)); redraw(); };
    const hs = shown();
    // One list, whatever machine a container is on. Machines that do not answer are named at the end.
    const mine = stacks().filter((st) => st.host.online || st.managed).sort((a, b) => a.name.localeCompare(b.name));
    const idle = mine.filter(inactive), on = mine.filter((st) => !inactive(st)), off = hs.filter((h) => !h.online);
    const more = idle.length ? `<div class="row inact" role="row" data-k="inactive" data-s="none"><button class="name" role="cell" data-idle aria-expanded="${open}"><span>Inactive</span><em>${idle.length}</em>${icon('chev')}</button></div>${open ? idle.map(group).join('') : ''}` : '';
    const down = off.map((h) => (hs.length > 1 || h.waiting ? `<div class="mach" role="row" data-k="m ${esc(h.id)}"><b role="cell">${esc(h.name)}</b><span class="${h.waiting ? '' : 'err'}" role="cell">${h.waiting ? 'Connecting' : esc(h.error)}</span></div>` : `<p class="empty" data-k="e ${esc(h.id)}"><b>${esc(h.name)} is not answering.</b> ${esc(h.error)}. <a tabindex="0" role="link" data-to="#/hosts">Open Hosts</a></p>`)).join('');
    const rows = ((view === 'stacks' ? on.map(group).join('') : flat(on)) + more || (off.length < hs.length ? '<p class="empty" data-k="e">No containers here yet. Make one with New.</p>' : '')) + down;
    patchList(table, `${mine.length ? '<div class="row th" role="row" data-k="th"><span role="columnheader">Name</span><span role="columnheader">Status</span><span class="n" role="columnheader">CPU</span><span class="n" role="columnheader">RAM</span><span class="n" role="columnheader">Image</span><span class="n" role="columnheader">Down</span><span class="n" role="columnheader">Up</span><span class="ports" role="columnheader">Ports</span><span></span></div>' : ''}${rows}`);
    outEnd();
    paintLive();
    if (fk) { const k = CSS.escape(fk[1]); (fk[0] === 'fold' ? $(`[data-fold="${k}"]`) : $(`[data-act="${fk[0]}"][data-row="${k}"]:not([disabled])`) ?? $(`.row[data-k="${k}"] .name`))?.focus({ preventScroll: true }); }
  };
  redraw();
  const of = (key) => { const i = key.indexOf('/'), st = findStack(i < 0 ? key : key.slice(0, i)); return [st, i < 0 ? null : st.services.find((v) => v.name === key.slice(i + 1))]; };
  table.onclick = (e) => {
    const f = e.target.closest('[data-fold]');
    if (f) { fold(f.dataset.fold); return redraw(); }
    const i = e.target.closest('[data-idle]');
    if (i) { open = !open; return redraw(); }
    const a = e.target.closest('[data-act]');
    if (a && a.dataset.act === 'delete' && erasable(...of(a.dataset.row))) return deleteFolder(of(a.dataset.row)[0]);
    if (a) return act(a.dataset.act, ...of(a.dataset.row));
    if (e.target.closest('.runbox')) return;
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
