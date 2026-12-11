// Quotation and tax invoice PDFs in Dar Al Bunyan colours (navy + red), with the company logo.
import fs from 'node:fs';
import { Pdf, PAGE_W, PAGE_H } from './pdf.js';
import { decodePng } from './png.js';
import { money } from './time.js';

const NAVY = '#1f2a4d';
const RED = '#c8202a';
const INK = '#1f2937';
const MUTED = '#6b7280';
const LINE = '#d9dce4';
let LOGO;
let STAMP_IMG;
/** The company stamp (transparent PNG), drawn with its top-left corner at (x, y), w points wide. */
function stampAt(pdf, x, y, w) {
  if (STAMP_IMG === undefined) {
    try { STAMP_IMG = decodePng(fs.readFileSync(new URL('../public/stamp.png', import.meta.url))); } catch { STAMP_IMG = null; }
  }
  if (STAMP_IMG) pdf.image(STAMP_IMG, x, y, w, (w * STAMP_IMG.height) / STAMP_IMG.width);
}
function logo() {
  if (LOGO === undefined) {
    try { LOGO = decodePng(fs.readFileSync(new URL('../public/logo.png', import.meta.url))); } catch { LOGO = null; }
  }
  return LOGO;
}
export const fmtDay = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '-';
  return `${Number(m[3])} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]} ${m[1]}`;
};
const qtyText = (n) => (Number.isInteger(Number(n)) ? String(Number(n)) : Number(n).toFixed(2));

/**
 * doc: { title, number, meta: [[label, value]], client: {name, contact, email, phone, address, trn},
 *        subject, lines: [{description, qty, unit, unit_price, amount}], totals: {subtotal, discount, discount_pct, net, vat_rate, vat, total},
 *        notesTitle, notes, footerBlocks: [[title, text]] }
 */
