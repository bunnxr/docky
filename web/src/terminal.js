// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The shell of a container
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { $, $$, esc } from './ui.js';
import { socket } from './store.js';
import { cname, toClipboard } from './stack.js';

const KEYS = { Escape: '\x1b', Tab: '\t', ArrowLeft: 'D', ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C' };
export function mountShell(host, st, v, start) {
  if (!v.up) {
    host.innerHTML = `<p class="empty">${esc(v.name)} is not running, so there is no shell to open. ${st.broken || (!v.cid && !st.managed) ? '' : '<button class="link">Start it</button>'}</p>`;
    const b = $('button', host); if (b) b.onclick = start;
    return () => {};
  }
  host.innerHTML = `<div class="tools"><div class="seg" role="group" aria-label="Shell"><button data-sh="bash" aria-pressed="true">bash</button><button data-sh="sh" aria-pressed="false">sh</button></div>
    <code class="run">docker exec -it ${esc(cname(st, v))} <span data-shn>bash</span></code></div>
    <div class="term" tabindex="-1" role="application" aria-label="Terminal"></div>
    <div class="keys" role="group" aria-label="Keys a phone keyboard lacks">${[['Escape', 'Esc'], ['Tab', 'Tab'], ['ctrl', 'Ctrl'], ['ArrowLeft', '\u2190', 'Left'], ['ArrowUp', '\u2191', 'Up'], ['ArrowDown', '\u2193', 'Down'], ['ArrowRight', '\u2192', 'Right']].map(([k, t, l]) => `<button data-key="${k}" ${l ? `aria-label="${l}"` : ''} ${k === 'ctrl' ? 'aria-pressed="false"' : ''}>${t}</button>`).join('')}</div>`;
  const box = $('.term', host), touch = matchMedia('(pointer: coarse)').matches;
  const t = new Terminal({
    fontFamily: '"Roboto Mono Variable", ui-monospace, monospace', fontSize: innerWidth < 720 ? 12.5 : 13.5, lineHeight: 1.35, cursorBlink: true, cursorInactiveStyle: 'block', scrollback: 5000, allowProposedApi: false,
    theme: { background: '#242424', foreground: '#dfe3ec', cursor: '#ffffff', cursorAccent: '#242424', selectionBackground: '#ffffff33', black: '#3a3f4b', red: '#f28b82', green: '#8fd19e', yellow: '#f0cd8c', blue: '#8ab4f0', magenta: '#d2a3e0', cyan: '#7fd1d8', white: '#dfe3ec', brightBlack: '#858c9d', brightRed: '#ff9e95', brightGreen: '#a6e3b2', brightYellow: '#ffe0a3', brightBlue: '#a6c8ff', brightMagenta: '#e5b9f2', brightCyan: '#9be4ea', brightWhite: '#ffffff' },
  });
  const fit = new FitAddon();
  t.loadAddon(fit);
  t.open(box);
  const ta = t.textarea, realFocus = () => HTMLElement.prototype.focus.call(ta, { preventScroll: true });
  ta.tabIndex = touch ? 0 : -1;
  if (!touch) {
    // Windows draws a dot at any focused text box, even an invisible one. So on a PC the shell itself has the focus
    // and hands its keys on; only accents and Chinese, Japanese or Korean typing need the text box.
    box.tabIndex = 0;
    ta.focus = () => box.focus({ preventScroll: true });
    box.addEventListener('keydown', (e) => {
      if (e.target === ta) return;
      const k = e.key, mod = e.ctrlKey || e.metaKey;
      if (k === 'Dead' || k === 'Process') return realFocus();
      if (mod && k.toLowerCase() === 'c' && (t.hasSelection() || e.shiftKey)) { e.preventDefault(); if (t.hasSelection()) toClipboard(t.getSelection()).then(() => t.clearSelection()); return; }
      if (mod && k.toLowerCase() === 'v') return; // the browser pastes
      if (k.length === 1 && (e.getModifierState('AltGraph') || !(mod || e.altKey))) { e.preventDefault(); t.input(k, true); return; }
      const c = new KeyboardEvent('keydown', { key: k, code: e.code, keyCode: e.keyCode, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, cancelable: true, bubbles: false });
      if (!ta.dispatchEvent(c)) e.preventDefault();
    });
    box.addEventListener('paste', (e) => { if (e.target === ta) return; e.preventDefault(); t.paste(e.clipboardData.getData('text')); });
  }
  const focus = () => ta.focus({ preventScroll: true });
  const enc = new TextEncoder();
  let ws = null, over = true, shell = 'bash';
  const send = (d) => ws?.readyState === 1 && ws.send(enc.encode(d));
  const size = () => { try { fit.fit(); } catch { /* not on the page */ } };
  const end = (m) => { over = true; t.write(`\r\n\x1b[90m${m}\x1b[0m\r\n`); };
  const open = () => {
    over = false;
    ws?.close(); t.reset(); size();
    const s = (ws = socket(`hosts/${st.host.id}/containers/${v.cid}/shell?cols=${t.cols}&rows=${t.rows}${shell === 'sh' ? '&sh=sh' : ''}`));
    s.binaryType = 'arraybuffer';
    s.onmessage = (e) => {
      if (s !== ws) return;
      if (typeof e.data !== 'string') return t.write(new Uint8Array(e.data));
      const m = JSON.parse(e.data);
      end(m.type === 'exit' ? 'Session closed. Press Enter to open a new one.' : m.message);
    };
    s.onclose = (e) => { if (s === ws && !over) end(e.code === 4404 ? 'This container is gone.' : 'The connection was lost. Press Enter to open a new one.'); };
  };
  t.onData((d) => {
    if (over) { if (d === '\r') open(); return; }
    if (ctrl.getAttribute('aria-pressed') === 'true' && d.length === 1) { ctrl.setAttribute('aria-pressed', false); d = String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31); }
    send(d);
  });
  t.onResize(({ cols, rows }) => ws?.readyState === 1 && ws.send(JSON.stringify({ cols, rows })));
  // The key bar on phones. Ctrl stays on for the next key only.
  const ctrl = $('[data-key=ctrl]', host), bar = $('.keys', host);
  bar.addEventListener('pointerdown', (e) => e.preventDefault()); // keeps the keyboard open
  bar.addEventListener('click', (e) => {
    const k = e.target.closest('[data-key]')?.dataset.key;
    if (!k) return;
    if (k === 'ctrl') ctrl.setAttribute('aria-pressed', ctrl.getAttribute('aria-pressed') !== 'true');
    else { const on = ctrl.getAttribute('aria-pressed') === 'true', c = KEYS[k]; ctrl.setAttribute('aria-pressed', false); send(c.length === 1 && /[A-D]/.test(c) ? (on ? `\x1b[1;5${c}` : `\x1b${t.modes.applicationCursorKeysMode ? 'O' : '['}${c}`) : c); }
    focus();
  });
  $$('[data-sh]', host).forEach((b) => (b.onclick = () => {
    shell = b.dataset.sh;
    $$('[data-sh]', host).forEach((x) => x.setAttribute('aria-pressed', x === b));
    $('[data-shn]', host).textContent = shell;
    open(); focus();
  }));
  let wait = 0;
  const ro = new ResizeObserver(() => { clearTimeout(wait); wait = setTimeout(size, 60); });
  ro.observe(box);
  // the letters have to be there before they are measured
  Promise.race([document.fonts.load('13.5px "Roboto Mono Variable"'), new Promise((r) => setTimeout(r, 400))]).finally(() => { if (host.isConnected) { open(); if (!touch) focus(); } });
  return () => { over = true; ro.disconnect(); clearTimeout(wait); const s = ws; ws = null; s?.close(); t.dispose(); };
}
