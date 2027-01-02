import * as C from './cycle.js';
import { HOLIDAYS, HOLIDAY_YEARS } from './holidays.js';
import { inPeriod, summarize, allowance, previousExpense, budgetStatus, weeksOf } from './stats.js';
import { pendingFixed, occurrenceId } from './fixed.js';
import { KINDS, accountSummary, flowOf, usesAccount } from './accounts.js';
import { readTable } from './xlsx.js';
import { isSqlite, openSqlite } from './sqlite.js';
import { convertMmbak } from './mmbak.js';
import { convert } from './import.js';
import { adoptCategories, categoriesOf, editCategory, subsOf } from './categories.js';
import { emptyState, legacy, parseState } from './store.js';
import { diff, withOrder } from './sync.js';
import * as cloud from './cloud.js';

const $ = (id) => document.getElementById(id);
const won = (n) => `${n.toLocaleString('ko-KR')}원`;
const WD = '일월화수목금토';
const md = (iso) => `${+iso.slice(5, 7)}월 ${+iso.slice(8)}일(${WD[C.weekday(iso)]})`;

/** 텍스트는 언제나 textContent로 들어가므로 메모에 HTML이 있어도 실행되지 않는다. */
function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}

let state;
let today = C.todayIso();
let key;
let page = 'ledger';
let view = 'list';
let picked = null;    // 달력에서 고른 날
let editing = null;   // 수정 중인 내역 id
let confirming = null; // 기록 중인 고정 지출 예정 건
let editingFixed = null;
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function toast(msg) {
  $('toast').textContent = msg;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $('toast').textContent = ''; }, 3500);
}
let uid = null;
let inSync = false;   // 서버의 최신 상태를 받았는가
const online = () => { if (!inSync) toast('서버와 연결된 뒤에 다시 해주세요.'); return inSync; };
let saving = Promise.resolve();
/** 화면을 먼저 바꾸고 바뀐 부분만 서버에 보낸다. 서버가 거부하면 지켜보던 쪽(onData)에서 원래대로 돌아온다. */
function commit(next, prev = state) {
  state = next;
  saving = cloud.write(uid, prev, next);
  saving.catch((e) => { console.error(e); toast('서버에 저장하지 못했어요. 방금 적은 내용을 확인해 주세요.'); });
  return true;
}
const setKeyFor = (iso) => { key = C.keyOf(state.mode, iso, state.pay); };
const title = (k) => {
  const y = k.slice(0, 4) === today.slice(0, 4) ? '' : `${k.slice(0, 4)}년 `;
  return `${y}${+k.slice(5)}월${state.mode === 'pay' ? ' 월급' : ''}`;
};

function shiftReason(k) {
  const start = C.payday(k, state.pay);
  if (state.pay.overrides[k]) return `입금일을 ${md(start)}로 직접 정했어요`;
  const base = C.nominalPayday(k, state.pay);
  if (base === start) return '';
  return `${+base.slice(8)}일이 ${HOLIDAYS[base] ?? WD[C.weekday(base)] + '요일'}이라 ${md(start)}부터 시작해요`;
}

function render() {
  const range = C.period(state.mode, key, state.pay);
  const sum = summarize(state.txs, range);
  const plans = pendingFixed(state.fixed, state.txs, range, today);
  const reserved = plans.reduce((s, f) => s + f.amount, 0);
  const left = allowance(sum.balance, range, today, reserved);
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', b.dataset.mode === state.mode);
  for (const b of document.querySelectorAll('[data-page]')) b.setAttribute('aria-pressed', b.dataset.page === page);
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === view);
  const ledger = page === 'ledger';
  const periodic = ledger || page === 'stats';
  document.querySelector('header .seg').hidden = !periodic;
  $('period').hidden = $('p-note').hidden = $('totals').hidden = !periodic;
  $('views').hidden = !ledger;
  $('hero').hidden = !ledger || view !== 'list';
  $('add').hidden = !ledger;
  $('view').hidden = page === 'settings';
  $('settings').hidden = page !== 'settings';
  $('p-title').textContent = title(key);
  $('p-range').textContent = `${md(range.start)} ~ ${md(range.end)}, ${range.days}일`;
  $('p-note').textContent = state.mode === 'pay' ? shiftReason(key) : '';
  $('go-today').hidden = !periodic || Boolean(left);

  if (left && sum.balance > reserved) {
    $('h-label').textContent = '하루에 쓸 수 있는 돈';
    $('h-value').textContent = won(left.perDay);
    $('h-sub').textContent = reserved
      ? `남은 ${won(sum.balance)}에서 나갈 고정 지출 ${won(reserved)}을 빼고 ${left.daysLeft}일로 나눈 금액`
      : `남은 ${won(sum.balance)}을 오늘부터 ${left.daysLeft}일로 나눈 금액`;
  } else {
    $('h-label').textContent = sum.balance < 0 ? '들어온 돈보다 더 쓴 금액' : '남은 돈';
    $('h-value').textContent = won(Math.abs(sum.balance));
    $('h-sub').textContent = !left ? '' : sum.income === 0
      ? '들어온 월급을 기록하면 하루에 쓸 수 있는 돈을 알려드려요'
      : reserved > 0 && sum.balance >= 0 ? `앞으로 나갈 고정 지출이 ${won(reserved)}이라 여유가 없어요`
      : `${state.mode === 'pay' ? '다음 월급날' : '다음 달'}까지 ${left.daysLeft}일 남았어요`;
  }
  $('strip').replaceChildren(...Array.from({ length: range.days }, (_, i) => {
    const d = C.addDays(range.start, i);
    return el('i', { className: d < today ? 'past' : d === today ? 'now' : '' });
  }));
  $('s-start').textContent = state.mode === 'pay' ? '월급날' : '1일';
  $('s-end').textContent = state.mode === 'pay' ? `다음 월급 ${md(C.addDays(range.end, 1))}` : '말일';
  $('t-income').textContent = won(sum.income);
  $('t-expense').textContent = won(sum.expense);
  $('t-balance').textContent = won(sum.balance);
  const draw = {
    ledger: () => ({ list: listView, calendar: calendarView, weekly: weeklyView })[view](range, plans),
    stats: () => statsView(range, sum, plans),
    assets: assetsView,
    settings: () => [],
  };
  $('view').replaceChildren(...draw[page]());
}

function planView(plans) {
  if (!plans.length) return [];
  return [
    el('div', { className: 'day' }, el('span', { textContent: '나갈 고정 지출' }), el('span', { className: 'num', textContent: won(plans.reduce((s, f) => s + f.amount, 0)) })),
    el('div', { className: 'group' }, ...plans.map((f) => el('button', { className: 'tx plan', onclick: () => openTx(null, f) },
      el('span', { className: 'what' }, f.name, el('small', { textContent: `${md(f.date)}${f.date < today ? ', 아직 기록 안 함' : ''}` })),
      el('span', { className: 'num', textContent: won(f.amount) })))),
  ];
}

