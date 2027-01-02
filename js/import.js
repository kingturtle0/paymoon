// 다른 가계부에서 내보낸 표를 월급달 내역으로 바꾼다. 저장은 하지 않고 결과만 돌려준다.
import { categoriesFrom } from './categories.js';
import { addDays, isValidDate } from './cycle.js';

const norm = (s) => String(s ?? '').replace(/[\s\uFEFF]/g, '').toLowerCase();
// 열 순서는 앱 판마다 다를 수 있어 이름으로 찾는다. 같은 이름이 둘이면 앞의 것을 쓴다.
const HEADERS = {
  date: ['날짜', '일자', '거래일', '날짜/시간', '기간', 'date', 'period'],
  account: ['자산', '계좌', '자산명', '결제수단', 'account', 'accounts'],
  category: ['분류', '대분류', '카테고리', 'category'],
  sub: ['소분류', '하위분류', 'subcategory'],
  note: ['내용', '거래내용', 'note'],
  memo: ['메모', '설명', 'description', 'memo'],
  type: ['수입/지출', '수입지출', '구분', '유형', '종류', 'income/expense', 'type'],
  currency: ['화폐', '통화', 'currency'],
};
const AMOUNT = ['금액', 'amount'];
const isWon = (h) => h === 'krw' || h === '원' || /^(금액|amount)\((원|krw|₩)\)$/.test(h);

function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const h = rows[i].map(norm);
    const col = Object.fromEntries(Object.entries(HEADERS).map(([k, names]) => [k, h.findIndex((x) => names.includes(x))]));
    const won = h.findIndex(isWon);
    col.amount = won >= 0 ? won : h.findIndex((x) => AMOUNT.includes(x));
    col.converted = won >= 0;
    if (col.date >= 0 && col.amount >= 0 && col.type >= 0) return { at: i, col };
  }
  return null;
}

