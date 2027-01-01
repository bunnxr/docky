// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The list of files: paste, drop, drag, rename, delete, and undo for all of it
import { $, $$, esc, icon, spin, patch, toast, ask, bubble, holdMenu } from './ui.js';
import { api, q, upload } from './store.js';
import { dir } from './stack.js';
import { up, base, join, split, size, nameOk, freeName, tops } from './paths.js';

// e is the page of the open file: { main, cur(), drafts, open(path, focus), recheck() }
export function mountTree(pane, st, e) {
  const at = `stacks/${q(st.id)}`, main = e.main, tree = $('.tree ul', pane), prog = $('.upl', pane), end = new AbortController(), on = { signal: end.signal, capture: true };
  const open = (st.open ??= new Set()), lists = new Map();
  const marks = (st.marks ??= new Map()), undos = (st.undos ??= []), redos = (st.redos ??= []); // as long as the tab lives
  let sel = new Set(), from = null, clip = st.clip ?? null, naming = null, off = false, drag = null, over = null, timer = 0, queue = Promise.resolve();
  const bad = (x) => toast(x.message, { bad: true }), hover = matchMedia('(hover: hover)').matches;
  const inside = (p, d) => p === d || p.startsWith(`${d}/`);

  // ---- drawing ----
  const draw = () => {
    if (off || (naming && $('.rn', tree))) return;
    const rows = (p) => {
      const l = lists.get(p);
      if (!l) return `<li class="dir" data-k="~"><span>${spin}</span></li>`;
      const es = [...l.entries].sort((a, b) => (a.type === 'dir') - (b.type === 'dir') || (b.name === main && !p) - (a.name === main && !p) || a.name.localeCompare(b.name));
      return es.map((x) => {
        const full = join(p, x.name), n = esc(full), d = x.type === 'dir', m = marks.get(full), shut = d && !open.has(full), hides = shut && !m && [...marks.keys()].some((k) => k.startsWith(`${full}/`));
        const cls = [sel.has(full) && 'sel', clip?.cut && clip.paths.includes(full) && 'cut', m && `m-${m}`].filter(Boolean).join(' ');
        const label = naming === full ? `<input class="rn" value="${esc(x.name)}" aria-label="New name" autocomplete="off" autocapitalize="off" spellcheck="false">` : `<span>${esc(x.name)}</span>`;
        return `<li data-k="${n}" class="${d ? 'dir' : ''}"><div role="button" tabindex="0" class="tr ${cls}" data-${d ? 'd' : 'f'}="${n}" ${d ? `aria-expanded="${!shut}"` : full === e.cur() ? 'aria-current="true"' : ''} ${d || x.type === 'file' ? '' : 'aria-disabled="true" title="A link or a special file"'} ${hover && full !== main && naming !== full ? 'draggable="true"' : ''}>${icon(d ? 'folder' : 'file')}${label}${m ? `<em class="mk">${m}</em>` : hides ? '<i class="mkd" title="Something in here was changed"></i>' : ''}${e.drafts.has(full) ? '<i class="dirty" title="Not saved"></i>' : ''}</div>${d && !shut ? `<ul>${rows(full)}</ul>` : ''}</li>`;
      }).join('') + (l.truncated ? '<li class="dir" data-k="~more"><span>Only the first 2000 are shown</span></li>' : '') + (!es.length && p ? '<li class="dir" data-k="~none"><span>Empty</span></li>' : '');
    };
    patch(tree, rows(''));
    if (over) rowOf(over)?.closest('li').classList.add('over');
  };
  const rowOf = (p) => $(`.tr:is([data-f="${CSS.escape(p)}"], [data-d="${CSS.escape(p)}"])`, tree);
  const pathOf = (r) => r.dataset.f ?? r.dataset.d;
  const list = async (p = '') => { try { lists.set(p, await api('GET', `${at}/files?path=${q(p)}`)); } catch (x) { lists.set(p, { entries: [] }); if (p) { open.delete(p); if (x.status !== 404) bad(x); } } draw(); };
  const relist = () => Promise.all(['', ...open].map(list));
  const openDirs = (p) => { for (let d = up(p); d; d = up(d)) open.add(d); };
  const pick = (l) => { sel = new Set(l); from = l[0] ?? null; draw(); if (from !== null && !pane.querySelector('.edit')?.contains(document.activeElement)) rowOf(from)?.focus({ preventScroll: false }); };
  // where something goes: the chosen folder, or the folder of the chosen file
  const target = () => { const p = [...sel].at(-1); return p === undefined ? '' : rowOf(p)?.dataset.d !== undefined ? p : up(p); };
  const names = async (d) => new Map(await api('GET', `${at}/files?path=${q(d)}`).then((r) => r.entries.map((x) => [x.name, x.type]), () => []));

  // ---- changes. Each gives back the steps that undo it, and undoing those is how redo works ----
  const mark = (p, m) => { if (m) marks.set(p, m); else marks.delete(p); };
  const forget = (p) => { for (const m of [marks, e.drafts]) for (const k of [...m.keys()]) if (inside(k, p)) m.delete(k); for (const d of [...open]) if (inside(d, p)) open.delete(d); };
  const moved = (a, b) => {
    const to = (k) => b + k.slice(a.length);
    for (const m of [marks, e.drafts]) for (const [k, v] of [...m]) if (inside(k, a)) { m.delete(k); m.set(to(k), v); }
    for (const d of [...open]) if (inside(d, a)) { open.delete(d); open.add(to(d)); }
    return inside(e.cur() ?? '', a) ? to(e.cur()) : null;
  };
  let goTo = null; // the file to show after the changes
  const does = {
    async move(s) {
      const was = marks.get(s.from), old = marks.get(s.to), d = await api('POST', `${at}/files/rename`, { from: s.from, to: s.to, replace: !!s.replace, prune: s.prune ?? '' });
      if (d.trash) forget(s.to);
      goTo = moved(s.from, s.to) ?? goTo;
      mark(s.to, 'mark' in s ? s.mark : was === 'new' ? was : up(s.from) === up(s.to) ? 'renamed' : 'moved');
      return [{ do: 'move', from: s.to, to: s.from, prune: d.made, mark: was }, ...(d.trash ? [{ do: 'restore', trash: d.trash, path: s.to, mark: old }] : [])];
    },
    async remove(s) {
      const was = marks.get(s.path), d = await api('DELETE', `${at}/files`, { path: s.path, prune: s.prune ?? '' });
      forget(s.path);
      if (inside(e.cur() ?? '', s.path)) goTo = main;
      return [{ do: 'restore', trash: d.trash, path: s.path, mark: was }];
    },
    async restore(s) {
      const was = marks.get(s.path), d = await api('POST', `${at}/files/restore`, { trash: s.trash, path: s.path, replace: !!s.replace });
      mark(s.path, s.mark);
      return [d.trash ? { do: 'restore', trash: d.trash, path: s.path, replace: true, mark: was } : { do: 'remove', path: s.path, prune: d.made }];
    },
    async copy(s) { const d = await api('POST', `${at}/files/copy`, { from: s.from, to: s.to }); mark(s.to, 'new'); return [{ do: 'remove', path: s.to, prune: d.made }]; },
    async folder(s) { const d = await api('POST', `${at}/files`, { path: s.path }); mark(s.path, 'new'); return [{ do: 'remove', path: s.path, prune: d.made }]; },
    async upload(s) {
      const was = marks.get(s.path), d = await s.send(s);
      mark(s.path, d.trash && was !== 'new' ? 'changed' : 'new');
      return [d.trash ? { do: 'restore', trash: d.trash, path: s.path, replace: true, mark: was } : { do: 'remove', path: s.path, prune: d.made }];
    },
  };
  // Does the steps one after another and keeps what undoes those that worked
  const run = (steps, say, kind = 'do') => (queue = queue.then(async () => {
    if (kind !== 'do') { const u = (kind === 'undo' ? undos : redos).pop(); if (!u) return; ({ steps, say } = u); } // only now, what runs before it may still add one
    const back = []; let fault = null;
    goTo = null;
    for (const s of steps) { try { back.unshift(...await does[s.do](s)); } catch (x) { fault = x; break; } }
    const last = { steps: back, say };
    if (back.length) { if (kind === 'undo') redos.push(last); else { undos.push(last); if (kind === 'do') redos.length = 0; } if (undos.length > 50) undos.shift(); }
    const there = steps.slice(0, fault ? 0 : undefined).map((s) => s.to ?? s.path).filter((p) => steps.length && p);
    for (const p of there) openDirs(p);
    if (!off) { await relist(); pick(there.filter((p) => rowOf(p))); if (goTo !== null) e.open(goTo); else e.recheck(); }
    $('#toasts').textContent = ''; // only the last one counts
    if (fault && !fault.quiet) bad(fault);
    else if (back.length) toast(kind === 'do' ? say : `${kind === 'undo' ? 'Undone' : 'Done again'}: ${say}`, kind === 'do' ? { action: ['Undo', () => { if (undos.at(-1) === last) undo(); }] } : {});
    return !fault;
  }).catch(bad));
  const undo = () => run(null, '', 'undo');
  const redo = () => run(null, '', 'redo');
  const some = (l) => (l.length === 1 ? base(l[0]) : `${l.length} items`);

  // What to do with names that are taken: 'replace', 'both', or null to leave it
  const clash = async (taken, folder) => {
    let both = false;
    const ok = await ask({ title: taken.length === 1 ? `${esc(taken[0])} is already there` : `${taken.length} files are already there`, body: `<p>${taken.length > 1 ? `${esc(taken.slice(0, 6).join(', '))}${taken.length > 6 ? ' and more' : ''}. ` : ''}In ${esc(folder ? base(folder) : st.name)}. Undo brings the old one back.</p><p><button type="button" class="link" data-both>Keep both</button></p>`, ok: 'Replace', onOpen: (d) => { $('[data-both]', d).onclick = () => { both = true; $('[data-no]', d).click(); }; } });
    return ok ? 'replace' : both ? 'both' : null;
  };
  const put = async (paths, folder, copy) => {
    const l = tops(paths).filter((p) => copy || (p !== main && up(p) !== folder));
    if (!l.length) return;
    if (l.some((p) => inside(folder, p))) return toast('A folder cannot go into itself', { bad: true });
    const here = await names(folder), steps = [], hit = l.filter((p) => here.has(base(p)) && !(copy && up(p) === folder));
    const block = hit.find((p) => here.get(base(p)) !== 'file' || rowOf(p)?.dataset.d !== undefined || join(folder, base(p)) === main);
    if (block) return toast(`${base(block)} is already there`, { bad: true });
    const how = hit.length ? await clash(hit.map(base), folder) : 'both';
    if (!how) return;
    for (const p of l) {
      const replace = how === 'replace' && hit.includes(p), n = replace ? base(p) : freeName(base(p), here), to = join(folder, n);
      here.set(n, 'file');
      if (copy && replace) steps.push({ do: 'remove', path: to });
      steps.push({ do: copy ? 'copy' : 'move', from: p, to, replace });
    }
    return run(steps, `${copy ? 'copied' : 'moved'} ${some(l)} to ${folder || st.name}`);
  };

  // ---- files from the computer ----
  // The browser empties the list when the event is over, so it is read at once
  const collect = (dt) => {
    const l = [...dt.items ?? []].filter((i) => i.kind === 'file').map((i) => [i.webkitGetAsEntry?.(), i.getAsFile()]);
    if (!l.length) return Promise.resolve([...dt.files].map((file) => ({ path: file.name, file })));
    const walk = async (x, file, p) => {
      if (!x?.isDirectory) return [{ path: p, file: file ?? await new Promise((ok, no) => x.file(ok, no)) }];
      const r = x.createReader(), all = [];
      for (;;) { const part = await new Promise((ok, no) => r.readEntries(ok, no)); if (!part.length) break; all.push(...part); }
      return all.length ? (await Promise.all(all.map((y) => walk(y, null, `${p}/${y.name}`)))).flat() : [{ path: p }];
    };
    return Promise.all(l.map(([x, file]) => walk(x, file, x?.name ?? file.name))).then((a) => a.flat());
  };
  const add = async (found, folder) => {
    const l = await Promise.resolve(found).catch(() => null);
    if (!l) return toast('These files could not be read', { bad: true });
    if (!l.length || off) return;
    const dirs = new Map(), hit = [];
    for (const x of l) { const d = up(join(folder, x.path)); if (!dirs.has(d)) dirs.set(d, await names(d)); if (x.file && dirs.get(d).has(base(x.path))) hit.push(x); }
    const how = hit.length ? await clash(hit.map((x) => x.path), folder) : 'both';
    if (!how) return;
    const total = l.reduce((n, x) => n + (x.file?.size ?? 0), 0) || 1;
    let done = 0, stop = null, halted = false;
    const show = (n, x) => { prog.hidden = false; $('span', prog).textContent = `Adding ${base(x)}${total > 2e6 ? `, ${Math.floor(Math.min(1, n / total) * 100)} % of ${size(total)}` : ''}`; };
    $('button', prog).onclick = () => { halted = true; stop?.(); };
    const send = async (s) => {
      if (halted) throw Object.assign(new Error('Canceled'), { quiet: true });
      show(done, s.path);
      const [w, abort] = upload(`${at}/upload?path=${q(s.path)}${s.replace ? '&replace=1' : ''}`, s.file, (n) => show(done + n, s.path));
      stop = abort;
      const d = await w;
      done += s.file.size;
      return d;
    };
    const steps = l.map((x) => {
      const here = join(folder, x.path), d = up(here), replace = how === 'replace' && hit.includes(x), n = hit.includes(x) && !replace ? freeName(base(here), dirs.get(d)) : base(here);
      if (!x.file) return { do: 'folder', path: here };
      dirs.get(d).set(n, 'file');
      return { do: 'upload', path: join(d, n), file: x.file, replace, send };
    });
    const seen = new Set(l.map((x) => x.path.split('/')[0]));
    await run(steps, `added ${some([...seen])} to ${folder || st.name}`);
    prog.hidden = true;
  };
  const choose = (folder) => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.onchange = () => add([...i.files].map((file) => ({ path: file.name, file })), folder); i.click(); };

  // ---- rename, new, delete ----
  const rename = (p) => {
    if (!p || p === main || naming) return;
    openDirs(p); naming = p; draw();
    const i = $('.rn', tree), was = base(p);
    if (!i) { naming = null; return; }
    let over = false;
    const close = (ok) => {
      if (over) return;
      over = true;
      const n = i.value.trim(), no = nameOk(n);
      naming = null; i.remove(); draw(); rowOf(p)?.focus();
      if (!ok || n === was) return;
      if (no) return toast(no, { bad: true });
      run([{ do: 'move', from: p, to: join(up(p), n) }], `renamed ${was} to ${n}`);
    };
    i.focus(); i.setSelectionRange(0, split(was)[0].length);
    i.onkeydown = (k) => { k.stopPropagation(); if (k.key === 'Enter') close(true); if (k.key === 'Escape') close(false); };
    i.onblur = () => close(true);
  };
  const field = (v, hint) => `<label class="field"><span>Name</span><input name="n" value="${esc(v)}" placeholder="config/app.conf" autocomplete="off" autocapitalize="off" spellcheck="false"></label><p class="hint">${hint}</p>`;
  const make = async (folder = target()) => {
    const d = await ask({ title: 'New file', body: field(folder && `${folder}/`, `In ${esc(dir(st))}/. With a / at the end it is a folder.`), ok: 'Create', onOpen: (x) => { const i = $('input', x); i.setSelectionRange(i.value.length, i.value.length); }, check: (x) => nameOk(x.n.trim().replace(/\/$/, '')) });
    if (!d) return;
    const n = d.n.trim(), isDir = n.endsWith('/'), p = n.replace(/\/$/, '');
    const ok = await run([isDir ? { do: 'folder', path: p } : { do: 'upload', path: p, file: new Blob([]), send: (s) => upload(`${at}/upload?path=${q(s.path)}`, s.file)[0] }], `created ${p}`);
    if (ok && !isDir) e.open(p, true);
  };
  const relocate = async (p) => {
    const d = await ask({ title: `Move ${esc(base(p))}`, body: field(p, 'Write the folder in front of the name.'), ok: 'Move', check: (x) => nameOk(x.n.trim()) }), n = d?.n.trim();
    if (n && n !== p) run([{ do: 'move', from: p, to: n }], `moved ${base(p)} to ${up(n) || st.name}`);
  };
  const remove = async (paths) => {
    const l = tops(paths).filter((p) => p !== main);
    if (!l.length) return;
    if (await ask({ title: `Delete ${esc(l.length === 1 ? l[0] : some(l))}?`, body: '<p>Undo brings it back for an hour, as long as you do not reload Docky.</p>', ok: 'Delete', danger: true })) run(l.map((path) => ({ do: 'remove', path })), `deleted ${some(l)}`);
  };

  // ---- mouse and keys ----
  const choosing = (p, k) => {
    if (k.ctrlKey || k.metaKey) { if (!sel.delete(p)) sel.add(p); from = p; draw(); return true; }
    if (k.shiftKey && from) { const all = $$('.tr', tree).map(pathOf), a = all.indexOf(from), b = all.indexOf(p); if (a >= 0) { sel = new Set(all.slice(Math.min(a, b), Math.max(a, b) + 1)); draw(); return true; } }
    sel = new Set([p]); from = p; draw();
    return false;
  };
  const press = (r, k) => {
    const p = pathOf(r), d = r.dataset.d !== undefined;
    if (choosing(p, k)) return;
    if (d) { if (open.delete(p)) return draw(); open.add(p); draw(); return list(p); }
    if (r.ariaDisabled !== 'true' && p !== e.cur()) e.open(p, false);
  };
  tree.onclick = (k) => { const r = k.target.closest('.tr'); if (r && !k.target.closest('.rn')) press(r, k); else if (!r) pick([]); };
  holdMenu(tree, (k) => (k.target.closest('.rn') ? null : k.target.closest('.tr')), (r, x, y, touch, key) => {
    const p = pathOf(r), d = r.dataset.d !== undefined, items = [];
    if (d) items.push({ icon: 'plus', label: 'New file here', short: 'New', run: () => make(p) }, { icon: 'arru', label: 'Upload here', short: 'Upload', run: () => choose(p) });
    if (p !== main) items.push({ icon: 'pen', label: 'Rename', run: () => rename(p) }, { icon: 'folder', label: 'Move', run: () => relocate(p) }, { icon: 'trash', label: 'Delete', danger: true, run: () => remove(sel.has(p) ? [...sel] : [p]) });
    if (!items.length) return null;
    if (key) { const b = r.getBoundingClientRect(); x = b.left + 40; y = b.top; }
    return bubble(r, items, { x, y, touch, key });
  });
  const free = (x) => !x?.closest?.('.edit, input, textarea, dialog, .cm-editor, .pop');
  document.addEventListener('keydown', (k) => {
    if (!free(k.target) || $('dialog:not(.out)')) return;
    const mod = k.ctrlKey || k.metaKey, c = k.key.toLowerCase(), r = k.target.closest?.('.tr');
    if (mod && !k.altKey && (c === 'z' || c === 'y')) { k.preventDefault(); return c === 'y' || k.shiftKey ? redo() : undo(); }
    if (k.key === 'Escape' && clip) { clip = st.clip = null; return draw(); }
    if (!r || mod) return;
    const p = pathOf(r), all = $$('.tr', tree), i = all.indexOf(r), step = (n) => { const t = all[i + n]; if (t) { choosing(pathOf(t), {}); t.focus(); } };
    const go = { ArrowDown: () => step(1), ArrowUp: () => step(-1), Enter: () => press(r, {}), ' ': () => press(r, {}), F2: () => rename(p), Delete: () => remove(sel.has(p) ? [...sel] : [p]), ArrowRight: () => r.ariaExpanded === 'false' && press(r, {}), ArrowLeft: () => { if (r.ariaExpanded === 'true') press(r, {}); else if (up(p)) { choosing(up(p), {}); rowOf(up(p))?.focus(); } } }[k.key];
    if (go) { k.preventDefault(); go(); }
  }, on);
  const take = (cut) => (k) => {
    if (!free(k.target) || !sel.size || !getSelection().isCollapsed) return;
    const paths = [...sel].filter((p) => !cut || p !== main);
    if (!paths.length) return;
    clip = st.clip = { paths, cut };
    k.clipboardData.setData('text/plain', paths.map((p) => `${dir(st)}/${p}`).join('\n'));
    k.preventDefault(); draw();
  };
  document.addEventListener('copy', take(false), on);
  document.addEventListener('cut', take(true), on);
  document.addEventListener('paste', (k) => {
    const dt = k.clipboardData, files = dt.types.includes('Files'), text = dt.types.includes('text/plain');
    if ($('dialog') || !(free(k.target) || (k.target.closest?.('.cm-editor') && files && !text))) return;
    if (files) { k.preventDefault(); k.stopPropagation(); return add(collect(dt), target()); }
    if (!clip || dt.getData('text/plain').replace(/\r/g, '') !== clip.paths.map((p) => `${dir(st)}/${p}`).join('\n')) return;
    k.preventDefault();
    const c = clip;
    if (c.cut) { clip = st.clip = null; draw(); }
    put(c.paths, target(), !c.cut);
  }, on);

  // ---- dragging: files of this list, or from the computer ----
  const light = (d) => {
    if (d === over) return;
    clearTimeout(timer);
    $('.over', pane)?.classList.remove('over');
    over = d;
    if (d === null) return;
    (d ? rowOf(d)?.closest('li') : tree)?.classList.add('over');
    if (d && !open.has(d)) timer = setTimeout(() => { if (over === d) { open.add(d); list(d); } }, 650);
  };
  const where = (k) => { const r = k.target.closest?.('.tree .tr'); return r ? (r.dataset.d ?? up(r.dataset.f)) : k.target.closest?.('.tree') ? '' : drag ? null : target(); };
  tree.addEventListener('dragstart', (k) => {
    const r = k.target.closest?.('.tr');
    if (!r) return;
    const p = pathOf(r);
    if (!sel.has(p)) { sel = new Set([p]); from = p; }
    drag = tops([...sel]).filter((x) => x !== main);
    k.dataTransfer.effectAllowed = 'copyMove';
    k.dataTransfer.setData('application/x-docky', p);
    if (drag.length > 1) { const g = document.createElement('div'); g.className = 'ghost'; g.textContent = `${drag.length} items`; document.body.append(g); k.dataTransfer.setDragImage(g, -12, -4); setTimeout(() => g.remove()); }
    setTimeout(draw);
  }, on);
  const ours = (k) => drag || k.dataTransfer?.types.includes('Files');
  document.addEventListener('dragover', (k) => {
    if (!ours(k)) return;
    k.preventDefault(); k.stopPropagation();
    const d = $('dialog') ? null : where(k), copy = !drag || k.ctrlKey || k.altKey, ok = d !== null && (!drag || !drag.some((p) => inside(d, p))) && (copy || drag.some((p) => up(p) !== d));
    k.dataTransfer.dropEffect = ok ? (copy ? 'copy' : 'move') : 'none';
    light(ok ? d : null);
  }, on);
  document.addEventListener('dragleave', (k) => { if (!k.relatedTarget) light(null); }, on);
  document.addEventListener('drop', (k) => {
    if (!ours(k)) return;
    k.preventDefault(); k.stopPropagation();
    const d = over, l = drag;
    light(null); drag = null;
    if (d === null) return;
    document.activeElement?.blur(); // so that Ctrl+Z means this and not the text
    if (l) put(l, d, k.ctrlKey || k.altKey); else add(collect(k.dataTransfer), d);
  }, on);
  document.addEventListener('dragend', () => { light(null); drag = null; }, on);

  $('[data-new]', pane).onclick = () => make();
  $('[data-up]', pane).onclick = () => choose(target());
  return { draw, relist, rename, remove, changed: (p) => { if (marks.get(p) !== 'new') marks.set(p, 'changed'); }, close() { off = true; end.abort(); clearTimeout(timer); } };
}
