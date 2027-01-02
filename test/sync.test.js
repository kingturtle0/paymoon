import test from 'node:test';
import assert from 'node:assert/strict';
import { diff, fromDocs, withOrder } from '../js/sync.js';
import { emptyState } from '../js/store.js';

const tx = (id, date, amount = 1, more = {}) => ({ id, type: 'expense', amount, date, category: '식비', memo: '', ...more });
const plain = (d) => ({ settings: Object.keys(d.settings), months: Object.fromEntries([...d.months].map(([m, t]) => [m, Object.fromEntries([...t].map(([id, v]) => [id, v && v.amount]))])) });

test('바뀐 내역과 설정만 보낸다', () => {
  const a = { ...emptyState(), txs: [tx('a', '2027-01-01'), tx('b', '2027-01-02'), tx('c', '2026-12-31')] };
  const b = { ...a, mode: 'cal', txs: [a.txs[0], tx('b', '2027-02-01', 5), tx('d', '2027-01-09', 7)] };
  assert.deepEqual(plain(diff(a, b)), { settings: ['mode'], months: { '2027-01': { b: null, d: 7 }, '2027-02': { b: 5 }, '2026-12': { c: null } } });
  assert.ok(diff(a, structuredClone(a)).empty);
});
test('문서로 나눴다가 합치면 같다', () => {
  const s = { ...emptyState(), budgets: { 식비: 10 }, accounts: [{ id: 'k', name: '통장', kind: '은행', opening: 3 }],
    txs: withOrder([tx('z', '2026-12-31'), tx('b', '2027-01-02', 2, { account: 'k' }), tx('a', '2027-01-02')]) };
  const d = diff(emptyState(), s);
  assert.deepEqual(fromDocs(d.settings, [...d.months.values()].reverse().map((m) => ({ txs: Object.fromEntries(m) }))), s);
});
test('새 계정은 기본값, 자산이 먼저 지워진 내역은 자리표시 자산으로', () => {
  assert.deepEqual(fromDocs(undefined, []), emptyState());
  const s = fromDocs({}, [{ txs: { a: { type: 'expense', amount: 1, date: '2027-01-01', category: '식비', memo: '', account: 'gone' } } }]);
  assert.deepEqual([s.txs.length, s.accounts[0].name], [1, '알 수 없는 자산']);
});
