// "@bunnxr" in the ASCII lettering of bunnxr.com, sampled once from Roboto Mono and kept as text.
// Same behaviour as there: it decodes from left to right, and characters near the mouse change.
import { calm } from './ui.js';
const ART = [
  "  ?H8*   8v",
  " 0c =,&  &c",
  "+?vQcsav MR$0B;  %s  &R  D80R#o  R@#8@z  R%  &H  ^%#Q@D",
  "M,# oc?s MN  0N  M+  @Q  &s  &&  Qz  D&   R@0B   ,QD-",
  "R~D;vc0  Rv  +0  %+  HH  @*  xH  R?  x%   -WM-   ;Wx",
  "**-zav,  W0  8Q  HN  H0  Qv  +@  0z  aM   8W#@   -8o",
  " xQ+*-   DR@N$a  ?N@H&Q  B*  +N  Nx  vD  $B  $&  =Rz"
];
const SETS = ['-:;~^,=', '*+xoaszcv?', '@#%&$8BWMQ0NDRH']; // light edges, medium, solid
const any = (s) => s[(Math.random() * s.length) | 0];
const tier = (ch) => Math.max(0, SETS.findIndex((s) => s.includes(ch)));

export function lettering(el) {
  el.innerHTML = ART.map((row) => [...row].map((ch) => (ch === ' ' ? ' ' : `<i class="t${tier(ch)}">${ch === '&' ? '&amp;' : ch}</i>`)).join('')).join('\n');
  if (calm.matches) return;
  const cells = [], it = el.querySelectorAll('i');
  let k = 0;
  ART.forEach((row, r) => [...row].forEach((ch, c) => { if (ch !== ' ') cells.push({ i: it[k++], ch, r, c, set: SETS[tier(ch)] }); }));
  const cols = Math.max(...ART.map((r) => r.length)), t0 = performance.now();
  cells.forEach((x) => (x.i.style.opacity = 0));
  const step = (now) => {
    if (!el.isConnected) return;
    let left = false;
    for (const x of cells) {
      if (x.done) continue;
      const t = now - t0 - 120 - (x.c / cols) * 600;
      left = true;
      if (t < 0) continue;
      x.i.style.opacity = '';
      if (t > 180) { x.i.textContent = x.ch; x.done = true; } else x.i.textContent = any(SETS[2]);
    }
    if (left) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  el.onpointermove = (e) => {
    const b = el.getBoundingClientRect(), c = ((e.clientX - b.x) / b.width) * cols, r = ((e.clientY - b.y) / b.height) * ART.length;
    for (const x of cells) {
      if (!x.done || x.hot || Math.hypot(x.c + 0.5 - c, (x.r + 0.5 - r) * 1.33) > 3.2) continue;
      x.hot = true; x.i.textContent = any(x.set); x.i.classList.add('hot');
      setTimeout(() => { x.hot = false; x.i.classList.remove('hot'); }, 160);
    }
  };
}
