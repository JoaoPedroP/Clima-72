// Leitor mínimo de .xlsx (sem bibliotecas): descompacta o ZIP com DecompressionStream
// e lê as células das abas. Fórmulas valem pelo último resultado salvo no arquivo.

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const utf8 = new TextDecoder('utf-8');

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

// Índice do ZIP: nome -> { method, offset, size }
function zipIndex(b) {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Arquivo não é uma planilha .xlsx válida.');
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const files = new Map();
  for (let k = 0; k < count; k++) {
    if (u32(b, p) !== 0x02014b50) throw new Error('Planilha corrompida.');
    const method = u16(b, p + 10), csize = u32(b, p + 20), nlen = u16(b, p + 28), xlen = u16(b, p + 30), clen = u16(b, p + 32), off = u32(b, p + 42);
    files.set(utf8.decode(b.subarray(p + 46, p + 46 + nlen)), { method, csize, off });
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

async function readEntry(b, e) {
  const start = e.off + 30 + u16(b, e.off + 26) + u16(b, e.off + 28);
  const raw = b.subarray(start, start + e.csize);
  if (e.method === 0) return utf8.decode(raw);
  if (e.method === 8) return utf8.decode(await inflate(raw));
  throw new Error('Compressão da planilha não suportada.');
}

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
const colNum = (s) => { let n = 0; for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join('');

// Abre a planilha. Devolve { names, sheet(name) -> linhas[][] } (número, texto ou null).
export async function openXlsx(buffer) {
  const b = new Uint8Array(buffer);
  const files = zipIndex(b);
  const get = async (name) => { const e = files.get(name); return e ? readEntry(b, e) : null; };
  const wb = await get('xl/workbook.xml');
  if (!wb) throw new Error('Arquivo não é uma planilha do Excel (.xlsx).');
  const rels = (await get('xl/_rels/workbook.xml.rels')) || '';
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/Id="([^"]+)"/.exec(m[0])?.[1], /Target="([^"]+)"/.exec(m[0])?.[1]]));
  const sheets = new Map([...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const name = unxml(/name="([^"]*)"/.exec(m[0])[1]);
    const t = target.get(/r:id="([^"]+)"/.exec(m[0])[1]) || '';
    return [name, t.startsWith('/') ? t.slice(1) : `xl/${t}`];
  }));
  const ssXml = (await get('xl/sharedStrings.xml')) || '';
  const shared = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const cache = new Map();
  return {
    names: [...sheets.keys()],
    async sheet(name) {
      if (cache.has(name)) return cache.get(name);
      const path = sheets.get(name);
      const xml = path && (await get(path));
      if (!xml) return null;
      const rows = [];
      for (const m of xml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const [, col, row, attrs, inner = ''] = m;
        const type = /\bt="(\w+)"/.exec(attrs)?.[1];
        let v = null;
        if (type === 'inlineStr') v = texts(inner);
        else {
          const raw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
          if (raw == null) continue;
          if (type === 's') v = shared[+raw] ?? '';
          else if (type === 'str' || type === 'e') v = unxml(raw);
          else if (type === 'b') v = raw === '1';
          else v = Number(raw);
        }
        (rows[+row - 1] ||= [])[colNum(col)] = v;
      }
      for (let i = 0; i < rows.length; i++) rows[i] ||= [];
      cache.set(name, rows);
      return rows;
    },
  };
}

// Data do Excel (número de série, sistema 1900) -> "AAAA-MM-DD"
export function excelDate(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 1) return null;
  return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
}