export function renderPdf(doc, s) {
  const pdf = new Pdf({ title: `${doc.title} ${doc.number}`, author: s.company_name });
  const L = 42, R = PAGE_W - 42;
  const header = () => {
    const lg = logo();
    if (lg) pdf.image(lg, L, 24, 64, 65);
    const x = lg ? L + 76 : L;
    pdf.text(s.company_name, x, 46, { size: 13, bold: true, fill: NAVY });
    const sub = [s.company_address, s.company_trn ? `TRN: ${s.company_trn}` : '', [s.company_phone, s.company_email].filter(Boolean).join('  |  ')].filter(Boolean);
    sub.forEach((t, i) => pdf.text(t, x, 61 + i * 12, { size: 8.5, fill: MUTED }));
    pdf.text(doc.title, R, 46, { size: 18, bold: true, align: 'right', fill: RED });
    pdf.text(`No. ${doc.number}`, R, 63, { size: 10.5, bold: true, align: 'right', fill: INK });
    pdf.rect(L, 100, R - L, 3, { fill: NAVY });
    pdf.rect(L, 103, 90, 3, { fill: RED });
  };
  header();

  let y = 128;
  pdf.text(doc.toLabel || 'BILL TO', L, y, { size: 8, bold: true, fill: MUTED });
  pdf.text('DETAILS', 330, y, { size: 8, bold: true, fill: MUTED });
  y += 14;
  const c = doc.client || {};
  const to = [c.name, c.contact && `Attn: ${c.contact}`, ...(c.address ? pdf.wrap(c.address, 250, 9.5) : []), c.phone, c.email, c.trn && `TRN: ${c.trn}`].filter(Boolean);
  to.forEach((t, i) => pdf.text(t, L, y + i * 12.5, { size: 9.5, bold: i === 0, fill: INK }));
  doc.meta.forEach(([k, v], i) => {
    pdf.text(k, 330, y + i * 12.5, { size: 9, fill: MUTED });
    pdf.text(String(v || '-'), 425, y + i * 12.5, { size: 9.5, fill: INK });
  });
  y += Math.max(to.length, doc.meta.length) * 12.5 + 12;
  if (doc.subject) {
    const sl = pdf.wrap(doc.subject, R - L - 70, 10, true);
    pdf.rect(L, y, R - L, sl.length * 13 + 12, { fill: '#f1f3f8' });
    pdf.text('Subject', L + 10, y + 16, { size: 9, fill: MUTED });
    sl.forEach((t, i) => pdf.text(t, L + 64, y + 16 + i * 13, { size: 10, bold: true, fill: INK }));
    y += sl.length * 13 + 24;
  }

  const col = { n: L + 8, desc: L + 30, qty: 360, unit: 368, price: 470, amount: R - 8 };
  const tableHead = () => {
    pdf.rect(L, y, R - L, 22, { fill: NAVY });
    const o = { size: 8.5, bold: true, fill: '#ffffff' };
    pdf.text('#', col.n, y + 15, o);
    pdf.text('Description', col.desc, y + 15, o);
    pdf.text('Qty', col.qty, y + 15, { ...o, align: 'right' });
    pdf.text('Unit', col.unit, y + 15, o);
    pdf.text('Unit price', col.price, y + 15, { ...o, align: 'right' });
    pdf.text('Amount (AED)', col.amount, y + 15, { ...o, align: 'right' });
    y += 22;
  };
  tableHead();
  doc.lines.forEach((l, i) => {
    const dl = pdf.wrap(l.description, 290, 9.5);
    const h = Math.max(22, dl.length * 12 + 10);
    if (y + h > PAGE_H - 200) { pdf.newPage(); header(); y = 125; tableHead(); }
    if (i % 2) pdf.rect(L, y, R - L, h, { fill: '#f8f9fc' });
    pdf.text(String(i + 1), col.n, y + 15, { size: 9, fill: MUTED });
    dl.forEach((t, j) => pdf.text(t, col.desc, y + 15 + j * 12, { size: 9.5, fill: INK }));
    pdf.text(qtyText(l.qty), col.qty, y + 15, { size: 9.5, align: 'right', fill: INK });
    pdf.text(l.unit || '', col.unit, y + 15, { size: 9, fill: MUTED });
    pdf.text(money(l.unit_price), col.price, y + 15, { size: 9.5, align: 'right', fill: INK });
    pdf.text(money(l.amount), col.amount, y + 15, { size: 9.5, align: 'right', fill: INK });
    y += h;
    pdf.line(L, y, R, y, { stroke: LINE, lineWidth: 0.5 });
  });

  y += 12;
  if (y > PAGE_H - 190) { pdf.newPage(); header(); y = 125; }
  const t = doc.totals;
  const rows = [['Subtotal', money(t.subtotal)]];
  if (t.discount > 0) rows.push([`Discount (${Number(t.discount_pct)}%)`, `- ${money(t.discount)}`], ['Net amount', money(t.net)]);
  rows.push([`VAT (${Number(t.vat_rate)}%)`, money(t.vat)]);
  rows.forEach(([k, v], i) => {
    pdf.text(k, 400, y + 12 + i * 15, { size: 9.5, fill: MUTED });
    pdf.text(v, R - 8, y + 12 + i * 15, { size: 9.5, align: 'right', fill: INK });
  });
  y += rows.length * 15 + 8;
  pdf.rect(390, y, R - 390, 26, { fill: NAVY });
  pdf.text('TOTAL (AED)', 400, y + 17, { size: 10, bold: true, fill: '#ffffff' });
  pdf.text(money(t.total), R - 8, y + 17, { size: 11, bold: true, align: 'right', fill: '#ffffff' });
  const totalsBottom = y + 26;

  let ny = totalsBottom - rows.length * 15 - 8 - 4;
  for (const [title, text] of doc.blocks || []) {
    if (!text) continue;
    const lines = pdf.wrap(text, 320, 8.5);
    if (ny + lines.length * 11 + 30 > PAGE_H - 50) { pdf.newPage(); header(); ny = 125; }
    pdf.text(title.toUpperCase(), L, ny + 12, { size: 8, bold: true, fill: RED });
    lines.forEach((ln, i) => pdf.text(ln, L, ny + 25 + i * 11, { size: 8.5, fill: INK }));
    ny += lines.length * 11 + 32;
  }
  const bottom = Math.max(ny, totalsBottom + 20);
  if (doc.signature && bottom < PAGE_H - 110) {
    stampAt(pdf, (PAGE_W - 68) / 2, bottom + 2, 68);
    pdf.line(L, bottom + 50, L + 170, bottom + 50, { stroke: LINE });
    pdf.text(`For ${s.company_name}`, L, bottom + 63, { size: 8.5, fill: MUTED });
    pdf.line(R - 170, bottom + 50, R, bottom + 50, { stroke: LINE });
    pdf.text('Client acceptance (name, signature, date)', R, bottom + 63, { size: 8.5, align: 'right', fill: MUTED });
  }
  pdf.pages.forEach((_, i) => {
    pdf.cur = pdf.pages[i];
    pdf.line(L, PAGE_H - 34, R, PAGE_H - 34, { stroke: LINE, lineWidth: 0.5 });
    pdf.text(`${s.company_name}${s.company_tagline ? ' - ' + s.company_tagline : ''}`, L, PAGE_H - 22, { size: 7.5, fill: MUTED });
    pdf.text(`Page ${i + 1} of ${pdf.pages.length}`, R, PAGE_H - 22, { size: 7.5, align: 'right', fill: MUTED });
  });
  return s.__raw ? pdf : pdf.toBuffer();
}

export function quotationPdf(q, lines, client, s) {
  return renderPdf({
    title: 'QUOTATION', number: q.number, toLabel: 'QUOTATION FOR', signature: true,
    meta: [['Date', fmtDay(q.quote_date)], ['Valid until', fmtDay(q.valid_until)], ['Site', q.site || '-'], ['Client LPO', /^lpo pending$/i.test(q.lpo || '') ? '-' : q.lpo || '-']],
    client, subject: q.subject, lines,
    totals: { subtotal: q.subtotal, discount: q.discount, discount_pct: q.discount_pct, net: q.net, vat_rate: q.vat_rate, vat: q.vat, total: q.total },
    blocks: [['Terms and conditions', q.terms], ['Notes', q.notes]],
  }, s);
}

