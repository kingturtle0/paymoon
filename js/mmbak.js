// 편한가계부 전용 백업(.mmbak, iOS판)을 월급달 내역으로 바꾼다. 아래 뜻은 실제 백업 파일의 값과 잔액을 맞춰 보며 확인했다.
//   ZDO_TYPE  0 수입, 1 지출, 3 이체 출금, 4 이체 입금(3과 짝), 7 잔액 늘림, 8 잔액 줄임
//   ZISDEL    내역: 1이면 지움. 자산: 0은 사용 중, 1은 지움, 3은 목록에서만 숨김(총자산에는 들어감)
import { addDays, isValidDate } from './cycle.js';
import { guessKind, memoWithSub, sameTx } from './import.js';

const KIND = { 현금: '현금', 은행: '은행', 카드: '카드', 체크카드: '카드', 선불식카드: '선불카드', 저축: '저축', 투자: '투자', 대출: '기타', 보험: '기타', '마이너스 통장': '기타', 기타: '기타' };

// Core Data의 시각은 2001-01-01(UTC)부터 센 초다. 보통은 글자로 된 날짜가 따로 있다.
const dateOf = (t) => {
  const s = String(t.ZTXDATESTR ?? '').slice(0, 10);
  return isValidDate(s) ? s : Number.isFinite(t.ZDATE) ? addDays('2001-01-01', Math.floor((t.ZDATE + 9 * 3600) / 86400)) : null;
};

