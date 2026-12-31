// A light stand-in for CodeMirror: a real textarea over coloured text.
import { $, esc } from './ui.js';

const TOP = { services: 'Containers in this stack', volumes: 'Named volumes', networks: 'Networks', configs: 'Config files', secrets: 'Secrets', name: 'Stack name', include: 'Other compose files' };
const SVC = {
  image: 'Image to run', build: 'Build from a Dockerfile', command: 'Replaces the default command', container_name: 'Fixed container name', cap_add: 'Add Linux capabilities', cap_drop: 'Drop Linux capabilities',
  cpus: 'CPU limit', depends_on: 'Start these first', deploy: 'Resources and replicas', devices: 'Pass devices through', dns: 'DNS servers', entrypoint: 'Replaces the entrypoint', env_file: 'Variables from a file',
  environment: 'Variables', expose: 'Ports for other services', extra_hosts: 'Extra /etc/hosts lines', gpus: 'GPU access', group_add: 'Extra groups', healthcheck: 'How to test health', hostname: 'Host name', init: 'Run an init process', ipc: 'IPC mode',
  labels: 'Labels', logging: 'Log driver and limits', mac_address: 'MAC address', mem_limit: 'Memory limit', network_mode: 'host, none or service:name', networks: 'Join networks', pid: 'PID mode', platform: 'Image platform', ports: 'Published ports, host:container', privileged: 'Full access to the host',
  profiles: 'Only start with a profile', pull_policy: 'When to pull', read_only: 'Read-only filesystem', restart: 'When to restart', runtime: 'Container runtime', secrets: 'Use secrets', security_opt: 'Security options', shm_size: 'Size of /dev/shm', stdin_open: 'Keep stdin open',
  stop_grace_period: 'Wait before killing', sysctls: 'Kernel settings', tmpfs: 'In-memory folders', tty: 'Give it a terminal', ulimits: 'Limits', user: 'User to run as', volumes: 'Mounts, host:container', working_dir: 'Working folder',
};
const VALUES = { restart: ['unless-stopped', 'always', 'on-failure', '"no"'], network_mode: ['host', 'none', 'bridge', 'service:'], pull_policy: ['always', 'missing', 'never'], privileged: ['true', 'false'], tty: ['true', 'false'], init: ['true', 'false'], read_only: ['true', 'false'] };
const MUST_LIST = new Set(['ports', 'volumes', 'expose', 'cap_add', 'cap_drop', 'devices', 'security_opt', 'group_add', 'profiles']);

function near(word, list) {
  const dist = (a, b) => {
    let p = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const c = [i];
      for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1]));
      p = c;
    }
    return p[b.length];
  };
  const best = list.map((k) => [dist(word, k), k]).sort((a, b) => a[0] - b[0])[0];
  return best && best[0] <= 2 ? best[1] : '';
}

