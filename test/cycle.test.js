import test from 'node:test';
import assert from 'node:assert/strict';
import { payday, payCycle, payKeyOf, addDays, addMonths, calendarMonth, overrideError, nominalPayday, withRule, withoutLastRule, payError } from '../js/cycle.js';

const P = (day = 25, shift = 'before', overrides = {}) => ({ rules: [{ from: '', day, shift }], overrides });

test('25일이 평일이면 그대로', () => assert.equal(payday('2027-01', P()), '2027-01-25'));
test('성탄절(금)이면 전날 목요일', () => assert.equal(payday('2026-12', P()), '2026-12-24'));
test('토요일 성탄절이면 금요일', () => assert.equal(payday('2027-12', P()), '2027-12-24'));
test('일요일이면 이틀 앞 금요일', () => assert.equal(payday('2026-10', P()), '2026-10-23'));
test('추석 연휴(목~토)를 건너뛰어 수요일', () => assert.equal(payday('2026-09', P()), '2026-09-23'));
test('대체공휴일(월)과 주말을 함께 건너뜀', () => assert.equal(payday('2026-05', P()), '2026-05-22'));
test('미뤄지는 규칙', () => assert.equal(payday('2026-12', P(25, 'after')), '2026-12-28'));
test('휴일을 무시하는 규칙', () => assert.equal(payday('2026-12', P(25, 'none')), '2026-12-25'));
test('31일 월급은 짧은 달에 말일', () => {
  assert.equal(nominalPayday('2027-02', P(31)), '2027-02-28');
  assert.equal(nominalPayday('2028-02', P(31)), '2028-02-29');
  assert.equal(payday('2027-02', P(31)), '2027-02-26');
});
test('12월 월급 주기는 해를 넘긴다', () => {
  assert.deepEqual(payCycle('2026-12', P()), { key: '2026-12', start: '2026-12-24', end: '2027-01-24', days: 32 });
});
test('앞당겨진 입금일 당일부터 새 주기', () => {
  assert.equal(payKeyOf('2026-12-23', P()), '2026-11');
  assert.equal(payKeyOf('2026-12-24', P()), '2026-12');
  assert.equal(payKeyOf('2027-01-24', P()), '2026-12');
  assert.equal(payKeyOf('2027-01-25', P()), '2027-01');
});
test('1일 월급이 전년도로 앞당겨짐', () => {
  assert.equal(payday('2027-01', P(1)), '2026-12-31');
  assert.equal(payKeyOf('2026-12-31', P(1)), '2027-01');
});
test('직접 수정한 시작일이 앞뒤 주기 경계에 모두 반영', () => {
  const p = P(25, 'before', { '2027-01': '2027-01-22' });
  assert.equal(payCycle('2026-12', p).end, '2027-01-21');
  assert.equal(payCycle('2027-01', p).start, '2027-01-22');
  assert.equal(payKeyOf('2027-01-22', p), '2027-01');
});
test('앞뒤 주기와 뒤집히는 수정은 거부', () => {
  assert.ok(overrideError('2027-01', '2026-12-24', P()));
  assert.ok(overrideError('2027-01', '2027-02-25', P()));
  assert.ok(overrideError('2027-01', '2027-02-30', P()));
  assert.equal(overrideError('2027-01', '2027-01-22', P()), null);
});
test('달력 기준', () => assert.deepEqual(calendarMonth('2028-02'), { key: '2028-02', start: '2028-02-01', end: '2028-02-29', days: 29 }));

// 예시로 못 잡은 경우까지 확인: 모든 월급날×규칙에서 하루도 빠지거나 겹치지 않아야 한다.
test('불변식: 모든 날짜는 정확히 한 주기에 속한다', () => {
  for (const shift of ['before', 'after', 'none']) for (let day = 1; day <= 31; day++) {
    const p = P(day, shift);
    let k = '2024-01';
    for (let i = 0; i < 140; i++, k = addMonths(k, 1)) {
      const c = payCycle(k, p);
      assert.ok(c.days >= 18 && c.days <= 45, `${shift} ${day} ${k} ${c.days}일`);
      assert.equal(addDays(c.end, 1), payday(addMonths(k, 1), p));
      for (let d = c.start; d <= c.end; d = addDays(d, 1)) assert.equal(payKeyOf(d, p), k, `${shift} ${day} ${d}`);
    }
  }
});

test('이직해도 과거 주기는 그대로이고 사이 주기가 빈틈없이 이어진다', () => {
  const p = withRule(P(25, 'before', { '2026-10': '2026-10-22', '2027-03': '2027-03-24' }), { from: '2027-03', day: 10, shift: 'before' });
  assert.equal(payError(p), null);
  assert.deepEqual(p.overrides, { '2026-10': '2026-10-22' });
  assert.equal(payCycle('2026-12', p).start, '2026-12-24');
  assert.deepEqual(payCycle('2027-02', p), { key: '2027-02', start: '2027-02-25', end: '2027-03-09', days: 13 });
  assert.equal(payKeyOf('2027-03-09', p), '2027-02');
  assert.equal(payKeyOf('2027-03-10', p), '2027-03');
  assert.equal(payday('2027-03', withoutLastRule(p)), '2027-03-25');
});
test('모든 기간에 적용하면 규칙이 하나로 합쳐진다', () => {
  const p = withRule(withRule(P(), { from: '2027-03', day: 10, shift: 'before' }), { from: '', day: 21, shift: 'after' });
  assert.deepEqual(p.rules, [{ from: '', day: 21, shift: 'after' }]);
});
test('입금일 순서가 뒤집히는 규칙 변경은 거부', () => {
  // 2027-01-31(일)이 2월 1일로 밀리는데, 2월 월급도 2월 1일이 되는 경우
  assert.ok(payError(withRule(P(31, 'after'), { from: '2027-02', day: 1, shift: 'before' })));
});
test('불변식: 받아들인 규칙 변경에서도 모든 날짜는 한 주기에만 속한다', () => {
  const days = [1, 5, 10, 15, 21, 25, 31]; const shifts = ['before', 'after', 'none']; let accepted = 0;
  for (const a of days) for (const b of days) for (const sa of shifts) for (const sb of shifts) for (let m = 1; m <= 12; m++) {
    const from = addMonths('2026-12', m);
    const p = withRule(P(a, sa), { from, day: b, shift: sb });
    if (payError(p)) continue;
    accepted++;
    for (let i = -2; i <= 2; i++) {
      const c = payCycle(addMonths(from, i), p);
      for (let d = c.start; d <= c.end; d = addDays(d, 1)) assert.equal(payKeyOf(d, p), c.key, `${a}${sa}->${b}${sb} ${from} ${d}`);
    }
  }
  assert.ok(accepted > 5000);
});
