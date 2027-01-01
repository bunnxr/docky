// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// A new stack, from an empty compose file or from a docker run command
import { $, $$, esc, icon, toast } from './ui.js';
import { api, hosts, findStack } from './store.js';
import { startHere, link, hostBtn, hostMenu } from './stack.js';
import { createEditor } from './editor.js';
import { go, main, page } from './app.js';

const BLANK = `services:
  app:
    image: nginx:alpine
    restart: unless-stopped
    ports:
      - "8088:80"
    volumes:
      - ./data:/usr/share/nginx/html
`;
const N = { mode: 'blank', run: '', blank: BLANK, on: 'local' };
export function newPage() {
  document.title = 'New - Docky';
  const able = () => hosts.filter((h) => h.files && h.online), at = () => hosts.find((h) => h.id === N.on) ?? hosts[0], id = (n) => (at().local ? n : `${at().id}~${n}`);
  if (!able().some((h) => h.id === N.on)) N.on = 'local';
  main.innerHTML = `<div class="page full newp"><div class="nhead"><h1>New</h1><div class="seg" role="group" aria-label="Start from"><button data-mode="blank">Blank compose</button><button data-mode="run">From docker run</button></div><span data-on></span></div>
    <div class="ncols"><div class="nleft"><label class="cap" for="run">docker run command</label><textarea id="run" class="paste" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="Paste a docker run command"></textarea></div>
    <div class="nright"><span class="cap">compose.yml</span><div class="edhost"></div></div></div><div class="warns" role="status"></div>
    <div class="edfoot"><label class="folder"><span data-dir></span><input aria-label="Folder name" data-name placeholder="name" autocomplete="off" autocapitalize="off" spellcheck="false"><span>/compose.yml</span></label><button class="problem" data-prob></button><button class="btn sm" data-mk>Create</button><button class="btn primary sm" data-mkgo>Create and start</button></div></div>`;
  const nameIn = $('[data-name]'), prob = $('[data-prob]'), run = $('#run'), host = $('.edhost'), warns = $('.warns');
  let ed = null, typed = false, busy = false, off = false, turn = 0, timer = 0;
  const nameErr = () => { const n = nameIn.value.trim(); return !n ? 'Give the folder a name' : !/^[a-z0-9][a-z0-9_-]*$/.test(n) ? 'Lower case letters, numbers and dashes only' : findStack(id(n)) ? `${n} already exists` : ''; };
  const state = () => {
    if (!ed) return;
    const p = ed.problems[0], none = N.mode === 'run' && !ed.text.trim(), e = none ? '' : p ? `${p.line ? `Line ${p.line}: ` : ''}${p.message}` : nameErr();
    prob.className = `problem ${e ? 'bad' : ''}`; prob.disabled = !p?.line;
    prob.innerHTML = e ? `${icon('warn')}<span>${esc(e)}</span>` : none || ed.waiting ? '' : '<span>Valid compose file</span>';
    $('[data-mk]').disabled = $('[data-mkgo]').disabled = !!e || none || ed.waiting || busy;
  };
  const conv = async () => {
    const n = ++turn, cmd = run.value;
    if (!cmd.trim()) { warns.innerHTML = ''; ed.text = ''; return state(); }
    try {
      const r = await api('POST', 'convert', { command: cmd });
      if (off || n !== turn) return;
      if (ed.text !== r.compose) ed.text = r.compose;
      if (!typed) nameIn.value = r.name;
      warns.innerHTML = r.warnings.map((w) => `<p>${icon('warn')}<span>${w.flag ? `<code>${esc(w.flag)}</code> ` : ''}${esc(w.message)}</span></p>`).join('');
    } catch (e) { if (off || n !== turn) return; ed.text = ''; warns.innerHTML = `<p class="bad">${icon('warn')}<span>${esc(e.message)}</span></p>`; }
    state();
  };
  const setMode = async (m) => {
    N.mode = m; typed = false; turn++;
    $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === m));
    $('.newp').dataset.mode = m;
    warns.innerHTML = ''; nameIn.value = '';
    ed?.destroy(); ed = null; host.innerHTML = '<div class="ed"></div>';
    const made = await createEditor(host.firstChild, { text: m === 'blank' ? N.blank : '', check: (text) => (text.trim() ? api('POST', `validate?host=${at().id}`, { name: /^[a-z0-9][a-z0-9_-]*$/.test(nameIn.value.trim()) ? nameIn.value.trim() : 'new', path: '', content: text }).then((r) => r.problems) : Promise.resolve([])), onChange: (text) => { if (N.mode === 'blank') N.blank = text; state(); } });
    if (off || N.mode !== m || ed) return made.destroy();
    ed = made;
    if (m === 'run') { run.value = N.run; if (N.run) conv(); }
    state();
  };
  run.oninput = () => { N.run = run.value; clearTimeout(timer); timer = setTimeout(() => ed && conv(), 150); };
  nameIn.oninput = () => { typed = !!nameIn.value; state(); };
  prob.onclick = () => ed?.problems[0]?.line && ed.goto(ed.problems[0].line);
  $$('[data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  const create = async (start) => {
    const n = nameIn.value.trim();
    busy = true; state();
    try {
      const where = id(n), d = at().dir;
      await api('POST', `stacks?host=${at().id}`, { name: n, content: ed.text });
      for (let i = 0; i < 60 && !findStack(where); i++) await new Promise((r) => setTimeout(r, 50)); // it comes over the live connection
      const st = findStack(where);
      toast(`saved ${d}/${n}/compose.yml`);
      N.run = ''; N.blank = BLANK;
      if (off) return;
      go(st ? link(st, st.services[0], start ? 'logs' : 'files').slice(1) : '/');
      if (st && start) startHere(st);
    } catch (e) { busy = false; toast(e.message, { bad: true }); state(); }
  };
  $('[data-mk]').onclick = () => create(false);
  $('[data-mkgo]').onclick = () => create(true);
  // on which machine, when there is a choice
  const place = () => {
    $('[data-dir]').textContent = `${at()?.dir ?? ''}/`;
    $('[data-on]').innerHTML = able().length > 1 ? hostBtn(N.on) : '';
    const b = $('[data-on] .hostbtn');
    if (b) b.onclick = () => hostMenu(b, N.on, false, (h) => { N.on = h; place(); setMode(N.mode); }, able());
  };
  place();
  setMode(N.mode);
  page.leave = () => { off = true; clearTimeout(timer); ed?.destroy(); };
}