const nameOf = (id) => state.accounts.find((a) => a.id === id)?.name;
function txRow(t) {
  const transfer = t.type === 'transfer';
  const sub = [transfer ? `${nameOf(t.account)} → ${nameOf(t.to)}` : nameOf(t.account), t.memo].filter(Boolean).join(', ');
  return el('button', { className: 'tx', onclick: () => openTx(t) },
    el('span', { className: 'what' }, t.sub ? `${t.category} / ${t.sub}` : t.category, ...(sub ? [el('small', { textContent: sub })] : [])),
    el('span', { className: `num ${t.type}`, textContent: `${transfer ? '' : t.type === 'income' ? '+' : '−'}${won(t.amount)}` }));
}

/** 달력 칸처럼 좁은 곳에서만 쓰는 짧은 금액 */
const short = (n) => (n < 10000 ? n.toLocaleString('ko-KR') : `${(Math.floor(n / 1000) / 10).toLocaleString('ko-KR')}만`);
const pickedIn = (range) => {
  if (picked && picked >= range.start && picked <= range.end) return picked;
  return today >= range.start && today <= range.end ? today : range.start;
};

function calendarView(range, plans) {
  const day = pickedIn(range);
  const cells = Array.from({ length: range.days }, (_, i) => {
    const d = C.addDays(range.start, i);
    const s = summarize(state.txs, { start: d, end: d });
    const due = plans.some((f) => f.date === d);
    const label = +d.slice(8) === 1 || i === 0 ? `${+d.slice(5, 7)}.${+d.slice(8)}` : String(+d.slice(8));
    const b = el('button', { onclick: () => { picked = d; render(); } },
      el('span', { className: d === today ? 'today' : C.weekday(d) === 0 || HOLIDAYS[d] ? 'off' : '', textContent: label }),
      ...(s.income ? [el('small', { className: 'income', textContent: `+${short(s.income)}` })] : []),
      ...(s.expense ? [el('small', { textContent: `−${short(s.expense)}` })] : []),
      ...(due ? [el('i', { className: 'due' })] : []));
    b.setAttribute('aria-pressed', d === day);
    b.setAttribute('aria-label', [md(d), HOLIDAYS[d], s.income && `수입 ${won(s.income)}`, s.expense && `지출 ${won(s.expense)}`, due && '고정 지출 예정'].filter(Boolean).join(', '));
    return b;
  });
  const items = inPeriod(state.txs, { start: day, end: day }).toReversed();
  const due = plans.filter((f) => f.date === day);
  return [
    el('div', { className: 'cal' }, ...[...WD].map((w) => el('b', { textContent: w })),
      ...Array.from({ length: C.weekday(range.start) }, () => el('span')), ...cells),
    el('div', { className: 'day' }, el('span', { textContent: `${md(day)}${HOLIDAYS[day] ? ` ${HOLIDAYS[day]}` : ''}` })),
    items.length ? el('div', { className: 'group' }, ...items.map(txRow)) : el('p', { className: 'hint', textContent: '이날은 내역이 없어요.' }),
    ...planView(due),
  ];
}

function weeklyView(range) {
  return [el('div', { className: 'group' }, ...weeksOf(range).toReversed().map((w) => {
    const s = summarize(state.txs, w);
    const items = inPeriod(state.txs, w).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return el('details', { className: 'week' },
      el('summary', {}, el('span', { textContent: `${md(w.start)} ~ ${md(w.end)}` }),
        ...(s.income ? [el('span', { className: 'num income', textContent: `+${won(s.income)}` })] : []),
        el('span', { className: 'num', textContent: `${s.expense ? '−' : ''}${won(s.expense)}` })),
      ...(items.length ? items.map(txRow) : [el('p', { className: 'empty', textContent: '이 주에는 내역이 없어요.' })]));
  }))];
}

function assetsView() {
  const { items, plus, minus, net } = accountSummary(state.accounts, state.txs, today);
  const hidden = items.filter((a) => a.hidden);
  const row = (a) => el('button', { className: 'tx', onclick: () => openAccount(a) },
    el('span', { className: 'what', textContent: a.name }), el('span', { className: 'num', textContent: won(a.balance) }));
  const add = el('div', { className: 'row' }, el('button', { id: 'add-account', textContent: '자산 추가', onclick: () => openAccount() }),
    ...(items.filter((a) => !a.hidden).length > 1 ? [el('button', { id: 'move', textContent: '자산끼리 옮기기', onclick: () => openTx(null, null, 'transfer') })] : []));
  if (!items.length) {
    return [el('p', { className: 'empty', textContent: '통장, 카드, 현금을 등록하면 잔액을 자동으로 계산해요. 내역을 적을 때 어디서 나간 돈인지 고를 수 있어요.' }), add];
  }
  return [
    el('div', { className: 'net' }, el('p', { textContent: '순자산' }), el('strong', { className: 'num', textContent: won(net) }),
      el('p', { textContent: `가진 돈 ${won(plus)}, 갚을 돈 ${won(-minus)}` })),
    ...KINDS.flatMap((kind) => {
      const list = items.filter((a) => a.kind === kind && !a.hidden);
      if (!list.length) return [];
      return [el('div', { className: 'day' }, el('span', { textContent: kind }), el('span', { className: 'num', textContent: won(list.reduce((s, a) => s + a.balance, 0)) })),
        el('div', { className: 'group' }, ...list.map(row))];
    }),
    ...(hidden.length ? [el('details', { className: 'week group hidden-assets' }, el('summary', {}, el('span', { textContent: `숨긴 자산 ${hidden.length}개` }),
      el('small', { textContent: '순자산에 넣지 않아요' })), ...hidden.map(row))] : []),
    add,
  ];
}

function listView(range, plans) {
  const txs = inPeriod(state.txs, range);
  if (!txs.length) return [...planView(plans), el('p', { className: 'empty', textContent: '이 기간에는 내역이 없어요.' })];
  const days = Map.groupBy ? Map.groupBy(txs, (t) => t.date) : txs.reduce((m, t) => m.set(t.date, [...(m.get(t.date) ?? []), t]), new Map());
  return [...planView(plans), ...[...days].sort(([a], [b]) => (a < b ? 1 : -1)).flatMap(([date, items]) => {
    const spent = items.reduce((s, t) => s + (t.type === 'expense' ? t.amount : 0), 0);
    return [
      el('div', { className: 'day' }, el('span', { textContent: md(date) }), el('span', { className: 'num', textContent: spent ? `지출 ${won(spent)}` : '' })),
      el('div', { className: 'group' }, ...items.toReversed().map(txRow)),
    ];
  })];
}

