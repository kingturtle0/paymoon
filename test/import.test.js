import test from 'node:test';
import assert from 'node:assert/strict';
import { convert, guessKind } from '../js/import.js';
import { parseDelimited, readTable } from '../js/xlsx.js';
import { emptyState, parseState } from '../js/store.js';
import { summarize } from '../js/stats.js';
import { accountSummary } from '../js/accounts.js';

let n = 0;
const id = () => `n${n++}`;
const H = ['날짜', '자산', '분류', '소분류', '내용', 'KRW', '수입/지출', '메모', '금액', '화폐', '자산'];
const run = (rows, state = emptyState(), dateOffset = 0) => convert([{ rows, dateOffset }], state, id);
const row = (date, acc, cat, amount, type, note = '', sub = '', memo = '') => [date, acc, cat, sub, note, amount, type, memo, amount, 'KRW', amount];

test('수입, 지출, 이체를 옮기고 이체는 합계에 넣지 않는다', () => {
  const r = run([H, row('2026-12-26 10:00:00', '저축통장', '증권계좌', 500000, '이체출금'), row('2026-12-25', '신한카드', '식비', '12,000', '지출', '점심', '외식'), row('2026-12-24', '월급통장', '월급', 3000000, '수입')]);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.accounts.map((a) => [a.name, a.kind]), [['저축통장', '저축'], ['증권계좌', '투자'], ['신한카드', '카드'], ['월급통장', '은행']]);
  assert.equal(r.txs[1].memo, '외식, 점심');
  const s = { ...emptyState(), accounts: r.accounts, txs: r.txs };
  assert.deepEqual(parseState(JSON.stringify(s)), s);
  const sum = summarize(r.txs, { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual([sum.income, sum.expense], [3000000, 12000]);
  assert.deepEqual(accountSummary(r.accounts, r.txs, '2026-12-31').items.map((a) => a.balance), [-500000, 500000, -12000, 3000000]);
});
test('출금과 입금 두 줄로 온 이체는 하나로 합친다', () => {
  const r = run([H, row('2026-12-26', 'A', 'B', 100, '이체출금'), row('2026-12-26', 'B', 'A', 100, '이체입금'), row('2026-12-27', 'B', 'A', 70, '이체입금')]);
  assert.equal(r.txs.length, 2);
  const name = (x) => r.accounts.find((a) => a.id === x).name;
  assert.deepEqual(r.txs.map((t) => [name(t.account), name(t.to), t.amount]), [['A', 'B', 100], ['A', 'B', 70]]);
});
test('다시 가져오면 새 내역만 들어가고, 같은 날 같은 내역 두 건은 지킨다', () => {
  const rows = [H, row('2026-12-25', '카드', '카페', 4500, '지출'), row('2026-12-25', '카드', '카페', 4500, '지출')];
  const a = run(rows);
  assert.equal(a.txs.length, 2);
  const s = { ...emptyState(), accounts: a.accounts, txs: a.txs };
  const b = run([...rows, row('2026-12-26', '카드', '카페', 4500, '지출')], s);
  assert.deepEqual([b.txs.length, b.duplicates, b.accounts.length], [1, 2, 0]);
});
test('못 읽는 줄은 이유와 줄 번호를 남긴다', () => {
  const r = run([H, row('2026-02-30', 'A', '식비', 1, '지출'), row('2026-02-03', 'A', '식비', 'abc', '지출'), row('2026-02-03', 'A', '식비', 1, '뭐지'), row('2026-02-03', 'A', '', 1, '이체출금'), row('2026-02-03', 'A', '수정', 1, '수입차액')]);
  assert.equal(r.txs.length, 0);
  assert.deepEqual(r.skipped.map((s) => s.line), [2, 3, 4, 5, 6]);
});
test('환불(음수 지출)은 합계가 맞도록 수입으로', () => {
  assert.deepEqual(run([H, row('2026-12-25', 'A', '쇼핑', -5000, '지출')]).txs.map((t) => [t.type, t.amount]), [['income', 5000]]);
});
test('날짜 형식: 일련번호, 점, 한글, 월/일, 일/월', () => {
  const d = (...v) => run([H, ...v.map((x) => row(x, 'A', 'x', 1, '지출'))]).txs.map((t) => t.date);
  assert.deepEqual(d(46380.75, '2026.12.25', '2026년 12월 26일'), ['2026-12-24', '2026-12-25', '2026-12-26']);
  assert.deepEqual(d('12/24/2026 09:00:00', '01/02/2027'), ['2026-12-24', '2027-01-02'].sort());
  assert.deepEqual(d('24/12/2026', '01/02/2027'), ['2026-12-24', '2027-02-01']);
});
test('영문 열 이름과 외화', () => {
  const r = run([['Period', 'Accounts', 'Category', 'Income/Expense', 'Amount', 'Currency'], ['2026-12-25', 'Cash', 'Food', 'Expense', 10, 'KRW'], ['2026-12-25', 'Cash', 'Food', 'Exp.', 10, 'USD'], ['2026-12-25', 'Cash', 'Bank', 'Transfer-Out', 5, 'KRW']]);
  assert.deepEqual(r.txs.map((t) => t.type), ['expense', 'transfer']);
  assert.match(r.skipped[0].why, /원화/);
});
test('열을 못 찾으면 첫 줄을 알려준다', () => assert.throws(() => run([['가', '나', '다']]), /가, 나, 다/));
test('CSV: 따옴표, 줄바꿈, EUC-KR', async () => {
  assert.deepEqual(parseDelimited('a,"b,""c""\nd"\r\n1,2'), [['a', 'b,"c"\nd'], ['1', '2']]);
  const euc = new Uint8Array([0xb3, 0xaf, 0xc2, 0xa5, 0x2c, 0x31]);
  assert.deepEqual((await readTable(euc.buffer))[0].rows, [['날짜', '1']]);
});
test('앱 전용 백업과 옛날 엑셀은 이유를 알려준다', async () => {
  await assert.rejects(readTable(new TextEncoder().encode('SQLite format 3\0').buffer), /엑셀로 내보낸/);
  await assert.rejects(readTable(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]).buffer), /xlsx로/);
});
test('자산 종류 추측', () => assert.deepEqual(['티머니 선불카드', '국민카드', 'ISA', '청약', '지갑', '월급'].map(guessKind), ['선불카드', '카드', '투자', '저축', '현금', '은행']));
test('자산 300개도 저장하고 읽는다', () => {
  const accounts = Array.from({ length: 300 }, (_, i) => ({ id: `a${i}`, name: `자산${i}`, kind: '선불카드', opening: i }));
  assert.equal(parseState(JSON.stringify({ ...emptyState(), accounts })).accounts.length, 300);
});
