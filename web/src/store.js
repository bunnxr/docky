// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// What the server knows, as the pages use it. The server sends its state with the page and
// then only what changed; here that becomes machines > stacks > services, in the same objects each time.
const first = JSON.parse(document.getElementById('docky')?.textContent ?? '{"auth":"login"}');
// The key of this login lives in the tab: a reload keeps it, a new visit asks for the password
let key = sessionStorage.getItem('docky-key') ?? '';
const setKey = (k) => { key = k; k ? sessionStorage.setItem('docky-key', k) : sessionStorage.removeItem('docky-key'); };
export const authState = first.auth === 'login' && key ? 'key' : first.auth;
let raw = first.state ?? { boot: '', rev: -1, hosts: {}, stacks: {}, containers: {}, jobs: {}, app: {} };
export const app = () => raw.app;
export const jobs = () => Object.values(raw.jobs).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
export let hosts = [];

// ---- requests ----
export class Refused extends Error { constructor(e, status) { super(e.message); this.code = e.code; this.details = e.details ?? {}; this.status = status; } }
export async function api(method, path, body) {
  let r;
  try { r = await fetch(`/api/${path}`, { method, headers: { ...(key && { 'Docky-Key': key }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new Refused({ code: 'offline', message: 'Docky is not answering.' }, 0); }
  if (r.ok) { const d = r.status === 204 ? null : await r.json(); if (d?.key && /^(login|setup|account|settings)$/.test(path)) setKey(d.key); return d; }
  const e = (await r.json().catch(() => ({}))).error ?? { code: 'internal', message: `The server answered ${r.status}` };
  if (e.code === 'login_required' || e.code === 'setup_required') { setKey(''); location.reload(); }
  throw new Refused(e, r.status);
}
export const q = encodeURIComponent;
// Sends a file of any size. fetch cannot say how far it is. Gives the promise and a way to stop it.
export function upload(path, file, step) {
  const x = new XMLHttpRequest();
  return [new Promise((ok, no) => {
    x.open('PUT', `/api/${path}`);
    if (key) x.setRequestHeader('Docky-Key', key);
    x.upload.onprogress = (e) => step?.(e.loaded);
    x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch { /* not ours */ } if (x.status === 200) ok(d); else no(new Refused(d.error ?? { code: 'internal', message: `The server answered ${x.status}` }, x.status)); };
    x.onerror = () => no(new Refused({ code: 'offline', message: 'The file could not be sent.' }, 0));
    x.onabort = () => no(Object.assign(new Error('Canceled'), { quiet: true }));
    x.send(file);
  }), () => x.abort()];
}

// ---- the live connection ----
const heard = new Set();
export const onChange = (f) => heard.add(f);
const stats = new Map(); // container ID -> [cpu %, memory, down, up] in bytes
let figures = () => {};
export const onFigures = (f) => (figures = f);
const url = (p) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/${p}`;
export const socket = (p) => new WebSocket(url(p), key ? ['docky', `key.${key}`] : []);
let ws, retry = 0, timer = 0;
export let connected = true;
const say = () => ws?.readyState === 1 && ws.send(JSON.stringify({ stats: !document.hidden }));
function connect() {
  clearTimeout(timer);
  const mine = key; let was = false;
  ws = socket(`live?boot=${raw.boot}&rev=${raw.rev}`);
  ws.onopen = () => { was = true; retry = 0; say(); if (!connected) { connected = true; tell(); } };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'stats') {
      for (const [id, v] of Object.entries(m.items)) stats.set(id, v);
      return figures();
    }
    if (m.type === 'state') {
      if (raw.app.version && m.state.app.version !== raw.app.version) return location.reload(); // Docky was updated
      raw = m.state;
    } else {
      if (m.rev <= raw.rev) return;
      raw.rev = m.rev;
      for (const k of ['hosts', 'stacks', 'containers', 'jobs']) { if (m[k]) Object.assign(raw[k], m[k]); for (const id of m.removed?.[k] ?? []) delete raw[k][id]; }
      if (m.app) raw.app = m.app;
    }
    tell();
  };
  ws.onclose = (e) => {
    // over, or this tab just got a new key because the password or the login setting changed
    if (e.code === 4401) return void setTimeout(() => (key !== mine ? connect() : location.reload()), 400);
    if (!was && key) api('GET', 'state').catch(() => {}); // refused or only away? This finds out, and shows the login if the key is over
    retry = Math.min(10000, retry ? retry * 2 : 500);
    timer = setTimeout(connect, retry);
    if (retry > 1500 && connected) { connected = false; tell(); }
  };
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && ws?.readyState === 3) { retry = 0; connect(); } else say(); });
const tell = () => { build(); for (const f of heard) f(); };
// The data comes with the page, or is asked for. wait: how long the page may stay closed for it; later the live connection brings all of it
export const begin = async (wait) => {
  if (authState !== 'ok') {
    const got = api('GET', 'state'), d = await (wait ? Promise.race([got, new Promise((r) => setTimeout(r, wait))]) : got);
    if (d) raw = d; else got.catch(() => {});
  }
  build(); connect();
};
export function takeJob(j) { raw.jobs[j.id] ??= j; tell(); return j; }
// waits for the end of a job
export const finished = (id) => new Promise((ok, no) => {
  const look = () => {
    const j = raw.jobs[id];
    if (j && !j.finishedAt) return;
    heard.delete(look);
    const bad = j?.items.find((i) => i.state === 'failed');
    bad ? no(new Refused({ code: 'failed', message: bad.reason?.title ?? bad.log.filter((l) => !l.startsWith('$')).at(-1)?.trim() ?? bad.step })) : ok(j);
  };
  heard.add(look); look();
});

// ---- from the server's lists to machines, stacks and services ----
const stacksBy = new Map(), closed = new Set(JSON.parse(sessionStorage.getItem('docky-closed') ?? '[]'));
const quietCodes = new Set([0, 130, 137, 143]); // ends that are normal after a stop
export const dismiss = (st) => { if (st.run) { closed.add(st.run.id); sessionStorage.setItem('docky-closed', JSON.stringify([...closed].slice(-50))); } delete st.run; };
const clock = new Map(); // finished start boxes stay for a moment
function build() {
  const hs = Object.values(raw.hosts).map((h) => {
    const old = hosts.find((x) => x.id === h.id) ?? { stacks: [] };
    return Object.assign(old, { id: h.id, name: h.name, kind: h.kind, tls: h.tls, local: h.id === 'local', agent: h.kind === 'agent', files: h.id === 'local' || h.kind === 'agent', dir: h.id === 'local' ? raw.app.dir : h.dir ?? '', docky: h.version ?? '', note: h.note ?? '', addr: h.kind === 'agent' ? h.ip ?? '' : h.address.replace(/^(tcp|unix):\/\//, ''), ip: h.ip, version: h.engine, cpus: h.cpus, ram: h.memTotal, online: h.state === 'up', waiting: h.state === 'connecting', error: h.error ?? (h.kind === 'agent' ? 'Waiting for its agent' : 'Connecting'), stacks: [] });
  });
  hosts = hs.sort((a, b) => b.local - a.local || a.name.localeCompare(b.name));
  const live = new Set(), by = new Map();
  const stack = (host, id, name) => {
    let st = stacksBy.get(id);
    if (!st) stacksBy.set(id, (st = { id, name, known: new Map() }));
    if (!live.has(id)) { live.add(id); host.stacks.push(st); Object.assign(st, { host, name, services: [], managed: false, self: false, broken: null, problems: [], undo: null }); }
    return st;
  };
  for (const s of Object.values(raw.stacks)) {
    const [far, own] = s.id.includes('~') ? s.id.split('~') : ['local', s.id], host = hosts.find((h) => h.id === far); // an agent's stacks are called machine~name
    if (!host) continue;
    const st = stack(host, s.id, own), bad = s.problems?.find((p) => p.severity === 'error');
    Object.assign(st, { managed: true, file: s.file, self: !!s.protected, project: s.project, problems: s.problems ?? [], undo: s.undo ?? null, edited: s.edited, broken: s.broken ? { line: bad?.line, msg: bad?.message ?? 'It cannot be read' } : null });
    for (const v of s.services) service(st, v.name, { image: v.image, ports: (v.ports ?? []).map((p) => `${p}:`), optional: !!v.profiles?.length, net: v.network === 'host' ? 'host' : '' });
  }
  const list = Object.values(raw.containers).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const c of list) {
    const host = hosts.find((h) => h.id === c.host);
    if (!host) continue;
    const st = c.stack && stacksBy.has(c.stack) && live.has(c.stack) ? stacksBy.get(c.stack) : stack(host, `${c.host}:${c.project || c.name}`, c.project || c.name);
    let n = c.service || c.name;
    if (st.services.find((v) => v.name === n)?.cid) n = c.name; // a second container of the same service
    service(st, n, null, c);
    if (c.protected) st.self = true;
  }
  for (const [id, st] of stacksBy) { if (!live.has(id)) { stacksBy.delete(id); continue; } st.services.sort((a, b) => a.name.localeCompare(b.name)); for (const v of st.services) { by.set(v.cid, v); delete v.busy; } }
  // a broken or empty file still needs a row
  for (const st of stacksBy.values()) if (!st.services.length) service(st, st.name, { image: '', ports: [], net: '' });
  for (const st of stacksBy.values()) for (const v of st.services) { const o = pending.get(v.cid ?? `${st.id}/${v.name}`); if (o) v.busy = o; }
  overlay();
}
function service(st, name, plan, c) {
  let v = st.services.find((x) => x.name === name);
  if (!v) {
    v = st.known.get(name);
    if (!v) st.known.set(name, (v = { name }));
    Object.assign(v, { cid: null, cname: null, image: '', size: 0, state: 'none', up: false, alive: false, bad: false, ports: [], net: '', update: false, undone: false, optional: false });
    st.services.push(v);
  }
  if (plan) return Object.assign(v, plan);
  const dead = c.state === 'exited' && (c.exitCode && !quietCodes.has(c.exitCode)), loop = c.state === 'restarting', sick = c.state === 'running' && c.health === 'unhealthy';
  Object.assign(v, {
    cid: c.id, cname: c.name, image: c.image, size: (c.imageSize ?? 0) / 1e6, ports: (c.ports ?? []).map((p) => `${p.host}:${p.container}${p.ip ? `:${p.ip}` : ''}`), update: !!c.update, undone: !!c.undone, tty: false,
    net: c.network === 'host' ? 'host' : c.network === 'none' ? 'none' : '', up: c.state === 'running', alive: ['running', 'restarting', 'paused'].includes(c.state), bad: dead || loop || sick || c.state === 'dead',
    state: dead || loop || sick ? 'error' : c.state === 'running' || c.state === 'paused' ? 'running' : 'stopped', raw: c.state, code: c.exitCode ?? 0, sick, from: c.startedAt, to: c.finishedAt, made: c.createdAt,
  });
  // ports published twice, for IPv4 and IPv6, are one
  v.ports = [...new Set(v.ports)];
}
let soon = 0;
const later = (ms) => { clearTimeout(soon); soon = setTimeout(tell, Math.max(50, ms)); };
// Jobs show in the rows of their stack
function overlay() {
  for (const st of stacksBy.values()) delete st.run;
  for (const j of jobs()) for (const it of j.items) {
    const st = stacksBy.get(it.stack);
    if (!st) continue;
    const on = !j.finishedAt && ['queued', 'pulling', 'working'].includes(it.state), id = `${j.id} ${it.stack}`;
    if (on) for (const v of st.services) { const r = it.rows?.[v.name]; if (r) v.busy = r; else if (v.busy && it.state !== 'queued') delete v.busy; }
    if (j.action !== 'start' && j.action !== 'undo') continue;
    const age = j.finishedAt ? Date.now() - (clock.get(id) ?? clock.set(id, Date.now() - (first.state?.jobs?.[j.id]?.finishedAt ? 1e9 : 0)).get(id)) : 0;
    if (closed.has(id) || (it.state === 'done' && age > 2200) || (it.state === 'canceled' && age > 2200)) { if (st.run?.id === id) delete st.run; continue; }
    if (it.state === 'done' || it.state === 'canceled') later(2250 - age);
    if (it.state === 'failed' && j.finishedAt && Date.now() - Date.parse(j.finishedAt) > 6e5) continue;
    st.run = { id, job: j.id, action: j.action, apply: it.apply, live: on, state: on ? 'up' : it.state, step: it.step, p: it.p, log: it.log, reason: it.reason, crash: it.crash, only: it.services.length === 1 ? it.services[0] : null };
  }
}
// What was clicked shows at once, before the server answers
const pending = new Map();
export function busy(list, word) { for (const [st, v] of list) pending.set(v.cid ?? `${st.id}/${v.name}`, word); tell(); return () => { for (const [st, v] of list) pending.delete(v.cid ?? `${st.id}/${v.name}`); tell(); }; }
export const figure = (v) => { const s = stats.get(v.cid); return s ? { cpu: s[0], ram: s[1], down: s[2], up: s[3] } : null; };
export const allStacks = () => hosts.flatMap((h) => h.stacks);
export const findStack = (id) => stacksBy.get(id);
