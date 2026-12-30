// 월급 주기 계산. 화면·저장소를 모르는 순수 함수만 둔다.
// 날짜는 전부 'YYYY-MM-DD' 문자열이다. 문자열 비교가 곧 날짜 비교이고, 시간대 문제가 없다.
import { HOLIDAYS } from './holidays.js';

// rules는 from 오름차순. 첫 규칙의 from은 ''이고 "처음부터"를 뜻한다('' <= 모든 월).
export const DEFAULT_PAY = { rules: [{ from: '', day: 25, shift: 'before' }], overrides: {} };

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const toMs = (iso) => Date.parse(iso + 'T00:00:00Z');

export const addDays = (iso, n) => new Date(toMs(iso) + n * DAY).toISOString().slice(0, 10);
export const diffDays = (from, to) => Math.round((toMs(to) - toMs(from)) / DAY);
export const weekday = (iso) => new Date(toMs(iso)).getUTCDay();
export const monthKey = (iso) => iso.slice(0, 7);

export function isValidDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && !Number.isNaN(toMs(s)) && new Date(toMs(s)).toISOString().slice(0, 10) === s;
}

/** 사용자의 현지 날짜 */
export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}

export const isDayOff = (iso) => weekday(iso) === 0 || weekday(iso) === 6 || iso in HOLIDAYS;

export const ruleOf = (key, pay) => pay.rules.findLast((r) => r.from <= key);

/** 그 달의 day일. 31일인데 그 달이 30일까지면 말일로 본다. */
export function dayInMonth(key, day) {
  const [y, m] = key.split('-').map(Number);
  return `${key}-${pad(Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate()))}`;
}

/** 휴일을 고려하기 전의 월급날. */
export const nominalPayday = (key, pay) => dayInMonth(key, ruleOf(key, pay).day);

/** 규칙으로 계산한 입금일 (직접 수정한 값은 무시) */
export function computedPayday(key, pay) {
  let d = nominalPayday(key, pay);
  const { shift } = ruleOf(key, pay);
  if (shift === 'none') return d;
  const step = shift === 'after' ? 1 : -1;
  while (isDayOff(d)) d = addDays(d, step);
  return d;
}

/** 실제 입금일 = 주기의 첫날. 직접 수정한 값이 있으면 그것이 우선이다. */
export const payday = (key, pay) => pay.overrides?.[key] ?? computedPayday(key, pay);

/** key월 월급으로 사는 기간. end는 포함되는 마지막 날이다. */
export function payCycle(key, pay) {
  const start = payday(key, pay);
  const end = addDays(payday(addMonths(key, 1), pay), -1);
  return { key, start, end, days: diffDays(start, end) + 1 };
}

export function calendarMonth(key) {
  const start = `${key}-01`;
  const end = addDays(`${addMonths(key, 1)}-01`, -1);
  return { key, start, end, days: diffDays(start, end) + 1 };
}

/** 이 날짜가 어느 주기에 속하는가 */
export function payKeyOf(iso, pay) {
  // 1일 월급이 앞당겨지면 전달 말에, 말일 월급이 미뤄지면 다음 달 초에 시작한다.
  // 그래서 다음 달부터 거꾸로 보며 이미 시작한 첫 주기를 고른다.
  let key = addMonths(monthKey(iso), 1);
  while (payday(key, pay) > iso) key = addMonths(key, -1);
  return key;
}

export const period = (mode, key, pay) => (mode === 'cal' ? calendarMonth(key) : payCycle(key, pay));
export const keyOf = (mode, iso, pay) => (mode === 'cal' ? monthKey(iso) : payKeyOf(iso, pay));

/** 시작일 수정이 앞뒤 주기와 순서가 뒤집히지 않는지 확인한다. 문제가 없으면 null */
export function overrideError(key, iso, pay) {
  if (!isValidDate(iso)) return '날짜를 확인해 주세요.';
  const prev = payday(addMonths(key, -1), pay);
  const next = payday(addMonths(key, 1), pay);
  if (iso <= prev || iso >= next) return `${prev} 다음 날부터 ${next} 전날 사이로 정해 주세요.`;
  // 달력에서 한 달 넘게 떨어지면 주기 탐색의 전제가 깨진다.
  if (Math.abs(diffDays(nominalPayday(key, pay), iso)) > 20) return '원래 월급날에서 20일 안쪽으로 정해 주세요.';
  return null;
}

/**
 * from월 월급부터 새 규칙을 적용한다. from이 ''이면 모든 기간이 새 규칙을 따른다.
 * 그 뒤에 있던 규칙과 입금일 수정은 새 규칙이 대신한다.
 */
export function withRule(pay, rule) {
  return {
    rules: [...pay.rules.filter((r) => r.from < rule.from), rule],
    overrides: Object.fromEntries(Object.entries(pay.overrides).filter(([k]) => k < rule.from)),
  };
}

/** 마지막 규칙 변경을 되돌린다. */
export function withoutLastRule(pay) {
  const last = pay.rules.at(-1);
  return {
    rules: pay.rules.slice(0, -1),
    overrides: Object.fromEntries(Object.entries(pay.overrides).filter(([k]) => k < last.from)),
  };
}

/** 규칙이 바뀌는 달과 직접 고친 달에서 입금일 순서가 지켜지는지 확인한다. 문제가 없으면 null */
export function payError(pay) {
  for (const { from } of pay.rules.slice(1)) {
    if (payday(from, pay) <= payday(addMonths(from, -1), pay)) return `${from} 입금일이 그 전달 입금일보다 빨라져요. 적용 시작 월을 바꿔 주세요.`;
  }
  for (const [k, v] of Object.entries(pay.overrides)) {
    const err = overrideError(k, v, pay);
    if (err) return err;
  }
  return null;
}
