import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSqlite, openSqlite } from '../js/sqlite.js';
import { convertMmbak } from '../js/mmbak.js';
import { accountSummary } from '../js/accounts.js';
import { emptyState, parseState } from '../js/store.js';

function build(fill) {
  const dir = mkdtempSync(join(tmpdir(), 'mm-'));
  const db = new DatabaseSync(join(dir, 'a.db'));
  fill(db);
  db.close();
  const b = readFileSync(join(dir, 'a.db'));
  rmSync(dir, { recursive: true });
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}

test('SQLite: 여러 쪽, 넘친 글자, 모든 정수 크기, 음수, NULL', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({
    id: i * 3 + 1, n: [0, 1, -1, 127, -129, 40000, -8388608, 2 ** 31, -(2 ** 40), 2 ** 52][i % 10], f: i / 7, s: i % 500 ? `한글🍜${i}` : '가'.repeat(5000 + i), z: null,
  }));
  const buf = build((db) => {
    db.exec('create table "t" (id integer primary key, n integer, f float, s varchar(10, 2), z text, unique (id, n))');
    const q = db.prepare('insert into t values (?,?,?,?,?)');
    db.exec('begin'); for (const r of rows) q.run(r.id, r.n, r.f, r.s, r.z); db.exec('commit');
  });
  assert.ok(isSqlite(buf));
  assert.deepEqual(openSqlite(buf).rows('t'), rows);
  assert.throws(() => openSqlite(buf.slice(0, 20000)).rows('t'), /손상/);
});

const sample = (more = []) => openSqlite(build((db) => {
  db.exec(`create table ZASSETGROUP (Z_PK integer primary key, ZASSETGROUPNAME varchar, ZUID varchar);
    create table ZASSET (Z_PK integer primary key, ZORDER integer, ZISDEL integer, ZNICNAME varchar, ZGROUPUID varchar, ZUID varchar);
    create table ZCATEGORY (Z_PK integer primary key, ZSTATUS integer, ZDOTYPE integer, ZISDEL integer, ZORDER integer, ZNAME varchar, ZPUID varchar, ZUID varchar);
    create table ZINOUTCOME (Z_PK integer primary key, ZISDEL integer, ZDATE timestamp, ZAMOUNT float, ZDO_TYPE varchar, ZASSETUID varchar, ZTOASSETUID varchar, ZCATEGORYUID varchar, ZCONTENT varchar, ZMEMO varchar, ZTXDATESTR varchar, ZUID varchar);
    insert into ZASSETGROUP values (1,'은행','g1'),(2,'저축','g2'),(3,'투자','g3'),(4,'선불식카드','g4');
    insert into ZASSET values (1,1,0,'통장','g1','A'),(2,2,0,'적금','g2','B'),(3,3,0,'증권','g3','C'),(4,4,0,'교통','g4','D'),(5,5,1,'옛 통장','g1','E'),(6,6,1,'안 쓴 것','g1','F'),(7,7,3,'목록에서 숨김','g4','G');
    insert into ZCATEGORY values (1,0,1,0,2,'식비','0','c1'),(2,2,1,0,1,'외식','c1','c2'),(3,0,0,0,1,'월급','0','c3'),(4,0,1,0,1,'교통','0','c4'),(5,0,1,1,3,'지운 것','0','c5');`);
  const q = db.prepare('insert into ZINOUTCOME values (?,?,?,?,?,?,?,?,?,?,?,?)');
  const base = [
    [null, '7', 100000, 'A', null, '-4', '차액', '2026-12-01'], [0, '0', 3000000, 'A', null, 'c3', '', '2026-12-24'],
    [0, '1', 12000, 'A', null, 'c2', '점심', '2026-12-25'], [1, '1', 999, 'A', null, 'c2', '지움', '2026-12-25'],
    [0, '3', 500000, 'A', 'B', null, '', '2026-12-26'], [0, '4', 500000, 'B', 'A', null, '', '2026-12-26'],
    [0, '3', 300000, 'B', 'C', null, '투자로', '2026-12-27'], [0, '4', 300000, 'C', 'B', null, '투자로', '2026-12-27'],
    [null, '8', 50000, 'C', null, '-4', '차액', '2026-12-28'], [0, '1', -6000, 'A', null, 'c1', '환불', '2026-12-28'],
    [0, '0', 5, 'E', null, 'c3', '', '2023-01-01'], [0, '1', 0, 'A', null, 'c1', '', '2026-12-28'], [0, '0', 20, 'G', null, 'c3', '', '2022-01-01'], ...more];
  base.forEach(([del, type, amt, a, to, c, s, d], i) => q.run(i + 1, del, 800000000 + i, amt, type, a, to, c, s, null, d, `T${i}`));
}));

