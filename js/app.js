import * as C from './cycle.js';
import { HOLIDAYS, HOLIDAY_YEARS } from './holidays.js';
import { inPeriod, summarize, allowance, previousExpense, budgetStatus } from './stats.js';
import { pendingFixed, occurrenceId } from './fixed.js';
import { CATEGORIES, emptyState, load, save, parseState, rawBackup } from './store.js';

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
let tab = 'list';
let editing = null;   // 수정 중인 내역 id
let confirming = null; // 기록 중인 고정 지출 예정 건
let editingFixed = null;
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function toast(msg) {
  $('toast').textContent = msg;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $('toast').textContent = ''; }, 3500);
}
/** 저장에 성공했을 때만 화면 상태를 바꾼다. */
function commit(next) {
  try { save(next); } catch { toast('저장하지 못했어요. 저장 공간을 확인해 주세요.'); return false; }
  state = next;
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
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', b.dataset.tab === tab);
  $('p-title').textContent = title(key);
  $('p-range').textContent = `${md(range.start)} ~ ${md(range.end)}, ${range.days}일`;
  $('p-note').textContent = state.mode === 'pay' ? shiftReason(key) : '';
  $('go-today').hidden = Boolean(left);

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
  $('view').replaceChildren(...(tab === 'list' ? listView(range, plans) : statsView(range, sum, plans)));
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

function listView(range, plans) {
  const txs = inPeriod(state.txs, range);
  if (!txs.length) return [...planView(plans), el('p', { className: 'empty', textContent: '이 기간에는 내역이 없어요.' })];
  const days = Map.groupBy ? Map.groupBy(txs, (t) => t.date) : txs.reduce((m, t) => m.set(t.date, [...(m.get(t.date) ?? []), t]), new Map());
  return [...planView(plans), ...[...days].sort(([a], [b]) => (a < b ? 1 : -1)).flatMap(([date, items]) => {
    const spent = items.reduce((s, t) => s + (t.type === 'expense' ? t.amount : 0), 0);
    return [
      el('div', { className: 'day' }, el('span', { textContent: md(date) }), el('span', { className: 'num', textContent: spent ? `지출 ${won(spent)}` : '' })),
      el('div', { className: 'group' }, ...items.toReversed().map((t) => el('button', { className: 'tx', onclick: () => openTx(t) },
        el('span', { className: 'what' }, t.category, ...(t.memo ? [el('small', { textContent: t.memo })] : [])),
        el('span', { className: `num ${t.type}`, textContent: `${t.type === 'income' ? '+' : '−'}${won(t.amount)}` })))),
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
    out.push(el('h3', { textContent: `${name} 분류` }), el('div', { className: 'group' }, ...cats.map((c) => el('div', { className: 'cat' },
      el('div', { className: 'top' },
        el('span', {}, c.name, el('small', { textContent: `${Math.round(c.share * 100)}%` })),
        el('span', { className: 'num', textContent: won(c.amount) })),
      bar(c.share)))));
  }
  return out;
}

// ---- 내역 입력·수정
const form = $('tx-form');
const digits = (s) => s.replace(/\D/g, '').slice(0, 12);

function drawCats(selected) {
  const list = [...CATEGORIES[form.type.value]];
  if (selected && !list.includes(selected)) list.push(selected);
  $('cats').replaceChildren(...list.map((c, i) => el('label', {},
    el('input', { type: 'radio', name: 'category', value: c, checked: selected ? c === selected : i === 0 }), el('span', { textContent: c }))));
}
function drawCycleHint() {
  const d = form.date.value;
  $('tx-cycle').textContent = C.isValidDate(d) ? `${+C.payKeyOf(d, state.pay).slice(5)}월 월급에서 계산돼요` : '';
}
/** t: 수정할 내역, plan: 기록할 고정 지출 예정 건 */
function openTx(t = null, plan = null) {
  editing = t?.id ?? null;
  confirming = plan;
  if (plan) t = { type: 'expense', amount: plan.amount, date: plan.date > today ? today : plan.date, category: plan.category, memo: plan.name };
  $('tx-title').textContent = plan ? '고정 지출 기록' : t ? '내역 수정' : '내역 추가';
  $('tx-delete').textContent = plan ? '이번엔 건너뛰기' : '삭제';
  const range = C.period(state.mode, key, state.pay);
  form.type.value = t?.type ?? 'expense';
  form.amount.value = t ? t.amount.toLocaleString('ko-KR') : '';
  form.date.value = t?.date ?? (today >= range.start && today <= range.end ? today : range.start);
  form.memo.value = t?.memo ?? '';
  drawCats(t?.category);
  drawCycleHint();
  $('tx-error').textContent = '';
  $('tx-delete').hidden = !t;
  $('tx-dialog').showModal();
  if (!t) form.amount.focus();
}
form.addEventListener('change', (e) => {
  if (e.target.name === 'type') drawCats();
  if (e.target.name === 'date') drawCycleHint();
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
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const amount = Number(digits(form.amount.value));
  const date = form.date.value;
  if (!amount) { $('tx-error').textContent = '금액을 입력해 주세요.'; form.amount.focus(); return; }
  if (!C.isValidDate(date)) { $('tx-error').textContent = '날짜를 골라 주세요.'; return; }
  const link = confirming ? occurrenceId(confirming, confirming.month) : state.txs.find((t) => t.id === editing)?.fixed;
  const tx = {
    id: editing ?? newId(),
    type: form.type.value, amount, date, category: form.category.value, memo: form.memo.value.trim(),
    ...(link ? { fixed: link } : {}),
  };
  const txs = editing ? state.txs.map((t) => (t.id === editing ? tx : t)) : [...state.txs, tx];
  if (!commit({ ...state, txs })) return;
  $('tx-dialog').close();
  setKeyFor(date);
  render();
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
  const cats = [...new Set([...CATEGORIES.expense, ...(f ? [f.category] : [])])];
  fx.category.replaceChildren(...cats.map((c) => el('option', { value: c, textContent: c })));
  fx.elements.name.value = f?.name ?? '';
  fx.amount.value = f ? f.amount.toLocaleString('ko-KR') : '';
  fx.day.value = f?.day ?? 1;
  fx.category.value = f?.category ?? '주거';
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
$('open-settings').onclick = () => { drawSettings(); $('set-dialog').showModal(); };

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
    if (!confirm(`지금 있는 내역 ${state.txs.length}건을 백업 파일의 ${next.txs.length}건으로 바꿀까요?`)) return;
    if (!commit(next)) return;
    setKeyFor(today); render(); drawSettings(); toast('복원했어요');
  } catch (e) { $('set-error').textContent = e.message; }
};

// ---- 예산
function openBudgets() {
  const names = [...new Set([...CATEGORIES.expense, ...Object.keys(state.budgets)])];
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

// ---- 공통
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => { tab = b.dataset.tab; render(); };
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
// 다른 탭에서 저장하면 따라간다. 오래된 상태로 덮어쓰는 일을 막는다.
addEventListener('storage', () => { try { state = load(); render(); } catch { location.reload(); } });

try {
  state = load();
  setKeyFor(today);
  render();
  navigator.storage?.persist?.();
} catch (e) {
  // 읽을 수 없는 데이터를 빈 상태로 덮어쓰지 않고, 원본을 꺼낼 길을 남긴다.
  $('add').hidden = true;
  document.querySelector('header .seg').hidden = true;
  $('open-settings').hidden = true;
  document.querySelector('main').replaceChildren(
    el('p', { className: 'empty', textContent: `저장된 내역을 읽지 못했어요. ${e.message}` }),
    el('div', { className: 'row' },
      el('button', { textContent: '원본 파일 받기', onclick: () => download(rawBackup() ?? '') }),
      el('button', { className: 'danger', textContent: '지우고 새로 시작', onclick: () => { if (confirm('저장된 내역을 모두 지울까요?')) { save(emptyState()); location.reload(); } } })));
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
