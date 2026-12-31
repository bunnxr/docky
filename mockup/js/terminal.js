// A light stand-in for xterm.js that answers a few commands.
import { $, esc } from './ui.js';

const c = (cls, t) => `<span class="${cls}">${esc(t)}</span>`;
const id = (name) => { let h = 7; for (const ch of name) h = (h * 33 + ch.charCodeAt(0)) >>> 0; return (h.toString(16) + 'a3f09c71e2b4').slice(0, 12); };

export function mountShell(host, stack, svc, start) {
  if (svc.state !== 'running') {
    host.innerHTML = `<p class="empty">${esc(svc.name)} is not running, so there is no shell to open. ${stack.broken ? '' : '<button class="link">Start it</button>'}</p>`;
    const b = $('button', host); if (b) b.onclick = start;
    return () => {};
  }
  const box = id(stack.name + svc.name);
  host.innerHTML = `<div class="tools"><div class="seg" role="group" aria-label="Shell"><button data-sh="bash" aria-pressed="true">bash</button><button data-sh="sh" aria-pressed="false">sh</button></div>
    <code class="run">docker exec -it ${esc(cname(stack, svc))} <span data-shn>bash</span></code></div>
    <div class="term" tabindex="-1" role="application" aria-label="Terminal"><div class="scr"></div><textarea tabindex="-1" aria-label="Terminal input" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea></div>
    <div class="keys" role="group" aria-label="Keys a phone keyboard lacks">${[['Escape', 'Esc'], ['Tab', 'Tab'], ['ctrl', 'Ctrl'], ['ArrowLeft', '\u2190', 'Left'], ['ArrowUp', '\u2191', 'Up'], ['ArrowDown', '\u2193', 'Down'], ['ArrowRight', '\u2192', 'Right']].map(([k, t, l]) => `<button data-key="${k}" ${l ? `aria-label="${l}"` : ''} ${k === 'ctrl' ? 'aria-pressed="false"' : ''}>${t}</button>`).join('')}</div>`;
  const scr = $('.scr', host), ta = $('textarea', host), term = $('.term', host);
  // Only a touch screen needs a real text box, for its keyboard. On a PC the shell itself takes the keys:
  // Windows' text cursor indicator draws a dot on any focused text box, even an invisible one off the screen.
  const touch = matchMedia('(pointer: coarse)').matches, field = touch ? ta : term;
  field.tabIndex = 0;
  const focus = () => field.focus({ preventScroll: true });
  let cwd = '/app', line = '', caret = 0, hist = [], hi = 0, shell = 'bash', over = false, live = 0;
  const dirs = { '/': ['app', 'bin', 'config', 'data', 'etc', 'proc', 'tmp', 'usr', 'var'], '/app': ['dist', 'node_modules', 'package.json', 'start.sh'], '/config': ['settings.conf', 'logs'], '/data': ['library', 'thumbs', 'upload', 'backups'], '/app/dist': ['main.js', 'services'] };
  const isFile = (n) => /\./.test(n);
  const prompt = () => (shell === 'bash' ? `${c('a-g', `root@${box}`)}:${c('a-b', cwd)}# ` : `${esc(cwd)} # `);
  const cursorLine = () => {
    const at = line[caret] ?? ' ';
    return over ? '' : `<div class="cl">${live ? '' : prompt() + esc(line.slice(0, caret))}<span class="cur">${live ? ' ' : esc(at)}</span>${live ? '' : esc(line.slice(caret + 1))}</div>`;
  };
  const draw = () => { $('.cl', scr)?.remove(); scr.insertAdjacentHTML('beforeend', cursorLine()); term.scrollTop = term.scrollHeight; };
  const print = (html) => { $('.cl', scr)?.remove(); scr.insertAdjacentHTML('beforeend', `<div>${html || ' '}</div>`); };
  const resolve = (p) => { if (!p || p === '~') return '/'; const parts = (p.startsWith('/') ? p : `${cwd}/${p}`).split('/').filter(Boolean); const o = []; for (const x of parts) { if (x === '..') o.pop(); else if (x !== '.') o.push(x); } return '/' + o.join('/'); };

  const cmds = {
    help: () => `Try: ls, cd, pwd, cat package.json, ps, env, df -h, top, ping, whoami, uname -a, clear, exit`,
    ls: (a) => {
      const long = a.some((x) => /^-\w*l/.test(x));
      const p = resolve(a.find((x) => !x.startsWith('-')) ?? '.');
      const d = dirs[p];
      if (!d) return `ls: cannot access '${esc(p)}': No such file or directory`;
      const show = (n) => (isFile(n) ? (n.endsWith('.sh') ? c('a-g', n) : esc(n)) : c('a-b', n));
      return long ? [`total ${d.length * 4}`, ...d.map((n) => `${isFile(n) ? '-rw-r--r--' : 'drwxr-xr-x'} 1 root root ${String(isFile(n) ? 1482 : 4096).padStart(5)} Dec 28 09:14 ${show(n)}`)].join('\n') : d.map(show).join('  ');
    },
    pwd: () => esc(cwd), whoami: () => 'root', hostname: () => box,
    cd: (a) => { const p = resolve(a[0]); if (!dirs[p]) return `bash: cd: ${esc(a[0])}: No such file or directory`; cwd = p; return null; },
    uname: (a) => (a[0] ? `Linux ${box} 6.12.43 #1 SMP x86_64 GNU/Linux` : 'Linux'),
    date: () => new Date().toString().replace(/ \(.*/, ''),
    echo: (a) => esc(a.join(' ').replace(/["']/g, '')),
    cat: (a) => {
      if (/package\.json$/.test(a[0] ?? '')) return `{\n  ${c('a-b', '"name"')}: ${c('a-g', `"${svc.name}"`)},\n  ${c('a-b', '"private"')}: ${c('a-y', 'true')},\n  ${c('a-b', '"main"')}: ${c('a-g', '"dist/main.js"')}\n}`;
      if (/os-release$/.test(a[0] ?? '')) return 'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nVERSION_ID="12"';
      if (/settings\.conf$/.test(a[0] ?? '')) return '# settings\nlog_level = info\nbind = 0.0.0.0';
      return `cat: ${esc(a[0] ?? '')}: No such file or directory`;
    },
    ps: () => `${c('a-w', 'PID   USER     TIME  COMMAND')}\n    1 root      4:12 tini -- /app/start.sh\n    7 root     38:51 ${esc(svc.name)}\n   61 root      0:00 ${shell}\n   74 root      0:00 ps`,
    top: () => cmds.ps(),
    env: () => `HOSTNAME=${box}\nTZ=Etc/UTC\nPATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\nHOME=/root\nPWD=${esc(cwd)}`,
    df: () => `${c('a-w', 'Filesystem      Size  Used Avail Use% Mounted on')}\noverlay         468G  267G  201G  58% /\ntmpfs            64M     0   64M   0% /dev\n/dev/nvme0n1p2  468G  267G  201G  58% /data`,
    clear: () => { scr.innerHTML = ''; return null; },
    exit: () => { over = true; return `exit\n${c('a-d', 'Session closed. Press Enter to open a new one.')}`; },
  };
  const run = (text) => {
    print(prompt() + esc(text));
    line = ''; caret = 0;
    const [name, ...a] = text.trim().split(/\s+/);
    if (!name) return draw();
    hist.push(text); hi = hist.length;
    if (name === 'ping') {
      const h = a.find((x) => !x.startsWith('-')) ?? 'database';
      print(`PING ${esc(h)} (172.20.0.3): 56 data bytes`);
      let i = 0;
      live = setInterval(() => { print(`64 bytes from 172.20.0.3: seq=${i} ttl=64 time=${(0.06 + Math.random() / 9).toFixed(3)} ms`); draw(); if (++i > 3) { clearInterval(live); live = 0; draw(); } }, 450);
      return draw();
    }
    const out = cmds[name] ? cmds[name](a) : `${shell}: ${esc(name)}: command not found`;
    if (out != null) print(out);
    draw();
  };
  // The key bar on phones. Ctrl stays on for the next key only.
  const ctrlKey = $('[data-key=ctrl]', host);
  const setCtrl = (on) => ctrlKey.setAttribute('aria-pressed', on);
  const press = (key) => { const c = ctrlKey.getAttribute('aria-pressed') === 'true'; setCtrl(false); ta.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: c, bubbles: true, cancelable: true })); };
  $('.keys', host).addEventListener('pointerdown', (e) => e.preventDefault()); // keeps the keyboard open
  $('.keys', host).addEventListener('click', (e) => { const k = e.target.closest('[data-key]')?.dataset.key; if (!k) return; k === 'ctrl' ? setCtrl(ctrlKey.getAttribute('aria-pressed') !== 'true') : press(k); focus(); });
  ta.addEventListener('input', () => {
    if (ctrlKey.getAttribute('aria-pressed') === 'true' && ta.value) { const k = ta.value.at(-1); ta.value = ''; return press(k); }
    const t = ta.value; ta.value = '';
    insert(t);
  });
  const insert = (t) => {
    if (live || over) return;
    const parts = t.split('\n');
    parts.forEach((p, i) => { line = line.slice(0, caret) + p + line.slice(caret); caret += p.length; if (i < parts.length - 1) run(line); });
    draw();
  };
  term.addEventListener('paste', (e) => { if (e.target === ta) return; e.preventDefault(); insert(e.clipboardData.getData('text').replace(/\r\n?/g, '\n')); });
  term.addEventListener('keydown', (e) => {
    const k = e.key;
    // accents and Chinese, Japanese or Korean typing do need the text box
    if (e.target !== ta && (k === 'Dead' || k === 'Process')) return ta.focus({ preventScroll: true });
    if (e.target !== ta && k.length === 1 && (e.getModifierState('AltGraph') || !(e.ctrlKey || e.metaKey || e.altKey))) { e.preventDefault(); return insert(k); }
    if (e.ctrlKey && k.toLowerCase() === 'c' && !getSelection().toString()) { e.preventDefault(); if (live) { clearInterval(live); live = 0; print('^C'); } else { print(prompt() + esc(line) + '^C'); line = ''; caret = 0; } return draw(); }
    if (e.ctrlKey && k.toLowerCase() === 'l') { e.preventDefault(); scr.innerHTML = ''; return draw(); }
    if (over && k === 'Enter') { e.preventDefault(); over = false; scr.innerHTML = ''; return draw(); }
    if (live || over) return;
    const go = {
      Enter: () => run(line),
      Backspace: () => { if (caret) { line = line.slice(0, caret - 1) + line.slice(caret); caret--; } },
      Delete: () => { line = line.slice(0, caret) + line.slice(caret + 1); },
      ArrowLeft: () => { caret = Math.max(0, caret - 1); }, ArrowRight: () => { caret = Math.min(line.length, caret + 1); },
      Home: () => { caret = 0; }, End: () => { caret = line.length; },
      ArrowUp: () => { if (hi > 0) line = hist[--hi]; caret = line.length; },
      ArrowDown: () => { line = hist[++hi] ?? ''; hi = Math.min(hi, hist.length); caret = line.length; },
    }[k];
    if (go) { e.preventDefault(); go(); draw(); }
    // Tab completes a half-typed name; on an empty line it moves on as usual
    if (k === 'Tab' && line && !e.shiftKey) {
      e.preventDefault();
      const word = line.split(' ').at(-1);
      const hit = (line.includes(' ') ? dirs[cwd] ?? [] : Object.keys(cmds)).filter((x) => x.startsWith(word));
      if (hit.length === 1) { line = line.slice(0, line.length - word.length) + hit[0] + (line.includes(' ') && !isFile(hit[0]) ? '/' : ' '); caret = line.length; }
      draw();
    }
  });
  term.addEventListener('click', () => { if (!getSelection().toString()) focus(); });
  host.querySelectorAll('[data-sh]').forEach((b) => (b.onclick = () => {
    shell = b.dataset.sh; over = false; line = ''; caret = 0; scr.innerHTML = '';
    host.querySelectorAll('[data-sh]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    $('[data-shn]', host).textContent = shell;
    draw(); focus();
  }));
  draw();
  if (matchMedia('(hover: hover)').matches) focus();
  return () => clearInterval(live);
}
export const cname = (stack, svc) => (stack.services.length === 1 ? svc.name : `${stack.name}-${svc.name}`);