/**
 * Job completion report (JCR) for a quotation: letterhead, project / LPO / references, the work table,
 * and signature blocks for the client's representative and site in-charge.
 * jcr: { date, project, lpo, contact, number, manualNo, subject, lines: [{description, qty, unit}] }
 */
export function jobCompletionPdf(jcr, s) {
  const pdf = new Pdf({ title: `Job completion report ${jcr.number}`, author: s.company_name });
  const L = 50, R = PAGE_W - 50, GREY = '#4b5563';
  const header = () => {
    const lg = logo(); // the logo already carries the company name
    if (lg) pdf.image(lg, L, 20, 73, 74);
    else pdf.text(s.company_name.toUpperCase(), L, 50, { size: 13, bold: true, fill: NAVY });
    pdf.rect(L, 98, R - L, 5, { fill: NAVY });
    pdf.rect(L, 103, 90, 3, { fill: RED });
  };
  const footer = () => {
    pdf.rect(0, PAGE_H - 58, PAGE_W, 26, { fill: GREY });
    const o = { size: 8.5, bold: true, fill: '#ffffff' };
    pdf.text(s.company_email || 'info@dar-albunyan.ae', 70, PAGE_H - 41, o);
    pdf.text(s.company_phone || '', 215, PAGE_H - 41, o);
    pdf.text(s.company_address || '', 300, PAGE_H - 41, { ...o, size: 7.5 });
  };
  header();
  pdf.rect(L, 118, R - L, 24, { stroke: '#000000', lineWidth: 1 });
  pdf.text('JOB COMPLETION REPORT', (L + R) / 2, 134, { size: 11, bold: true, align: 'center', fill: '#000000' });

  let y = 172;
  const info = [['Date', fmtDay(jcr.date)], ['Project', jcr.project || '-'], ['LPO No', jcr.lpo || '-'], ['Contact', jcr.contact || '-'], ['Quotation No (system)', jcr.number]];
  if (jcr.manualNo) info.push(['Manual quotation No', jcr.manualNo]);
  info.forEach(([k, v]) => {
    pdf.text(`${k}:`, L + 5, y, { size: 10, fill: INK });
    pdf.text(String(v), L + 135, y, { size: 10, bold: k.includes('uotation'), fill: INK });
    y += 16;
  });
  y += 4;
  pdf.text('The above site work has been done and attaching the report.', L + 5, y, { size: 10, fill: INK });
  y += 22;

  const cx = [L, L + 140, L + 345, L + 400, R]; // PUMP DETAILS | DESCRIPTION | UNITS | REMARKS
  const head = () => {
    pdf.rect(L, y, R - L, 20, { stroke: '#000000', lineWidth: 1 });
    ['PUMP DETAILS', 'DESCRIPTION', 'UNITS', 'REMARKS'].forEach((t, i) => pdf.text(t, (cx[i] + cx[i + 1]) / 2, y + 14, { size: 9, bold: true, align: 'center', fill: '#000000' }));
    cx.slice(1, 4).forEach((x) => pdf.line(x, y, x, y + 20, { stroke: '#000000', lineWidth: 1 }));
    y += 20;
  };
  head();
  let top = y;
  const closeTable = (minH) => {
    const bottom = Math.max(y, top + minH);
    pdf.rect(L, top, R - L, bottom - top, { stroke: '#000000', lineWidth: 1 });
    cx.slice(1, 4).forEach((x) => pdf.line(x, top, x, bottom, { stroke: '#000000', lineWidth: 1 }));
    y = bottom;
  };
  const subject = pdf.wrap(jcr.subject || '', cx[1] - cx[0] - 12, 9.5);
  let ry = y + 8, firstRow = true;
  jcr.lines.forEach((l) => {
    const dl = pdf.wrap(l.description, cx[2] - cx[1] - 12, 9.5, true);
    const rows = Math.max(dl.length, firstRow ? subject.length : 1);
    if (ry + rows * 12 > PAGE_H - 330) { y = ry; closeTable(0); pdf.newPage(); header(); y = 125; head(); top = y; ry = y + 8; }
    if (firstRow) subject.forEach((t, i) => pdf.text(t, cx[0] + 6, ry + 9 + i * 12, { size: 9.5, fill: INK }));
    dl.forEach((t, i) => pdf.text(t, cx[1] + 6, ry + 9 + i * 12, { size: 9.5, bold: true, fill: INK }));
    pdf.text(`${qtyText(l.qty)} ${String(l.unit || 'JOB').toUpperCase()}`, cx[2] + 6, ry + 9, { size: 9.5, fill: INK });
    pdf.text('WORK COMPLETED', cx[3] + 6, ry + 9, { size: 9, fill: INK });
    ry += rows * 12 + 8;
    firstRow = false;
  });
  y = ry;
  closeTable(190);

  y += 22;
  pdf.text('The above work has been satisfactorily repaired/replaced and found good working condition.', L + 5, y, { size: 9.5, fill: INK });
  y += 55;
  stampAt(pdf, L + 310, y - 28, 92);
  pdf.text('Name/ Signature/ Tel No.:', L + 5, y, { size: 8.5, fill: INK });
  pdf.line(L + 115, y + 3, L + 270, y + 3, { stroke: '#000000' });
  y += 45;
  pdf.text('Site in-charge:', L + 5, y, { size: 8.5, fill: INK });
  pdf.line(L + 115, y + 3, L + 270, y + 3, { stroke: '#000000' });
  y += 45;
  pdf.text('NOTE:', L + 5, y, { size: 9, bold: true, fill: '#000000' });
  pdf.text('Warranty is not applicable for failures resulting from dry operation.', L + 40, y, { size: 9, fill: INK });
  pdf.pages.forEach((_, i) => { pdf.cur = pdf.pages[i]; footer(); });
  return s.__raw ? pdf : pdf.toBuffer();
}

