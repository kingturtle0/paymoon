// 저장 형식과 검증. 데이터는 이 기기의 localStorage에만 있다.
import { DEFAULT_PAY, isValidDate, payError } from './cycle.js';

const KEY = 'paymoon.v1';
export const CATEGORIES = {
  expense: ['식비', '카페', '교통', '생활', '주거', '통신', '쇼핑', '건강', '문화', '교육', '경조사', '기타'],
  income: ['월급', '부수입', '상여', '용돈', '이자', '기타'],
};
export const emptyState = () => ({ version: 2, mode: 'pay', pay: structuredClone(DEFAULT_PAY), fixed: [], budgets: {}, txs: [] });

const isDay = (n) => Number.isInteger(n) && n >= 1 && n <= 31;
const isMonth = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const isAmount = (n) => Number.isSafeInteger(n) && n > 0;

/** 외부에서 온 데이터를 검사해 아는 필드만 골라 담는다. 잘못된 값이 있으면 통째로 거부한다. */
export function parseState(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('JSON 파일이 아니에요.'); }
  if (![1, 2].includes(raw?.version) || !Array.isArray(raw.txs)) throw new Error('월급달 백업 파일이 아니에요.');
  // 1판은 월급날 규칙이 하나뿐이었다.
  const p = raw.version === 1 ? { rules: [{ from: '', day: raw.pay?.day, shift: raw.pay?.shift }], overrides: raw.pay?.overrides } : raw.pay;
  const rules = Array.isArray(p?.rules) ? p.rules.map((r) => ({ from: r?.from, day: r?.day, shift: r?.shift })) : [];
  const rulesOk = rules.length > 0 && rules.every((r, i) => isDay(r.day) && ['before', 'after', 'none'].includes(r.shift)
    && (i === 0 ? r.from === '' : isMonth(r.from) && r.from > rules[i - 1].from));
  if (!rulesOk) throw new Error('월급날 설정이 올바르지 않아요.');
  const overrides = {};
  for (const [k, v] of Object.entries(p.overrides ?? {})) {
    if (!isMonth(k) || !isValidDate(v)) throw new Error('시작일 수정 기록이 올바르지 않아요.');
    overrides[k] = v;
  }
  const pay = { rules, overrides };
  if (payError(pay)) throw new Error('시작일 순서가 올바르지 않아요.');
  const fixedIds = new Set();
  const fixed = (raw.fixed ?? []).map((f, i) => {
    const ok = f && typeof f.id === 'string' && !fixedIds.has(f.id) && typeof f.name === 'string' && f.name && isAmount(f.amount)
      && isDay(f.day) && typeof f.category === 'string' && f.category && isValidDate(f.from) && Array.isArray(f.skips) && f.skips.every(isMonth);
    if (!ok) throw new Error(`${i + 1}번째 고정 지출이 올바르지 않아요.`);
    fixedIds.add(f.id);
    return { id: f.id, name: f.name, amount: f.amount, day: f.day, category: f.category, from: f.from, skips: [...f.skips] };
  });
  const budgets = {};
  for (const [name, limit] of Object.entries(raw.budgets ?? {})) {
    if (!name || name === '__proto__' || !isAmount(limit)) throw new Error('예산이 올바르지 않아요.');
    budgets[name] = limit;
  }
  const ids = new Set();
  const txs = raw.txs.map((t, i) => {
    const ok = t && typeof t.id === 'string' && !ids.has(t.id) && ['income', 'expense'].includes(t.type)
      && isAmount(t.amount) && isValidDate(t.date) && typeof t.category === 'string' && t.category;
    if (!ok) throw new Error(`${i + 1}번째 내역이 올바르지 않아요.`);
    ids.add(t.id);
    return { id: t.id, type: t.type, amount: t.amount, date: t.date, category: t.category, memo: String(t.memo ?? ''), ...(typeof t.fixed === 'string' ? { fixed: t.fixed } : {}) };
  });
  return { version: 2, mode: raw.mode === 'cal' ? 'cal' : 'pay', pay, fixed, budgets, txs };
}

export function load(storage = localStorage) {
  const text = storage.getItem(KEY);
  return text ? parseState(text) : emptyState();
}
export const save = (state, storage = localStorage) => storage.setItem(KEY, JSON.stringify(state));
export const rawBackup = (storage = localStorage) => storage.getItem(KEY);
