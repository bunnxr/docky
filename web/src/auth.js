// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// Login, and the first visit where the password is chosen
import { $, enter } from './ui.js';
import { api } from './store.js';

const main = $('#main');
// open(show) gets the data and opens the main page; show does the change
export function auth(first, open) {
  let done = false;
  document.title = first ? 'Welcome - Docky' : 'Log in - Docky';
  main.innerHTML = `<div class="auth"><form novalidate><h1>Docky</h1>
    <label class="field"><span>${first ? 'Choose a password' : 'Password'}</span><input name="p" type="password" autocomplete="${first ? 'new-password' : 'current-password'}" autofocus></label>
    <p class="err" role="alert" hidden></p><button class="btn primary">${first ? 'Start' : 'Log in'}</button></form>
    <canvas class="peak" aria-hidden="true" hidden></canvas></div>`;
  const form = $('form', main);
  $('[name=p]', form).focus({ preventScroll: true });
  // The mountain: only on wide screens, after the form is there, as large as the window allows and drawn for exactly that size
  const peak = $('.peak', main); let had = '';
  const paint = async () => {
    if (innerWidth < 1000) { peak.hidden = true; return; }
    const { W, H, draw } = await import('./peak.js'), w = document.documentElement.clientWidth - 400, h = innerHeight, dpr = devicePixelRatio || 1;
    if (!peak.isConnected || done) return;
    const wide = Math.min(w * 1.14, h * W / H), x = Math.max(0, w - wide), n = Math.max(3, Math.round(dpr * 1.5)); // a little of the right edge may be outside
    if (had !== (had = `${w} ${h} ${dpr}`)) { draw(peak, Math.round(w * dpr), Math.round(h * dpr), x * dpr, wide * dpr, n); peak.style.width = `${peak.width / dpr}px`; }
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
    const no = (x) => { b.disabled = false; p.textContent = x.message; p.hidden = false; const i = $('[name=p]', form); i.focus(); i.select(); };
    api('POST', first ? 'setup' : 'login', { password: d.p }).then(() => open((change) => { done = true; removeEventListener('resize', paint); enter(main, change); })).catch(no);
  };
}
