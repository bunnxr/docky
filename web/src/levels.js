// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// Finds the level of a log line with fixed rules. What no rule knows gets no level: nothing is guessed.
const words = { error: 'error', err: 'error', e: 'error', fatal: 'error', ftl: 'error', critical: 'error', crit: 'error', crt: 'error', panic: 'error', alert: 'error', emerg: 'error', emergency: 'error', severe: 'error', fail: 'error', warning: 'warn', warn: 'warn', wrn: 'warn', w: 'warn', info: 'info', inf: 'info', i: 'info', information: 'info', notice: 'info', log: 'info', debug: 'debug', dbg: 'debug', d: 'debug', trace: 'debug', trc: 'debug', verbose: 'debug', vrb: 'debug', fine: 'debug' };
const ansi = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;
export const clean = (s) => (s.includes('\x1b') ? s.replace(ansi, '') : s);
const word = (w) => (typeof w === 'string' ? words[w.toLowerCase()] : undefined);
const num = (n) => (n >= 50 ? 'error' : n >= 40 ? 'warn' : n >= 30 ? 'info' : 'debug');
const code = (n) => (n >= 500 && n < 600 ? 'error' : n >= 400 && n < 500 ? 'warn' : n >= 100 && n < 400 ? 'info' : '');

export function parse(text) {
  const t = text.trim();
  if (t[0] !== '{' || t.at(-1) !== '}') return null;
  try { const j = JSON.parse(t); return j && typeof j === 'object' ? j : null; } catch { return null; }
}
export function levelOf(text, json = parse(text)) {
  if (json) {
    const l = json.level ?? json.severity ?? json.lvl ?? json.Level ?? json.levelname ?? json['log.level'] ?? json['@l'] ?? json.log?.level;
    const a = typeof l === 'number' ? num(l) : /^\d+$/.test(l) ? num(+l) : word(l);
    return a ?? code(+(json.status ?? json.statusCode ?? 0)) ?? '';
  }
  const s = clean(text), head = s.slice(0, 90);
  let m = /(?:^|[\s,{])"?(?:level|lvl|severity|loglevel)"?[=:]\s*"?([A-Za-z]+)"?/.exec(s);
  if (m && word(m[1])) return word(m[1]);
  if (/^(?:panic:|fatal(?: error)?:|Traceback \(most recent call last\)|Exception in thread|Unhandled|Uncaught|FATAL|Segmentation fault)/i.test(s)) return 'error';
  // in brackets, in any case: [error], [E], <warn>, (INFO)
  m = /[[<(]\s*(error|err|e|fatal|ftl|critical|crit|crt|panic|alert|emerg|severe|warning|warn|wrn|w|info|inf|i|information|notice|debug|dbg|d|trace|trc|verbose|vrb)\s*(?:[\])>]|[:/|]\w)/i.exec(head);
  if (m) return word(m[1]);
  // as a word of its own, in capitals; not inside a name such as ERROR_LOG or error.log
  m = /(?:^|[\s|:\-\]])(ERROR|ERR|FATAL|CRITICAL|CRIT|PANIC|SEVERE|WARNING|WARN|WRN|INFO|INF|NOTICE|DEBUG|DBG|TRACE|LOG)(?=$|[\s|:\]])(?!=)/.exec(head);
  if (m) return word(m[1]);
  // at the very start, or right after the time: "error: no space", "2024-01-01 10:00:00 warn something"
  m = /^(?:[\d\-/.:,TZ+\s[\]]{8,40}\s?)?(error|fatal|critical|warning|warn|info|debug|trace)(?::\s|\s{2,}|\t|\s-\s|\s\|)/i.exec(s);
  if (m) return word(m[1]);
  m = /^(?:[\w.]*(?:Error|Exception)): /.exec(s);
  if (m) return 'error';
  // access logs: the code after the quoted request
  m = /"(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|CONNECT|PROPFIND)[^"]*"\s+(\d{3})\b/.exec(s) ?? /(?:^|\s)status[=:]"?(\d{3})\b/.exec(s);
  return m ? code(+m[1]) : '';
}
// Does this line belong to the error above it?
const own = /^\s*(?:\[?\d{4}[-/]\d\d[-/]\d\d|\[?\d\d:\d\d:\d\d|\w{3} +\d{1,2} \d\d:\d\d|time=)/;
export function belongs(text, state) {
  const s = clean(text);
  if (own.test(s)) return false;
  if (/^(?:\s+\S|at |Caused by:|caused by:|File "|goroutine |\.\.\.|During handling of|Traceback|The above exception|created by |exit status |\})/.test(s) || (state.trace && s === '')) { if (/^\s+File "|Traceback/.test(s)) state.py = true; if (/^goroutine /.test(s)) state.go = true; return true; }
  if (state.go && /^(?:[\w./*()-]+\(.*\)|created by .*)$/.test(s)) return true;
  // the last line of a Python traceback
  if (state.py && /^[\w.]+(?:Error|Exception|Interrupt|Exit|Warning)?(?::|$)/.test(s)) { state.py = false; return true; }
  return false;
}
// Colour codes become classes. Everything else is made safe as text.
const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function colour(text) {
  if (!text.includes('\x1b')) return esc(text);
  let out = '', at = 0, fg = '', bold = false;
  const put = (t) => { if (t) out += fg || bold ? `<span class="${fg}${bold ? ' b' : ''}">${esc(t)}</span>` : esc(t); };
  for (const m of text.matchAll(ansi)) {
    put(text.slice(at, m.index)); at = m.index + m[0].length;
    if (!m[0].endsWith('m') || m[0][1] !== '[') continue;
    const p = m[0].slice(2, -1).split(';').map(Number);
    for (let i = 0; i < p.length; i++) {
      const n = p[i];
      if (n === 0) { fg = ''; bold = false; } else if (n === 1) bold = true; else if (n === 22) bold = false; else if (n === 39) fg = '';
      else if (n >= 30 && n <= 37) fg = `a${n - 30}`; else if (n >= 90 && n <= 97) fg = `a${n - 90}`;
      else if (n === 38 || n === 48) { if (p[i + 1] === 5) { if (n === 38 && p[i + 2] < 16) fg = `a${p[i + 2] % 8}`; i += 2; } else if (p[i + 1] === 2) i += 4; }
    }
  }
  put(text.slice(at));
  return out;
}
