import { defaultCategories } from '../js/categories.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { payCycle, DEFAULT_PAY } from '../js/cycle.js';
import { summarize, allowance, previousExpense, budgetStatus, weeksOf } from '../js/stats.js';
import { accountSummary } from '../js/accounts.js';
import { pendingFixed } from '../js/fixed.js';
import { parseState, emptyState, load, save } from '../js/store.js';

const tx = (id, date, amount, type = 'expense', category = '식비') => ({ id, date, amount, type, category, memo: '' });
const dec = payCycle('2026-12', DEFAULT_PAY);
const nov = payCycle('2026-11', DEFAULT_PAY);

test('주기 합계는 경계일을 포함하고 바깥은 제외', () => {
  const s = summarize([tx('a', '2026-12-23', 1), tx('b', '2026-12-24', 3000000, 'income', '월급'),
    tx('c', '2026-12-24', 10000), tx('d', '2027-01-24', 30000, 'expense', '교통'), tx('e', '2027-01-25', 7)], dec);
  assert.equal(s.income, 3000000);
  assert.equal(s.expense, 40000);
  assert.equal(s.balance, 2960000);
  assert.deepEqual(s.categories.expense.map((c) => [c.name, c.share]), [['교통', 0.75], ['식비', 0.25]]);
});
test('하루 사용 가능 금액은 오늘을 포함', () => {
  assert.deepEqual(allowance(260000, dec, '2026-12-30'), { daysLeft: 26, perDay: 10000 });
  assert.deepEqual(allowance(5000, dec, '2027-01-24'), { daysLeft: 1, perDay: 5000 });
  assert.equal(allowance(-1, dec, '2026-12-30').perDay, 0);
  assert.equal(allowance(1000, nov, '2026-12-30'), null);
});
test('진행 중인 주기는 지난 주기의 같은 일수와 비교', () => {
  const txs = [tx('a', nov.start, 100), tx('b', '2026-12-01', 200), tx('c', '2026-12-02', 400)];
  assert.equal(nov.start, '2026-11-25');
  assert.equal(previousExpense(txs, dec, nov, '2026-12-30'), 300);
  assert.equal(previousExpense(txs, dec, nov, '2027-02-01'), 700);
});
test('저장 후 불러오면 같다', () => {
  const m = new Map(); const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.deepEqual(load(st), emptyState());
  const s = emptyState(); s.txs.push(tx('a', '2026-12-24', 1)); save(s, st);
  assert.deepEqual(load(st), s);
});
test('망가진 백업은 거부', () => {
  assert.throws(() => parseState('x'), /JSON/);
  assert.throws(() => parseState('{}'), /백업/);
  for (const bad of [tx('a', '2026-02-30', 1), tx('a', '2026-02-03', -1), tx('a', '2026-02-03', 1.5), tx('a', '2026-02-03', 1, 'x')]) {
    assert.throws(() => parseState(JSON.stringify({ ...emptyState(), txs: [bad] })), /1번째/);
  }
});
test('순서가 뒤집힌 시작일이 든 백업은 거부', () => {
  const s = emptyState(); s.pay.overrides['2027-01'] = '2027-03-01';
  assert.throws(() => parseState(JSON.stringify(s)), /시작일/);
});