function bar(share) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'bar');
  svg.setAttribute('aria-hidden', 'true');
  const r = document.createElementNS(NS, 'rect');
  for (const [k, v] of Object.entries({ width: `${Math.max(share * 100, 1)}%`, height: 8, rx: 4 })) r.setAttribute(k, v);
  svg.append(r);
  return svg;
}

/** 쓴 만큼은 진하게, 나갈 고정 지출은 옅게. 예산을 넘으면 색과 글자로 함께 알린다. */
function budgetBar({ limit, used, planned, left }) {
  const svg = bar(1);
  const solid = svg.firstChild;
  solid.setAttribute('class', 'rail');
  const pct = (n) => Math.min(n / limit, 1) * 100;
  for (const [cls, n] of [['plan', used + planned], [left < 0 ? 'over' : '', used]]) {
    if (!n || (cls === 'plan' && !planned)) continue;
    const r = solid.cloneNode();
    r.setAttribute('class', cls);
    r.setAttribute('width', `${pct(n)}%`);
    svg.append(r);
  }
  return svg;
}

function budgetView(sum, plans) {
  const items = budgetStatus(state.budgets, sum.categories.expense, plans);
  return [
    el('div', { className: 'head' }, el('h3', { textContent: '예산' }), el('button', { className: 'text', textContent: items.length ? '예산 고치기' : '예산 정하기', onclick: openBudgets })),
    items.length ? el('div', { className: 'group' }, ...items.map((b) => el('div', { className: 'cat' },
      el('div', { className: 'top' }, el('span', { textContent: b.name }),
        el('span', { className: `num${b.left < 0 ? ' over-text' : ''}`, textContent: b.left < 0 ? `${won(-b.left)} 초과` : `${won(b.left)} 남음` })),
      budgetBar(b),
      el('small', { textContent: `${won(b.limit)} 중 ${won(b.used)} 씀${b.planned ? `, 고정 지출 ${won(b.planned)} 예정` : ''}` }))))
      : el('p', { className: 'hint', textContent: '식비, 쇼핑처럼 신경 쓰이는 분류에 한도를 정해 보세요.' }),
  ];
}

/** 하위 분류가 있으면 눌러서 펼칠 수 있다. */
function statRow(c) {
  const head = [el('div', { className: 'top' },
    el('span', {}, c.name, el('small', { textContent: `${Math.round(c.share * 100)}%` })),
    el('span', { className: 'num', textContent: won(c.amount) })), bar(c.share)];
  if (!c.subs.some((x) => x.name)) return el('div', { className: 'cat' }, ...head);
  return el('details', { className: 'cat' }, el('summary', {}, ...head, el('small', { textContent: `하위 분류 ${c.subs.filter((x) => x.name).length}개 보기` })),
    el('ul', { className: 'facts' }, ...c.subs.map((x) => el('li', {}, el('span', { textContent: x.name || '하위 분류 없음' }), el('span', { className: 'num', textContent: won(x.amount) })))));
}

function statsView(range, sum, plans) {
  const budget = budgetView(sum, plans);
  if (!sum.income && !sum.expense) return [...budget, el('p', { className: 'empty', textContent: '내역을 추가하면 분류별로 모아 보여드려요.' })];
  const prev = C.period(state.mode, C.addMonths(key, -1), state.pay);
  const before = previousExpense(state.txs, range, prev, today);
  const running = today >= range.start && today <= range.end;
  // 진행 중이면 이번 기간도 오늘까지의 지출만 비교한다(미리 적어 둔 지출 제외).
  const now = running ? summarize(state.txs, { start: range.start, end: today }).expense : sum.expense;
  const out = [...budget];
  if (before > 0) {
    const diff = now - before;
    const what = running ? `지난 ${state.mode === 'pay' ? '주기' : '달'} 같은 시점` : `그 전 ${state.mode === 'pay' ? '주기' : '달'}`;
    out.push(el('p', { className: 'hint', textContent: diff === 0 ? `${what}과 똑같이 썼어요.` : `${what}보다 ${won(Math.abs(diff))} ${diff > 0 ? '더' : '덜'} 썼어요.` }));
  }
  for (const [type, name] of [['expense', '지출'], ['income', '수입']]) {
    const cats = sum.categories[type];
    if (!cats.length) continue;
    out.push(el('h3', { textContent: `${name} 분류` }), el('div', { className: 'group' }, ...cats.map(statRow)));
  }
  return out;
}

// ---- 내역 입력·수정
const form = $('tx-form');
const digits = (s) => s.replace(/\D/g, '').slice(0, 12);

