// 분류는 두 단계다. { expense: [{ name, subs: [] }], income: [...] }. 내역에는 이름(category, sub)을 적는다.
const list = (names, subs = {}) => names.map((name) => ({ name, subs: subs[name] ?? [] }));
export const defaultCategories = () => ({
  expense: list(['식비', '카페', '교통', '생활', '주거', '통신', '쇼핑', '건강', '문화', '교육', '경조사', '기타'],
    { 식비: ['장보기', '외식', '배달'], 교통: ['대중교통', '택시', '주유'], 주거: ['월세', '관리비', '공과금'], 건강: ['병원', '약', '운동'] }),
  income: list(['월급', '부수입', '상여', '용돈', '이자', '기타']),
});
const TYPES = ['expense', 'income'];
const unique = (a) => [...new Set(a)];

export const categoriesOf = (type, state) => state.categories[type].map((c) => c.name);
export const subsOf = (type, name, state) => state.categories[type].find((c) => c.name === name)?.subs ?? [];

/** 내역에 나오는 분류를 쓰인 순서대로 모은다. */
export function categoriesFrom(txs) {
  const out = { expense: [], income: [] };
  for (const t of txs) {
    if (!out[t.type]) continue;
    let c = out[t.type].find((x) => x.name === t.category);
    if (!c) out[t.type].push(c = { name: t.category, subs: [] });
    if (t.sub && !c.subs.includes(t.sub)) c.subs.push(t.sub);
  }
  return out;
}

/** first의 순서를 따르고, second에만 있는 분류와 하위 분류를 뒤에 더한다. */
export function mergeCategories(first, second) {
  return Object.fromEntries(TYPES.map((type) => [type, unique([...first[type], ...second[type]].map((c) => c.name)).map((name) => ({
    name, subs: unique([first, second].flatMap((s) => s[type].find((c) => c.name === name)?.subs ?? [])),
  }))]));
}

/** 다른 앱의 분류를 가져올 때, 쓰지 않은 기본 분류는 치운다. */
export function adoptCategories(current, imported, txs) {
  const base = defaultCategories();
  const used = categoriesFrom(txs);
  const keep = Object.fromEntries(TYPES.map((type) => [type, current[type].filter((c) => used[type].some((u) => u.name === c.name)
    || !base[type].some((b) => b.name === c.name && b.subs.join() === c.subs.join()))]));
  return mergeCategories(imported, mergeCategories(keep, used));
}

/** 대분류 하나를 고친다. 이름이 바뀌면 그 분류를 쓴 내역, 예산, 고정 지출도 함께 바꾼다. */
export function editCategory(state, type, old, next) {
  const all = state.categories[type];
  const categories = { ...state.categories, [type]: old === null ? [...all, next] : all.map((c) => (c.name === old ? next : c)) };
  if (old === null || old === next.name) return { ...state, categories };
  const out = { ...state, categories, txs: state.txs.map((t) => (t.type === type && t.category === old ? { ...t, category: next.name } : t)) };
  if (type === 'expense') {
    out.budgets = Object.fromEntries(Object.entries(state.budgets).map(([k, v]) => [k === old ? next.name : k, v]));
    out.fixed = state.fixed.map((f) => (f.category === old ? { ...f, category: next.name } : f));
  }
  return out;
}

export function parseCategories(raw) {
  const isName = (s) => typeof s === 'string' && s.trim() && s !== '__proto__';
  const ok = raw && TYPES.every((type) => Array.isArray(raw[type]) && raw[type].every((c) => isName(c?.name) && Array.isArray(c.subs) && c.subs.every(isName) && unique(c.subs).length === c.subs.length)
    && unique(raw[type].map((c) => c.name)).length === raw[type].length);
  if (!ok) throw new Error('분류 목록이 올바르지 않아요.');
  return Object.fromEntries(TYPES.map((type) => [type, raw[type].map((c) => ({ name: c.name, subs: [...c.subs] }))]));
}