const STAMP = (ts) => {
  const d = new Date(ts + 4 * 3600 * 1000);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]} ${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
};

/**
 * Tax invoice in the same layout as the Consultancy invoices (FROM / BILL TO, grey details box,
 * Net / VAT / Total per line, totals block, footer), in Dar Al Bunyan navy and red.
 */
/** Tax credit note: same layout as the invoice it cancels. */
export function creditNotePdf(cn, inv, lines, client, s, { generatedAt = Date.now() } = {}) {
  return invoicePdf(inv, lines, client, s, { generatedAt, credit: cn });
}

export function invoicePdf(inv, lines, client, s, { payLink, generatedAt = Date.now(), credit = null } = {}) {
  const cancelled = inv.status === 'cancelled' && !credit;
  const docNo = credit ? credit.number : inv.number;
  const pdf = new Pdf({ title: credit ? `Tax Credit Note ${credit.number}` : `Tax Invoice ${inv.number}`, author: s.company_name });
  const L = 45, R = PAGE_W - 45;
  const rate = Number(inv.vat_rate) || 0;

  // header: logo + company + TRN | TAX INVOICE + number
  const header = () => {
    const lg = logo();
    const nameX = lg ? L + 70 : L;
    if (lg) pdf.image(lg, L, 22, 60, 61);
    let size = 15;
    let nameLines = pdf.wrap(s.company_name, R - 185 - nameX, size, true);
    if (nameLines.length > 2) { size = 12; nameLines = pdf.wrap(s.company_name, R - 185 - nameX, size, true); }
    nameLines = nameLines.slice(0, 3);
    const top = nameLines.length > 1 ? 42 : 50;
    nameLines.forEach((t, i) => pdf.text(t, nameX, top + i * (size + 2), { size, bold: true, fill: NAVY }));
    pdf.text(`TRN: ${s.company_trn || '-'}`, nameX, top + (nameLines.length - 1) * (size + 2) + 15, { size: 10, fill: MUTED });
    pdf.text(credit ? 'TAX CREDIT NOTE' : cancelled ? 'CANCELLED INVOICE' : 'TAX INVOICE', R, 50, { size: 20, bold: true, align: 'right', fill: RED });
    pdf.text(`No. ${docNo}`, R, 68, { size: 11, bold: true, align: 'right', fill: INK });
    pdf.rect(L, 100, R - L, 3, { fill: NAVY });
    pdf.rect(L, 100, 90, 3, { fill: RED });
  };
  header();

  // FROM / BILL TO
  let y = 130;
  pdf.text('FROM', L, y, { size: 8, bold: true, fill: MUTED });
  pdf.text('BILL TO', 310, y, { size: 8, bold: true, fill: MUTED });
  y += 14;
  const fromName = pdf.wrap(s.company_name, 240, 10, true);
  const from = [...fromName, ...(s.company_address ? pdf.wrap(s.company_address, 240, 10) : []), s.company_phone && `Tel: ${s.company_phone}`, s.company_email && `Email: ${s.company_email}`].filter(Boolean);
  const c = client || {};
  const toName = pdf.wrap(c.name || '', 240, 10, true);
  const to = [...toName, c.contact && `Attn: ${c.contact}`, ...(c.address ? pdf.wrap(c.address, 240, 10) : []), c.email, c.phone, c.trn && `TRN: ${c.trn}`].filter(Boolean);
  from.forEach((t, i) => pdf.text(t, L, y + i * 13, { size: 10, bold: i < fromName.length, fill: INK }));
  to.forEach((t, i) => pdf.text(t, 310, y + i * 13, { size: 10, bold: i < toName.length, fill: INK }));
  y += Math.max(from.length, to.length) * 13 + 16;

  // grey details box
  const payText = inv.status === 'paid' ? `Paid ${fmtDay(inv.paid_at)}${inv.payment_method ? ' - ' + inv.payment_method : ''}${inv.payment_ref ? ' - ' + inv.payment_ref : ''}` : cancelled ? 'Cancelled' : `Due ${fmtDay(inv.due_date)}`;
  const meta = credit ? [
    ['Credit note date', fmtDay(credit.issue_date)],
    ['Original tax invoice', `${inv.number} dated ${fmtDay(inv.issue_date)}`],
    ['Quotation reference', inv.quote_number || '-'],
    ...(inv.lpo ? [['Client LPO', inv.lpo]] : []),
    ['Subject', inv.subject || '-'],
    ['Reason', credit.reason || '-'],
  ] : [
    ['Invoice date', fmtDay(inv.issue_date)],
    ['Due date', fmtDay(inv.due_date)],
    ['Quotation reference', inv.quote_number || '-'],
    ...(inv.lpo ? [['Client LPO', inv.lpo]] : []),
    ['Subject', inv.subject || '-'],
    ['Payment', payText],
  ];
  const metaRows = meta.map(([k, v]) => [k, pdf.wrap(String(v), R - L - 160, 10)]);
  const boxH = metaRows.reduce((a, [, v]) => a + v.length * 13 + 4, 0) + 16;
  pdf.rect(L, y, R - L, boxH, { fill: '#f1f3f8' });
  let my = y + 20;
  for (const [k, v] of metaRows) {
    pdf.text(k, L + 12, my, { size: 9, fill: MUTED });
    v.forEach((t, i) => pdf.text(t, L + 150, my + i * 13, { size: 10, fill: INK }));
    my += v.length * 13 + 4;
  }
  y += boxH + 24;

  // lines: Description | Net | VAT | Total
  const col = { desc: L + 8, net: 375, vat: 455, total: R - 8 };
  const tableHead = () => {
    pdf.rect(L, y, R - L, 24, { fill: NAVY });
    const o = { size: 9, bold: true, fill: '#ffffff' };
    pdf.text('Description', col.desc, y + 16, o);
    pdf.text('Net (AED)', col.net, y + 16, { ...o, align: 'right' });
    pdf.text('VAT (AED)', col.vat, y + 16, { ...o, align: 'right' });
    pdf.text('Total (AED)', col.total, y + 16, { ...o, align: 'right' });
    y += 24;
  };
  tableHead();
  for (const l of lines) {
    const desc = Number(l.qty) && l.unit && l.amount >= 0 ? `${l.description} (${qtyText(l.qty)} ${l.unit} x ${money(l.unit_price)})` : l.description;
    const dl = pdf.wrap(desc, 255, 10);
    const h = Math.max(30, dl.length * 13 + 16);
    if (y + h > PAGE_H - 210) { pdf.newPage(); header(); y = 125; tableHead(); }
    const vat = Math.round(l.amount * rate) / 100;
    dl.forEach((t, j) => pdf.text(t, col.desc, y + 19 + j * 13, { size: 10, fill: INK }));
    pdf.text(money(l.amount), col.net, y + 19, { size: 10, align: 'right', fill: INK });
    pdf.text(money(vat), col.vat, y + 19, { size: 10, align: 'right', fill: INK });
    pdf.text(money(l.amount + vat), col.total, y + 19, { size: 10, align: 'right', fill: INK });
    y += h;
    pdf.line(L, y, R, y, { stroke: LINE });
  }

  // totals
  y += 22;
  if (y > PAGE_H - 200) { pdf.newPage(); header(); y = 130; }
  pdf.text('Subtotal (excl. VAT)', 345, y, { size: 10, fill: INK });
  pdf.text(money(inv.net), col.total, y, { size: 10, align: 'right', fill: INK });
  pdf.text(`VAT ${rate}%`, 345, y + 18, { size: 10, fill: INK });
  pdf.text(money(inv.vat), col.total, y + 18, { size: 10, align: 'right', fill: INK });
  pdf.text(credit ? 'Total credited (AED)' : 'Total (AED)', 345, y + 38, { size: 12, bold: true, fill: RED });
  pdf.text(money(inv.total), col.total, y + 38, { size: 12, bold: true, align: 'right', fill: RED });
  pdf.line(340, y + 43, R, y + 43, { stroke: RED, lineWidth: 1 });
  y += 74;

  // closing text: thank you (paid) or payment instructions (unpaid)
  const bank = [s.bank_account_name && `Account name: ${s.bank_account_name}`, s.bank_name && `Bank: ${s.bank_name}`, s.bank_account_number && `Account number: ${s.bank_account_number}`, s.bank_iban && `IBAN: ${s.bank_iban}`, s.bank_swift && `SWIFT: ${s.bank_swift}`].filter(Boolean);
  const closing = credit ? [`This credit note cancels tax invoice ${inv.number} in full (AED ${money(inv.total)} including VAT AED ${money(inv.vat)}).`, 'The amount above is credited to your account.']
    : cancelled ? ['This invoice has been cancelled.']
    : inv.status === 'paid' ? [`Paid in full${inv.payment_method ? ' by ' + inv.payment_method.toLowerCase() : ''}. Thank you.`]
      : [`Please pay by ${fmtDay(inv.due_date)} and quote invoice number ${inv.number}.`, ...(bank.length ? ['', 'Bank transfer details:', ...bank] : []), ...(payLink ? [`Pay online: ${payLink}`] : [])];
  if (inv.notes && !credit) closing.push('', ...String(inv.notes).split('\n'));
  const closingTop = y;
  for (const t of closing) {
    for (const ln of pdf.wrap(t, R - L, 10)) {
      if (y > PAGE_H - 60) { pdf.newPage(); header(); y = 130; }
      pdf.text(ln, L, y, { size: 10, fill: INK });
      y += 14;
    }
  }

  pdf.cur = pdf.pages[pdf.pages.length - 1];
  stampAt(pdf, R - 100, Math.min(closingTop, PAGE_H - 55 - 82), 80);

  // footer on every page
  const contact = [s.company_phone, s.company_email, s.company_address].filter(Boolean).join('  |  ');
  pdf.pages.forEach((_, i) => {
    pdf.cur = pdf.pages[i];
    pdf.line(L, PAGE_H - 50, R, PAGE_H - 50, { stroke: LINE, lineWidth: 0.5 });
    pdf.text(s.company_name, PAGE_W / 2, PAGE_H - 36, { size: 8, bold: true, align: 'center', fill: NAVY });
    const foot = `${contact ? contact + '  -  ' : ''}Computer-generated document, no signature required. Generated ${STAMP(generatedAt)}.${pdf.pages.length > 1 ? `  Page ${i + 1} of ${pdf.pages.length}` : ''}`;
    pdf.wrap(foot, R - L + 40, 7.5).slice(0, 2).forEach((t, j) => pdf.text(t, PAGE_W / 2, PAGE_H - 24 + j * 10, { size: 7.5, align: 'center', fill: MUTED }));
  });
  return s.__raw ? pdf : pdf.toBuffer();
}

