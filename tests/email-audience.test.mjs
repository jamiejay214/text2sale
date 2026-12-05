import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// lib/email-queue.ts with its imports stubbed: only the audience helpers are exercised.
function load() {
  const exports = {};
  const code = ts.transpileModule(readFileSync('lib/email-queue.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require: () => new Proxy({}, { get: () => () => null }), process: { env: {} }, console, Date, Math, JSON });
  return exports;
}

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('picked leads make an audience on their own; junk ids are dropped', () => {
  const { normalizeAudience } = load();
  const a = normalizeAudience({ contacts: [ID(1), 'nope', ID(2)] });
  assert.deepEqual([...a.contacts], [ID(1), ID(2)]);
  assert.equal(normalizeAudience({ contacts: ['x'] }), null);
});

test('audience contacts: picked leads are looked up by id, only theirs', async () => {
  const { audienceContacts } = load();
  const calls = [];
  const rows = [{ id: ID(1), email: 'a@x.com', state: 'FL', user_id: 'u1' }, { id: ID(2), email: 'b@x.com', state: 'TX', user_id: 'u1' }];
  const db = {
    from() {
      const filters = [];
      const q = {
        select() { return q; }, eq(k, v) { filters.push((r) => (r[k] ?? (k === 'dnc' ? false : undefined)) === v); return q; }, like() { return q; },
        in(k, vs) { calls.push(k); filters.push((r) => vs.includes(r[k])); return q; }, contains() { return q; }, order() { return q; },
        range: async () => ({ data: rows.filter((r) => filters.every((f) => f(r))), error: null }),
      };
      return q;
    },
  };
  const out = await audienceContacts(db, 'u1', { lists: [], tags: [], contacts: [ID(2)] });
  assert.deepEqual([...out.map((r) => r.id)], [ID(2)]);
  assert.ok(calls.includes('id'));
});
