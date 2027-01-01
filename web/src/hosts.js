// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The machines Docky looks after
import { $, esc, icon, spin, ask, toast } from './ui.js';
import { api, app, hosts } from './store.js';
import { toClipboard } from './stack.js';
import { S, keep, main, page } from './app.js';

const gb = (n) => { const x = n / 1073741824; return x >= 10 ? Math.round(x) : x.toFixed(1).replace(/\.0$/, ''); };
export function hostsPage() {
  document.title = 'Hosts - Docky';
  main.innerHTML = '<div class="page mid"><div class="dkhead"><div><h1>Hosts</h1><p>The machines Docky looks after. With an agent, another machine gets everything this one has.</p></div><button class="btn primary" data-add>Add host</button></div><ul class="hlist"></ul></div>';
  let html = '';
  page.refresh = () => {
    const now = hosts.map((h) => { const n = h.stacks.reduce((a, s) => a + s.services.filter((v) => v.cid).length, 0); return `<li><i class="dot ${h.online ? 'running' : h.waiting ? 'none' : 'error'}"></i><div><b>${esc(h.name)}</b><code>${h.kind === 'tcp' ? 'tcp://' : h.agent ? `Agent${h.addr ? ', ' : ''}` : ''}${esc(h.addr)}</code></div><span class="hinfo">${h.online ? `Docker ${esc(h.version)}, ${n} container${n === 1 ? '' : 's'}` : h.waiting ? esc(h.error) : `<span class="err">${esc(h.error)}</span>`}${h.kind === 'tcp' ? (h.tls ? ', TLS' : ', no TLS') : ''}${h.online ? `<span class="hres">${h.cpus} core${h.cpus === 1 ? '' : 's'}, ${gb(h.ram)} GB RAM</span>` : ''}${h.agent && h.online && h.docky !== app().version ? `<span class="hres">Docky ${esc(h.docky)} there, ${esc(app().version)} here. Update the agent</span>` : ''}${h.online && h.note ? `<span class="err">${esc(h.note)}</span>` : ''}</span><span class="hbtn">${h.local ? '' : `<button class="ib" data-ed="${esc(h.id)}" aria-label="Edit ${esc(h.name)}" title="Edit">${icon('pen')}</button><button class="ib" data-rm="${esc(h.id)}" aria-label="Remove ${esc(h.name)}" title="Remove">${icon('trash')}</button>`}</span></li>`; }).join('');
    if (now !== html) $('.hlist').innerHTML = html = now;
  };
  page.refresh();
  // ---- an agent: a compose file to start on the other machine ----
  const compose = (key) => {
    const port = app().port, here = `${location.protocol}//${location.host}`, l = (app().addresses ?? []).map((a) => `http://${a}:${port}`);
    // every way to this Docky; the agent uses the first that answers
    if (!l.length || location.protocol === 'https:') l.push(here);
    return `services:
  docky-agent:
    image: ghcr.io/bunnxr/docky:latest
    container_name: docky-agent
    command: agent
    restart: unless-stopped
    network_mode: host
    environment:
      DOCKY_MAIN: ${l.join(', ')}
      DOCKY_KEY: ${key}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ./data:/data
      - /path/to/your/stacks:/docker
`;
  };
  const setup = async (id, made) => {
    let text;
    try { text = compose((await api('GET', `hosts/${id}/agent`)).key); } catch (e) { return toast(e.message, { bad: true }); }
    const h = () => hosts.find((x) => x.id === id);
    let had = '';
    const ok = await ask({
      title: made ? `Start the agent on ${esc(h()?.name ?? '')}` : `Edit ${esc(h().name)}`, wide: true, ok: made ? 'Done' : 'Save', alone: made,
      body: `${made ? '' : `<label class="field"><span>Name</span><input name="name" value="${esc(h().name)}" autocomplete="off"></label>`}
        <p>On that machine, save this as <code>compose.yml</code> in an empty folder. Change <code>/path/to/your/stacks</code> to the folder with its compose files. Then run <code>docker compose up -d</code>.</p>
        <div class="agc"><pre class="cmd">${esc(text)}</pre><button type="button" class="btn sm" data-cp>Copy</button></div>
        <p class="hint">It connects to this Docky by itself and opens no port. The key gives control over that machine to this Docky only. Use it on one machine.</p>
        <p class="testline"><span data-st role="status"></span></p>`,
      check: (d) => (made ? '' : !d.name.trim() ? 'Give it a name.' : ''), send: (d) => (made ? Promise.resolve() : api('PUT', `hosts/${id}`, { name: d.name.trim(), kind: 'agent', address: '', tls: false, ca: '', cert: '', key: '' })),
      onOpen: (el) => {
        $('[data-cp]', el).onclick = async (e) => { e.target.textContent = (await toClipboard(text)) ? 'Copied' : 'Not copied'; setTimeout(() => (e.target.textContent = 'Copy'), 1500); };
        const look = () => {
          if (!el.isConnected) return;
          const x = h(), now = x?.online ? `${icon('check')} Connected. Docker ${esc(x.version)}` : x && !x.waiting ? `<span class="err">${esc(x.error)}</span>` : `${spin} Waiting for the agent`;
          if (now !== had) $('[data-st]', el).innerHTML = had = now;
          setTimeout(look, 300);
        };
        look();
      },
    });
    return ok;
  };
  const input = (d) => ({ name: d.name.trim(), kind: d.kind, address: d.kind === 'agent' ? '' : d.addr.trim(), tls: d.kind === 'tcp' && !!d.tls, ca: d.ca ?? '', cert: d.cert ?? '', key: d.key ?? '' });
  const check = (h) => (x) => (!x.name.trim() ? 'Give it a name.' : x.kind !== 'agent' && !x.addr.trim() ? 'Where is it?' : x.kind === 'tcp' && !/^(\[[0-9a-fA-F:]+\]|[\w.-]+):\d+$/.test(x.addr.trim()) ? 'Write the address as host:port, such as 10.0.0.20:2376.' : x.kind === 'socket' && !x.addr.trim().startsWith('/') ? 'The socket path starts with /.' : hosts.some((o) => o !== h && o.name.toLowerCase() === x.name.trim().toLowerCase()) ? 'That name is taken.' : '');
  const form = (h) => ask({
    title: h ? `Edit ${esc(h.name)}` : 'Add host', wide: true, ok: h ? 'Save' : 'Add host',
    body: `<label class="field"><span>Name</span><input name="name" value="${esc(h?.name ?? '')}" placeholder="nas" autocomplete="off"></label>
      <div class="seg" role="radiogroup" aria-label="Connect by">${h ? '' : '<label><input type="radio" name="kind" value="agent" checked>Agent</label>'}<label><input type="radio" name="kind" value="tcp" ${h?.kind === 'tcp' ? 'checked' : ''}>TCP</label><label><input type="radio" name="kind" value="socket" ${h?.kind === 'socket' ? 'checked' : ''}>Socket</label></div>
      <p class="hint" data-agent>A small Docky that runs on the other machine and connects to this one. Everything works there, also compose files, updates and inactive stacks. In the local network or over Tailscale.</p>
      <label class="field" data-addr><span data-al>Address</span><input name="addr" value="${esc(h?.addr ?? '')}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <div data-tcp><p class="hint">Without an agent there are no compose files and no updates.</p><label class="tick"><input type="checkbox" name="tls" ${h?.tls ? 'checked' : ''}><span>Use TLS</span></label><p class="hint warn" data-plain>${icon('warn')}<span>Without TLS anyone who can reach this port controls Docker. Use it on a private network only.</span></p>
      <div data-tls class="tls">${[['ca', 'CA certificate'], ['cert', 'Client certificate'], ['key', 'Client key']].map(([k, t]) => `<label class="field"><span>${t}</span><textarea name="${k}" rows="2" spellcheck="false" placeholder="${h?.tls ? 'Saved. Paste a new one to replace it' : '-----BEGIN'}"></textarea></label>`).join('')}</div></div>
      <p class="hint" data-sock>Without an agent there are no compose files. The socket has to be mounted into the Docky container.</p>
      <div class="testline" data-tl><button type="button" class="btn sm" data-test>Test connection</button><span data-res role="status"></span></div>`,
    check: check(h), send: (d) => api(h ? 'PUT' : 'POST', h ? `hosts/${h.id}` : 'hosts', input(d)).then((r) => { if (d.kind === 'agent') setTimeout(() => setup(r.id, true), 60); }),
    onOpen: (el) => {
      const upd = () => {
        const f = new FormData($('form', el)), k = f.get('kind'), tcp = k === 'tcp', tls = f.has('tls'), ag = k === 'agent';
        $('[data-tcp]', el).hidden = !tcp; $('[data-sock]', el).hidden = k !== 'socket'; $('[data-agent]', el).hidden = !ag; $('[data-addr]', el).hidden = $('[data-tl]', el).hidden = ag; $('[data-yes]', el).textContent = h ? 'Save' : ag ? 'Next' : 'Add host'; $('[data-tls]', el).hidden = !tls; $('[data-plain]', el).hidden = tls;
        $('[data-al]', el).textContent = tcp ? 'Address' : 'Socket path';
        $('[name=addr]', el).placeholder = tcp ? (tls ? '10.0.0.20:2376' : '10.0.0.20:2375') : '/var/run/other-docker.sock';
      };
      el.addEventListener('change', upd); upd();
      $('[data-test]', el).onclick = async () => {
        const r = $('[data-res]', el), d = Object.fromEntries(new FormData($('form', el))), bad = !d.addr.trim() ? 'Fill in the address first' : check(h)({ ...d, name: d.name || 'x' });
        r.className = bad ? 'err' : ''; r.textContent = bad;
        if (bad) return;
        r.innerHTML = `${spin} Connecting`;
        try { const a = await api('POST', 'hosts/test', { id: h?.id ?? '', ...input(d) }); r.className = a.ok ? '' : 'err'; r.innerHTML = a.ok ? `${icon('check')} Docker ${esc(a.engine)} answered in ${a.ms} ms` : esc(a.error); } catch (e) { r.className = 'err'; r.textContent = e.message; }
      };
    },
  });
  $('[data-add]').onclick = () => form();
  $('.hlist').onclick = async (e) => {
    const b = e.target.closest('button'), h = b && hosts.find((x) => x.id === (b.dataset.ed ?? b.dataset.rm));
    if (!h) return;
    if (b.dataset.ed) return h.agent ? setup(h.id) : form(h);
    if (await ask({ title: `Remove ${esc(h.name)}?`, body: '<p>Docky forgets this host. Nothing on it changes.</p>' + (h.agent ? '<p>Its agent can no longer connect. Stop it there with <code>docker compose down</code>.</p>' : ''), ok: 'Remove', danger: true, send: () => api('DELETE', `hosts/${h.id}`) }) && S.show === h.id) { S.show = 'all'; keep(); }
  };
}
