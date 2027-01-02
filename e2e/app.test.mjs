import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { addExpense, allow, chromium, createUser, devices, newEmail, PASSWORD, ready, serve, serverState, signIn, uidOf, verify } from './helper.mjs';
import { emptyState } from '../js/store.js';

let browser;
let site;
before(async () => { [browser, site] = await Promise.all([chromium.launch(), serve()]); });
after(async () => { await browser.close(); site.close(); });

/** 기기 하나. 저장 공간이 따로 떨어져 있다. */
async function device() {
  const context = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  return { context, page, errors };
}
const legacyState = (count) => ({ ...emptyState(), version: 3, categories: undefined, accounts: [{ id: 'k', name: '통장', kind: '은행', opening: 1000 }],
  txs: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, type: 'expense', amount: 10 + i, date: `2026-${String((i % 12) + 1).padStart(2, '0')}-15`, category: '식비', memo: '', account: 'k' })) });

test('가입, 메일 인증, 관리자 허용을 차례로 거쳐야 쓸 수 있다', async () => {
  const { page, context, errors } = await device();
  const email = newEmail();
  await page.goto(site.url);
  await page.click('#sign-switch');
  await page.fill('#sign-form [name=email]', email);
  await page.fill('#sign-form [name=password]', 'short');
  await page.click('#sign-go');
  assert.match(await page.textContent('#sign-error'), /8자/);
  await page.fill('#sign-form [name=password]', PASSWORD);
  await page.click('#sign-go');
  await page.waitForSelector('#verify:not([hidden])');
  await page.click('#verify-check');
  await page.waitForFunction(() => document.querySelector('#verify-error').textContent.includes('아직'));
  await verify(await uidOf(email));
  await page.click('#verify-check');
  await page.waitForSelector('#blocked:not([hidden])');
  assert.ok(!(await page.isVisible('#app')) && !(await page.isVisible('nav')));
  await allow(email);
  await page.click('#blocked-retry');
  await ready(page);
  assert.deepEqual(errors, []);
  await context.close();
});

test('틀린 비밀번호는 이유를 알려준다', async () => {
  const { page, context } = await device();
  const user = await createUser();
  await page.goto(site.url);
  await page.fill('#sign-form [name=email]', user.email);
  await page.fill('#sign-form [name=password]', 'wrong-password');
  await page.click('#sign-go');
  await page.waitForFunction(() => document.querySelector('#sign-error').textContent.includes('맞지 않아요'));
  await context.close();
});

test('한 기기에서 적으면 다른 기기에 나타나고, 동시에 적어도 둘 다 남는다', async () => {
  const user = await createUser();
  const [a, b] = await Promise.all([device(), device()]);
  await Promise.all([a, b].map(async ({ page }) => { await signIn(page, site.url, user); await ready(page); }));
  await addExpense(a.page, 1000, '첫째');
  await b.page.waitForSelector('.tx:has-text("첫째")');
  await Promise.all([addExpense(a.page, 2000, '가'), addExpense(b.page, 3000, '나')]);
  for (const { page } of [a, b]) await page.waitForFunction(() => document.querySelector('#t-expense').textContent === '6,000원');
  await b.page.click('.tx:has-text("첫째")');
  await b.page.click('#tx-delete');
  await a.page.waitForFunction(() => document.querySelector('#t-expense').textContent === '5,000원');
  await ready(b.page);
  assert.deepEqual((await serverState(user.uid)).txs.map((t) => t.amount).sort(), [2000, 3000]);
  assert.deepEqual([...a.errors, ...b.errors], []);
  await Promise.all([a.context.close(), b.context.close()]);
});

