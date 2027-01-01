// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
import { esc } from './ui.js';

// "5 min", "3 h", "12 d" since a time
export function ago(t) {
  const s = (Date.now() - Date.parse(t)) / 1000;
  if (!(s >= 0)) return '0 s';
  if (s < 60) return `${Math.floor(s)} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 86400 * 21) return `${Math.floor(s / 86400)} d`;
  if (s < 86400 * 90) return `${Math.floor(s / 604800)} w`;
  if (s < 86400 * 730) return `${Math.floor(s / 2629800)} mo`;
  return `${Math.floor(s / 31557600)} y`;
}
const two = (n) => String(n).padStart(2, '0');
// "Today, 14:05" or "28 Dec, 19:12"
export function when(t) {
  const d = new Date(t), n = new Date(), hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return `Today, ${hm}`;
  n.setDate(n.getDate() - 1);
  if (d.toDateString() === n.toDateString()) return `Yesterday, ${hm}`;
  return `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })}${d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`}, ${hm}`;
}
// JSON with colours, as safe HTML
export const jsonHtml = (text) => esc(text).replace(/(&quot;(?:\\.|[^\\])*?&quot;)(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g, (m, str, colon, word, num) => (str ? `<span class="${colon ? 't-key' : 't-str'}">${str}</span>${colon ?? ''}` : `<span class="t-num">${word ?? num}</span>`));
// Lines that go (-), come (+) or stay
export function diff(a, b) {
  a = a.replace(/\n$/, '').split('\n'); b = b.replace(/\n$/, '').split('\n');
  let s = 0, e = 0; // what is the same at both ends needs no work
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const same = (l) => l.map((x) => [' ', x]), x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), out = [];
  if (x.length * y.length > 4e6) return [...same(a.slice(0, s)), ...x.map((l) => ['-', l]), ...y.map((l) => ['+', l]), ...same(a.slice(a.length - e))];
  const t = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  for (let i = 0, j = 0; i < x.length || j < y.length;) out.push(i < x.length && j < y.length && x[i] === y[j] ? [' ', x[i++], j++] : i < x.length && (j === y.length || t[i + 1][j] >= t[i][j + 1]) ? ['-', x[i++]] : ['+', y[j++]]);
  return [...same(a.slice(0, s)), ...out, ...same(a.slice(a.length - e))];
}
// The same with only 2 lines around each change
export const near = (d) => { const keep = d.map((_, i) => d.slice(Math.max(0, i - 2), i + 3).some((x) => x[0] !== ' ')); return d.flatMap((x, i) => (keep[i] ? [x] : keep[i - 1] && keep.slice(i).includes(true) ? [null] : [])); };
export const diffHtml = (d) => near(d).map((x) => (x ? `<span ${x[0] === '+' ? 'class="add"' : x[0] === '-' ? 'class="del"' : ''}>${x[0]} ${esc(x[1])}</span>` : '<span class="dots">\u2026</span>')).join('') || 'No difference';