/** One A4 page showing an uploaded photo / scan (JPEG or PNG), scaled to fit, honouring the phone's EXIF rotation. */
export function imagePagePdf(buf, s) {
  const pdf = new Pdf({ title: 'LPO', author: s.company_name });
  let img, rot = 1;
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let pos = 2, w = 0, h = 0, comps = 3;
    while (pos < buf.length) {
      if (buf[pos] !== 0xff) { pos++; continue; }
      const mk = buf[pos + 1];
      if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7) || mk === 0xff) { pos += mk === 0xff ? 1 : 2; continue; }
      const len = buf.readUInt16BE(pos + 2);
      if (mk === 0xe1 && buf.toString('latin1', pos + 4, pos + 8) === 'Exif') { // orientation tag
        const t = pos + 10, le = buf.toString('latin1', t, t + 2) === 'II';
        const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o)), u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
        const ifd = t + u32(t + 4), n = u16(ifd);
        for (let i = 0; i < n; i++) if (u16(ifd + 2 + i * 12) === 0x0112) rot = u16(ifd + 2 + i * 12 + 8);
      }
      if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) { h = buf.readUInt16BE(pos + 5); w = buf.readUInt16BE(pos + 7); comps = buf[pos + 9]; break; }
      pos += 2 + len;
    }
    if (!w || !h) throw new Error('unreadable JPEG');
    if (comps === 4) throw new Error('CMYK JPEG is not supported');
    img = { jpeg: buf, width: w, height: h, components: comps };
  } else img = decodePng(buf);
  const swap = rot >= 5 && rot <= 8;
  const iw = swap ? img.height : img.width, ih = swap ? img.width : img.height;
  const maxW = PAGE_W - 60, maxH = PAGE_H - 60;
  const k = Math.min(maxW / iw, maxH / ih);
  const w = iw * k, h = ih * k, x = (PAGE_W - w) / 2, y = (PAGE_H - h) / 2;
  // draw upright: rotate about the image centre according to the EXIF orientation (1 normal, 3 = 180, 6 = 90 cw, 8 = 90 ccw)
  const reg = (img.width * k) , regH = (img.height * k);
  const cx = x + w / 2, cy = PAGE_H - (y + h / 2);
  const ang = rot === 3 ? Math.PI : rot === 6 ? -Math.PI / 2 : rot === 8 ? Math.PI / 2 : 0;
  const c = Math.cos(ang), sn = Math.sin(ang);
  let entry = pdf.images.find((e) => e.src === img);
  if (!entry) { entry = { src: img, name: `Im${pdf.images.length + 1}` }; pdf.images.push(entry); }
  const f = (n) => Math.round(n * 1000) / 1000;
  pdf.cur.push(`q ${f(c * reg)} ${f(sn * reg)} ${f(-sn * regH)} ${f(c * regH)} ${f(cx - (c * reg - sn * regH) / 2)} ${f(cy - (sn * reg + c * regH) / 2)} cm /${entry.name} Do Q`);
  return pdf.toBuffer();
}

