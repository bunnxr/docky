// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The machines Docky looks after
import { $, esc, icon, spin, ask } from './ui.js';
import { api, hosts } from './store.js';
import { S, keep, main, page } from './app.js';

const gb = (n) => { const x = n / 1073741824; return x >= 10 ? Math.round(x) : x.toFixed(1).replace(/\.0$/, ''); };
export function hostsPage() {
  document.title = 'Hosts - Docky';
  main.innerHTML = '<div class="page mid"><div class="dkhead"><div><h1>Hosts</h1><p>Remote hosts get containers, logs, shell, metrics and images. Compose files are edited on this machine only.</p></div><button class="btn primary" data-add>Add host</button></div><ul class="hlist"></ul><div class="soon"><b>Agents</b><span>Coming soon</span><p>A small helper you run on another host, so its compose files and inactive apps show up here too.</p></div></div>';
  let html = '';
  page.refresh = () => {
    const now = hosts.map((h) => { const n = h.stacks.reduce((a, s) => a + s.services.filter((v) => v.cid).length, 0); return `<li><i class="dot ${h.online ? 'running' : h.waiting ? 'none' : 'error'}"></i><div><b>${esc(h.name)}</b><code>${h.kind === 'tcp' ? 'tcp://' : ''}${esc(h.addr)}</code></div><span class="hinfo">${h.online ? `Docker ${esc(h.version)}, ${n} container${n === 1 ? '' : 's'}` : h.waiting ? 'Connecting' : `<span class="err">${esc(h.error)}</span>`}${h.kind === 'tcp' ? (h.tls ? ', TLS' : ', no TLS') : ''}${h.online ? `<span class="hres">${h.cpus} core${h.cpus === 1 ? '' : 's'}, ${gb(h.ram)} GB RAM</span>` : ''}</span><span class="hbtn">${h.local ? '' : `<button class="ib" data-ed="${esc(h.id)}" aria-label="Edit ${esc(h.name)}" title="Edit">${icon('pen')}</button><button class="ib" data-rm="${esc(h.id)}" aria-label="Remove ${esc(h.name)}" title="Remove">${icon('trash')}</button>`}</span></li>`; }).join('');
    if (now !== html) $('.hlist').innerHTML = html = now;
  };
  page.refresh();
  const input = (d) => ({ name: d.name.trim(), kind: d.kind, address: d.addr.trim(), tls: d.kind === 'tcp' && !!d.tls, ca: d.ca ?? '', cert: d.cert ?? '', key: d.key ?? '' });
  const check = (h) => (x) => (!x.name.trim() ? 'Give it a name.' : !x.addr.trim() ? 'Where is it?' : x.kind === 'tcp' && !/^(\[[0-9a-fA-F:]+\]|[\w.-]+):\d+$/.test(x.addr.trim()) ? 'Write the address as host:port, such as 10.0.0.20:2376.' : x.kind === 'socket' && !x.addr.trim().startsWith('/') ? 'The socket path starts with /.' : hosts.some((o) => o !== h && o.name === x.name.trim()) ? 'That name is taken.' : '');
  const form = (h) => ask({
    title: h ? `Edit ${esc(h.name)}` : 'Add host', wide: true, ok: h ? 'Save' : 'Add host',
    body: `<label class="field"><span>Name</span><input name="name" value="${esc(h?.name ?? '')}" placeholder="nas" autocomplete="off"></label>
      <div class="seg" role="radiogroup" aria-label="Connect by"><label><input type="radio" name="kind" value="tcp" ${h?.kind === 'socket' ? '' : 'checked'}>TCP</label><label><input type="radio" name="kind" value="socket" ${h?.kind === 'socket' ? 'checked' : ''}>Socket</label></div>
      <label class="field"><span data-al>Address</span><input name="addr" value="${esc(h?.addr ?? '')}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <div data-tcp><label class="tick"><input type="checkbox" name="tls" ${h?.tls ? 'checked' : ''}><span>Use TLS</span></label><p class="hint warn" data-plain>${icon('warn')}<span>Without TLS anyone who can reach this port controls Docker. Use it on a private network only.</span></p>
      <div data-tls class="tls">${[['ca', 'CA certificate'], ['cert', 'Client certificate'], ['key', 'Client key']].map(([k, t]) => `<label class="field"><span>${t}</span><textarea name="${k}" rows="2" spellcheck="false" placeholder="${h?.tls ? 'Saved. Paste a new one to replace it' : '-----BEGIN'}"></textarea></label>`).join('')}</div></div>
      <p class="hint" data-sock>The socket has to be mounted into the Docky container.</p>
      <div class="testline"><button type="button" class="btn sm" data-test>Test connection</button><span data-res role="status"></span></div>`,
    check: check(h), send: (d) => api(h ? 'PUT' : 'POST', h ? `hosts/${h.id}` : 'hosts', input(d)),
    onOpen: (el) => {
      const upd = () => {
        const f = new FormData($('form', el)), tcp = f.get('kind') === 'tcp', tls = f.has('tls');
        $('[data-tcp]', el).hidden = !tcp; $('[data-sock]', el).hidden = tcp; $('[data-tls]', el).hidden = !tls; $('[data-plain]', el).hidden = tls;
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
    if (b.dataset.ed) return form(h);
    if (await ask({ title: `Remove ${esc(h.name)}?`, body: '<p>Docky forgets this host. Nothing on it changes.</p>', ok: 'Remove', danger: true, send: () => api('DELETE', `hosts/${h.id}`) }) && S.show === h.id) { S.show = 'all'; keep(); }
  };
}