test('mmbak: 종류, 이체 짝, 지운 내역, 잔액 조정, 숨긴 자산', () => {
  const r = convertMmbak(sample(), emptyState());
  assert.deepEqual(r.txs.map((t) => [t.type, t.amount]), [['income', 3000000], ['expense', 12000], ['transfer', 500000], ['transfer', 300000], ['income', 6000], ['income', 5], ['income', 20]]);
  assert.deepEqual(r.accounts.map((a) => [a.name, a.kind, a.hidden ?? false]), [['통장', '은행', false], ['적금', '저축', false], ['증권', '투자', false], ['교통', '선불카드', false], ['옛 통장', '은행', true], ['목록에서 숨김', '선불카드', false]]);
  assert.deepEqual([r.deleted, r.flipped, r.skipped.length], [1, 1, 1]);
  assert.deepEqual([r.txs[1].category, r.txs[1].sub, r.txs[1].memo], ['식비', '외식', '점심']);
  const s = accountSummary(r.accounts, r.txs, '2026-12-31');
  assert.deepEqual(s.items.map((a) => a.balance), [2594000, 200000, 250000, 0, 5, 20]);
  assert.equal(s.net, 3044020); // 숨긴 자산 5원은 빠진다
  const st = { ...emptyState(), accounts: r.accounts, txs: r.txs };
  assert.deepEqual(parseState(JSON.stringify(st)), st);
});
test('mmbak: 고친 내역이 있어도 다시 가져오면 새 내역만 들어간다', () => {
  const r = convertMmbak(sample(), emptyState());
  const s = { ...emptyState(), accounts: r.accounts.map((a) => (a.id === 'A' ? { ...a, name: '이름 바꿈' } : a)), txs: r.txs.map((t) => (t.id === 'T2' ? { ...t, amount: 1 } : t)) };
  const again = convertMmbak(sample([[0, '1', 700, 'A', null, 'c1', '새것', '2026-12-29']]), s);
  assert.deepEqual([again.txs.map((t) => t.amount), again.accounts.length, again.duplicates], [[700], 0, 7]);
});
test('모르는 구조의 SQLite는 안내한다', () => {
  assert.throws(() => convertMmbak(openSqlite(build((db) => db.exec('create table x (a)'))), emptyState()), /엑셀로 내보낸/);
});
test('mmbak: 분류 목록을 원래 순서로 가져오고 지운 분류는 뺀다', () => {
  assert.deepEqual(convertMmbak(sample(), emptyState()).categories, { income: [{ name: '월급', subs: [] }], expense: [{ name: '교통', subs: [] }, { name: '식비', subs: ['외식'] }] });
});
test('mmbak: 예전에 가져와 메모에 붙은 하위 분류를 제자리로 옮긴다', () => {
  const r = convertMmbak(sample(), emptyState());
  const old = (memo) => ({ ...emptyState(), accounts: r.accounts, txs: r.txs.map(({ sub, ...t }) => (sub ? { ...t, memo } : t)) });
  const fix = convertMmbak(sample(), old('외식, 점심'));
  assert.deepEqual([fix.txs.length, fix.updates.map((t) => [t.id, t.sub, t.memo])], [0, [['T2', '외식', '점심']]]);
  assert.deepEqual(convertMmbak(sample(), old('내가 고친 메모')).updates, []);
});