/** 결과 모양은 import.js의 convert와 같다. deleted는 원래 앱에서 지운 내역 수. */
export function convertMmbak(db, state) {
  if (!['ZINOUTCOME', 'ZASSET', 'ZASSETGROUP', 'ZCATEGORY'].every(db.has)) {
    throw new Error('아직 읽을 수 없는 종류의 백업이에요. 편한가계부에서 엑셀로 내보낸 파일을 골라 주세요.');
  }
  const groups = new Map(db.rows('ZASSETGROUP').map((g) => [g.ZUID, g.ZASSETGROUPNAME]));
  const assets = new Map(db.rows('ZASSET').map((a) => [a.ZUID, a]));
  const cats = new Map(db.rows('ZCATEGORY').map((c) => [c.ZUID, c]));
  const rows = db.rows('ZINOUTCOME').sort((a, b) => a.ZDATE - b.ZDATE || a.Z_PK - b.Z_PK);
  const live = rows.filter((t) => t.ZISDEL !== 1);

  // 쓰는 분류만 원래 순서대로 가져온다.
  const order = [...cats.values()].filter((c) => c.ZISDEL !== 1).sort((a, b) => a.ZORDER - b.ZORDER);
  const names = (rows) => [...new Set(rows.map((c) => String(c.ZNAME ?? '').trim()).filter(Boolean))];
  const listOf = (type) => names(order.filter((c) => c.ZDOTYPE === type && c.ZSTATUS !== 2)).map((name) => ({
    name, subs: names(order.filter((c) => c.ZDOTYPE === type && c.ZSTATUS === 2 && String(cats.get(c.ZPUID)?.ZNAME ?? '').trim() === name)),
  }));
  const categories = { income: listOf(0), expense: listOf(1) };

  const used = new Set(live.flatMap((t) => [t.ZASSETUID, t.ZTOASSETUID]));
  const opening = new Map();
  for (const t of live) {
    const sign = { 7: 1, 8: -1 }[t.ZDO_TYPE];
    if (sign) opening.set(t.ZASSETUID, (opening.get(t.ZASSETUID) ?? 0) + sign * Math.round(t.ZAMOUNT));
  }
  const accounts = [];
  const idOf = new Map();
  for (const a of [...assets.values()].sort((x, y) => x.ZORDER - y.ZORDER)) {
    if (a.ZISDEL && !used.has(a.ZUID)) continue;
    const name = String(a.ZNICNAME ?? '').trim() || '이름 없는 자산';
    const same = state.accounts.find((x) => x.id === a.ZUID) ?? state.accounts.find((x) => x.name.trim() === name);
    idOf.set(a.ZUID, same?.id ?? a.ZUID);
    if (!same) {
      accounts.push({ id: a.ZUID, name, kind: KIND[groups.get(a.ZGROUPUID)] ?? guessKind(name), opening: opening.get(a.ZUID) ?? 0, ...(a.ZISDEL && a.ZISDEL !== 3 ? { hidden: true } : {}) });
    }
  }

  const skipped = [];
  const txs = [];
  const updates = [];
  let duplicates = 0;
  let flipped = 0;
  // 백업의 고유 번호를 그대로 쓰므로, 가져온 뒤 고친 내역도 다시 가져올 때 겹치지 않는다.
  const known = new Map(state.txs.map((t) => [t.id, t]));
  const source = new Set(rows.map((t) => t.ZUID));
  const have = new Map();
  for (const t of state.txs) if (!source.has(t.id)) have.set(sameTx(t), (have.get(sameTx(t)) ?? 0) + 1);

  for (const t of live) {
    const type = { 0: 'income', 1: 'expense', 3: 'transfer' }[t.ZDO_TYPE];
    if (['4', '7', '8'].includes(String(t.ZDO_TYPE))) continue; // 4는 3의 짝이고, 7과 8은 자산의 처음 금액에 넣었다
    const skip = (why) => skipped.push({ line: t.Z_PK, why });
    const date = dateOf(t);
    const amount = Math.round(t.ZAMOUNT);
    const account = idOf.get(t.ZASSETUID);
    const to = idOf.get(t.ZTOASSETUID);
    if (!type) { skip(`알 수 없는 종류 "${t.ZDO_TYPE}"`); continue; }
    if (!isValidDate(date)) { skip('날짜를 읽을 수 없음'); continue; }
    if (!Number.isSafeInteger(amount)) { skip('금액을 읽을 수 없음'); continue; }
    if (amount === 0) { skip('금액이 0원'); continue; }
    if (type === 'transfer' && (!account || !to || account === to)) { skip('이체한 두 자산을 알 수 없음'); continue; }
    const cat = cats.get(t.ZCATEGORYUID);
    const parent = cat?.ZSTATUS === 2 ? cats.get(cat.ZPUID) : null;
    const sub = parent ? String(cat.ZNAME ?? '').trim() : '';
    const memo = [t.ZCONTENT, t.ZMEMO].map((x) => String(x ?? '').trim()).filter((x, i, a) => x && x !== sub && a.indexOf(x) === i).join(', ');
    const tx = { id: t.ZUID, type, amount: Math.abs(amount), date, category: type === 'transfer' ? '이체' : String((parent ?? cat)?.ZNAME ?? '').trim() || '기타', ...(sub && type !== 'transfer' ? { sub } : {}), memo, ...(account ? { account } : {}) };
    if (type === 'transfer') { tx.to = to; if (amount < 0) [tx.account, tx.to] = [to, account]; } else if (amount < 0) { tx.type = type === 'income' ? 'expense' : 'income'; flipped++; }
    const old = known.get(tx.id);
    if (old) {
      duplicates++;
      // 하위 분류가 메모에 붙어 있던 때 가져온 내역이면 제자리로 옮긴다. 사용자가 고친 내역은 건드리지 않는다.
      if (tx.sub && !old.sub && old.category === tx.category && old.memo === memoWithSub(tx)) updates.push({ ...old, sub: tx.sub, memo: tx.memo });
      continue;
    }
    const k = sameTx(tx);
    if (have.get(k)) { have.set(k, have.get(k) - 1); duplicates++; continue; }
    txs.push({ ...tx, at: Math.round((978307200 + t.ZDATE) * 1000) });
  }
  // 이체는 출금과 입금 두 줄이라 한 번만 센다.
  return { txs, updates, categories, accounts, duplicates, skipped, flipped, deleted: rows.filter((t) => t.ZISDEL === 1 && t.ZDO_TYPE !== '4').length, exactBalance: true };
}
