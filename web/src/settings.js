import { $, $$, esc, toast, ask } from './ui.js';
import { api, app, hosts } from './store.js';
import { main, page } from './app.js';

export function settings() {
  document.title = 'Settings - Docky';
  const a = app(), host = hosts.find((h) => h.local);
  main.innerHTML = `<div class="page mid"><h1>Settings</h1>
    <div class="set"><div><h2 id="lv">Home list</h2><p data-vt></p></div><div class="seg" role="group" aria-labelledby="lv"><button data-view="stacks">Stacks</button><button data-view="containers">Containers</button></div></div>
    <div class="set"><div><h2 id="ll">Login</h2><p data-lt></p></div><button class="switch" role="switch" aria-labelledby="ll" data-login><i></i></button></div>
    <div class="set" data-pw><div><h2>Password</h2><p>One password for everyone who uses Docky.</p></div><span class="rowbtns"><button class="btn sm" data-chg>Change password</button><button class="btn sm" data-out>Log out</button></span></div>
    <div class="set" data-adr hidden><div><h2>Address</h2><p data-adt></p></div><code class="ro"></code></div>
    <div class="set"><div><h2>Docker folder</h2><p>Set with <code>DOCKY_DIR</code> in Docky's own compose file, so it cannot be changed here.</p></div><code class="ro">${esc(a.dir)}</code></div>
    <div class="set"><div><h2>Version</h2><p>Docky ${esc(a.version)}${host?.version ? `, Docker ${esc(host.version)}` : ''}${a.compose ? `, Compose ${esc(a.compose)}` : ''}</p></div></div>
    <p class="by">Made by <a tabindex="0" role="link" data-to="https://bunnxr.com">@bunnxr</a></p></div>`;
  const sw = $('[data-login]');
  page.refresh = () => {
    const { homeView: v, authEnabled: on, address: ad, port80 } = app();
    $$('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === v));
    $('[data-vt]').textContent = v === 'stacks' ? 'Containers are grouped under their stack.' : 'Every container has its own row, without stacks.';
    sw.setAttribute('aria-checked', on);
    $('[data-lt]').textContent = on ? 'Docky asks for the password.' : 'Off. Anyone who can open this page controls Docker.'; $('[data-lt]').className = on ? '' : 'warn';
    $('[data-pw]').hidden = !on;
    $('[data-adr]').hidden = !ad; $('[data-adr] code').textContent = (ad ?? '').replace('http://', '');
    $('[data-adt]').textContent = port80 ? `On your own network. ${port80} uses port 80, so the number is needed.` : 'On your own network, from any device.';
  };
  page.refresh();
  $$('[data-view]').forEach((b) => (b.onclick = () => api('PUT', 'settings', { homeView: b.dataset.view }).catch((e) => toast(e.message, { bad: true }))));
  sw.onclick = async () => {
    const on = app().authEnabled;
    await ask({ title: on ? 'Turn login off?' : 'Turn login on?', danger: on, ok: on ? 'Turn off' : 'Turn on', body: `<p>${on ? 'Anyone who can open this page will be able to control Docker on every host.' : 'Docky asks for your password again.'}</p><label class="field"><span>Password</span><input type="password" name="p" autocomplete="current-password"></label>`, check: (d) => (d.p ? '' : 'Enter your password.'), send: (d) => api('PUT', 'settings', { authEnabled: !on, currentPassword: d.p }) });
    sw.focus();
  };
  $('[data-chg]').onclick = async () => {
    const ok = await ask({ title: 'Change password', ok: 'Change', body: '<label class="field"><span>Current password</span><input type="password" name="o" autocomplete="current-password"></label><label class="field"><span>New password</span><input type="password" name="a" autocomplete="new-password"></label><p class="hint">Other browsers have to log in again.</p>', check: (d) => (!d.o ? 'Enter your current password.' : [...d.a].length < 4 ? 'Use at least 4 characters.' : ''), send: (d) => api('PUT', 'account', { currentPassword: d.o, newPassword: d.a }) });
    if (ok) toast('password changed');
  };
  $('[data-out]').onclick = () => api('POST', 'logout').finally(() => location.reload());
}
