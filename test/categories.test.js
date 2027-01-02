import test from 'node:test';
import assert from 'node:assert/strict';
import { adoptCategories, categoriesFrom, defaultCategories, editCategory, parseCategories } from '../js/categories.js';
import { emptyState, parseState } from '../js/store.js';
import { summarize } from '../js/stats.js';

const tx = (id, category, sub, amount = 100, type = 'expense') => ({ id, type, amount, date: '2027-01-02', category, ...(sub ? { sub } : {}), memo: '' });

test('3판 데이터는 기본 분류에 쓰던 분류를 더해 4판이 된다', () => {
  const { categories, ...v3 } = { ...emptyState(), version: 3, txs: [tx('a', '반려동물')] };
  const s = parseState(JSON.stringify(v3));
  assert.equal(s.version, 4);
  assert.deepEqual(s.categories.expense.at(-1), { name: '반려동물', subs: [] });
  assert.deepEqual(parseState(JSON.stringify(s)), s);
});
test('분류를 가져오면 그 순서를 따르고, 안 쓴 기본 분류는 빠지고, 쓴 분류와 직접 만든 분류는 남는다', () => {
  const cur = defaultCategories();
  cur.expense.push({ name: '직접 만듦', subs: [] });
  const r = adoptCategories(cur, { expense: [{ name: '🍚식비', subs: ['간식'] }], income: [] }, [tx('a', '교통', '택시'), tx('b', '🍚식비', '옛 하위')]);
  assert.deepEqual(r.expense.map((c) => c.name), ['🍚식비', '교통', '직접 만듦']);
  assert.deepEqual(r.expense[0].subs, ['간식', '옛 하위']);
});
test('대분류 이름을 바꾸면 내역, 예산, 고정 지출이 따라간다', () => {
  const s = { ...emptyState(), budgets: { 식비: 1000 }, fixed: [{ id: 'f', name: '우유', amount: 1, day: 1, category: '식비', from: '2027-01-01', skips: [] }], txs: [tx('a', '식비', '외식'), tx('b', '기타', '', 5, 'income')] };
  const r = editCategory(s, 'expense', '식비', { name: '먹는 것', subs: ['외식'] });
  assert.deepEqual([r.txs[0].category, r.txs[0].sub, r.fixed[0].category, r.budgets], ['먹는 것', '외식', '먹는 것', { '먹는 것': 1000 }]);
  assert.equal(editCategory(s, 'expense', '기타', { name: '그 밖', subs: [] }).txs[1].category, '기타'); // 수입의 기타는 별개
  assert.deepEqual(parseState(JSON.stringify(r)), r);
});
test('통계는 대분류로 합치고 안에서 하위 분류로 나눈다', () => {
  const [c] = summarize([tx('a', '식비', '외식', 300), tx('b', '식비', '', 50), tx('c', '식비', '외식', 50)], { start: '2027-01-01', end: '2027-01-31' }).categories.expense;
  assert.deepEqual([c.amount, c.subs], [400, [{ name: '외식', amount: 350 }, { name: '', amount: 50 }]]);
});
test('겹치는 이름과 빈 이름은 거부', () => {
  const bad = (expense) => assert.throws(() => parseCategories({ expense, income: [] }), /분류/);
  bad([{ name: 'a', subs: [] }, { name: 'a', subs: [] }]); bad([{ name: ' ', subs: [] }]); bad([{ name: 'a', subs: ['x', 'x'] }]); bad(null);
  assert.deepEqual(categoriesFrom([]), { expense: [], income: [] });
});
