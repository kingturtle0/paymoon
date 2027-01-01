// 표 파일 읽기: xlsx, csv, tsv. 가져오기에 필요한 값만 읽는 작은 구현이고 외부 라이브러리를 쓰지 않는다.
// 결과는 시트별 { rows: 셀 값의 2차원 배열 }. 날짜 셀은 엑셀 일련번호(숫자)로 온다.

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (s) => s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => (e[0] !== '#' ? ENT[e.toLowerCase()]
  : String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)))));

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** zip 안의 파일 목록. 크기 정보는 파일 끝의 중앙 디렉터리만 믿을 수 있다. */
function zipEntries(buf) {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('파일이 손상됐거나 다 받아지지 않았어요.');
  const files = new Map();
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const nameLen = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    files.set(name, { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) });
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  const text = async (name) => {
    const f = files.get(name);
    if (!f) return '';
    const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    const raw = new Uint8Array(buf, from, f.size);
    return new TextDecoder().decode(f.method === 0 ? raw : await inflate(raw));
  };
  return { names: [...files.keys()], text };
}

// 태그에 x: 같은 접두사가 붙는 파일도 있다.
const textOf = (xml) => [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)]
  .map((m) => decodeXml(m[1])).join('');
const columnOf = (ref) => [...ref.match(/^[A-Z]+/)[0]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function sheetRows(xml, strings, dateOffset) {
  const rows = [];
  for (const [, body] of xml.matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const row = [];
    for (const [, attrs, inner = ''] of (body ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="(\w+)"/)?.[1];
      const value = inner.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let out = '';
      if (type === 'inlineStr') out = textOf(inner);
      else if (value !== undefined) out = type === 's' ? strings[Number(value)] ?? '' : type === undefined || type === 'n' ? Number(value) : decodeXml(value);
      row[ref ? columnOf(ref) : row.length] = out;
    }
    rows.push(Array.from(row, (c) => c ?? ''));
  }
  return { rows, dateOffset };
}

async function readXlsx(buf) {
  const zip = zipEntries(buf);
  const sheets = zip.names.filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!sheets.length) throw new Error('엑셀 파일이 아니에요. 편한가계부에서 엑셀(xlsx)로 내보낸 파일을 골라 주세요.');
  const strings = [...(await zip.text('xl/sharedStrings.xml')).matchAll(/<(?:\w+:)?si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => textOf(m[1] ?? ''));
  const date1904 = /date1904="(1|true)"/.test(await zip.text('xl/workbook.xml'));
  return Promise.all(sheets.map(async (n) => sheetRows(await zip.text(n), strings, date1904 ? 1462 : 0)));
}

function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}

export function parseDelimited(text) {
  const first = text.slice(0, text.search(/\r|\n|$/));
  const sep = first.includes('\t') ? '\t' : first.includes(';') && !first.includes(',') ? ';' : ',';
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); } else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}

export async function readTable(buf) {
  const bytes = new Uint8Array(buf);
  const head = String.fromCharCode(...bytes.slice(0, 15));
  if (head.startsWith('PK')) return readXlsx(buf);
  if (head.startsWith('SQLite format 3')) throw new Error('앱 전용 백업 파일이라 읽을 수 없어요. 편한가계부에서 엑셀로 내보낸 파일을 골라 주세요.');
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('옛날 엑셀(xls) 파일이에요. 엑셀이나 Numbers에서 xlsx로 다시 저장해 주세요.');
  const text = decodeText(bytes);
  if (text.includes('\0')) throw new Error('읽을 수 없는 파일이에요. 엑셀(xlsx)이나 CSV 파일을 골라 주세요.');
  return [{ rows: parseDelimited(text), dateOffset: 0 }];
}