const chip = (name, value, text, checked) => el('label', {}, el('input', { type: 'radio', name, value, checked }), el('span', { textContent: text }));
function drawCats(selected, sub) {
  if (form.type.value === 'transfer') return;
  const list = categoriesOf(form.type.value, state);
  if (selected && !list.includes(selected)) list.push(selected);
  $('cats').replaceChildren(...list.map((c, i) => chip('category', c, c, selected ? c === selected : i === 0)));
  drawSubs(sub);
}
/** 고른 대분류의 하위 분류만 보여준다. 고르지 않아도 저장할 수 있다. */
function drawSubs(selected) {
  const main = form.category?.value ?? '';
  const list = [...subsOf(form.type.value, main, state)];
  if (selected && !list.includes(selected)) list.push(selected);
  $('sub-set').hidden = !list.length;
  $('sub-label').textContent = `${main} 하위 분류`;
  $('subs').replaceChildren(...(list.length ? [chip('sub', '', '선택 안 함', !selected), ...list.map((c) => chip('sub', c, c, c === selected))] : []));
}
/** 종류에 맞는 자산 칸을 그린다. 새 내역은 같은 종류에서 마지막에 쓴 자산을 먼저 고른다. */
function drawAccounts(t) {
  const type = form.type.value;
  const transfer = type === 'transfer';
  const last = t ?? state.txs.findLast((x) => x.type === type);
  // 숨긴 자산은 그 자산을 쓴 내역을 고칠 때만 보인다.
  const usable = state.accounts.filter((a) => !a.hidden || a.id === t?.account || a.id === t?.to);
  const options = () => usable.map((a) => el('option', { value: a.id, textContent: a.name }));
  form.account.replaceChildren(...(transfer ? [] : [el('option', { value: '', textContent: '선택 안 함' })]), ...options());
  form.to.replaceChildren(...options());
  form.account.value = last?.account ?? (transfer ? usable[0]?.id ?? '' : '');
  form.to.value = last?.to ?? usable.find((a) => a.id !== form.account.value)?.id ?? '';
  $('l-account').textContent = transfer ? '보내는 곳' : '자산';
  if (form.account.selectedIndex < 0) form.account.selectedIndex = 0;
  if (form.to.selectedIndex < 0) form.to.selectedIndex = 0;
  $('f-account').hidden = !usable.length;
  $('f-to').hidden = !transfer || !usable.length;
  $('cat-set').hidden = transfer;
  if (transfer) $('sub-set').hidden = true;
  $('tx-move').hidden = !transfer;
  $('tx-error').textContent = transfer && usable.length < 2 ? '이체하려면 자산 메뉴에서 자산을 두 개 이상 등록해 주세요.' : '';
}
function drawCycleHint() {
  const d = form.date.value;
  $('tx-cycle').textContent = C.isValidDate(d) ? `${+C.payKeyOf(d, state.pay).slice(5)}월 월급에서 계산돼요` : '';
}
/** t: 수정할 내역, plan: 기록할 고정 지출 예정 건 */
function openTx(t = null, plan = null, type = 'expense') {
  editing = t?.id ?? null;
  confirming = plan;
  if (plan) t = { type: 'expense', amount: plan.amount, date: plan.date > today ? today : plan.date, category: plan.category, memo: plan.name };
  $('tx-title').textContent = plan ? '고정 지출 기록' : t ? '내역 수정' : '내역 추가';
  $('tx-delete').textContent = plan ? '이번엔 건너뛰기' : '삭제';
  const range = C.period(state.mode, key, state.pay);
  form.type.value = t?.type ?? type;
  form.amount.value = t ? t.amount.toLocaleString('ko-KR') : '';
  form.date.value = t?.date ?? (view === 'calendar' ? pickedIn(range) : today >= range.start && today <= range.end ? today : range.start);
  form.memo.value = t?.memo ?? '';
  drawCats(t?.category, t?.sub);
  drawAccounts(plan ? null : t);
  drawCycleHint();
  $('tx-more').hidden = Boolean(t);
  $('tx-delete').hidden = !t;
  $('tx-dialog').showModal();
  if (!t) form.amount.focus();
}
form.addEventListener('change', (e) => {
  if (e.target.name === 'type') { drawCats(); drawAccounts(); }
  if (e.target.name === 'category') drawSubs();
  if (e.target.name === 'date') drawCycleHint();
  if (['account', 'to'].includes(e.target.name)) $('tx-error').textContent = '';
});
function commaInput(input) {
  input.addEventListener('input', () => {
    const d = digits(input.value);
    input.value = d ? Number(d).toLocaleString('ko-KR') : '';
  });
  return input;
}
commaInput(form.amount);
commaInput($('fx-form').amount);
let keepOpen = false;
$('tx-more').onclick = () => { keepOpen = true; form.requestSubmit(); keepOpen = false; };
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const amount = Number(digits(form.amount.value));
  const date = form.date.value;
  if (!amount) { $('tx-error').textContent = '금액을 입력해 주세요.'; form.amount.focus(); return; }
  if (!C.isValidDate(date)) { $('tx-error').textContent = '날짜를 골라 주세요.'; return; }
  const type = form.type.value;
  const transfer = type === 'transfer';
  const account = form.account.value;
  const to = form.to.value;
  if (transfer && (!account || !to || account === to)) { $('tx-error').textContent = '보내는 곳과 받는 곳을 서로 다르게 골라 주세요.'; return; }
  const old = state.txs.find((t) => t.id === editing);
  const link = transfer ? null : confirming ? occurrenceId(confirming, confirming.month) : old?.fixed;
  const tx = {
    id: editing ?? newId(),
    type, amount, date, category: transfer ? '이체' : form.category.value, ...(!transfer && form.sub?.value ? { sub: form.sub.value } : {}), memo: form.memo.value.trim(),
    ...(account ? { account } : {}),
    ...(transfer ? { to } : {}),
    ...(link ? { fixed: link } : {}),
    at: old ? old.at ?? 0 : Date.now(),
  };
  const txs = editing ? state.txs.map((t) => (t.id === editing ? tx : t)) : [...state.txs, tx];
  if (!commit({ ...state, txs })) return;
  setKeyFor(date);
  picked = date;
  render();
  if (keepOpen) {
    form.amount.value = '';
    form.memo.value = '';
    $('tx-error').textContent = '';
    form.amount.focus();
  } else $('tx-dialog').close();
  toast('저장했어요');
});
$('tx-delete').onclick = () => {
  if (confirming) {
    const { id, month } = confirming;
    if (!commit({ ...state, fixed: state.fixed.map((f) => (f.id === id ? { ...f, skips: [...f.skips, month] } : f)) })) return;
    $('tx-dialog').close();
    render();
    toast('이번 고정 지출은 건너뛰어요');
    return;
  }
  if (!confirm('이 내역을 삭제할까요?')) return;
  if (!commit({ ...state, txs: state.txs.filter((t) => t.id !== editing) })) return;
  $('tx-dialog').close();
  render();
  toast('삭제했어요');
};