// Problems in a compose file: [{ line (0-based), from, to, msg }]
export function lint(text) {
  const out = [];
  const lines = text.split('\n');
  const stack = []; // { indent, key, list }
  const services = new Map();
  const deps = [];
  let section = '', svc = null, sawServices = false, block = -1;
  const bad = (line, msg, from, to) => out.push({ line, msg, from: from ?? lines[line].search(/\S/), to: to ?? lines[line].trimEnd().length });
  const seen = new Map();

  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const ind = raw.search(/\S/);
    if (block >= 0) { if (ind > block) return; block = -1; }
    if (raw.trimStart().startsWith('#') || raw.trim() === '---') return;
    if (/^\s*\t/.test(raw)) return bad(i, 'Indent with spaces, not tabs', 0, ind);
    const t = raw.slice(ind).replace(/\s+#.*$/, '').trimEnd();
    if (((t.match(/(?<!\\)"/g) ?? []).length % 2)) return bad(i, 'This quote is never closed', raw.indexOf('"'));
    while (stack.length && stack.at(-1).indent >= ind) { const gone = stack.pop(); seen.delete(gone); }
    const parent = stack.at(-1);
    if (t.startsWith('-') && parent) parent.list = true;
    else if (parent?.list) return; // inside a list item written as key: value
    if (parent && parent.child == null) parent.child = ind;
    if (parent && parent.child !== ind && !t.startsWith('-')) return bad(i, 'Indentation does not line up', 0, ind);
    if (t.startsWith('- ') || t === '-') {
      const p = parent ?? {};
      if (p.key === 'depends_on') deps.push([i, t.slice(2).trim()]);
      if (p.key === 'ports' && /^- ["']?[\d.:]+["']?$/.test(t)) {
        const big = t.match(/\d+/g).find((x) => +x > 65535);
        if (big) bad(i, `Port ${big} is above 65535`);
      }
      return;
    }
    const m = t.match(/^(["']?)([^:"']+|\S+?)\1:(\s+(.*))?$/);
    if (!m) return bad(i, /^\w+:\S/.test(t) && ind < 6 ? 'Add a space after the colon' : 'Expected "key: value"');
    const key = m[2], val = (m[4] ?? '').trim();
    const kEnd = ind + key.length;
    const depth = stack.length;
    const scope = parent ?? 'root';
    const keys = seen.get(scope) ?? new Set();
    if (keys.has(key)) bad(i, `"${key}" is already set above`, ind, kEnd);
    keys.add(key); seen.set(scope, keys);
    if (/^[|>]/.test(val)) block = ind;
    if (depth === 0) {
      section = key; svc = null;
      if (key === 'services') sawServices = true;
      if (!(key in TOP) && !key.startsWith('x-') && key !== 'version') { const g = near(key, Object.keys(TOP)); bad(i, `Unknown key "${key}"${g ? `, did you mean ${g}?` : ''}`, ind, kEnd); }
    } else if (section === 'services' && depth === 1) {
      svc = { line: i, has: false }; services.set(key, svc);
      if (val) bad(i, 'A service needs its settings on the lines below');
    } else if (section === 'services' && depth === 2) {
      if (key === 'image' || key === 'build') { svc.has = true; if (key === 'image' && !val) bad(i, 'image needs a name'); }
      if (!(key in SVC) && !key.startsWith('x-') && key !== 'extends') { const g = near(key, Object.keys(SVC)); bad(i, `Unknown key "${key}"${g ? `, did you mean ${g}?` : ''}`, ind, kEnd); }
      else if (MUST_LIST.has(key) && val && !val.startsWith('[')) bad(i, `${key} must be a list`);
    }
    if (!val || val.startsWith('&')) stack.push({ indent: ind, key, child: null });
  });
  if (!sawServices) out.push({ line: 0, from: 0, to: Math.max(1, lines[0].length), msg: 'A compose file needs "services:"' });
  else if (!services.size) { const l = lines.findIndex((x) => x.startsWith('services')); if (l >= 0) bad(l, 'Add at least one service'); }
  for (const [name, v] of services) if (!v.has) bad(v.line, `${name} needs an image or a build`);
  for (const [l, name] of deps) if (name && !services.has(name)) bad(l, `No service called ${name}`);
  return out.sort((a, b) => a.line - b.line);
}

// ---- colours ----
const sp = (c, t) => `<span class="${c}">${esc(t)}</span>`;
function value(v) {
  if (!v) return '';
  const cm = v.match(/^(.*?)(\s+#.*)$/);
  if (cm && !/^["'].*#.*["']$/.test(v)) return value(cm[1]) + sp('t-com', cm[2]);
  const vars = (t, cls) => t.split(/(\$\{[^}]*\}|\$\w+)/).map((p) => (p.startsWith('$') ? sp('t-var', p) : p ? sp(cls, p) : '')).join('');
  if (/^\s*["']/.test(v)) return vars(v, 't-str');
  if (/^\s*(true|false|null|yes|no|-?[\d.]+)\s*$/i.test(v)) return sp('t-num', v);
  if (/^\s*[|>&*!]/.test(v)) return sp('t-pun', v);
  return vars(v, 't-val');
}
function yamlLine(l, st) {
  const m = l.match(/^(\s*)((?:-\s+)*)(.*)$/);
  const [, ind, dash, rest] = m;
  if (/^\s*#/.test(l)) return sp('t-com', l);
  const k = rest.match(/^([\w.\-/${}]+|"[^"]*")(:)(\s.*|)$/);
  if (ind === '' && k) st.top = k[1];
  let r = esc(ind) + (dash ? sp('t-pun', dash) : '');
  if (!k) return r + value(rest);
  const cls = ind === '' ? 't-top' : ind.length === 2 && !dash && st.top !== 'name' ? 't-svc' : 't-key';
  return r + sp(cls, k[1]) + sp('t-pun', ':') + value(k[3]);
}
function confLine(l) {
  if (/^\s*(#|;|\/\/)/.test(l)) return sp('t-com', l);
  if (/^\s*\[.*\]\s*$/.test(l)) return sp('t-top', l);
  const m = l.match(/^(\s*)([\w.\-]+)(\s*=\s*)(.*)$/);
  if (m) return esc(m[1]) + sp('t-key', m[2]) + sp('t-pun', m[3]) + value(m[4]);
  const d = l.match(/^(\s*)([a-z_]+)(\s+)(.*?)([;{]?)$/);
  if (d) return esc(d[1]) + sp('t-key', d[2]) + esc(d[3]) + value(d[4]) + sp('t-pun', d[5]);
  return esc(l);
}
export const jsonHtml = (t) => t.split(/("(?:[^"\\]|\\.)*"(?:\s*:)?|-?\b\d[\d.]*\b|\b(?:true|false|null)\b)/).map((p) => {
  if (/^".*:$/s.test(p)) return sp('t-key', p.slice(0, -1)) + sp('t-pun', ':');
  if (p.startsWith('"')) return sp('t-str', p);
  if (/^(-?\d|true|false|null)/.test(p)) return sp('t-num', p);
  return sp('t-pun', p);
}).join('');

export const kindOf = (path) => (/(^|\/)(docker-)?compose\.ya?ml$/.test(path) ? 'compose' : /\.ya?ml$/.test(path) ? 'yaml' : /\.json$/.test(path) ? 'json' : 'conf');

// onChange({ text, problems })
export function createEditor(host, { text = '', kind = 'compose', onChange, onSave, label = 'Compose file' }) {
  host.innerHTML = `<div class="ed"><div class="ed-in"><div class="ed-gut" aria-hidden="true"></div><div class="ed-body"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" aria-label="${esc(label)}"></textarea><ul class="ac" role="listbox" hidden></ul></div></div></div>`;
  const box = $('.ed', host), pre = $('pre', host), ta = $('textarea', host), gut = $('.ed-gut', host), ac = $('.ac', host);
  let problems = [], options = [], sel = 0, from = 0, escaped = false, cur = -1;
  ta.value = text;

  // swaps only the lines between the first and the last difference
  const redraw = (el, next) => {
    const old = el._lines ?? [];
    let a = 0, z = 0;
    while (a < old.length && a < next.length && old[a] === next[a]) a++;
    while (z < old.length - a && z < next.length - a && old.at(-1 - z) === next.at(-1 - z)) z++;
    for (let i = a; i < old.length - z; i++) el.children[a].remove();
    const mid = next.slice(a, next.length - z).join('');
    if (mid) el.children[a] ? el.children[a].insertAdjacentHTML('beforebegin', mid) : el.insertAdjacentHTML('beforeend', mid);
    el._lines = next;
  };
  const paint = () => {
    const v = ta.value, lines = v.split('\n');
    problems = kind === 'compose' ? lint(v) : kind === 'json' ? jsonProblems(v) : [];
    const byLine = new Map();
    for (const p of problems) if (!byLine.has(p.line)) byLine.set(p.line, p);
    const st = {};
    const html = lines.map((l, i) => {
      const html = kind === 'json' ? jsonHtml(l) : kind === 'conf' ? confLine(l) : yamlLine(l, st);
      const p = byLine.get(i);
      return `<div class="ln${p ? ' bad' : ''}">${p ? `<i style="left:${p.from}ch;width:${Math.max(1, p.to - p.from)}ch"></i>` : ''}${html || ' '}${p ? `<b>${esc(p.msg)}</b>` : ''}</div>`;
    });
    redraw(pre, html);
    redraw(gut, lines.map((_, i) => `<div class="${byLine.has(i) ? 'bad' : ''}">${i + 1}</div>`));
    pre.querySelector('.on')?.classList.remove('on'); gut.querySelector('.on')?.classList.remove('on');
    cur = -1;
    active();
    onChange?.({ text: v, problems });
  };
  const pos = () => {
    const before = ta.value.slice(0, ta.selectionStart).split('\n');
    return { line: before.length - 1, col: before.at(-1).length, head: before.at(-1) };
  };
  const active = () => {
    const l = document.activeElement === ta ? pos().line : -1;
    if (l === cur) return;
    pre.children[cur]?.classList.remove('on'); gut.children[cur]?.classList.remove('on');
    cur = l;
    pre.children[cur]?.classList.add('on'); gut.children[cur]?.classList.add('on');
  };
  const insert = (t, a = ta.selectionStart, b = ta.selectionEnd) => { ta.setSelectionRange(a, b); document.execCommand('insertText', false, t); };

  // ---- autocomplete ----
  const hide = () => { ac.hidden = true; options = []; };
  const suggest = (force) => {
    if (kind !== 'compose') return;
    const { line, col, head } = pos();
    const after = ta.value.slice(ta.selectionStart).split('\n')[0];
    if (after.trim()) return hide();
    const vm = head.match(/^\s+([\w]+):\s+(\S*)$/);
    let list, word;
    if (vm && VALUES[vm[1]]) { word = vm[2]; list = VALUES[vm[1]].map((k) => [k, '', k]); }
    else {
      const km = head.match(/^(\s*)([\w]*)$/);
      if (!km || (!km[2] && !force)) return hide();
      word = km[2];
      const depth = km[1].length;
      if (depth === 0) list = Object.entries(TOP);
      else if (depth === 4) list = Object.entries(SVC);
      else return hide();
      const lists = MUST_LIST;
      list = list.map(([k, d]) => [k, d, lists.has(k) || ['depends_on', 'env_file', 'extra_hosts'].includes(k) ? `${k}:\n${' '.repeat(depth + 2)}- ` : ['services', 'volumes', 'networks', 'configs', 'secrets', 'environment', 'healthcheck', 'deploy', 'labels', 'logging'].includes(k) ? `${k}:\n${' '.repeat(depth + 2)}` : `${k}: `]);
    }
    options = list.filter(([k]) => k.startsWith(word) && k !== word).slice(0, 7);
    if (!options.length) return hide();
    from = ta.selectionStart - word.length;
    sel = 0;
    ac.style.setProperty('--c', col - word.length);
    ac.style.setProperty('--l', line);
    ac.innerHTML = options.map(([k, d], i) => `<li role="option" aria-selected="${i === 0}"><span><b>${esc(word)}</b>${esc(k.slice(word.length))}</span><em>${esc(d)}</em></li>`).join('');
    ac.hidden = false;
    // open upwards when there is no room below
    const r = box.getBoundingClientRect(), lh = 22;
    ac.classList.toggle('up', ac.getBoundingClientRect().bottom > r.bottom - 4 && (line * lh - box.scrollTop) > ac.offsetHeight);
  };
  const take = (i) => { const o = options[i]; const a = from; hide(); if (!o) return; insert(o[2], a, ta.selectionStart); if (/\n|: $/.test(o[2])) suggest(); };
  const move = (d) => { sel = (sel + d + options.length) % options.length; [...ac.children].forEach((x, i) => x.setAttribute('aria-selected', i === sel)); };
  ac.addEventListener('pointerdown', (e) => { e.preventDefault(); const li = e.target.closest('li'); if (li) take([...ac.children].indexOf(li)); });

  // the line being typed is not marked wrong until you pause
  let calm = 0;
  ta.addEventListener('input', () => {
    box.classList.add('typing'); clearTimeout(calm); calm = setTimeout(() => box.classList.remove('typing'), 700);
    paint(); suggest();
  });
  ta.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave?.(); return; }
    if (e.ctrlKey && e.key === ' ') { e.preventDefault(); suggest(true); return; }
    if (!ac.hidden) {
      if (e.key === 'ArrowDown') { e.preventDefault(); return move(1); }
      if (e.key === 'ArrowUp') { e.preventDefault(); return move(-1); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return take(sel); }
      if (e.key === 'Escape') { e.preventDefault(); return hide(); }
    }
    if (e.key === 'Escape') { escaped = true; return; } // then Tab leaves the editor
    if (e.key === 'Tab' && !escaped && !e.shiftKey) { e.preventDefault(); insert('  '); }
    if (e.key === 'Enter' && kind !== 'conf') {
      e.preventDefault();
      const { head } = pos();
      const ind = head.match(/^\s*/)[0];
      insert('\n' + ind + (/:\s*$/.test(head) || /[{[]\s*$/.test(head) ? '  ' : /^\s*- \S/.test(head) ? '- ' : ''));
    }
    escaped = false;
  });
  ta.addEventListener('blur', () => { hide(); active(); });
  for (const ev of ['focus', 'keyup', 'pointerup']) ta.addEventListener(ev, active);
  paint();
  return {
    get text() { return ta.value; },
    set text(v) { ta.value = v; paint(); },
    get problems() { return problems; },
    focus: () => ta.focus({ preventScroll: true }),
    goto(line) {
      const at = ta.value.split('\n').slice(0, line + 1).join('\n').length;
      ta.focus({ preventScroll: true }); ta.setSelectionRange(at, at); active();
      pre.children[line]?.scrollIntoView({ block: 'center' });
    },
  };
}
function jsonProblems(v) {
  try { JSON.parse(v); return []; } catch (e) {
    const at = +(e.message.match(/position (\d+)/)?.[1] ?? v.length);
    const line = Math.min(v.slice(0, at).split('\n').length, v.split('\n').length) - 1;
    const l = v.split('\n')[line];
    return [{ line, from: Math.max(0, l.search(/\S/)), to: Math.max(1, l.length), msg: 'Not valid JSON' }];
  }
}
