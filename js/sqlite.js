// SQLite 파일에서 표를 읽기만 하는 작은 구현. 색인, WAL, 쓰기는 다루지 않는다.
// 형식: https://www.sqlite.org/fileformat2.html
export const isSqlite = (buf) => buf.byteLength > 512 && String.fromCharCode(...new Uint8Array(buf, 0, 15)) === 'SQLite format 3';

/** CREATE TABLE 문에서 열 이름을 순서대로 꺼낸다. */
function columnsOf(sql) {
  const body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')'));
  const parts = [''];
  let depth = 0;
  for (const c of body) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += c;
  }
  return parts.map((p) => p.trim()).filter((p) => p && !/^(primary\s+key|unique|check|foreign|constraint)\b/i.test(p))
    .map((p) => ({ name: p.match(/^["'`[]?([^"'`\]\s]+)/)[1], rowid: /\binteger\s+primary\s+key\b/i.test(p) }));
}

export function openSqlite(buf) {
  const bytes = new Uint8Array(buf);
  const v = new DataView(buf);
  const pageSize = v.getUint16(16) === 1 ? 65536 : v.getUint16(16);
  const usable = pageSize - bytes[20];
  if (v.getUint32(56) > 1) throw new Error('백업 파일의 글자 형식을 읽을 수 없어요.');
  const broken = () => new Error('백업 파일이 손상됐거나 다 받아지지 않았어요.');
  const text = new TextDecoder();

  function varint(at) {
    let n = 0;
    for (let i = 0; i < 9; i++) {
      const b = bytes[at + i];
      if (i === 8) return [n * 256 + b, at + 9];
      n = n * 128 + (b & 127);
      if (b < 128) return [n, at + i + 1];
    }
  }

  function payload(at, size) {
    const max = usable - 35;
    if (size <= max) return bytes.subarray(at, at + size);
    const min = Math.floor(((usable - 12) * 32) / 255) - 23;
    const k = min + ((size - min) % (usable - 4));
    const local = k <= max ? k : min;
    const out = new Uint8Array(size);
    out.set(bytes.subarray(at, at + local));
    let done = local;
    let page = v.getUint32(at + local);
    while (done < size) {
      if (!page || page * pageSize > bytes.length) throw broken();
      const from = (page - 1) * pageSize;
      const part = bytes.subarray(from + 4, from + 4 + Math.min(usable - 4, size - done));
      out.set(part, done);
      done += part.length;
      page = v.getUint32(from);
    }
    return out;
  }

  function values(data) {
    const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const read = (at) => {
      let n = 0;
      let i = at;
      do n = n * 128 + (data[i] & 127); while (data[i++] >= 128);
      return [n, i];
    };
    let [end, h] = read(0);
    let p = end;
    const out = [];
    while (h < end) {
      let type;
      [type, h] = read(h);
      if (type === 0) out.push(null);
      else if (type <= 6) {
        const size = [0, 1, 2, 3, 4, 6, 8][type];
        out.push(size === 8 ? Number(d.getBigInt64(p)) : size === 6 ? d.getInt16(p) * 2 ** 32 + d.getUint32(p + 2)
          : size === 4 ? d.getInt32(p) : size === 3 ? (d.getInt8(p) << 16) | d.getUint16(p + 1) : size === 2 ? d.getInt16(p) : d.getInt8(p));
        p += size;
      } else if (type === 7) { out.push(d.getFloat64(p)); p += 8; } else if (type === 8 || type === 9) out.push(type - 8);
      else {
        const size = Math.floor((type - 12) / 2);
        const part = data.subarray(p, p + size);
        out.push(type % 2 ? text.decode(part) : part);
        p += size;
      }
    }
    return out;
  }

  function* scan(root) {
    const stack = [root];
    const seen = new Set();
    while (stack.length) {
      const page = stack.pop();
      if (!page || seen.has(page) || page * pageSize > bytes.length) throw broken();
      seen.add(page);
      const base = (page - 1) * pageSize;
      const head = base + (page === 1 ? 100 : 0);
      const leaf = bytes[head] === 13;
      if (!leaf && bytes[head] !== 5) throw broken();
      const count = v.getUint16(head + 3);
      const cells = Array.from({ length: count }, (_, i) => base + v.getUint16(head + (leaf ? 8 : 12) + i * 2));
      if (leaf) {
        for (const c of cells) {
          const [size, a] = varint(c);
          const [rowid, b] = varint(a);
          yield [rowid, values(payload(b, size))];
        }
      } else stack.push(v.getUint32(head + 8), ...cells.map((c) => v.getUint32(c)).reverse());
    }
  }

  const tables = new Map();
  for (const [, [type, name, , root, sql]] of scan(1)) if (type === 'table' && root) tables.set(name, { root, sql });
  return {
    has: (name) => tables.has(name),
    /** 표의 모든 행을 { 열 이름: 값 }으로 돌려준다. */
    rows(name) {
      const t = tables.get(name);
      const cols = columnsOf(t.sql);
      return [...scan(t.root)].map(([rowid, vals]) => Object.fromEntries(cols.map((c, i) => [c.name, c.rowid ? rowid : vals[i] ?? null])));
    },
  };
}