function typeOf(raw) {
  const s = norm(raw);
  if (/차액|잔액|balance|bal\./.test(s)) return 'adjust';
  if (/^이체(입금)$|입금이체|transfer-?in/.test(s)) return 'in';
  if (/이체|transfer/.test(s)) return 'out';
  if (/^(수입|income)$/.test(s)) return 'income';
  if (/^(지출|expense|exp\.)$/.test(s)) return 'expense';
  return null;
}

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
function dateOf(raw, dayFirst, offset) {
  if (typeof raw === 'number' || /^\d{5}(\.\d+)?$/.test(raw)) {
    const n = Math.floor(Number(raw)) + offset;
    return n > 20000 && n < 80000 ? addDays('1899-12-30', n) : null;
  }
  let m = String(raw).match(/^\s*(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
  if (m) return iso(m[1], m[2], m[3]);
  m = String(raw).match(/^\s*(\d{1,2})[-./](\d{1,2})[-./](\d{4})/);
  if (m) return dayFirst ? iso(m[3], m[2], m[1]) : iso(m[3], m[1], m[2]);
  return null;
}

function amountOf(raw) {
  if (typeof raw === 'number') return Math.round(raw);
  const s = String(raw).replace(/[,\s₩원]/g, '').replace('−', '-');
  return /^-?\d+(\.\d+)?$/.test(s) ? Math.round(Number(s)) : NaN;
}

export function guessKind(name) {
  const rules = [[/선불|페이머니|티머니|캐시비|충전|포인트|지역화폐/, '선불카드'], [/카드/, '카드'], [/현금|지갑|cash/i, '현금'],
    [/투자|증권|주식|isa|irp|연금|펀드|코인|etf/i, '투자'], [/적금|예금|저축|비상금|청약|파킹/, '저축']];
  return rules.find(([re]) => re.test(name))?.[1] ?? '은행';
}

// 예전에는 하위 분류를 메모 앞에 붙여 저장했다. 그때 가져온 내역과도 같은지 알 수 있게 합쳐서 비교한다.
export const memoWithSub = (t) => [t.sub, t.memo].filter(Boolean).join(', ');
export const sameTx = (t) => [t.date, t.type, t.amount, t.category, t.account ?? '', t.to ?? '', memoWithSub(t)].join('\u0001');

/**
 * sheets: readTable 결과, state: 지금 상태, newId: 새 id를 만드는 함수
 * 결과: 새 내역, 새 자산, 이미 있어서 뺀 건수, 가져오지 못한 행과 이유
 */
export function convert(sheets, state, newId) {
  let found = null;
  for (const sheet of sheets) {
    const h = findHeader(sheet.rows);
    if (h) { found = { ...h, ...sheet }; break; }
  }
  if (!found) {
    const seen = sheets.flatMap((s) => s.rows).find((r) => r.filter((c) => c !== '').length >= 3) ?? [];
    throw new Error(`날짜, 금액, 수입/지출 열을 찾지 못했어요. 파일의 첫 줄: ${seen.slice(0, 12).join(', ').slice(0, 200) || '(비어 있음)'}`);
  }
  const { col, rows, at, dateOffset } = found;
  const body = rows.slice(at + 1).map((r, i) => ({ r, line: at + i + 2 })).filter(({ r }) => r.some((c) => c !== ''));
  const cell = (r, k) => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');
  // 25/12/2026처럼 첫 숫자가 12를 넘는 행이 있으면 일/월/년 순서로 본다.
  const dayFirst = body.some(({ r }) => Number(String(r[col.date]).match(/^\s*(\d{1,2})[-./]\d{1,2}[-./]\d{4}/)?.[1]) > 12);

  const skipped = [];
  const accounts = [];
  const byName = new Map(state.accounts.map((a) => [a.name.trim(), a.id]));
  const accountId = (name) => {
    if (!byName.has(name)) {
      const a = { id: newId(), name, kind: guessKind(name), opening: 0 };
      accounts.push(a);
      byName.set(name, a.id);
    }
    return byName.get(name);
  };

  const parsed = [];
  let flipped = 0;
  for (const { r, line } of body) {
    const skip = (why) => skipped.push({ line, why });
    const kind = typeOf(cell(r, 'type'));
    const date = dateOf(r[col.date] ?? '', dayFirst, dateOffset);
    let amount = amountOf(r[col.amount] ?? '');
    const currency = norm(cell(r, 'currency'));
    if (kind === 'adjust') { skip('잔액을 맞춘 기록'); continue; }
    if (!kind) { skip(`알 수 없는 종류 "${cell(r, 'type')}"`); continue; }
    if (!isValidDate(date)) { skip('날짜를 읽을 수 없음'); continue; }
    if (!Number.isSafeInteger(amount)) { skip('금액을 읽을 수 없음'); continue; }
    if (amount === 0) { skip('금액이 0원'); continue; }
    if (!col.converted && currency && !['krw', '원', '₩'].includes(currency)) { skip('원화가 아닌 금액'); continue; }
    let account = cell(r, 'account');
    const category = cell(r, 'category');
    const detail = [cell(r, 'note'), cell(r, 'memo')].filter((x, i, a) => x && a.indexOf(x) === i);
    if (kind === 'in' || kind === 'out') {
      // 이체는 분류 칸에 상대 자산 이름이 들어온다고 본다.
      let to = category;
      if (kind === 'in') [account, to] = [to, account];
      if (amount < 0) { [account, to] = [to, account]; amount = -amount; }
      if (!account || !to || account === to) { skip('이체한 두 자산을 알 수 없음'); continue; }
      parsed.push({ line, kind, date, type: 'transfer', amount, category: '이체', from: account, dest: to, memo: detail.join(', ') });
      continue;
    }
    // 음수 지출은 환불, 음수 수입은 돌려준 돈이다. 합계가 같도록 반대 종류로 적는다.
    if (amount < 0) flipped++;
    const type = amount > 0 ? kind : kind === 'income' ? 'expense' : 'income';
    const sub = cell(r, 'sub');
    parsed.push({ line, kind, date, type, amount: Math.abs(amount), category: category || '기타', from: account, sub, memo: detail.filter((x) => x !== sub).join(', ') });
  }

  // 같은 이체가 출금과 입금 두 줄로 오면 하나만 남긴다.
  const pair = (p) => [p.date, p.amount, p.from, p.dest].join('\u0001');
  const outs = new Map();
  for (const p of parsed) if (p.kind === 'out') outs.set(pair(p), (outs.get(pair(p)) ?? 0) + 1);
  const single = parsed.filter((p) => {
    if (p.kind !== 'in' || !outs.get(pair(p))) return true;
    outs.set(pair(p), outs.get(pair(p)) - 1);
    return false;
  });

  // 다시 가져와도 두 번 들어가지 않게 한다. 하루에 똑같은 내역이 두 건일 수 있어 개수로 센다.
  const have = new Map();
  for (const t of state.txs) have.set(sameTx(t), (have.get(sameTx(t)) ?? 0) + 1);
  const txs = [];
  let duplicates = 0;
  for (const p of single) {
    const t = {
      id: '', type: p.type, amount: p.amount, date: p.date, category: p.category, ...(p.sub ? { sub: p.sub } : {}), memo: p.memo,
      ...(p.from ? { account: accountId(p.from) } : {}), ...(p.dest ? { to: accountId(p.dest) } : {}),
    };
    const k = sameTx(t);
    if (have.get(k)) { have.set(k, have.get(k) - 1); duplicates++; continue; }
    txs.push({ ...t, id: newId() });
  }
  // 파일이 최신순이어도 날짜순으로 저장한다.
  txs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { txs, accounts, duplicates, skipped, flipped, categories: categoriesFrom(txs) };
}
