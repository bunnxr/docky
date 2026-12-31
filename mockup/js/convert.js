// docker run -> compose. A light version, good enough to judge the screen.

function split(text) {
  const out = [];
  let cur = '', q = '', any = false;
  const t = text.replace(/\\\r?\n/g, ' ');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === q) q = ''; else if (c === '\\' && q === '"') cur += t[++i] ?? ''; else cur += c; }
    else if (c === '"' || c === "'") { q = c; any = true; }
    else if (/\s/.test(c)) { if (cur || any) out.push(cur); cur = ''; any = false; }
    else if (c === '\\') cur += t[++i] ?? '';
    else cur += c;
  }
  if (cur || any) out.push(cur);
  return out;
}

const alias = { p: 'publish', v: 'volume', e: 'env', l: 'label', u: 'user', w: 'workdir', h: 'hostname', m: 'memory', d: 'detach', i: 'interactive', t: 'tty', net: 'network' };
const bools = new Set(['detach', 'interactive', 'tty', 'rm', 'privileged', 'init', 'read-only', 'publish-all', 'P']);
const lists = { publish: 'ports', volume: 'volumes', env: 'environment', label: 'labels', 'env-file': 'env_file', 'cap-add': 'cap_add', 'cap-drop': 'cap_drop', device: 'devices', dns: 'dns', 'add-host': 'extra_hosts', 'security-opt': 'security_opt', expose: 'expose', tmpfs: 'tmpfs', 'group-add': 'group_add' };
const scalars = { name: 'container_name', restart: 'restart', user: 'user', workdir: 'working_dir', hostname: 'hostname', memory: 'mem_limit', cpus: 'cpus', 'shm-size': 'shm_size', entrypoint: 'entrypoint', pid: 'pid', ipc: 'ipc', runtime: 'runtime', 'stop-timeout': 'stop_grace_period', platform: 'platform', 'mac-address': 'mac_address', 'health-cmd': null };
const why = {
  rm: 'Compose removes containers with "down", so there is nothing to set.',
  'publish-all': 'Compose needs each port written out.',
  link: 'Services in one compose file already reach each other by name.',
};

export function convert(text) {
  const w = split(text.trim());
  const warn = [];
  if (!w.length) return { yaml: '', name: '', warn, empty: true };
  let i = w[0] === 'sudo' ? 1 : 0;
  if (w[i] === 'docker') i++;
  if (w[i] === 'container') i++;
  if (w[i] !== 'run' && w[i] !== 'create') return { yaml: '', name: '', warn, error: 'This should start with "docker run".' };
  i++;
  const o = {};
  let network = '';
  const set = (flag, val) => {
    if (flag === 'detach') return;
    if (flag === 'interactive') o.stdin_open = true;
    else if (flag === 'tty') o.tty = true;
    else if (flag === 'privileged' || flag === 'init') o[flag] = true;
    else if (flag === 'read-only') o.read_only = true;
    else if (flag === 'network') { if (/^(host|none|bridge|container:.*)$/.test(val)) o.network_mode = val; else network = val; }
    else if (flag === 'gpus') o.gpus = val;
    else if (lists[flag]) (o[lists[flag]] ??= []).push(val);
    else if (scalars[flag]) o[scalars[flag]] = flag === 'stop-timeout' ? `${val}s` : val;
    else warn.push({ flag: `--${flag}${val && val !== true ? ` ${val}` : ''}`, why: why[flag] ?? 'No compose setting for this one, so it was left out.' });
  };
  for (; i < w.length; i++) {
    const a = w[i];
    if (!a.startsWith('-')) break;
    if (a.startsWith('--')) {
      const [k, ...rest] = a.slice(2).split('=');
      const flag = alias[k] ?? k;
      if (bools.has(flag)) set(flag, true);
      else set(flag, rest.length ? rest.join('=') : w[++i] ?? '');
    } else {
      const chars = a.slice(1);
      for (let c = 0; c < chars.length; c++) {
        const flag = alias[chars[c]] ?? (chars[c] === 'P' ? 'publish-all' : chars[c]);
        if (bools.has(flag)) { set(flag, true); continue; }
        const rest = chars.slice(c + 1).replace(/^=/, '');
        set(flag, rest || (w[++i] ?? ''));
        break;
      }
    }
  }
  const image = w[i++];
  if (!image) return { yaml: '', name: '', warn, error: 'No image name found yet.' };
  const command = w.slice(i);
  const name = (o.container_name || image.split('/').pop().split(/[:@]/)[0]).toLowerCase().replace(/[^a-z0-9_-]/g, '-');

  const q = (v) => (/^[\w./$~][\w./@:${}=,+ -]*$/.test(v) && !/^(true|false|yes|no|on|off|null|[\d.]+)$/i.test(v) && !/: |:$| #/.test(v) ? v : JSON.stringify(v));
  let y = `services:\n  ${name}:\n    image: ${q(image)}\n`;
  const order = ['container_name', 'hostname', 'restart', 'network_mode', 'ports', 'environment', 'env_file', 'volumes', 'devices'];
  const keys = [...order.filter((k) => k in o), ...Object.keys(o).filter((k) => !order.includes(k))];
  for (const k of keys) {
    const v = o[k];
    if (k === 'environment') {
      y += '    environment:\n';
      for (const e of v) { const [a, ...b] = e.split('='); y += b.length ? `      ${a}: ${q(b.join('='))}\n` : `      ${a}:\n`; }
    } else if (Array.isArray(v)) y += `    ${k}:\n` + v.map((x) => `      - ${k === 'ports' ? JSON.stringify(x) : q(x)}\n`).join('');
    else y += `    ${k}: ${v === true ? 'true' : q(String(v))}\n`;
  }
  if (command.length) y += `    command: ${command.length > 1 ? JSON.stringify(command).replace(/,/g, ', ') : q(command[0])}\n`;
  if (network) y += `    networks:\n      - ${network}\n\nnetworks:\n  ${network}:\n    external: true\n`;
  const named = (o.volumes ?? []).map((v) => v.split(':')).filter((p) => p.length > 1 && !/^[./~$]/.test(p[0])).map((p) => p[0]);
  if (named.length) y += '\nvolumes:\n' + [...new Set(named)].map((v) => `  ${v}:\n`).join('');
  return { yaml: y, name, warn };
}
