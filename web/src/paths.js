// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// Names and folders of files
export const up = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
export const base = (p) => p.slice(p.lastIndexOf('/') + 1);
export const join = (d, n) => (d ? `${d}/${n}` : n);
// app.conf -> app and .conf; .env has no ending
export const split = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? [n.slice(0, i), n.slice(i)] : [n, '']; };
export const nameOk = (n) => (!n ? 'Give it a name.' : /(^|\/)\.\.?(\/|$)|^\/|\/$|\/\//.test(n) ? 'Write it like app.conf or config/app.conf.' : '');
export const freeName = (n, taken) => { const [a, b] = split(n); let x = n; for (let i = 1; taken.has(x); i++) x = `${a}-copy${i > 1 ? i : ''}${b}`; return x; };
// without what is in another chosen folder anyway
export const tops = (l) => l.filter((p) => !l.some((d) => d !== p && p.startsWith(`${d}/`)));
export const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
