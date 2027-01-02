import test from 'node:test';
import assert from 'node:assert/strict';
import { createUser, DOCS } from './helper.mjs';

const MODE = { fields: { mode: { stringValue: 'pay' } } };
const TXS = { fields: { txs: { mapValue: { fields: {} } } } };
const ask = async (user, method, path, body) => (await fetch(`${DOCS}/${path}`, {
  method, headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: `Bearer ${user.token}` } : {}) }, body: body && JSON.stringify(body),
})).status;

test('허용된 본인만 자기 데이터를 읽고 쓴다', async () => {
  const [me, other, stranger, unverified] = await Promise.all([createUser(), createUser(), createUser({ allowed: false }), createUser({ verified: false })]);
  assert.equal(await ask(me, 'PATCH', `users/${me.uid}`, MODE), 200);
  assert.equal(await ask(me, 'PATCH', `users/${me.uid}/months/2027-01`, TXS), 200);
  assert.equal(await ask(me, 'GET', `users/${me.uid}/months`), 200);
  for (const [who, user] of Object.entries({ other, anonymous: null })) {
    for (const path of [`users/${me.uid}`, `users/${me.uid}/months`, `users/${me.uid}/months/2027-01`]) assert.equal(await ask(user, 'GET', path), 403, `${who} ${path}`);
    assert.equal(await ask(user, 'PATCH', `users/${me.uid}`, MODE), 403);
    assert.equal(await ask(user, 'DELETE', `users/${me.uid}/months/2027-01`), 403);
  }
  for (const user of [stranger, unverified]) {
    assert.equal(await ask(user, 'GET', `users/${user.uid}`), 403);
    assert.equal(await ask(user, 'PATCH', `users/${user.uid}`, MODE), 403);
  }
});
test('허용 목록은 앱에서 볼 수도 고칠 수도 없다', async () => {
  const user = await createUser({ allowed: false });
  assert.equal(await ask(user, 'PATCH', `allowed/${user.email}`, { fields: {} }), 403);
  assert.equal(await ask(user, 'GET', `allowed/${user.email}`), 403);
  assert.equal(await ask(user, 'GET', 'allowed'), 403);
});
test('정해진 모양이 아니면 쓸 수 없다', async () => {
  const me = await createUser();
  assert.equal(await ask(me, 'PATCH', `users/${me.uid}`, { fields: { admin: { booleanValue: true } } }), 403);
  assert.equal(await ask(me, 'PATCH', `users/${me.uid}/months/abc`, TXS), 403);
  assert.equal(await ask(me, 'PATCH', `users/${me.uid}/other/x`, MODE), 403);
});