// ---- 설정
$('s-day').append(...Array.from({ length: 31 }, (_, i) => el('option', { value: i + 1, textContent: `매달 ${i + 1}일` })));
const ym = (k) => `${+k.slice(0, 4)}년 ${+k.slice(5)}월`;
const SHIFT = { before: '휴일이면 앞당김', after: '휴일이면 다음 평일', none: '휴일이어도 그대로' };
function drawSettings() {
  $('set-error').textContent = '';
  $('rule-error').textContent = '';
  const cur = C.payKeyOf(today, state.pay);
  const rule = C.ruleOf(cur, state.pay);
  $('s-day').value = rule.day;
  $('s-shift').value = rule.shift;
  $('s-from').replaceChildren(el('option', { value: '', textContent: '모든 기간' }), ...Array.from({ length: 25 }, (_, i) => {
    const k = C.addMonths(cur, i - 12);
    return el('option', { value: k, textContent: `${ym(k)} 월급부터` });
  }));
  const { rules } = state.pay;
  $('rules').replaceChildren(...rules.map((r, i) => el('li', {},
    el('span', { className: 'm' }, `매달 ${r.day}일`, el('small', { textContent: `${r.from ? `${ym(r.from)} 월급부터` : '처음부터'}, ${SHIFT[r.shift]}` })),
    ...(i > 0 && i === rules.length - 1 ? [el('button', { textContent: '되돌리기', onclick: () => {
      if (confirm(`${ym(r.from)}부터 바꾼 월급날을 되돌릴까요? 그 뒤에 직접 고친 입금일도 지워져요.`)) applyPay(C.withoutLastRule(state.pay));
    } })] : []))));
  $('cat-list').replaceChildren(...[['expense', '지출'], ['income', '수입']].map(([type, label]) => el('details', { className: 'week group plain', open: openTypes.has(type), ontoggle: (e) => openTypes[e.target.open ? 'add' : 'delete'](type) },
    el('summary', {}, el('span', { textContent: `${label} 분류 ${state.categories[type].length}개` })),
    ...state.categories[type].map((c) => el('button', { className: 'tx', onclick: () => openCategory(type, c) },
      el('span', { className: 'what' }, c.name, ...(c.subs.length ? [el('small', { textContent: c.subs.join(', ') })] : [])))),
    el('button', { className: 'tx add-cat', textContent: `${label} 분류 추가`, onclick: () => openCategory(type) }))));
  $('fixed-list').replaceChildren(...state.fixed.map((f) => el('button', { className: 'tx', onclick: () => openFixed(f) },
    el('span', { className: 'what' }, f.name, el('small', { textContent: `매달 ${f.day}일, ${f.category}` })), el('span', { className: 'num', textContent: won(f.amount) }))));
  $('paydays').replaceChildren(...[-1, 0, 1, 2, 3, 4].map((n) => {
    const k = C.addMonths(cur, n);
    const note = state.pay.overrides[k] ? '직접 수정함' : shiftReason(k) ? '휴일이라 옮겨짐' : '';
    const input = el('input', { type: 'date', value: C.payday(k, state.pay) });
    input.setAttribute('aria-label', `${k} 입금일`);
    input.onchange = () => setOverride(k, input.value);
    const y = +k.slice(0, 4);
    const outside = y < HOLIDAY_YEARS[0] || y > HOLIDAY_YEARS[1] ? '공휴일 자료 없음' : note;
    return el('li', {}, el('span', { className: 'm' }, `${y}년 ${+k.slice(5)}월`, el('small', { textContent: outside })), input);
  }));
}
function setOverride(k, iso) {
  const overrides = { ...state.pay.overrides };
  delete overrides[k];
  // 비우거나 원래 계산값으로 되돌리면 수정 기록을 지운다.
  if (iso && iso !== C.computedPayday(k, state.pay)) overrides[k] = iso;
  const pay = { ...state.pay, overrides };
  const err = C.overrideError(k, C.payday(k, pay), pay);
  if (err) { drawSettings(); $('set-error').textContent = err; return; }
  applyPay(pay);
}
function applyPay(pay) {
  if (commit({ ...state, pay })) { setKeyFor(today); render(); }
  drawSettings();
}
function changeRule() {
  const from = $('s-from').value;
  const next = C.withRule(state.pay, { from, day: Number($('s-day').value), shift: $('s-shift').value });
  const err = C.payError(next);
  if (err) { $('rule-error').textContent = err; return; }
  const lost = Object.keys(state.pay.overrides).length - Object.keys(next.overrides).length;
  const when = from ? `${ym(from)} 월급부터` : '과거를 포함한 모든 기간에';
  if (confirm(`${when} 새 월급날을 적용할까요?${lost ? ` 직접 고친 입금일 ${lost}건은 지워져요.` : ''}`)) { applyPay(next); toast('월급날을 바꿨어요'); }
}
$('apply-rule').onclick = changeRule;

// ---- 고정 지출 등록·수정
const fx = $('fx-form');
fx.day.append(...Array.from({ length: 31 }, (_, i) => el('option', { value: i + 1, textContent: `매달 ${i + 1}일` })));
function openFixed(f = null) {
  editingFixed = f;
  $('fx-title').textContent = f ? '고정 지출 수정' : '고정 지출 추가';
  const cats = [...new Set([...categoriesOf('expense', state), ...(f ? [f.category] : [])])];
  fx.category.replaceChildren(...cats.map((c) => el('option', { value: c, textContent: c })));
  fx.elements.name.value = f?.name ?? '';
  fx.amount.value = f ? f.amount.toLocaleString('ko-KR') : '';
  fx.day.value = f?.day ?? 1;
  fx.category.value = f?.category ?? '주거';
  if (fx.category.selectedIndex < 0) fx.category.selectedIndex = 0;
  $('fx-error').textContent = '';
  $('fx-delete').hidden = !f;
  $('fx-dialog').showModal();
}
function commitFixed(fixed, msg) {
  if (!commit({ ...state, fixed })) return;
  $('fx-dialog').close();
  drawSettings();
  render();
  toast(msg);
}
$('add-fixed').onclick = () => openFixed();
fx.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = fx.elements.name.value.trim();
  const amount = Number(digits(fx.amount.value));
  if (!name || !amount) { $('fx-error').textContent = '이름과 금액을 입력해 주세요.'; return; }
  const old = editingFixed;
  // 등록하기 전 날짜는 이미 나갔다고 보고 예정에 넣지 않는다.
  const f = { id: old?.id ?? newId(), name, amount, day: Number(fx.day.value), category: fx.category.value, from: old?.from ?? today, skips: old?.skips ?? [] };
  commitFixed(old ? state.fixed.map((x) => (x.id === f.id ? f : x)) : [...state.fixed, f], '저장했어요');
});
$('fx-delete').onclick = () => {
  if (confirm('이 고정 지출을 삭제할까요? 이미 기록한 내역은 남아요.')) commitFixed(state.fixed.filter((x) => x.id !== editingFixed.id), '삭제했어요');
};

