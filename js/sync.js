// 화면이 쓰는 상태 하나와 Firestore 문서들 사이의 변환. Firebase를 모르는 순수 함수만 둔다.
//   users/{uid}                 설정, 분류, 자산, 예산, 고정 지출
//   users/{uid}/months/2027-01  그 달 내역 { txs: { [id]: 내역 } }
import { emptyState, parseObject } from './store.js';

export const SETTINGS = ['mode', 'pay', 'fixed', 'budgets', 'categories', 'accounts'];
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const monthOf = (t) => t.date.slice(0, 7);

/** 두 상태의 차이만 뽑는다. 다른 기기가 동시에 고친 다른 내역을 덮어쓰지 않기 위해서다. */
export function diff(prev, next) {
  const settings = Object.fromEntries(SETTINGS.filter((k) => !same(prev[k], next[k])).map((k) => [k, next[k]]));
  const months = new Map();
  const put = (month, id, value) => {
    if (!months.has(month)) months.set(month, new Map());
    months.get(month).set(id, value);
  };
  const before = new Map(prev.txs.map((t) => [t.id, t]));
  for (const t of next.txs) {
    const old = before.get(t.id);
    before.delete(t.id);
    if (old && same(old, t)) continue;
    if (old && monthOf(old) !== monthOf(t)) put(monthOf(old), t.id, null);
    const { id, ...body } = t;
    put(monthOf(t), id, body);
  }
  for (const t of before.values()) put(monthOf(t), t.id, null);
  return { settings, months, empty: !Object.keys(settings).length && !months.size };
}

const byTime = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.at ?? 0) - (b.at ?? 0) || (a.id < b.id ? -1 : 1));

/** 문서들로 상태를 만든다. 두 기기가 엇갈려 자산이 먼저 지워졌어도 내역은 잃지 않는다. */
export function fromDocs(settings, months) {
  const base = emptyState();
  const raw = { ...base, ...Object.fromEntries(SETTINGS.filter((k) => settings?.[k] !== undefined).map((k) => [k, settings[k]])) };
  raw.txs = months.flatMap((m) => Object.entries(m.txs ?? {}).map(([id, t]) => ({ ...t, id }))).sort(byTime);
  const known = new Set(raw.accounts.map((a) => a.id));
  const lost = new Set(raw.txs.flatMap((t) => [t.account, t.to]).filter((id) => id !== undefined && !known.has(id)));
  raw.accounts = [...raw.accounts, ...[...lost].map((id) => ({ id, name: '알 수 없는 자산', kind: '기타', opening: 0 }))];
  return parseObject(raw);
}

/** 같은 날 안에서의 순서를 적는다. 예전 데이터는 배열 순서가 곧 적은 순서였다. */
export const withOrder = (txs) => txs.map((t, i) => (t.at === undefined ? { ...t, at: i } : t));
