// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// node --test web/src
import test from 'node:test';
import assert from 'node:assert/strict';
import { levelOf, belongs, colour } from './levels.js';

test('levels', () => {
  for (const [line, want] of [
    ['2024-01-01 10:00:00 ERROR cannot connect', 'error'], ['[error] 12#12: *1 open() failed', 'error'], ['level=warning msg="slow"', 'warn'], ['{"level":50,"msg":"x"}', 'error'], ['{"level":"info","msg":"no error here"}', 'info'],
    ['GET /error.html found 0 errors', ''], ['ERROR_LOG=/var/log/x', ''], ['172.18.0.1 - - [01/Jan/2026:10:00:00 +0000] "GET / HTTP/1.1" 502 12', 'error'], ['1.1.1.1 - - [x] "GET /a HTTP/1.1" 404 1', 'warn'], ['1.1.1.1 - - [x] "GET /a HTTP/1.1" 200 1', 'info'],
    ['panic: runtime error: index out of range', 'error'], ['Traceback (most recent call last):', 'error'], ['2024/01/01 10:00:00 [notice] 1#1: start', 'info'], ['\x1b[33mWARN\x1b[0m something', 'warn'], ['DEBUG: x', 'debug'], ['LOG:  database system is ready', 'info'], ['just text', ''], ['I am fine', ''], ['error: no space left', 'error'], ['[Nest] 1 - LOG [App] ok', 'info'],
  ]) assert.equal(levelOf(line), want, line);
});
test('lines of a crash stay together', () => {
  const s = {};
  for (const l of ['  File "/a.py", line 1, in <module>', '    run()', 'ValueError: bad']) assert.ok(belongs(l, s), l);
  assert.ok(!belongs('2024-01-01 10:00:00 next', s));
  assert.ok(belongs('    at Object.<anonymous> (/a.js:1:1)', {}));
  assert.ok(!belongs('Listening on 80', {}));
});
test('colours are safe', () => assert.equal(colour('\x1b[31m<b>\x1b[0m&'), '<span class="a1">&lt;b&gt;</span>&amp;'));