function download(text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  el('a', { href: url, download: `월급달-${today}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$('export').onclick = () => download(JSON.stringify(state, null, 2));
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  const f = $('file').files[0];
  $('file').value = '';
  if (!f) return;
  try {
    const next = parseState(await f.text());
    if (!online()) return;
    if (!confirm(`지금 있는 내역 ${state.txs.length}건을 백업 파일의 ${next.txs.length}건으로 바꿀까요?`)) return;
    if (!commit({ ...next, txs: withOrder(next.txs) })) return;
    setKeyFor(today); render(); drawSettings(); toast('복원했어요');
  } catch (e) { $('set-error').textContent = e.message; }
};

// ---- 분류 편집
const ct = $('ct-form');
const openTypes = new Set();
let editingCategory = null;
function openCategory(type, c = null) {
  editingCategory = { type, old: c?.name ?? null };
  $('ct-title').textContent = `${type === 'expense' ? '지출' : '수입'} 분류 ${c ? '수정' : '추가'}`;
  ct.elements.name.value = c?.name ?? '';
  ct.subs.value = c?.subs.join('\n') ?? '';
  $('ct-error').textContent = '';
  $('ct-delete').hidden = !c;
  $('ct-up').hidden = !c || state.categories[type][0].name === c.name;
  $('ct-dialog').showModal();
}
function commitCategories(next, msg) {
  if (!commit(next)) return false;
  drawSettings();
  render();
  toast(msg);
  return true;
}
ct.addEventListener('submit', (e) => {
  e.preventDefault();
  const { type, old } = editingCategory;
  const name = ct.elements.name.value.trim();
  const subs = [...new Set(ct.subs.value.split('\n').map((x) => x.trim()).filter(Boolean))];
  if (!name || name === '__proto__') { $('ct-error').textContent = '이름을 입력해 주세요.'; return; }
  if (name !== old && categoriesOf(type, state).includes(name)) { $('ct-error').textContent = '이미 있는 분류예요.'; return; }
  if (name !== old && name in state.budgets && type === 'expense') { $('ct-error').textContent = '같은 이름으로 정해 둔 예산이 있어요. 예산을 먼저 지워 주세요.'; return; }
  if (commitCategories(editCategory(state, type, old, { name, subs }), '분류를 저장했어요')) $('ct-dialog').close();
});
$('ct-delete').onclick = () => {
  const { type, old } = editingCategory;
  if (!confirm(`${old} 분류를 목록에서 지울까요? 이미 적은 내역은 그대로 남아요.`)) return;
  if (commitCategories({ ...state, categories: { ...state.categories, [type]: state.categories[type].filter((c) => c.name !== old) } }, '분류를 지웠어요')) $('ct-dialog').close();
};
$('ct-up').onclick = () => {
  const { type, old } = editingCategory;
  const list = [...state.categories[type]];
  const i = list.findIndex((c) => c.name === old);
  [list[i - 1], list[i]] = [list[i], list[i - 1]];
  if (commitCategories({ ...state, categories: { ...state.categories, [type]: list } }, '한 칸 위로 옮겼어요')) $('ct-up').hidden = i - 1 === 0;
};

// ---- 자산 등록·수정
const ac = $('ac-form');
let editingAccount = null;
ac.kind.append(...KINDS.map((k) => el('option', { value: k, textContent: k })));
commaInput(ac.balance);
function openAccount(a = null) {
  editingAccount = a;
  $('ac-title').textContent = a ? '자산 수정' : '자산 추가';
  ac.elements.name.value = a?.name ?? '';
  ac.kind.value = a?.kind ?? '은행';
  ac.balance.value = a?.balance ? Math.abs(a.balance).toLocaleString('ko-KR') : '';
  ac.hide.checked = Boolean(a?.hidden);
  ac.debt.checked = Boolean(a && a.balance < 0);
  $('ac-error').textContent = '';
  $('ac-delete').hidden = !a;
  $('ac-dialog').showModal();
}
ac.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = ac.elements.name.value.trim();
  if (!name) { $('ac-error').textContent = '이름을 입력해 주세요.'; return; }
  const id = editingAccount?.id ?? newId();
  const balance = Number(digits(ac.balance.value)) * (ac.debt.checked ? -1 : 1);
  // 사용자는 지금 잔액을 적는다. 이미 적힌 내역만큼 빼서 처음 금액을 역산한다.
  const a = { id, name, kind: ac.kind.value, opening: balance - flowOf(id, state.txs, today), ...(ac.hide.checked ? { hidden: true } : {}) };
  const accounts = editingAccount ? state.accounts.map((x) => (x.id === id ? a : x)) : [...state.accounts, a];
  if (!commit({ ...state, accounts })) return;
  $('ac-dialog').close();
  render();
  toast('저장했어요');
});
$('ac-delete').onclick = () => {
  const { id, name } = editingAccount;
  const n = state.txs.filter((t) => usesAccount(t, id)).length;
  if (n) { $('ac-error').textContent = `내역 ${n}건에서 쓰고 있어 삭제할 수 없어요. 더 쓰지 않는 자산이면 숨기기를 켜 주세요.`; return; }
  if (!confirm(`${name} 자산을 삭제할까요?`) || !commit({ ...state, accounts: state.accounts.filter((x) => x.id !== id) })) return;
  $('ac-dialog').close();
  render();
};

// ---- 예산
function openBudgets() {
  const names = [...new Set([...categoriesOf('expense', state), ...Object.keys(state.budgets)])];
  $('bg-fields').replaceChildren(...names.map((name) => el('label', { className: 'budget' }, el('span', { textContent: name }),
    commaInput(el('input', { name, inputMode: 'numeric', autocomplete: 'off', placeholder: '없음', value: state.budgets[name]?.toLocaleString('ko-KR') ?? '' })), el('span', { textContent: '원' }))));
  $('bg-dialog').showModal();
}
$('bg-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const budgets = {};
  for (const input of $('bg-fields').querySelectorAll('input')) {
    const n = Number(digits(input.value));
    if (n) budgets[input.name] = n;
  }
  if (!commit({ ...state, budgets })) return;
  $('bg-dialog').close();
  render();
  toast('예산을 저장했어요');
});

// ---- 다른 가계부에서 가져오기
let incoming = null;
$('import-other').onclick = () => $('table-file').click();
const imLine = (k, v) => el('li', {}, el('span', { textContent: k }), el('span', { className: 'num', textContent: v }));
const n = (x) => x.toLocaleString('ko-KR');
const ymd = (d) => `${d.slice(0, 4)}년 ${md(d)}`;

/** 저장하지 않고 결과만 보여준다. replace면 지금 내역과 자산이 없다고 보고 계산한다. */
function preview(read, replace) {
  const base = replace ? { ...state, accounts: [], txs: [] } : state;
  const r = read(base);
  const total = (type) => r.txs.reduce((s, t) => s + (t.type === type ? t.amount : 0), 0);
  const count = (type) => n(r.txs.filter((t) => t.type === type).length);
  const reasons = new Map();
  for (const s of r.skipped) reasons.set(s.why, [...(reasons.get(s.why) ?? []), s.line]);
  const active = r.accounts.filter((a) => !a.hidden);
  const hiddenCount = r.accounts.length - active.length;
  const kids = [
    el('p', { textContent: r.txs.length ? `${ymd(r.txs[0].date)}부터 ${ymd(r.txs.at(-1).date)}까지 ${n(r.txs.length)}건을 추가해요.` : '새로 추가할 내역이 없어요.' }),
    el('ul', { className: 'facts' }, ...['income', 'expense', 'transfer'].map((t, i) => imLine(`${['수입', '지출', '이체'][i]} ${count(t)}건`, won(total(t)))),
      ...(r.duplicates ? [imLine('이미 있어서 뺀 내역', `${n(r.duplicates)}건`)] : []),
      ...(r.deleted ? [imLine('원래 앱에서 지워서 뺀 내역', `${n(r.deleted)}건`)] : []),
      ...(r.updates?.length ? [imLine('하위 분류를 채울 내역', `${n(r.updates.length)}건`)] : []),
      ...(r.flipped ? [imLine('음수 금액이라 수입·지출을 바꾼 내역', `${n(r.flipped)}건`)] : [])),
  ];
  if (state.txs.length || state.accounts.length) {
    const box = el('input', { type: 'checkbox', id: 'im-replace', checked: replace, onchange: () => preview(read, box.checked) });
    kids.push(el('label', { className: 'check' }, box, ` 지금 월급달에 있는 내역 ${n(state.txs.length)}건과 자산 ${n(state.accounts.length)}개를 지우고 이 파일로 바꾸기`));
  }
  if (reasons.size) {
    kids.push(el('h3', { textContent: `가져오지 못하는 내역 ${n(r.skipped.length)}건` }), el('ul', { className: 'facts' },
      ...[...reasons].map(([why, lines]) => imLine(why, `${n(lines.length)}건 (${lines.slice(0, 3).join(', ')}${lines.length > 3 ? '…' : ''}번째 줄)`))));
  }
  if (r.accounts.length) {
    kids.push(el('h3', { textContent: `새 자산 ${active.length}개${hiddenCount ? `, 숨긴 자산 ${hiddenCount}개` : ''}` }));
    if (r.exactBalance) {
      const { items } = accountSummary(active, r.txs, today);
      kids.push(el('p', { className: 'hint', textContent: '편한가계부의 잔액과 같은지 비교해 보세요. 지운 자산은 옛 내역 때문에 숨긴 채로 가져와요.' }),
        el('ul', { className: 'facts' }, ...items.map((a) => imLine(`${a.name} (${a.kind})`, won(a.balance)))));
    } else {
      kids.push(el('p', { className: 'hint', textContent: active.map((a) => `${a.name}(${a.kind})`).join(', ') }),
        el('p', { className: 'hint', textContent: '파일에는 현재 잔액이 없어요. 가져온 뒤 자산 메뉴에서 지금 잔액과 종류를 맞춰 주세요.' }));
    }
  }
  $('im-body').replaceChildren(...kids);
  incoming = r.txs.length || r.accounts.length || r.updates?.length ? { ...r, base, from: state, again: () => preview(read, replace) } : null;
  $('im-save').hidden = !incoming;
}

$('table-file').onchange = async () => {
  const f = $('table-file').files[0];
  $('table-file').value = '';
  if (!f) return;
  incoming = null;
  $('im-save').hidden = true;
  $('im-body').replaceChildren(el('p', { className: 'hint', textContent: '파일을 읽고 있어요.' }));
  $('im-dialog').showModal();
  try {
    const buf = await f.arrayBuffer();
    let read;
    if (isSqlite(buf)) { const db = openSqlite(buf); read = (base) => convertMmbak(db, base); } else { const table = await readTable(buf); read = (base) => convert(table, base, newId); }
    preview(read, false);
  } catch (e) {
    $('im-body').replaceChildren(el('p', { className: 'error', textContent: e instanceof Error && /[가-힣]/.test(e.message) ? e.message : '파일을 읽지 못했어요. 편한가계부 백업(mmbak)이나 엑셀(xlsx), CSV 파일인지 확인해 주세요.' }));
  }
};
$('im-save').onclick = () => {
  if (!incoming || !online()) return;
  // 확인하는 사이 다른 기기에서 적은 내역을 지우지 않도록 다시 계산한다.
  if (incoming.from !== state) { incoming.again(); toast('그사이 내역이 바뀌어 다시 계산했어요. 확인하고 저장해 주세요.'); return; }
  const before = state;
  const { txs, accounts, base, updates = [], categories } = incoming;
  const changed = new Map(updates.map((t) => [t.id, t]));
  const all = [...base.txs.map((t) => changed.get(t.id) ?? t), ...txs];
  // 쓰던 데이터를 다시 읽을 수 있는지 저장 전에 검사한다.
  let next;
  try { next = parseState(JSON.stringify({ ...base, accounts: [...base.accounts, ...accounts], categories: adoptCategories(base.categories, categories, all), txs: withOrder(all) })); } catch (e) { toast(e.message); return; }
  if (!commit(next)) return;
  incoming = null;
  render();
  $('im-save').hidden = true;
  $('im-body').replaceChildren(
    el('p', { textContent: `내역 ${n(txs.length)}건을 가져왔어요.${updates.length ? ` ${n(updates.length)}건에 하위 분류를 채웠어요.` : ''} 합계가 원래 가계부와 맞는지 확인해 주세요.` }),
    el('div', { className: 'row' }, el('button', { id: 'im-undo', textContent: '가져오기 취소하고 되돌리기', onclick: () => {
      if (commit(before, next)) { // 가져온 것만 되돌린다. 그 뒤에 다른 기기에서 적은 내역은 남는다.
        render(); $('im-dialog').close(); toast('가져오기 전으로 되돌렸어요'); }
    } })));
};

// ---- 공통
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
for (const b of document.querySelectorAll('[data-page]')) b.onclick = () => {
  page = b.dataset.page;
  if (page === 'settings') drawSettings();
  render();
  scrollTo(0, 0);
};
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => { view = b.dataset.view; render(); };
for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => {
  if (b.dataset.mode === state.mode) return;
  // 보고 있던 기간과 겹치는 기간으로 옮긴다. 진행 중이면 오늘 기준.
  const r = C.period(state.mode, key, state.pay);
  const anchor = today >= r.start && today <= r.end ? today : r.start;
  if (commit({ ...state, mode: b.dataset.mode })) { setKeyFor(anchor); render(); }
};
$('prev').onclick = () => { key = C.addMonths(key, -1); render(); };
$('next').onclick = () => { key = C.addMonths(key, 1); render(); };
$('go-today').onclick = () => { setKeyFor(today); render(); };
$('add').onclick = () => openTx();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state || C.todayIso() === today) return;
  today = C.todayIso(); setKeyFor(today); render();
});

// ---- 로그인과 동기화
let stopWatching = () => {};
const show = (screen) => {
  for (const id of ['loading', 'sign', 'verify', 'blocked', 'app']) $(id).hidden = id !== screen;
  const on = screen === 'app';
  document.querySelector('nav').hidden = !on;
  if (!on) { $('add').hidden = true; document.querySelector('header .seg').hidden = true; for (const d of document.querySelectorAll('dialog[open]')) d.close(); }
};
function block(title, text) {
  $('blocked-title').textContent = title;
  $('blocked-text').textContent = text;
  show('blocked');
}

function onData({ state: next, exists, synced, pending }) {
  $('sync').textContent = pending ? (navigator.onLine ? '저장 중' : '오프라인, 연결되면 저장돼요') : synced ? '' : navigator.onLine ? '연결 중' : '오프라인';
  // 새 기기에서는 서버 대답을 듣기 전까지 비어 있는 것처럼 보인다. 기기에 사본이 있을 때만 먼저 보여준다.
  if (!state && !synced && !exists) return;
  inSync = synced;
  const first = !state;
  if (first) { state = next; setKeyFor(today); show('app'); render(); } else if (!diff(state, next).empty) {
    state = next;
    render();
    if (page === 'settings') drawSettings();
  }
  if (synced) offerMove(exists);
}

function onDataError(e) {
  console.error(e);
  stopWatching();
  state = undefined;
  if (e.code === 'permission-denied') block('아직 쓸 수 없는 계정이에요', `${$('who').textContent} 계정은 관리자가 허용해야 쓸 수 있어요. 허용을 받은 뒤 다시 시도해 주세요.`);
  else block('내역을 읽지 못했어요', `데이터는 서버에 그대로 있어요. ${e.message}`);
}

/** 서버로 옮기기 전에 이 기기에만 저장해 둔 내역이 있으면 계정으로 옮긴다. */
let moveOffered = false;
let wasEmpty = null;
function offerMove(exists) {
  wasEmpty ??= !exists;
  if (moveOffered || !legacy.text()) return;
  moveOffered = true;
  let old;
  try { old = parseState(legacy.text()); } catch { old = null; }
  const can = Boolean(old) && wasEmpty;
  $('mv-text').textContent = can ? `이 기기에 내역 ${n(old.txs.length)}건과 자산 ${n(old.accounts.length)}개가 있어요. 계정으로 옮기면 다른 기기에서도 볼 수 있어요.`
    : old ? `계정에 이미 내역이 있어서 이 기기에 있던 내역 ${n(old.txs.length)}건은 합치지 않았어요. 필요하면 파일로 받은 뒤 지워 주세요.`
      : '이 기기에 예전 데이터가 있지만 읽을 수 없어요. 파일로 받은 뒤 지워 주세요.';
  $('mv-go').hidden = !can;
  $('mv-file').hidden = $('mv-clear').hidden = can;
  $('mv-go').onclick = async () => {
    $('mv-go').disabled = true;
    $('mv-text').textContent = '옮기고 있어요. 화면을 닫지 마세요.';
    try {
      commit({ ...old, txs: withOrder(old.txs) });
      setKeyFor(today); render();
      await saving;
      // 서버에서 직접 세어 본 뒤에만 기기의 원본을 지운다.
      if (await cloud.countOnServer(uid) < old.txs.length) throw new Error('count');
      legacy.clear();
      $('mv-dialog').close();
      toast(`${n(old.txs.length)}건을 계정으로 옮겼어요`);
    } catch (e) {
      console.error(e);
      $('mv-text').textContent = '끝까지 옮겼는지 확인하지 못했어요. 이 기기의 원본은 지우지 않았어요. 인터넷 연결을 확인하고 앱을 다시 열어 주세요.';
    }
  };
  $('mv-dialog').showModal();
}
$('mv-file').onclick = () => download(legacy.text());
$('mv-clear').onclick = () => { if (confirm('이 기기에 남은 예전 내역을 지울까요? 계정의 내역은 그대로예요.')) { legacy.clear(); $('mv-dialog').close(); } };

let joining = false;
const sign = $('sign-form');
function drawSign() {
  $('sign-title').textContent = joining ? '회원가입' : '로그인';
  $('sign-go').textContent = joining ? '가입하기' : '로그인';
  $('sign-switch').textContent = joining ? '이미 계정이 있어요' : '처음이에요, 가입할게요';
  $('sign-reset').hidden = joining;
  $('sign-hint').hidden = !joining;
  sign.password.autocomplete = joining ? 'new-password' : 'current-password';
  $('sign-error').textContent = '';
}
/** 누른 동안 버튼을 잠그고, 실패하면 이유를 보여준다. */
async function attempt(button, errorBox, work) {
  button.disabled = true;
  $(errorBox).textContent = '';
  try { await work(); } catch (e) { $(errorBox).textContent = cloud.explain(e); } finally { button.disabled = false; }
}
sign.addEventListener('submit', (e) => {
  e.preventDefault();
  const email = sign.email.value.trim();
  const password = sign.password.value;
  if (joining && password.length < 8) { $('sign-error').textContent = '비밀번호는 8자 이상으로 정해 주세요.'; return; }
  attempt($('sign-go'), 'sign-error', async () => {
    await (joining ? cloud.signUp : cloud.signIn)(email, password);
    sign.reset();
  });
});
$('sign-switch').onclick = () => { joining = !joining; drawSign(); };
$('sign-reset').onclick = () => attempt($('sign-reset'), 'sign-error', async () => {
  await cloud.resetPassword(sign.email.value.trim());
  toast('가입한 이메일이라면 비밀번호를 바꾸는 메일을 보냈어요');
});
$('verify-check').onclick = () => attempt($('verify-check'), 'verify-error', async () => {
  if (await cloud.checkVerified()) start(); else $('verify-error').textContent = '아직 인증되지 않았어요. 메일의 링크를 눌러 주세요.';
});
$('verify-again').onclick = () => attempt($('verify-again'), 'verify-error', async () => { await cloud.resendVerification(); toast('인증 메일을 다시 보냈어요'); });
$('blocked-retry').onclick = () => location.reload();

async function signOutHere() {
  const waiting = $('sync').textContent.startsWith('저장 중') || $('sync').textContent.startsWith('오프라인, ');
  if (!confirm(waiting ? '아직 서버에 저장되지 않은 내용이 있어요. 지금 로그아웃하면 사라져요. 그래도 할까요?' : '로그아웃할까요? 이 기기에 있는 사본도 지워요. 계정의 내역은 그대로예요.')) return;
  stopWatching();
  await cloud.leave();
  location.reload();
}
for (const b of document.querySelectorAll('[data-sign-out]')) b.onclick = signOutHere;

function start() {
  show('loading');
  stopWatching();
  stopWatching = cloud.watchData(uid, onData, onDataError);
}
drawSign();
if (!cloud.configured) block('아직 준비 중이에요', 'Firebase 설정이 없어 로그인할 수 없어요. js/firebase-config.js를 채워 주세요.');
else cloud.watchUser((user) => {
  stopWatching();
  state = undefined;
  inSync = false;
  uid = user?.uid ?? null;
  $('who').textContent = $('verify-who').textContent = user?.email ?? '';
  if (!user) show('sign');
  else if (!user.emailVerified) show('verify');
  else start();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