/** A page with a short note, used in the print-all pack when an attachment cannot be merged. */
export function noticePdf(message, s) {
  const pdf = new Pdf({ title: 'Notice', author: s.company_name });
  pdf.wrap(message, PAGE_W - 120, 12).forEach((line, i) => pdf.text(line, 60, 120 + i * 18, { size: 12 }));
  return pdf.toBuffer();
}

const MONTHS_UP = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const dayUp = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? `${Number(m[3])} ${MONTHS_UP[Number(m[2]) - 1]} ${m[1]}` : ''; };
const dayShort = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? `${Number(m[3])}-${MONTHS_UP[Number(m[2]) - 1][0]}${MONTHS_UP[Number(m[2]) - 1].slice(1).toLowerCase()}-${m[1].slice(2)}` : '-'; };
const num2f = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Statement of account (same layout as the customer's old one): header, title with the period, customer block,
 * invoice table with balance and running balance (amounts WITHOUT VAT), ageing analysis, bank details, stamp and footer bar.
 * st: { client, from, to, asOf, terms, rows: [{ date, number, lpo, net, gross, due, age, overdue, cum }], total (VAT incl.), totalGross, totalNet, buckets (VAT incl.): [n,n,n,n] }
 */
export function statementPdf(st, s) {
  const pdf = new Pdf({ title: `Statement of account ${st.client.name}`, author: s.company_name });
  const L = 42, R = PAGE_W - 42, K = '#000000', BORDER = '#222222';
  const header = () => {
    const lg = logo();
    if (lg) pdf.image(lg, L + 8, 22, 70, 71);
    const x = lg ? L + 176 : L;
    pdf.text(s.company_name, x, 42, { size: 11.5, bold: true, fill: K });
    [s.company_address, s.company_phone && `Mobile: ${s.company_phone}`, s.company_email && `Email: ${s.company_email}`].filter(Boolean)
      .forEach((t, i) => pdf.text(t, x, 59 + i * 15, { size: 9.5, fill: K }));
  };
  const footerBar = () => {
    pdf.rect(0, PAGE_H - 48, PAGE_W, 48, { fill: NAVY });
    const o = { size: 8.5, bold: true, fill: '#ffffff' };
    if (s.company_email) pdf.text(s.company_email, 70, PAGE_H - 22, o);
    if (s.company_phone) pdf.text(s.company_phone, 250, PAGE_H - 22, o);
    pdf.wrap(s.company_address || '', 190, 8.5, true).slice(0, 2).forEach((t, i) => pdf.text(t, 365, PAGE_H - 28 + i * 11, o));
  };
  header();
  const period = `${dayUp(st.from) || dayUp(st.rows[0]?.date)} TO ${dayUp(st.to || st.asOf)}`;
  pdf.rect(L, 112, R - L, 22, { stroke: BORDER });
  pdf.text(`STATEMENT OF ACCOUNT  ${period}`, PAGE_W / 2, 127, { size: 10.5, fill: K, align: 'center' });

  let y = 156;
  const c = st.client;
  const VX = L + 84, VW = 205, RX = 372, RVX = 450, RVW = 103;
  const lab = (t, x, yy) => pdf.text(t, x, yy, { size: 9.5, fill: K });
  const val = (t, x, yy, w) => { pdf.text(t || '', x, yy, { size: 9, fill: K }); pdf.line(x - 3, yy + 4, x + w, yy + 4, { stroke: '#555555', lineWidth: 0.5 }); };
  const name = pdf.wrap(String(c.name || '').toUpperCase(), VW, 9).slice(0, 2);
  const addr = pdf.wrap(c.address || '', VW, 9).slice(0, 2);
  const top = y;
  lab('Customer Name:', L, y); name.forEach((t, k) => val(t, VX, y + k * 16, VW));
  y += name.length * 16;
  lab('Office Address:', L, y); (addr.length ? addr : ['']).forEach((t, k) => val(t, VX, y + k * 16, VW));
  y += Math.max(addr.length, 1) * 16;
  lab('Contact Person:', L, y); val(c.contact || '', VX, y, VW);
  y += 16; lab('Email Add:', L, y); val(c.email || '', VX, y, VW);
  // right-hand column: one row after the other, so rows never overlap
  [['Date :', dayShort(st.asOf)], ['Payment Terms:', st.terms || ''], ['Office Tel.:', c.phone || ''], ...(c.trn ? [['TRN:', c.trn]] : [])]
    .forEach(([k, v], n) => { lab(k, RX, top + n * 16); val(v, RVX, top + n * 16, RVW); });
  y = Math.max(y, top + (c.trn ? 3 : 2) * 16) + 24;

  // table
  const cols = [{ w: 50, h: 'Date' }, { w: 76, h: 'Inv. No.' }, { w: 54, h: 'LPO No.' }, { w: 56, h: ['Invoice', 'excl. VAT'] }, { w: 60, h: ['Invoice', 'incl. VAT'] }, { w: 56, h: ['Balance', 'Amount'] },
    { w: 62, h: ['Cumulative', 'Balance'] }, { w: 52, h: 'Due Date' }, { w: 45, h: ['Due by', 'Days'] }];
  const xs = [L]; cols.forEach((cl) => xs.push(xs[xs.length - 1] + cl.w));
  const tableHead = () => {
    const hh = 34;
    pdf.rect(L, y, R - L, hh, { stroke: BORDER });
    cols.forEach((cl, i) => {
      if (i) pdf.line(xs[i], y, xs[i], y + hh, { stroke: BORDER });
      const lines = Array.isArray(cl.h) ? cl.h : [cl.h];
      lines.forEach((t, k) => pdf.text(t, xs[i] + cl.w / 2, y + (lines.length === 1 ? 20 : 15) + k * 11, { size: 9, fill: '#1f3b8a', align: 'center' }));
    });
    y += hh;
  };
  tableHead();
  const rh = 17;
  // Due by Days is red when it is above the payment terms typed for this statement (e.g. 60 days); without a number in the terms, when the invoice is past its own due date
  const termDays = Number((String(st.terms || '').match(/\d+/) || [])[0]);
  const pastTerms = (r) => (termDays > 0 ? r.age > termDays : !!r.overdue);
  const cell = (i, t, o = {}) => {
    const a = o.align || 'center';
    const px = a === 'right' ? xs[i + 1] - 6 : xs[i] + cols[i].w / 2;
    pdf.text(t, px, y + 12.5, { size: 9, fill: o.fill || K, bold: o.bold, align: a });
  };
  const grid = (yy, hh) => { pdf.rect(L, yy, R - L, hh, { stroke: BORDER }); cols.forEach((_, i) => { if (i) pdf.line(xs[i], yy, xs[i], yy + hh, { stroke: BORDER }); }); };
  st.rows.forEach((r) => {
    if (y + rh > PAGE_H - 70) { pdf.newPage(); header(); y = 118; tableHead(); }
    grid(y, rh);
    cell(0, dayShort(r.date)); cell(1, r.number); cell(2, r.lpo || '-');
    cell(3, num2f(r.net), { align: 'right' }); cell(4, num2f(r.gross), { align: 'right' }); cell(5, num2f(r.gross), { align: 'right' }); cell(6, num2f(r.cum), { align: 'right' });
    cell(7, dayShort(r.due)); cell(8, String(r.age), { fill: pastTerms(r) ? '#d00000' : K });
    y += rh;
  });
  if (y + rh + 250 > PAGE_H - 60) { pdf.newPage(); header(); y = 118; }
  grid(y, rh);
  pdf.text('Total', xs[3] - 6, y + 12.5, { size: 9.5, bold: true, fill: K, align: 'right' });
  pdf.text(num2f(st.totalNet), xs[4] - 6, y + 12.5, { size: 9.5, bold: true, fill: K, align: 'right' });
  pdf.text(num2f(st.totalGross), xs[5] - 6, y + 12.5, { size: 9.5, bold: true, fill: K, align: 'right' });
  pdf.text(num2f(st.totalGross), xs[6] - 6, y + 12.5, { size: 9.5, bold: true, fill: K, align: 'right' });
  y += rh + 8;
  pdf.text('All amounts are in AED. Balance, cumulative balance and ageing include VAT. Due by days = days since the invoice date, counted to the statement date.', L, y, { size: 7.5, fill: MUTED });
  y += 20;

  // ageing
  const aw = (R - L) / 5;
  pdf.rect(L, y, R - L, 18, { stroke: BORDER });
  pdf.text('AGEING ANALYSIS', PAGE_W / 2, y + 12.5, { size: 9.5, bold: true, fill: K, align: 'center' });
  y += 18;
  ['Balance', 'Up to 30 Days', '31 to 60 Days', '61 to 90 Days', 'Over 90 Days'].forEach((t, i) => {
    pdf.rect(L + i * aw, y, aw, 20, { stroke: BORDER });
    pdf.text(t, L + i * aw + aw / 2, y + 13.5, { size: 9.5, fill: K, align: 'center' });
  });
  y += 20;
  [st.total, ...st.buckets].forEach((v, i) => {
    pdf.rect(L + i * aw, y, aw, 20, { stroke: BORDER });
    if (i === 0 || v) pdf.text(num2f(v), L + i * aw + aw / 2, y + 13.5, { size: 9.5, bold: true, fill: K, align: 'center' });
  });
  y += 46;

  // bank details + stamp
  pdf.text('Bank Details :', L, y, { size: 9.5, bold: true, fill: K });
  pdf.line(L, y + 2, L + 62, y + 2, { stroke: K, lineWidth: 0.6 });
  [['Account Name', s.bank_account_name], ['Bank Name', s.bank_name], ['Account No.', s.bank_account_number], ['IBAN', s.bank_iban], ['Swift Code', s.bank_swift]].filter(([, v]) => v)
    .forEach(([k, v], i) => { pdf.text(k, L, y + 18 + i * 16, { size: 9.5, fill: K }); pdf.text(`: ${v}`, L + 92, y + 18 + i * 16, { size: 9.5, fill: K }); });
  stampAt(pdf, R - 130, y - 10, 112);
  footerBar();
  pdf.pages.forEach((_, i) => { if (i < pdf.pages.length - 1) { pdf.cur = pdf.pages[i]; footerBar(); } });
  return pdf.toBuffer();
}
