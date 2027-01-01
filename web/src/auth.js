// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// Login, and the first visit where the password is chosen
import { $, esc } from './ui.js';
import { api } from './store.js';

const main = $('#main');
export function auth(first) {
  document.title = first ? 'Welcome - Docky' : 'Log in - Docky';
  main.innerHTML = `<div class="auth"><form novalidate><h1>Docky</h1>
    <label class="field"><span>${first ? 'Choose a password' : 'Password'}</span><input name="p" type="password" autocomplete="${first ? 'new-password' : 'current-password'}" autofocus></label>
    <p class="err" role="alert" hidden></p><button class="btn primary">${first ? 'Start' : 'Log in'}</button></form>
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
  addEventListener('resize', paint);
  form.onsubmit = (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const bad = !d.p ? 'Enter the password.' : first && [...d.p].length < 4 ? 'Use at least 4 characters.' : '';
    const p = $('.err', form); p.textContent = bad; p.hidden = !bad;
    if (bad) return;
    const b = $('.btn', form); b.disabled = true;
    api('POST', first ? 'setup' : 'login', { password: d.p }).then(() => location.reload(), (x) => { b.disabled = false; p.textContent = x.message; p.hidden = false; const i = $('[name=p]', form); i.focus(); i.select(); });
  };
}
