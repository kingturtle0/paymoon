// 고정 지출. 내역을 자동으로 만들지 않고 "예정"으로만 보여준다. 실제로 나간 금액은 사용자가 확정한다.
import { addMonths, dayInMonth, monthKey } from './cycle.js';

export const occurrenceId = (fixed, month) => `${fixed.id}@${month}`;

/** 기간 안에서 아직 기록하지도 건너뛰지도 않은 고정 지출. 이미 끝난 기간에는 없다. */
export function pendingFixed(fixed, txs, range, today) {
  if (range.end < today) return [];
  const done = new Set(txs.map((t) => t.fixed).filter(Boolean));
  const out = [];
  for (let m = monthKey(range.start); m <= monthKey(range.end); m = addMonths(m, 1)) {
    for (const f of fixed) {
      const date = dayInMonth(m, f.day);
      if (date < range.start || date > range.end || date < f.from) continue;
      if (f.skips.includes(m) || done.has(occurrenceId(f, m))) continue;
      out.push({ ...f, month: m, date });
    }
  }
  return out.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));
}