test('1판 데이터를 읽으면 내역과 설정을 지키며 최신 판이 된다', () => {
  const v1 = { version: 1, mode: 'cal', pay: { day: 25, shift: 'before', overrides: { '2027-01': '2027-01-22' } }, txs: [tx('a', '2026-12-24', 1)] };
  assert.deepEqual(parseState(JSON.stringify(v1)), { version: 4, mode: 'cal', pay: { rules: [{ from: '', day: 25, shift: 'before' }], overrides: { '2027-01': '2027-01-22' } }, fixed: [], budgets: {}, categories: defaultCategories(), accounts: [], txs: v1.txs });
});
test('고정 지출: 기록했거나 건너뛴 건과 등록 전 날짜는 예정에서 빠진다', () => {
  const f = (id, day, more = {}) => ({ id, name: id, amount: 1000, day, category: '주거', from: '2026-12-30', skips: [], ...more });
  const list = [f('a', 5), f('b', 31), f('early', 28), f('skip', 10, { skips: ['2027-01'] }), f('paid', 15)];
  const txs = [{ ...tx('t', '2027-01-14', 900), fixed: 'paid@2027-01' }];
  assert.deepEqual(pendingFixed(list, txs, dec, '2026-12-30').map((x) => [x.id, x.date]), [['b', '2026-12-31'], ['a', '2027-01-05']]);
  assert.deepEqual(pendingFixed(list, [], dec, '2027-02-01'), []);
  const s = { ...emptyState(), fixed: list, txs };
  assert.deepEqual(parseState(JSON.stringify(s)), s);
});
test('하루 사용 가능 금액은 나갈 고정 지출을 뺀다', () => {
  assert.equal(allowance(520000, dec, '2026-12-30', 260000).perDay, 10000);
  assert.equal(allowance(100, dec, '2026-12-30', 260000).perDay, 0);
});

test('예산은 쓴 돈과 나갈 고정 지출을 함께 뺀다', () => {
  const cats = [{ name: '식비', amount: 450000 }, { name: '주거', amount: 100000 }];
  const plans = [{ category: '주거', amount: 650000 }, { category: '통신', amount: 55000 }];
  assert.deepEqual(budgetStatus({ 식비: 400000, 주거: 800000, 카페: 50000 }, cats, plans), [
    { name: '식비', limit: 400000, used: 450000, planned: 0, left: -50000 },
    { name: '주거', limit: 800000, used: 100000, planned: 650000, left: 50000 },
    { name: '카페', limit: 50000, used: 0, planned: 0, left: 50000 },
  ]);
});
test('예산도 백업에 담기고, 잘못된 금액은 거부한다', () => {
  const s = { ...emptyState(), budgets: { 식비: 400000 } };
  assert.deepEqual(parseState(JSON.stringify(s)), s);
  const { budgets, ...old } = s;
  assert.deepEqual(parseState(JSON.stringify(old)).budgets, {});
  assert.throws(() => parseState(JSON.stringify({ ...s, budgets: { 식비: 0 } })), /예산/);
});

const bank = { id: 'bank', name: '통장', kind: '은행', opening: 100000 };
const card = { id: 'card', name: '카드', kind: '카드', opening: 0 };
const moves = [
  { ...tx('a', '2026-12-24', 3000000, 'income', '월급'), account: 'bank' },
  { ...tx('b', '2026-12-25', 50000), account: 'card' },
  { ...tx('c', '2026-12-26', 20000, 'transfer', '이체'), account: 'bank', to: 'card' },
  { ...tx('d', '2027-01-05', 999, 'expense'), account: 'bank' },
];
test('자산 잔액: 이체는 옮기기만 하고 미래 내역은 아직 빼지 않는다', () => {
  const s = accountSummary([bank, card], moves, '2026-12-30');
  assert.deepEqual(s.items.map((a) => a.balance), [3080000, -30000]);
  assert.deepEqual([s.plus, s.minus, s.net], [3080000, -30000, 3050000]);
});
test('이체는 수입과 지출 합계에 들어가지 않는다', () => {
  const s = summarize(moves, dec);
  assert.deepEqual([s.income, s.expense], [3000000, 50999]);
});
test('자산과 이체 백업: 왕복은 같고, 없는 자산이나 같은 자산 이체는 거부', () => {
  const s = { ...emptyState(), accounts: [bank, card], txs: moves };
  assert.deepEqual(parseState(JSON.stringify(s)), s);
  for (const bad of [{ ...moves[2], to: 'bank' }, { ...moves[2], to: 'x' }, { ...moves[0], account: 'x' }]) {
    assert.throws(() => parseState(JSON.stringify({ ...s, txs: [bad] })), /1번째 내역/);
  }
});
test('주별 보기는 기간을 빈틈없이 나눈다', () => {
  const w = weeksOf(dec);
  assert.deepEqual(w[0], { start: '2026-12-24', end: '2026-12-26' });
  assert.deepEqual(w.at(-1), { start: '2027-01-24', end: '2027-01-24' });
  assert.equal(w.length, 6);
});
