// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// The editor: CodeMirror with only the parts Docky needs
import { EditorState, StateEffect, StateField, RangeSetBuilder } from '@codemirror/state';
import { EditorView, Decoration, ViewPlugin, WidgetType, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, indentWithTab, toggleTabFocusMode } from '@codemirror/commands';
import { indentUnit, syntaxHighlighting, StreamLanguage, indentOnInput, bracketMatching, HighlightStyle } from '@codemirror/language';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { search, searchKeymap } from '@codemirror/search';
import { yaml } from '@codemirror/lang-yaml';
import { json } from '@codemirror/lang-json';
import { tags as t } from '@lezer/highlight';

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


// "Unknown key prots." gets the key that was meant
const better = (p) => { const k = /^Unknown key (\S+)\.$/.exec(p.message)?.[1], g = k && near(k, [...Object.keys(SVC), ...Object.keys(TOP)]); return g ? { ...p, message: `Unknown key ${k}, did you mean ${g}?` } : p; };

const colours = syntaxHighlighting(HighlightStyle.define([
  { tag: [t.propertyName, t.definition(t.propertyName), t.attributeName, t.keyword, t.tagName], class: 't-key' },
  { tag: [t.string, t.special(t.string)], class: 't-str' },
  { tag: [t.number, t.bool, t.null, t.atom], class: 't-num' },
  { tag: [t.comment, t.meta], class: 't-com' },
  { tag: [t.content], class: 't-val' },
  { tag: [t.variableName, t.labelName], class: 't-var' },
  { tag: [t.heading, t.typeName], class: 't-top' },
  { tag: [t.punctuation, t.separator, t.squareBracket, t.brace, t.operator], class: 't-pun' },
]));
// On top of that: main keys, service names and variables, only in the lines on the screen
const TOPK = Decoration.mark({ class: 't-top' }), SVCK = Decoration.mark({ class: 't-svc' }), VARK = Decoration.mark({ class: 't-var' });
const marks = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = this.make(v); }
  update(u) { if (u.docChanged || u.viewportChanged) this.decorations = this.make(u.view); }
  make(view) {
    const b = new RangeSetBuilder(), doc = view.state.doc;
    for (const { from, to } of view.visibleRanges) for (let n = doc.lineAt(from).number, end = doc.lineAt(to).number; n <= end; n++) {
      const l = doc.line(n), k = /^( *)([^\s#:][^:#]*):(?=\s|$)/.exec(l.text), deep = k?.[1].length;
      if (k && (deep === 0 || (deep === 2 && k[2][0] !== '-'))) b.add(l.from + deep, l.from + deep + k[2].length, deep ? SVCK : TOPK);
      const from2 = k ? k[0].length : 0, c = l.text.search(/(^|\s)#/);
      for (const m of l.text.matchAll(/\$\{[^}]*\}|(?<!\$)\$\w+/g)) if (m.index >= from2 && (c < 0 || m.index < c)) b.add(l.from + m.index, l.from + m.index + m[0].length, VARK);
    }
    return b.finish();
  }
}, { decorations: (v) => v.decorations });

