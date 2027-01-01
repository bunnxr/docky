// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The files of a stack
import { $, $$, esc, icon, spin, toast, ask, menu } from './ui.js';
import { api, q, findStack } from './store.js';
import { act, job, startHere, dir, canStop } from './stack.js';
import { createEditor, kindOf } from './editor.js';
import { diff, diffHtml, when } from './format.js';

export function mountFiles(pane, st) {
  if (!st.managed) {
    pane.innerHTML = `<p class="empty">${st.host.local ? '<b>No compose file here.</b> This container was not made from a folder that Docky looks after.' : `<b>Files are on ${esc(st.host.name)}.</b> Docky edits compose files on this machine only.`} Logs, shell, metrics and images of this container work as usual.</p>`;
    return null;
  }
  const at = `stacks/${q(st.id)}`, drafts = (st.drafts ??= new Map()), main = st.file; // path -> { text, hash, eol }
  const open = (st.open ??= new Set()), lists = new Map(), isC = (p) => p === main;
  let cur = null, file = null, ed = null, off = false, turn = 0, seen = st.edited;
  pane.innerHTML = `<div class="tree"><div class="treehead"><code title="${esc(dir(st))}">&lrm;${esc(dir(st))}</code><button class="ib" data-new aria-label="New file" title="New file">${icon('plus')}</button></div><ul></ul></div>
    <div class="edit"><div class="edhead"><code data-path></code><button class="link" data-hist aria-haspopup="menu" aria-expanded="false" hidden>History</button><button class="link" data-ren hidden>Rename</button><button class="link" data-del hidden>Delete</button></div><div class="edhost"></div><div class="edfoot"><button class="problem" data-prob></button><button class="btn sm" data-dep>Start</button><button class="btn primary sm" data-save>Save</button></div></div>`;
  const tree = $('.tree ul', pane), save = $('[data-save]', pane), prob = $('[data-prob]', pane), dep = $('[data-dep]', pane), hist = $('[data-hist]', pane), host = $('.edhost', pane);
  const bad = (e) => toast(e.message, { bad: true });
  const saved = (p) => toast(`saved ${dir(st)}/${p}`, st.self || !st.services.some(canStop) ? {} : isC(p) ? { action: ['Apply', startApply] } : { action: ['Restart to apply', () => act('restart', st)] });
  // "Start" brings what runs in line with the file, so it also works when everything is up
  const startApply = () => job('apply', [{ stack: st.id, services: [] }]).catch(bad);

  const drawTree = () => {
    const rows = (p) => {
      const l = lists.get(p);
      if (!l) return `<li class="dir"><span>${spin}</span></li>`;
      const es = [...l.entries].sort((a, b) => (a.type === 'dir') - (b.type === 'dir') || (b.name === main && !p) - (a.name === main && !p) || a.name.localeCompare(b.name));
      return es.map((e) => {
        const full = p ? `${p}/${e.name}` : e.name, n = esc(full);
        if (e.type === 'dir') return `<li class="dir"><button data-d="${n}" aria-expanded="${open.has(full)}">${icon('folder')}<span>${esc(e.name)}</span></button>${open.has(full) ? `<ul>${rows(full)}</ul>` : ''}</li>`;
        return `<li><button data-f="${n}" ${full === cur ? 'aria-current="true"' : ''} ${e.type === 'file' ? '' : 'disabled title="A link or a special file"'}>${icon('file')}<span>${esc(e.name)}</span>${drafts.has(full) ? '<i class="dirty" title="Not saved"></i>' : ''}</button></li>`;
      }).join('') + (l.truncated ? '<li class="dir"><span>Only the first 1000 are shown</span></li>' : '') + (!es.length && p ? '<li class="dir"><span>Empty</span></li>' : '');
    };
    tree.innerHTML = rows('');
  };
  const list = async (p = '') => { try { lists.set(p, await api('GET', `${at}/files?path=${q(p)}`)); } catch (e) { lists.set(p, { entries: [] }); if (p) { open.delete(p); bad(e); } } if (!off) drawTree(); };
  const relist = () => Promise.all(['', ...open].map(list));
  const state = () => {
    const ps = ed?.problems ?? [], b = ps[0], dirty = drafts.has(cur), c = cur !== null && isC(cur), note = ed?.notes[0];
    save.hidden = !file; save.disabled = !dirty || !!b || (kindOf(cur ?? '') === 'compose' && ed?.waiting);
    dep.hidden = !c || st.self || !file; dep.disabled = !!b || dirty || !!st.run?.live; dep.title = dirty ? 'Save first' : '';
    dep.textContent = st.services.some(canStop) ? 'Apply' : 'Start';
    prob.className = `problem ${b ? 'bad' : note ? 'note' : ''}`; prob.disabled = !(b ?? note)?.line;
    const say = (p, n) => `${icon('warn')}<span>${p.line ? `Line ${p.line}: ` : ''}${esc(p.message)}${n > 1 ? `, and ${n - 1} more` : ''}</span>`;
    prob.innerHTML = b ? say(b, ps.length) : dirty ? '<span>Not saved</span>' : note ? say(note, ed.notes.length) : `<span>${c && file && !ed?.waiting ? 'Valid compose file' : ''}</span>`;
  };
  const openFile = async (p, focus) => {
    const n = ++turn;
    cur = p; file = null;
    drawTree();
    $('[data-path]', pane).textContent = p;
    hist.hidden = true;
    for (const b of [$('[data-ren]', pane), $('[data-del]', pane)]) b.hidden = isC(p);
    let f, err;
    try { f = await api('GET', `${at}/file?path=${q(p)}`); } catch (e) { err = e; }
    if (off || n !== turn) return;
    ed?.destroy(); ed = null; host.textContent = '';
    if (err) { host.innerHTML = `<p class="empty">${esc(err.message)}</p>`; return state(); }
    file = f;
    const d = drafts.get(p), box = document.createElement('div');
    box.className = 'ed'; host.append(box);
    const made = await createEditor(box, {
      text: d?.text ?? f.content, kind: kindOf(p), label: p, onSave: () => save.click(),
      check: isC(p) ? (text) => api('POST', 'validate', { name: st.id, path: p, content: text }).then((r) => r.problems) : null,
      onChange: (text) => { if (n !== turn || !file) return; const had = drafts.has(p); if (text === file.content) drafts.delete(p); else drafts.set(p, { text, hash: drafts.get(p)?.hash ?? file.hash }); if (had !== drafts.has(p)) drawTree(); state(); },
    });
    if (off || n !== turn) return made.destroy();
    ed = made; state();
    if (focus) ed.focus();
    versions(p);
  };
  const versions = async (p) => { if (kindOf(p) !== 'compose') return; try { const l = await api('GET', `${at}/history?path=${q(p)}`); if (!off && p === cur) { hist._l = l; hist.hidden = !l.length; } } catch { /* no history */ } };
  const write = async (p, text, hash) => {
    try {
      const r = await api('PUT', `${at}/file`, { path: p, content: text, hash, eol: file.eol });
      file = { ...file, content: text, hash: r.hash };
      if (ed?.text === text) drafts.delete(p); else drafts.set(p, { text: ed.text, hash: r.hash });
      drawTree(); state(); versions(p); saved(p);
      return true;
    } catch (e) {
      if (e.code !== 'changed_on_disk') { bad(e); return false; }
      const ok = await ask({ title: `${esc(p)} was changed outside Docky`, wide: true, danger: true, ok: 'Save mine over it', body: `<p>Something else changed this file after you opened it. This is what your version would change in it:</p><pre class="diff">${diffHtml(diff(e.details.content ?? '', text))}</pre><p><button type="button" class="link" data-theirs>Drop mine and load the one on disk</button></p>`, onOpen: (el) => { $('[data-theirs]', el).onclick = () => { $('[data-no]', el)?.click(); drafts.delete(p); openFile(p); }; } });
      return ok ? write(p, text, e.details.hash) : false;
    }
  };
  save.onclick = async () => { if (save.disabled || !ed) return; save.disabled = true; await write(cur, ed.text, drafts.get(cur)?.hash ?? file.hash); state(); };
  hist.onclick = async (e) => {
    const p = cur, btn = e.currentTarget, now = file.content;
    const l = await Promise.all((hist._l ?? []).map(async (h) => ({ at: when(h.at), text: (await api('GET', `${at}/history/${q(h.id)}?path=${q(p)}`)).content }))).catch((x) => (bad(x), null));
    if (!l || off || p !== cur) return;
    menu(btn, l.map((h) => {
      const d = diff(now, h.text), n = (c) => d.filter((x) => x[0] === c).length;
      return { label: h.at, hint: d.some((x) => x[0] !== ' ') ? `+${n('+')} \u2212${n('-')}` : 'same', run: async () => {
        const ok = await ask({ title: 'Put back this version?', wide: true, ok: 'Put back', body: `<p>${esc(p)} as it was before the save of ${esc(h.at)}.${drafts.has(p) ? ' Your changes that are not saved are lost.' : ' The version you have now goes into the history.'}</p><pre class="diff">${diffHtml(d)}</pre>` });
        if (ok && p === cur && ed) { ed.text = h.text; await write(p, h.text, file.hash); }
      } };
    }));
  };
  dep.onclick = () => (st.services.some(canStop) ? startApply() : startHere(st));
  prob.onclick = () => { const p = ed?.problems[0] ?? ed?.notes[0]; if (p?.line) ed.goto(p.line); };
  tree.onclick = (e) => {
    const d = e.target.closest('[data-d]'), b = e.target.closest('[data-f]');
    if (d) { const p = d.dataset.d; if (open.delete(p)) return drawTree(); open.add(p); drawTree(); return list(p); }
    if (b && b.dataset.f !== cur) openFile(b.dataset.f, matchMedia('(hover: hover)').matches);
  };
  const nameOk = (d) => { const n = d.n.trim(); return !n ? 'Give it a name.' : /(^|\/)\.\.?(\/|$)|^\/|\/$|\/\//.test(n) ? 'Write it like app.conf or config/app.conf.' : ''; };
  const openDirs = (p) => { const l = p.split('/').slice(0, -1); l.forEach((_, i) => open.add(l.slice(0, i + 1).join('/'))); };
  $('[data-new]', pane).onclick = async () => {
    const d = await ask({ title: 'New file', body: `<label class="field"><span>Name</span><input name="n" placeholder="config/app.conf" autocomplete="off" autocapitalize="off" spellcheck="false"></label><p class="hint">In ${esc(dir(st))}/. A / makes a folder.</p>`, ok: 'Create', check: nameOk, send: (x) => api('POST', `${at}/files`, { path: x.n.trim(), type: 'file', content: '' }) });
    if (d) { const n = d.n.trim(); openDirs(n); await relist(); openFile(n, true); }
  };
  $('[data-ren]', pane).onclick = async () => {
    const was = cur, d = await ask({ title: 'Rename file', body: `<label class="field"><span>Name</span><input name="n" value="${esc(was)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>`, ok: 'Rename', check: nameOk, send: (x) => (x.n.trim() === was ? Promise.resolve() : api('POST', `${at}/files/rename`, { from: was, to: x.n.trim() })) });
    const n = d?.n.trim();
    if (!n || n === was) return;
    if (drafts.has(was)) { drafts.set(n, drafts.get(was)); drafts.delete(was); }
    openDirs(n); await relist(); openFile(n);
  };
  $('[data-del]', pane).onclick = async () => {
    const p = cur;
    if (!(await ask({ title: `Delete ${esc(p)}?`, body: '<p>The file is erased from the folder. It cannot be undone.</p>', cmd: `rm ${dir(st)}/${p}`, ok: 'Delete', danger: true, send: () => api('DELETE', `${at}/files`, { path: p, recursive: false }) }))) return;
    drafts.delete(p);
    await relist(); openFile(main);
  };
  relist(); openFile(main);
  // Files that change outside Docky show up by themselves, unless you are editing them
  const watch = setInterval(async () => {
    if (st.edited === seen) return state();
    seen = st.edited;
    relist();
    if (!file || drafts.has(cur)) return;
    const p = cur, f = await api('GET', `${at}/file?path=${q(p)}`).catch(() => null);
    if (f && p === cur && !drafts.has(p) && f.hash !== file.hash && ed) { file = f; ed.text = f.content; }
  }, 700);
  return () => { off = true; clearInterval(watch); ed?.destroy(); };
}
