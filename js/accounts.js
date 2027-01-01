// 자산 잔액. 잔액은 저장하지 않고 처음 금액 + 오늘까지의 내역으로 계산한다.
export const KINDS = ['현금', '은행', '카드', '선불카드', '저축', '투자', '기타'];

/** 이 내역이 자산 id의 잔액을 얼마나 바꾸는가 */
export function effect(tx, id) {
  if (tx.type === 'transfer') return (tx.to === id ? tx.amount : 0) - (tx.account === id ? tx.amount : 0);
  if (tx.account !== id) return 0;
  return tx.type === 'income' ? tx.amount : -tx.amount;
}

export const flowOf = (id, txs, today) => txs.reduce((s, t) => s + (t.date <= today ? effect(t, id) : 0), 0);
export const usesAccount = (tx, id) => tx.account === id || tx.to === id;

export function accountSummary(accounts, txs, today) {
  const items = accounts.map((a) => ({ ...a, balance: a.opening + flowOf(a.id, txs, today) }));
  // 숨긴 자산은 더 쓰지 않는 자산이라 순자산에서 뺀다.
  const shown = items.filter((a) => !a.hidden);
  const plus = shown.reduce((s, a) => s + Math.max(a.balance, 0), 0);
  const minus = shown.reduce((s, a) => s + Math.min(a.balance, 0), 0);
  return { items, plus, minus, net: plus + minus };
}