test('오프라인에서 적고 앱을 껐다 켜도 남고, 연결되면 서버에 올라간다', async () => {
  const user = await createUser();
  const { page, context } = await device();
  await signIn(page, site.url, user);
  await ready(page);
  await addExpense(page, 1000);
  await ready(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await ready(page);
  await context.setOffline(true);
  await addExpense(page, 500, '지하철에서');
  await page.waitForFunction(() => document.querySelector('#sync').textContent.includes('저장돼요')); // 기기 사본에 적혔다는 뜻
  await page.reload();
  await page.waitForSelector('.tx:has-text("지하철에서")');
  assert.match(await page.textContent('#sync'), /오프라인/);
  assert.equal((await serverState(user.uid)).txs.length, 1);
  await context.setOffline(false);
  await ready(page);
  assert.equal((await serverState(user.uid)).txs.length, 2);
  await context.close();
});

test('예전에 기기에 저장한 내역을 계정으로 옮기고, 확인한 뒤에만 원본을 지운다', async () => {
  const user = await createUser();
  const { page, context, errors } = await device();
  await page.goto(site.url);
  await page.evaluate((s) => localStorage.setItem('paymoon.v1', s), JSON.stringify(legacyState(300)));
  await signIn(page, site.url, user);
  await page.click('#mv-go');
  await page.waitForFunction(() => localStorage.getItem('paymoon.v1') === null);
  const saved = await serverState(user.uid);
  assert.deepEqual([saved.txs.length, saved.accounts[0].name, saved.version], [300, '통장', 4]);
  assert.deepEqual(errors, []);
  await context.close();
  // 이미 내역이 있는 계정이면 합치지 않고 원본도 지우지 않는다.
  const other = await device();
  await other.page.goto(site.url);
  await other.page.evaluate((s) => localStorage.setItem('paymoon.v1', s), JSON.stringify(legacyState(2)));
  await signIn(other.page, site.url, user);
  await other.page.waitForSelector('#mv-file:visible');
  assert.ok(!(await other.page.isVisible('#mv-go')));
  assert.ok(await other.page.evaluate(() => localStorage.getItem('paymoon.v1')));
  assert.equal((await serverState(user.uid)).txs.length, 300);
  await other.context.close();
});

test('가져오는 사이 다른 기기에서 적은 내역은 저장해도 취소해도 남는다', async () => {
  const user = await createUser();
  const [a, b] = await Promise.all([device(), device()]);
  await Promise.all([a, b].map(async ({ page }) => { await signIn(page, site.url, user); await ready(page); }));
  await a.page.click('[data-page=settings]');
  const csv = '날짜,자산,분류,소분류,내용,금액,수입/지출\n2027-01-01,현금,식비,외식,점심,9000,지출\n';
  await a.page.setInputFiles('#table-file', { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await a.page.waitForSelector('#im-save:visible');
  const notes = async () => { await Promise.all([ready(a.page), ready(b.page)]); return (await serverState(user.uid)).txs.map((t) => t.memo).sort(); };
  await addExpense(b.page, 1000, '하나');
  await ready(b.page);
  await a.page.waitForTimeout(500);
  await a.page.click('#im-save');
  await a.page.waitForFunction(() => document.querySelector('#toast').textContent.includes('다시 계산'));
  await a.page.click('#im-save');
  await a.page.waitForSelector('#im-undo');
  assert.deepEqual(await notes(), ['점심', '하나']);
  await addExpense(b.page, 2000, '둘');
  await ready(b.page);
  await a.page.click('#im-undo');
  await a.page.waitForTimeout(300);
  assert.deepEqual(await notes(), ['둘', '하나']);
  assert.deepEqual([...a.errors, ...b.errors], []);
  await Promise.all([a.context.close(), b.context.close()]);
});

test('로그아웃하면 기기에 내역이 남지 않는다', async () => {
  const user = await createUser();
  const { page, context } = await device();
  await signIn(page, site.url, user);
  await ready(page);
  await addExpense(page, 1000, '비밀');
  await ready(page);
  await page.click('[data-page=settings]');
  await page.click('#settings [data-sign-out]');
  await page.waitForSelector('#sign:not([hidden])');
  assert.ok(!(await page.textContent('body')).includes('비밀 '));
  const left = await page.evaluate(async () => [Object.keys(localStorage).filter((k) => k.startsWith('paymoon')), (await indexedDB.databases()).map((d) => d.name).filter((x) => x.startsWith('firestore'))]);
  assert.deepEqual(left, [[], []]);
  await context.close();
});
