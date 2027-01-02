// 저장 형식과 검증. 데이터는 이 기기의 localStorage에만 있다.
import { KINDS } from './accounts.js';
import { categoriesFrom, defaultCategories, mergeCategories, parseCategories } from './categories.js';
import { DEFAULT_PAY, isValidDate, payError } from './cycle.js';

const KEY = 'paymoon.v1';
export const emptyState = () => ({ version: 4, mode: 'pay', pay: structuredClone(DEFAULT_PAY), fixed: [], budgets: {}, categories: defaultCategories(), accounts: [], txs: [] });

const isDay = (n) => Number.isInteger(n) && n >= 1 && n <= 31;
const isMonth = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const isAmount = (n) => Number.isSafeInteger(n) && n > 0;

/** 외부에서 온 데이터를 검사해 아는 필드만 골라 담는다. 잘못된 값이 있으면 통째로 거부한다. */
export function parseState(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('JSON 파일이 아니에요.'); }
  if (![1, 2, 3, 4].includes(raw?.version) || !Array.isArray(raw.txs)) throw new Error('월급달 백업 파일이 아니에요.');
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
  const accountIds = new Set();
  const accounts = (raw.accounts ?? []).map((a, i) => {
    const ok = a && typeof a.id === 'string' && a.id && !accountIds.has(a.id) && typeof a.name === 'string' && a.name
      && KINDS.includes(a.kind) && Number.isSafeInteger(a.opening);
    if (!ok) throw new Error(`${i + 1}번째 자산이 올바르지 않아요.`);
    accountIds.add(a.id);
    return { id: a.id, name: a.name, kind: a.kind, opening: a.opening, ...(a.hidden === true ? { hidden: true } : {}) };
  });
  const ids = new Set();
  const txs = raw.txs.map((t, i) => {
    const ok = t && typeof t.id === 'string' && !ids.has(t.id) && ['income', 'expense', 'transfer'].includes(t.type)
      && isAmount(t.amount) && isValidDate(t.date) && typeof t.category === 'string' && t.category
      && (t.type === 'transfer' ? accountIds.has(t.account) && accountIds.has(t.to) && t.account !== t.to
        : t.account === undefined || accountIds.has(t.account));
    if (!ok) throw new Error(`${i + 1}번째 내역이 올바르지 않아요.`);
    ids.add(t.id);
    return { id: t.id, type: t.type, amount: t.amount, date: t.date, category: t.category, ...(typeof t.sub === 'string' && t.sub ? { sub: t.sub } : {}), memo: String(t.memo ?? ''),
      ...(t.account !== undefined ? { account: t.account } : {}), ...(t.type === 'transfer' ? { to: t.to } : {}), ...(typeof t.fixed === 'string' ? { fixed: t.fixed } : {}) };
  });
  // 3판까지는 분류 목록을 저장하지 않았다.
  const categories = raw.categories ? parseCategories(raw.categories) : mergeCategories(defaultCategories(), categoriesFrom(txs));
  return { version: 4, mode: raw.mode === 'cal' ? 'cal' : 'pay', pay, fixed, budgets, categories, accounts, txs };
}

export function load(storage = localStorage) {
  const text = storage.getItem(KEY);
  return text ? parseState(text) : emptyState();
}
export const save = (state, storage = localStorage) => storage.setItem(KEY, JSON.stringify(state));
export const rawBackup = (storage = localStorage) => storage.getItem(KEY);
