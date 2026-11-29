// Minimal PDF merger (no dependencies): joins several PDF files into one, page by page.
// It reads every object of each input (plain objects and objects packed in object streams), finds the
// pages through the page tree (applying inherited Resources / MediaBox / CropBox / Rotate), renumbers the
// objects and writes a fresh file. Encrypted or unreadable inputs throw; the caller decides what to do.
import zlib from 'node:zlib';

const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];

/** Index of the objects of one PDF: Map<number, { dict: string, stream: Buffer|null }>. */
function readObjects(buf) {
  const objs = new Map();
  const text = buf.toString('latin1');
  if (/\/Encrypt\b/.test(text.slice(Math.max(0, text.lastIndexOf('trailer')))) || /\/Encrypt\s+\d+\s+\d+\s+R/.test(text.slice(-4096))) throw new Error('encrypted');
  const re = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(text))) {
    const num = Number(m[1]);
    const start = m.index + m[0].length;
    // the object ends at "endobj", but a stream's binary data may contain that word: find the stream first
    const sIdx = text.indexOf('stream', start);
    const eIdx = text.indexOf('endobj', start);
    let body, stream = null, end;
    if (sIdx !== -1 && (eIdx === -1 || sIdx < eIdx) && /^stream\r?\n|^stream\r(?!\n)/.test(text.slice(sIdx, sIdx + 8)) && !/\bendobj\b/.test(text.slice(start, sIdx))) {
      const dict = text.slice(start, sIdx);
      let dataStart = sIdx + 6;
      if (text[dataStart] === '\r' && text[dataStart + 1] === '\n') dataStart += 2; else if (text[dataStart] === '\n' || text[dataStart] === '\r') dataStart += 1;
      const lenM = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      let dataEnd = -1;
      if (lenM) {
        const cand = dataStart + Number(lenM[1]);
        if (/^\s*endstream/.test(text.slice(cand, cand + 12))) dataEnd = cand;
      }
      if (dataEnd === -1) { dataEnd = text.indexOf('endstream', dataStart); if (dataEnd === -1) continue; if (text[dataEnd - 1] === '\n') dataEnd--; if (text[dataEnd - 1] === '\r') dataEnd--; }
      body = dict; stream = buf.subarray(dataStart, dataEnd);
      end = text.indexOf('endobj', dataEnd);
      if (end === -1) end = dataEnd;
    } else {
      if (eIdx === -1) continue;
      body = text.slice(start, eIdx); end = eIdx;
    }
    objs.set(num, { dict: body.trim(), stream });
    re.lastIndex = end;
  }
  // unpack object streams
  for (const [, o] of [...objs]) {
    if (!o.stream || !/\/Type\s*\/ObjStm\b/.test(o.dict)) continue;
    let data = o.stream;
    if (/\/FlateDecode/.test(o.dict)) data = zlib.inflateSync(data);
    const n = Number(/\/N\s+(\d+)/.exec(o.dict)?.[1] || 0), first = Number(/\/First\s+(\d+)/.exec(o.dict)?.[1] || 0);
    const head = data.toString('latin1', 0, first).trim().split(/\s+/).map(Number);
    const all = data.toString('latin1');
    for (let i = 0; i < n; i++) {
      const num = head[i * 2], off = head[i * 2 + 1];
      const next = i + 1 < n ? head[(i + 1) * 2 + 1] : all.length - first;
      if (!objs.has(num) || objs.get(num).packed) objs.set(num, { dict: all.slice(first + off, first + next).trim(), stream: null, packed: true });
    }
  }
  return objs;
}

/** Text of the dictionary value of /Key (balanced << >>, [ ], a reference or a plain token), or null. */
function valueOf(dict, key) {
  const m = new RegExp(`/${key}(?![A-Za-z0-9])\\s*`).exec(dict);
  if (!m) return null;
  let i = m.index + m[0].length;
  const c = dict[i];
  if (c === '<' && dict[i + 1] === '<') return balanced(dict, i, '<<', '>>');
  if (c === '[') return balanced(dict, i, '[', ']');
  const ref = /^\d+\s+\d+\s+R/.exec(dict.slice(i));
  if (ref) return ref[0];
  const tok = /^[^\s/<>\[\]]+/.exec(dict.slice(i));
  return tok ? tok[0] : null;
}
function balanced(s, i, open, close) {
  let depth = 0, j = i;
  for (; j < s.length; j++) {
    if (s.startsWith(open, j)) { depth++; j += open.length - 1; }
    else if (s.startsWith(close, j)) { depth--; j += close.length - 1; if (depth === 0) return s.slice(i, j + 1); }
    else if (s[j] === '(') { // skip a literal string
      let d = 1; j++;
      while (j < s.length && d) { if (s[j] === '\\') j++; else if (s[j] === '(') d++; else if (s[j] === ')') d--; j++; }
      j--;
    }
  }
  return s.slice(i);
}
const refNum = (v) => { const m = /^(\d+)\s+\d+\s+R/.exec(v || ''); return m ? Number(m[1]) : null; };

