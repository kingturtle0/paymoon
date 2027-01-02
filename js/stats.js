import { diffDays, addDays, weekday } from './cycle.js';

export const inPeriod = (txs, { start, end }) => txs.filter((t) => t.date >= start && t.date <= end);

export function summarize(txs, range) {
  const sum = { income: 0, expense: 0, categories: { income: [], expense: [] } };
  const by = { income: new Map(), expense: new Map() };
  const subs = { income: new Map(), expense: new Map() };
  for (const t of inPeriod(txs, range)) {
    if (t.type === 'transfer') continue; // 내 자산끼리 옮긴 돈은 수입도 지출도 아니다
    sum[t.type] += t.amount;
    by[t.type].set(t.category, (by[t.type].get(t.category) ?? 0) + t.amount);
    if (!subs[t.type].has(t.category)) subs[t.type].set(t.category, new Map());
    const inner = subs[t.type].get(t.category);
    inner.set(t.sub ?? '', (inner.get(t.sub ?? '') ?? 0) + t.amount);
  }
  for (const type of ['income', 'expense']) {
    sum.categories[type] = [...by[type]]
      .map(([name, amount]) => ({ name, amount, share: amount / sum[type],
        subs: [...subs[type].get(name)].map(([sub, n]) => ({ name: sub, amount: n })).sort((a, b) => b.amount - a.amount) }))
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ko'));
  }
  sum.balance = sum.income - sum.expense;
  return sum;
}

/** 오늘을 포함해 남은 날과 하루에 쓸 수 있는 돈. reserved는 곧 나갈 고정 지출. 진행 중인 기간이 아니면 null */
export function allowance(balance, range, today, reserved = 0) {
  if (today < range.start || today > range.end) return null;
  const daysLeft = diffDays(today, range.end) + 1;
  return { daysLeft, perDay: Math.max(0, Math.floor((balance - reserved) / daysLeft)) };
}

/** 이전 기간 지출. 진행 중이면 같은 일수만큼만 잘라야 공정한 비교가 된다. */
export function previousExpense(txs, range, prev, today) {
  const running = today >= range.start && today <= range.end;
  let end = prev.end;
  if (running) {
    const same = addDays(prev.start, diffDays(range.start, today));
    if (same < end) end = same;
  }
  return summarize(txs, { start: prev.start, end }).expense;
}

/**
 * 분류별 예산 현황. 아직 안 나간 고정 지출(plans)도 이미 쓴 것으로 보고 남은 금액을 구한다.
 * left가 음수면 예산을 넘었거나 넘을 예정이다.
 */
export function budgetStatus(budgets, spentCategories, plans) {
  const spent = new Map(spentCategories.map((c) => [c.name, c.amount]));
  return Object.entries(budgets).map(([name, limit]) => {
    const used = spent.get(name) ?? 0;
    const planned = plans.reduce((s, f) => s + (f.category === name ? f.amount : 0), 0);
    return { name, limit, used, planned, left: limit - used - planned };
  });
}

/** 기간을 일~토 주로 나눈다. 첫 주와 마지막 주는 기간에 맞춰 잘린다. */
export function weeksOf({ start, end }) {
  const weeks = [];
  for (let s = start; s <= end;) {
    const sat = addDays(s, 6 - weekday(s));
    const e = sat < end ? sat : end;
    weeks.push({ start: s, end: e });
    s = addDays(e, 1);
  }
  return weeks;
}
