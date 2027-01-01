// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { up, base, join, freeName, nameOk, tops } from './paths.js';

test('names and folders', () => {
  assert.deepEqual([up('a/b/c'), up('c'), base('a/b/c'), base('c'), join('', 'c'), join('a', 'c')], ['a/b', '', 'c', 'c', 'c', 'a/c']);
  const t = new Set(['app.conf', 'app-copy.conf', '.env']);
  assert.deepEqual([freeName('app.conf', t), freeName('.env', t), freeName('new', t)], ['app-copy2.conf', '.env-copy', 'new']);
  assert.deepEqual(tops(['a', 'a/b', 'ab', 'c/d']), ['a', 'ab', 'c/d']);
  for (const n of ['', '../x', 'a/../b', '/x', 'x/', 'a//b', '..']) assert.ok(nameOk(n), n);
  for (const n of ['x', '.env', 'a/b.c', '..x']) assert.equal(nameOk(n), '', n);
});