/** Leaf pages of a document in order: [{ num, dict (with inherited keys added) }]. */
function pagesOf(objs, buf) {
  const text = buf.toString('latin1');
  const tr = [...text.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)].pop();
  let rootNum = tr ? Number(tr[1]) : null;
  if (!rootNum) for (const [n, o] of objs) if (/\/Type\s*\/Catalog\b/.test(o.dict)) rootNum = n;
  const root = objs.get(rootNum);
  if (!root) throw new Error('no catalog');
  const pagesNum = refNum(valueOf(root.dict, 'Pages'));
  const out = [];
  const walk = (num, inherited, depth) => {
    const o = objs.get(num);
    if (!o || depth > 40) return;
    const inh = { ...inherited };
    for (const k of INHERITED) { const v = valueOf(o.dict, k); if (v) inh[k] = v; }
    const kids = valueOf(o.dict, 'Kids');
    if (kids && !/\/Type\s*\/Page\b(?!s)/.test(o.dict)) {
      for (const m of kids.matchAll(/(\d+)\s+\d+\s+R/g)) walk(Number(m[1]), inh, depth + 1);
    } else {
      let d = o.dict;
      for (const k of INHERITED) if (!valueOf(d, k) && inh[k]) d = d.replace(/>>\s*$/, `/${k} ${inh[k]} >>`);
      out.push({ num, dict: d });
    }
  };
  walk(pagesNum, {}, 0);
  if (!out.length) throw new Error('no pages');
  return out;
}

/** Merge PDF buffers into one buffer. Throws if any input cannot be read. */
export function mergePdfs(buffers) {
  const out = []; // { body: Buffer }
  const pageRefs = [];
  let next = 3; // 1 = catalog, 2 = pages
  for (const buf of buffers) {
    const objs = readObjects(buf);
    const pages = pagesOf(objs, buf);
    // keep only the objects reachable from the pages (skips catalogs, outlines, forms and the old page tree)
    const keep = new Set();
    const visit = (num) => {
      if (keep.has(num) || !objs.has(num)) return;
      keep.add(num);
      const o = objs.get(num);
      for (const m of o.dict.matchAll(/(\d+)\s+\d+\s+R/g)) visit(Number(m[1]));
    };
    for (const p of pages) for (const m of p.dict.replace(/\/Parent\s+\d+\s+\d+\s+R/, '').matchAll(/(\d+)\s+\d+\s+R/g)) visit(Number(m[1]));
    const map = new Map();
    for (const p of pages) map.set(p.num, next++);
    for (const n of keep) if (!map.has(n)) map.set(n, next++);
    const rewrite = (d) => d.replace(/(\d+)\s+(\d+)\s+R/g, (all, n) => (map.has(Number(n)) ? `${map.get(Number(n))} 0 R` : 'null'));
    for (const p of pages) {
      let d = p.dict.replace(/\/Parent\s+\d+\s+\d+\s+R/, '');
      d = rewrite(d).replace(/<<\s*/, '<< /Parent 2 0 R ');
      out[map.get(p.num)] = { dict: d, stream: objs.get(p.num).stream };
      pageRefs.push(map.get(p.num));
    }
    for (const n of keep) {
      if (pages.some((p) => p.num === n)) continue;
      const o = objs.get(n);
      // a stream's /Length may be an indirect reference; write the real length
      let d = rewrite(o.dict);
      if (o.stream) d = d.replace(/\/Length\s+\d+(\s+\d+\s+R)?/, `/Length ${o.stream.length}`);
      out[map.get(n)] = { dict: d, stream: o.stream };
    }
  }
  const chunks = [Buffer.from('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets = [];
  let pos = chunks[0].length;
  const put = (num, dict, stream) => {
    const head = Buffer.from(`${num} 0 obj\n${dict}${stream ? '\nstream\n' : ''}`, 'latin1');
    const b = stream ? Buffer.concat([head, stream, Buffer.from('\nendstream\nendobj\n', 'latin1')]) : Buffer.concat([head, Buffer.from('\nendobj\n', 'latin1')]);
    offsets[num] = pos; chunks.push(b); pos += b.length;
  };
  put(1, '<< /Type /Catalog /Pages 2 0 R >>');
  put(2, `<< /Type /Pages /Kids [${pageRefs.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageRefs.length} >>`);
  for (let n = 3; n < next; n++) if (out[n]) put(n, out[n].dict, out[n].stream);
  let xref = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let n = 1; n < next; n++) xref += offsets[n] === undefined ? '0000000000 65535 f \n' : `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${next} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(chunks);
}