// Problems: a red line under the text and the words behind it
class Words extends WidgetType { constructor(p) { super(); this.p = p; } eq(o) { return o.p.message === this.p.message; } toDOM() { const b = document.createElement('b'); b.className = `lnp ${this.p.severity}`; b.textContent = this.p.message; return b; } }
const setProblems = StateEffect.define();
const shown = StateField.define({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes);
    for (const e of tr.effects) if (e.is(setProblems)) {
      const doc = tr.state.doc, seen = new Set(), list = [];
      for (const p of e.value) {
        if (!p.line || seen.has(p.line) || p.line > doc.lines) continue;
        seen.add(p.line);
        const l = doc.line(p.line), a = l.from + Math.max(0, l.text.search(/\S/)), z = l.from + l.text.trimEnd().length;
        if (z > a) list.push(Decoration.mark({ class: `lnu ${p.severity}` }).range(a, z));
        list.push(Decoration.widget({ widget: new Words(p), side: 1 }).range(l.to));
      }
      d = Decoration.set(list, true);
    }
    return d;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function complete(ctx) {
  const line = ctx.state.doc.lineAt(ctx.pos), head = line.text.slice(0, ctx.pos - line.from);
  if (line.text.slice(ctx.pos - line.from).trim()) return null;
  const vm = head.match(/^\s+(\w+):\s+(\S*)$/);
  if (vm && VALUES[vm[1]]) return { from: ctx.pos - vm[2].length, options: VALUES[vm[1]].map((label) => ({ label })), validFor: /^\S*$/ };
  const km = head.match(/^( *)(\w*)$/);
  if (!km || (!km[2] && !ctx.explicit)) return null;
  const deep = km[1].length, top = deep === 0, unit = 2;
  if (!top && deep !== 2 * unit) return null;
  if (!top) { let n = line.number; while (--n > 0 && !/^\S/.test(ctx.state.doc.line(n).text)); if (n < 1 || !/^services:/.test(ctx.state.doc.line(n).text)) return null; }
  const pad = ' '.repeat(deep + unit), lists = new Set([...MUST_LIST, 'depends_on', 'env_file', 'extra_hosts']), maps = new Set(['services', 'volumes', 'networks', 'configs', 'secrets', 'environment', 'healthcheck', 'deploy', 'labels', 'logging', 'sysctls', 'ulimits', 'build']);
  return { from: ctx.pos - km[2].length, validFor: /^\w*$/, options: Object.entries(top ? TOP : SVC).map(([label, detail]) => ({ label, detail, apply: !top && lists.has(label) ? `${label}:\n${pad}- ` : maps.has(label) ? `${label}:\n${pad}` : `${label}: ` })) };
}

export const kindOf = (path) => { const n = path.split('/').pop().toLowerCase(); return /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(n) ? 'compose' : /\.ya?ml$/.test(n) ? 'yaml' : /\.json$/.test(n) ? 'json' : /^dockerfile|\.dockerfile$/.test(n) ? 'docker' : /\.(sh|bash)$/.test(n) ? 'shell' : /\.toml$/.test(n) ? 'toml' : /nginx|\.conf$/.test(n) ? 'nginx' : /\.(env|ini|properties|cfg)$|^\.env/.test(n) ? 'conf' : 'text'; };
const old = { docker: () => import('@codemirror/legacy-modes/mode/dockerfile').then((m) => m.dockerFile), shell: () => import('@codemirror/legacy-modes/mode/shell').then((m) => m.shell), toml: () => import('@codemirror/legacy-modes/mode/toml').then((m) => m.toml), nginx: () => import('@codemirror/legacy-modes/mode/nginx').then((m) => m.nginx), conf: () => import('@codemirror/legacy-modes/mode/properties').then((m) => m.properties) };

// check(text) asks the server; it is called a moment after the typing stops
export async function createEditor(host, { text = '', kind = 'compose', onChange, onSave, check, label = 'Compose file' }) {
  const lang = kind === 'compose' || kind === 'yaml' ? [yaml(), marks] : kind === 'json' ? json() : old[kind] ? StreamLanguage.define(await old[kind]()) : [];
  let problems = [], waiting = !!check, timer = 0, turn = 0;
  const look = async () => {
    const n = ++turn, now = view.state.doc.toString();
    try { const l = (await check(now)).map(better); if (n !== turn) return; problems = l; } catch { if (n !== turn) return; problems = []; }
    waiting = false;
    view.dispatch({ effects: setProblems.of(problems) });
    onChange?.(now);
  };
  const ask = (ms) => { if (!check) return; waiting = true; turn++; clearTimeout(timer); timer = setTimeout(look, ms); };
  const view = new EditorView({
    parent: host,
    state: EditorState.create({ doc: text, extensions: [
      lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), history(), drawSelection({ cursorBlinkRate: 1060 }), indentOnInput(), bracketMatching(), closeBrackets(), indentUnit.of('  '), EditorState.tabSize.of(2), colours, lang, shown, search({ top: true }),
      kind === 'compose' ? autocompletion({ override: [complete], icons: false, maxRenderedOptions: 30 }) : autocompletion({ override: [] }),
      keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => { onSave?.(); return true; } }, { key: 'Escape', run: (v) => { toggleTabFocusMode(v); setTimeout(() => v.setTabFocusMode(false), 2000); return false; } }, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': label, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
      EditorView.updateListener.of((u) => { if (!u.docChanged) return; if (problems.length) problems = problems.filter((p) => p.line && p.line < u.state.doc.lineAt(u.state.selection.main.head).number); ask(500); onChange?.(u.state.doc.toString()); }),
      EditorView.theme({}, { dark: true }),
    ] }),
  });
  if (check) ask(text.trim() ? 0 : 500);
  return {
    get text() { return view.state.doc.toString(); },
    set text(v) { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v } }); ask(0); },
    get problems() { return problems.filter((p) => p.severity === 'error'); },
    get notes() { return problems.filter((p) => p.severity !== 'error'); },
    get waiting() { return waiting; },
    recheck: () => ask(0),
    focus: () => view.focus(),
    goto(line) { const l = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines)); view.dispatch({ selection: { anchor: l.to }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) }); view.focus(); },
    destroy() { clearTimeout(timer); turn++; view.destroy(); },
  };
}
