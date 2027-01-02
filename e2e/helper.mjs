// 시험용 서버와 계정. 실제 Firebase가 아니라 내 컴퓨터의 에뮬레이터만 쓴다.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromDocs } from '../js/sync.js';

export const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const PROJECT = 'projects/demo-paymoon';
export const DOCS = `http://127.0.0.1:8085/v1/${PROJECT}/databases/(default)/documents`;
const ADMIN = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

export async function serve() {
  const server = createServer(async (req, res) => {
    const path = normalize(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html');
    try {
      let body = await readFile(join(ROOT, path));
      // 배포판의 보안 정책(CSP)은 그대로 두고 에뮬레이터 주소만 더한다.
      if (path.endsWith('index.html')) body = body.toString().replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:9099 http://127.0.0.1:8085");
      res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return { url: `http://localhost:${server.address().port}/?emulator`, close: () => server.close() };
}

async function call(url, options) {
  const res = await fetch(url, options);
  const body = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(body));
  return body;
}
let count = 0;
export const PASSWORD = 'test-password-1';
export const newEmail = () => `user${process.pid}-${Date.now()}-${count++}@example.com`;
export async function createUser({ verified = true, allowed = true } = {}) {
  const email = newEmail();
  const { localId, idToken } = await call(`${AUTH}/accounts:signUp?key=demo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }) });
  if (verified) await verify(localId);
  if (allowed) await allow(email);
  const token = verified ? (await call(`${AUTH}/accounts:signInWithPassword?key=demo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }) })).idToken : idToken;
  return { email, uid: localId, token };
}
export const verify = (localId) => call(`${AUTH}/${PROJECT}/accounts:update`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ localId, emailVerified: true }) });
export const allow = (email) => call(`${DOCS}/allowed/${email}`, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: {} }) });
export const uidOf = async (email) => (await call(`${AUTH}/${PROJECT}/accounts:lookup`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: [email] }) })).users[0].localId;

const decode = (v) => {
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, decode(x)]));
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(decode);
  if ('integerValue' in v) return Number(v.integerValue);
  return Object.values(v)[0];
};
/** 서버에 실제로 저장된 상태 */
export async function serverState(uid) {
  const get = (path) => fetch(`${DOCS}/${path}`, { headers: ADMIN }).then((r) => r.json());
  const fields = (d) => decode({ mapValue: { fields: d.fields } });
  return fromDocs(fields(await get(`users/${uid}`)), ((await get(`users/${uid}/months?pageSize=300`)).documents ?? []).map(fields));
}

export async function signIn(page, url, user) {
  await page.goto(url);
  await page.fill('#sign-form [name=email]', user.email);
  await page.fill('#sign-form [name=password]', PASSWORD);
  await page.click('#sign-go');
}
/** 첫 화면이 나오고 저장할 것이 남지 않을 때까지. 저장 표시는 누른 뒤 수십 ms 늦게 뜨므로 잠깐 기다렸다 본다. */
export async function ready(page) {
  await page.waitForTimeout(200);
  await page.waitForFunction(() => !document.querySelector('#app').hidden && document.querySelector('#sync').textContent === '');
}
export async function addExpense(page, amount, memo = '') {
  await page.click('#add');
  await page.fill('#tx-form [name=amount]', String(amount));
  await page.fill('#tx-form [name=memo]', memo);
  await page.click('#tx-form .primary');
}
