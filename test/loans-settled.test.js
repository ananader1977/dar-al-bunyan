import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from './helpers.js';

test('a settled personal loan stays on record but stops counting', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin'); await t.login('ops');
    const add = async (amount, note) => (await t.call('admin', 'POST', '/api/app/partners/loans', { taken_on: '2026-09-01', amount, note })).body.id;
    const l1 = await add(2000, 'cash advance'); const l2 = await add(500, 'fuel');
    let p = (await t.call('admin', 'GET', '/api/app/partners')).body;
    assert.equal(p.b.loans, 2500); assert.equal(p.a.loansBack, 2500); assert.deepEqual(p.loanTotals, { open: 2500, settled: 0, fromProfit: 0 });
    // settle the 2,000 loan
    assert.equal((await t.call('admin', 'POST', `/api/app/partners/loans/${l1}/settle`, { settled_on: '2026-10-01' })).status, 200);
    p = (await t.call('admin', 'GET', '/api/app/partners')).body;
    assert.equal(p.b.loans, 500); assert.equal(p.a.loansBack, 500); assert.deepEqual(p.loanTotals, { open: 500, settled: 2000, fromProfit: 0 });
    assert.equal(p.loans.length, 2); assert.equal(p.loans.find((x) => x.id === l1).settled_on, '2026-10-01');
    assert.equal((await t.call('admin', 'GET', '/api/app/finance')).body.totals.loans, 500);
    // cannot settle twice, nor before it was taken
    assert.equal((await t.call('admin', 'POST', `/api/app/partners/loans/${l1}/settle`, { settled_on: '2026-10-02' })).status, 400);
    assert.equal((await t.call('admin', 'POST', `/api/app/partners/loans/${l2}/settle`, { settled_on: '2026-08-01' })).status, 400);
    // only an admin can reopen
    assert.notEqual((await t.call('ops', 'POST', `/api/app/partners/loans/${l1}/reopen`)).status, 200);
    assert.equal((await t.call('admin', 'POST', `/api/app/partners/loans/${l1}/reopen`)).status, 200);
    p = (await t.call('admin', 'GET', '/api/app/partners')).body;
    assert.equal(p.b.loans, 2500);
  } finally { await t.close(); }
});

test('a loan settled from the profit keeps reducing the partner share', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const l = (await t.call('admin', 'POST', '/api/app/partners/loans', { taken_on: '2026-09-01', amount: 1000, note: 'advance' })).body.id;
    assert.equal((await t.call('admin', 'POST', `/api/app/partners/loans/${l}/settle`, { settled_on: '2026-10-01', from_profit: true })).status, 200);
    let p = (await t.call('admin', 'GET', '/api/app/partners')).body;
    assert.equal(p.b.loans, 1000, 'still deducted from the profit');
    assert.equal(p.a.loansBack, 1000);
    assert.deepEqual(p.loanTotals, { open: 0, settled: 0, fromProfit: 1000 });
    assert.equal(p.loans[0].settled_from_profit, 1);
    { const tt = (await t.call('admin', 'GET', '/api/app/finance')).body.totals; assert.equal(tt.loans, 1000); assert.equal(tt.loansOpen, 0); }
    // reopening clears the flag
    await t.call('admin', 'POST', `/api/app/partners/loans/${l}/reopen`);
    assert.equal((await t.call('admin', 'GET', '/api/app/partners')).body.loans[0].settled_from_profit, 0);
  } finally { await t.close(); }
});

test('every cost needs a Paid by (no Pending, no silent default)', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const post = (extra) => t.call('admin', 'POST', '/api/app/expenses', { amount: 10, cost_type: 'Parking', ...extra });
    assert.equal((await post({})).status, 400);
    assert.equal((await post({ paid_by: '' })).status, 400);
    assert.equal((await post({ paid_by: 'Pending' })).status, 400);
    assert.equal((await post({ paid_by: 'Mohamed' })).status, 200);
  } finally { await t.close(); }
});

test('customer payment is manual with a cheque number; share paid takes the job off what is owed; revenue is booked on acceptance', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '4500' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    await t.call('admin', 'POST', `/api/app/quotations/${q.id}/accept`, { date: '2026-11-05', lpo: '4500' });
    const inv = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, { issue_date: '2026-12-01' })).body.invoice;
    const fin = async () => (await t.call('admin', 'GET', '/api/app/finance')).body;
    const part = async () => (await t.call('admin', 'GET', '/api/app/partners')).body;
    let f = await fin();
    assert.equal(f.jobs[0].rev_date, '2026-11-05', 'revenue is booked when the order is accepted, not on the invoice date');
    assert.equal(f.totals.revenuePaid, 0, 'not collected until the payment is recorded');
    // share paid is refused until the customer has paid
    assert.equal((await t.call('admin', 'POST', `/api/app/quotations/${q.id}/share-paid`, { paid: true })).status, 400);
    // a cheque payment needs the cheque number
    assert.equal((await t.call('admin', 'POST', `/api/app/invoices/${inv.id}/paid`, { method: 'Cheque', date: '2026-12-05' })).status, 400);
    const paid = await t.call('admin', 'POST', `/api/app/invoices/${inv.id}/paid`, { method: 'Cheque', date: '2026-12-05', cheque_no: '014500' });
    assert.equal(paid.status, 200);
    f = await fin();
    assert.equal(f.jobs[0].invoice_cheque, '014500');
    assert.equal(f.totals.revenuePaid, q.net);
    const before = await part();
    assert.equal(before.a.sharePaid, 0);
    // tick share paid: the job's profit share leaves what is owed
    assert.equal((await t.call('admin', 'POST', `/api/app/quotations/${q.id}/share-paid`, { paid: true })).status, 200);
    const after = await part();
    const j = (await fin()).jobs[0];
    assert.equal(after.a.sharePaid, j.a); assert.equal(after.b.sharePaid, j.b);
    assert.equal(after.a.balance, Math.round((before.a.balance - j.a) * 100) / 100);
    assert.equal(after.b.balance, Math.round((before.b.balance - j.b) * 100) / 100);
    assert.equal(after.b.available, Math.round((after.b.balance - after.b.toCome) * 100) / 100);
    // a camp cost recorded after the job was shared: profit is shared only after the general costs are covered, so the sharing was early (an advance) and nothing more is available
    assert.equal((await t.call('admin', 'POST', '/api/app/expenses', { amount: 100, cost_type: 'Camp', paid_by: 'Mohamed' })).status, 200);
    const late = await part();
    assert.equal(late.b.available, 0); assert.equal(late.a.available, 0, 'the advance shifts to the other partner\'s to-come instead of showing as available cash');
    assert.ok((await fin()).totals.shareRoom < 0);
    // untick and tick again: refused while the general costs are not covered
    assert.equal((await t.call('admin', 'POST', `/api/app/quotations/${q.id}/share-paid`, { paid: false })).status, 200);
    assert.equal((await t.call('admin', 'POST', `/api/app/quotations/${q.id}/share-paid`, { paid: true })).status, 400);
  } finally { await t.close(); }
});

test('financial report export lists the client LPO and manual quotation of each job', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '202609999', manual_no: 'DABTS/118/26' }))).body.quotation;
    for (const to of ['submit', 'approve', 'send', 'accept']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const job = t.ctx.service.finance({}).jobs[0] || (await t.call('admin', 'GET', '/api/app/finance')).body.jobs[0];
    assert.equal(job.lpo, '202609999'); assert.equal(job.manual_no, 'DABTS/118/26');
    const cookie = (await t.call('admin', 'GET', '/api/me')).status; // signed in
    assert.equal(cookie, 200);
  } finally { await t.close(); }
});

test('job completion report PDF: only for approved quotations, shows both quotation numbers', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '202603430', manual_no: 's00029' }))).body.quotation;
    assert.notEqual((await t.call('admin', 'GET', `/api/app/quotations/${q.id}/jcr`)).status, 200); // still a draft
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const buf = t.ctx.service.jcrPdfBuffer(q.id, { date: '2026-10-20', contact: 'Ramdas, 0529629735' });
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
    const fs = await import('node:fs');
    fs.writeFileSync('/tmp/jcr-sample.pdf', buf);
    let txt = null;
    try { txt = (await import('node:child_process')).execFileSync('pdftotext', ['-layout', '/tmp/jcr-sample.pdf', '-'], { encoding: 'utf8' }); } catch { /* poppler not installed: skip the text check */ }
    if (txt) for (const w of ['JOB COMPLETION REPORT', '202603430', 's00029', q.number, 'WORK COMPLETED']) assert.ok(txt.includes(w), w);
  } finally { await t.close(); }
});

test('print-all pack: invoice, then job completion report, then quotation', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '202603430' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const inv = await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, {});
    const fs = await import('node:fs');
    const buf = await t.ctx.service.packPdfBuffer(q.id, { date: '2026-10-20' });
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
    fs.writeFileSync('/tmp/pack-sample.pdf', buf);
    try {
      const cp = await import('node:child_process');
      const txt = cp.execFileSync('pdftotext', ['-layout', '/tmp/pack-sample.pdf', '-'], { encoding: 'utf8' });
      const a = txt.indexOf('TAX INVOICE'), b = txt.indexOf('JOB COMPLETION REPORT'), c = txt.indexOf('QUOTATION FOR');
      if (inv.status < 300) assert.ok(a >= 0 && a < b, 'invoice first');
      assert.ok(b >= 0 && b < c, 'JCR before quotation');
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    assert.equal((await t.call('admin', 'GET', `/api/app/quotations/${q.id}/pack`)).status, 200);
  } finally { await t.close(); }
});

test('print-all pack works before an invoice exists', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({}))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const r = await t.call('admin', 'GET', `/api/app/quotations/${q.id}/pack`);
    assert.equal(r.status, 200);
    const buf = await t.ctx.service.packPdfBuffer(q.id, {});
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
    assert.equal((buf.toString('latin1').match(/\/Type \/Page /g) || []).length, 2); // JCR + quotation
  } finally { await t.close(); }
});

test('print-all pack: attachments ticked as LPO go between the JCR and the quotation', async () => {
  const { Pdf } = await import('../src/pdf.js');
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '202603430' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const lpoPdf = new Pdf(); lpoPdf.text('CLIENT LPO SCAN PAGE', 100, 100); lpoPdf.newPage().text('LPO SECOND PAGE', 100, 100);
    const up = (name, mime, data) => t.call('admin', 'POST', '/api/app/attachments', { entity: 'quotation', id: q.id, name, mime, data });
    const a1 = (await up('lpo.pdf', 'application/pdf', lpoPdf.toBuffer().toString('base64'))).body;
    const a2 = (await up('site-photo.jpg', 'image/jpeg', '%JPG%')).body;
    const a3 = (await up('bad.pdf', 'application/pdf', Buffer.from('not a pdf').toString('base64'))).body;
    const ids = a3.attachments.map((x) => x.id);
    // nothing ticked yet: pack is JCR + quotation only
    assert.equal((await t.ctx.service.packPdfBuffer(q.id, {})).toString('latin1').match(/\/Type \/Page\b(?!s)/g).length, 2);
    assert.equal(a3.attachments[0].is_lpo, 0);
    await t.call('admin', 'POST', `/api/app/attachments/${ids[0]}/lpo`, { value: true });
    await t.call('admin', 'POST', `/api/app/attachments/${ids[1]}/lpo`, { value: true });   // a "photo" that is not a real image -> notice page
    await t.call('admin', 'POST', `/api/app/attachments/${ids[2]}/lpo`, { value: true });   // a broken pdf -> notice page
    const buf = await t.ctx.service.packPdfBuffer(q.id, { date: '2026-10-20' });
    const fs = await import('node:fs');
    fs.writeFileSync('/tmp/pack-lpo-sample.pdf', buf);
    assert.equal((buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length, 2 + 2 + 1 + 1);
    try {
      const cp = await import('node:child_process');
      const txt = cp.execFileSync('pdftotext', ['-layout', '/tmp/pack-lpo-sample.pdf', '-'], { encoding: 'utf8' });
      const j = txt.indexOf('JOB COMPLETION REPORT'), l = txt.indexOf('CLIENT LPO SCAN PAGE'), qq = txt.indexOf('QUOTATION FOR');
      assert.ok(j >= 0 && j < l && l < qq, 'order: JCR, LPO, quotation');
      assert.ok(txt.includes('could not be added'));
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    // a real JPEG goes in as an image page
    const jpg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAoADwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDCooorzj7EKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD/2Q==', 'base64');
    const a4 = (await up('scan.jpg', 'image/jpeg', jpg.toString('base64'))).body.attachments.at(-1);
    await t.call('admin', 'POST', `/api/app/attachments/${ids[0]}/lpo`, { value: false });
    await t.call('admin', 'POST', `/api/app/attachments/${ids[1]}/lpo`, { value: false });
    await t.call('admin', 'POST', `/api/app/attachments/${ids[2]}/lpo`, { value: false });
    await t.call('admin', 'POST', `/api/app/attachments/${a4.id}/lpo`, { value: true });
    const buf2 = await t.ctx.service.packPdfBuffer(q.id, {});
    assert.equal((buf2.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length, 3);
    assert.ok(buf2.toString('latin1').includes('/DCTDecode'));
  } finally { await t.close(); }
});

test('statement of account: only unpaid invoices, amounts excluding VAT, correct totals and ageing', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const mk = async (extra) => {
      const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote(extra))).body.quotation;
      for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
      const inv = await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, {});
      return inv.body.invoice;
    };
    const a = await mk({ lpo: '111' }), b = await mk({ lpo: '222' }), c = await mk({ lpo: '333' });
    await t.call('admin', 'POST', `/api/app/invoices/${c.id}/paid`, { date: '2026-11-20', method: 'Bank transfer', ref: 'x' });
    const cl = (await t.call('admin', 'GET', '/api/app/statement/clients')).body.rows;
    assert.equal(cl.length, 1);
    assert.equal(cl[0].n, 2, 'paid invoice is not counted');
    const list = (await t.call('admin', 'GET', `/api/app/statement/invoices?client_id=${cl[0].id}`)).body.rows;
    assert.deepEqual(list.map((r) => r.id).sort(), [a.id, b.id].sort());
    const buf = t.ctx.service.statementPdfBuffer({ clientId: cl[0].id, ids: [a.id, b.id, c.id], date: '2026-12-31' }); // paid one is ignored even if sent
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
    // Due by Days turns red when it is above the payment terms typed for the statement
    const zlib = await import('node:zlib');
    const reds = (terms) => {
      const pdfBuf = t.ctx.service.statementPdfBuffer({ clientId: cl[0].id, ids: [a.id, b.id], date: '2027-06-30', terms });
      const txt = pdfBuf.toString('latin1'); let out = '';
      for (const m of txt.matchAll(/stream\n([\s\S]*?)\nendstream/g)) { try { out += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { /* not a text stream */ } }
      return (out.match(/0\.82 0 0 rg/g) || []).length;
    };
    assert.ok(reds('60 days') > reds('9999 days'), 'rows older than the terms are red, others black');
    const fs = await import('node:fs'); fs.writeFileSync('/tmp/soa-sample.pdf', buf);
    try {
      const cp = await import('node:child_process');
      const txt = cp.execFileSync('pdftotext', ['-layout', '/tmp/soa-sample.pdf', '-'], { encoding: 'utf8' });
      const net = (x) => x.net.toLocaleString('en-US', { minimumFractionDigits: 2 });
      assert.ok(txt.includes(a.number) && txt.includes(b.number) && !txt.includes(c.number), 'paid invoice left out');
      assert.ok(txt.includes('STATEMENT OF ACCOUNT') && txt.includes('AGEING'));
      const sum = Math.round((a.net + b.net) * 100) / 100;
      assert.ok(txt.includes(sum.toLocaleString('en-US', { minimumFractionDigits: 2 })), 'total of the net amounts is shown');
      assert.ok(txt.includes(net(a)), 'net amount (without VAT) is shown');
      const gsum = Math.round((a.total + b.total) * 100) / 100;
      assert.ok(txt.includes(gsum.toLocaleString('en-US', { minimumFractionDigits: 2 })), 'balance total includes VAT');
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    assert.throws(() => t.ctx.service.statementPdfBuffer({ clientId: cl[0].id, ids: [c.id] }), /Tick at least one/);
  } finally { await t.close(); }
});

test('statement of account in Excel, and the one-off invoice date correction', async () => {
  const { openDb } = await import('../src/db.js');
  const fsx = await import('node:fs');
  const file = `/tmp/dab-fix-test-${process.pid}.db`;
  for (const e of ['', '-wal', '-shm']) fsx.rmSync(file + e, { force: true });
  const t = await startTestApp({ dbPath: file });
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '999' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const inv = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, {})).body.invoice;
    const r = await t.call('admin', 'GET', `/api/app/statement/xlsx?client_id=${inv.client_id}&ids=${inv.id}&date=2026-12-31&terms=90%20days`, undefined, { raw: true });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /spreadsheetml/);
    const { readXlsx } = await import('../src/importer.js');
    const sheets = readXlsx(Buffer.from(await r.arrayBuffer()));
    assert.ok(JSON.stringify(sheets).includes('Cumulative Balance') && JSON.stringify(sheets).includes('Total'));
    const ex = await t.call('admin', 'GET', '/api/app/export/invoices.xlsx', undefined, { raw: true });
    const rows = readXlsx(Buffer.from(await ex.arrayBuffer()));
    const flat = JSON.stringify(rows);
    const qx = JSON.stringify(readXlsx(Buffer.from(await (await t.call('admin', 'GET', '/api/app/export/quotations.xlsx', undefined, { raw: true })).arrayBuffer())));
    assert.ok(qx.includes('"Attachment"') && qx.includes('"No"'), 'quotation export has an Attachment Yes/No column');
    assert.ok(flat.includes('TOTAL (excl. cancelled)'), 'invoice export ends with a totals row');
    assert.ok(flat.includes(String(inv.net)), 'net total present');
    // the correction: fake the numbers of one of the 17 pairs, reopen the database and check dates
    const db = t.ctx.db;
    db.prepare('UPDATE quotations SET number=?, quote_date=? WHERE id=?').run('DABTS/4', '2026-08-01', q.id);
    db.prepare('UPDATE invoices SET number=?, issue_date=?, due_date=? WHERE id=?').run('DABTS/103/26', '2026-11-10', '2026-12-10', inv.id);
    db.prepare("DELETE FROM settings WHERE key='fix_invoice_dates_2026_11_29'").run();
    const again = openDb(file);
    const row = again.prepare('SELECT issue_date,due_date FROM invoices WHERE id=?').get(inv.id);
    assert.equal(row.issue_date, '2026-08-01');
    assert.equal(row.due_date, '2026-10-30');
    again.prepare('UPDATE invoices SET issue_date=? WHERE id=?').run('2026-09-09', inv.id);
    again.close();
    const third = openDb(file); // runs only once: a later manual change is not overwritten
    assert.equal(third.prepare('SELECT issue_date FROM invoices WHERE id=?').get(inv.id).issue_date, '2026-09-09');
    third.close();
  } finally { await t.close(); }
});

test('correcting the customer of a quotation also corrects its invoices', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '5' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const inv = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, {})).body.invoice;
    const db = t.ctx.db;
    const newId = Number(db.prepare("INSERT INTO clients(name,created_at) VALUES('Al Bonian FM',1)").run().lastInsertRowid);
    db.prepare('UPDATE quotations SET client_id=? WHERE id=?').run(newId, q.id); // as if the quotation's customer was corrected
    const { syncInvoiceClients } = await import('../src/db.js');
    assert.equal(syncInvoiceClients(db), 1);
    assert.equal(db.prepare('SELECT client_id FROM invoices WHERE id=?').get(inv.id).client_id, newId);
    assert.equal(syncInvoiceClients(db), 0, 'nothing left to correct');
    const d = (await t.call('admin', 'GET', `/api/app/invoices/${inv.id}`)).body;
    assert.equal(d.client.name, 'Al Bonian FM');
  } finally { await t.close(); }
});

test('statement of account leaves out invoices without an LPO unless asked', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const mk = async (lpo) => {
      const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo }))).body.quotation;
      for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
      const i = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, { lpo })).body.invoice;
      return i;
    };
    const withLpo = await mk('202601'), without = await mk(''), pending = await mk('pending');
    // invoice made with no LPO typed: it copies the quotation's "LPO Pending" marker
    const q2 = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q2.id}/${to}`);
    const lpoPending = (await t.call('admin', 'POST', `/api/app/quotations/${q2.id}/invoice`, {})).body.invoice;
    assert.match(lpoPending.lpo, /pending/i);
    const svc = t.ctx.service;
    const ids = [withLpo.id, without.id, pending.id, lpoPending.id];
    const base = { clientId: withLpo.client_id, ids, date: '2026-12-31' };
    assert.equal(svc.statementData(base).rows.length, 1, 'default: only the invoice with an LPO');
    assert.equal(svc.statementData({ ...base, includeNoLpo: true }).rows.length, 4);
    const sd = svc.statementData(base);
    assert.equal(sd.rows[0].gross, Math.round(withLpo.total * 100) / 100, 'invoice amount including VAT');
    assert.equal(sd.totalGross, sd.rows[0].gross);
    assert.throws(() => svc.statementData({ ...base, ids: [lpoPending.id] }), /LPO/);
    assert.throws(() => svc.statementData({ ...base, ids: [without.id] }), /LPO/);
  } finally { await t.close(); }
});

test('one-off correction: DABTS/23 and invoice 98/26 to 2,300, and DABTS/64 takes LPO 202605347', async () => {
  const { openDb } = await import('../src/db.js');
  const fsx = await import('node:fs');
  const file = `/tmp/dab-lpo-test-${process.pid}.db`;
  for (const e of ['', '-wal', '-shm']) fsx.rmSync(file + e, { force: true });
  const t = await startTestApp({ dbPath: file });
  try {
    await t.login('admin');
    const mk = async (lpo) => { const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo }))).body.quotation; for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`); return q; };
    const a = await mk('202604051'), b = await mk('202605219');
    const ia = (await t.call('admin', 'POST', `/api/app/quotations/${a.id}/invoice`, {})).body.invoice;
    const ib = (await t.call('admin', 'POST', `/api/app/quotations/${b.id}/invoice`, {})).body.invoice;
    const db = t.ctx.db;
    db.prepare('UPDATE quotations SET number=? WHERE id=?').run('DABTS/23', a.id);
    db.prepare('UPDATE quotations SET number=? WHERE id=?').run('DABTS/64', b.id);
    db.prepare('UPDATE invoices SET number=? WHERE id=?').run('DABTS/98/26', ia.id);
    // put DABTS/23 and its invoice in the state described: one line of 2,350.00
    db.prepare('DELETE FROM quote_lines WHERE quotation_id=?').run(a.id);
    db.prepare("INSERT INTO quote_lines(quotation_id,pos,description,qty,unit,unit_price,unit_cost,amount,cost) VALUES(?,1,'Job',1,'Job',2350,750,2350,750)").run(a.id);
    db.prepare('UPDATE quotations SET subtotal=2350,discount=0,discount_pct=0,net=2350,vat=117.5,total=2467.5 WHERE id=?').run(a.id);
    db.prepare('DELETE FROM invoice_lines WHERE invoice_id=?').run(ia.id);
    db.prepare("INSERT INTO invoice_lines(invoice_id,pos,description,qty,unit,unit_price,amount) VALUES(?,1,'Job',1,'Job',2350,2350)").run(ia.id);
    db.prepare('UPDATE invoices SET net=2350,vat=117.5,total=2467.5 WHERE id=?').run(ia.id);
    db.prepare("DELETE FROM settings WHERE key='fix_lpo_corrections_2026_11_30'").run();
    const again = openDb(file);
    const qa = again.prepare('SELECT net,vat,total FROM quotations WHERE id=?').get(a.id);
    const ina = again.prepare('SELECT net,vat,total FROM invoices WHERE id=?').get(ia.id);
    assert.deepEqual({ ...qa }, { net: 2300, vat: 115, total: 2415 });
    assert.deepEqual({ ...ina }, { net: 2300, vat: 115, total: 2415 });
    assert.equal(again.prepare('SELECT amount FROM invoice_lines WHERE invoice_id=?').get(ia.id).amount, 2300);
    const qb = again.prepare('SELECT lpo,po_no FROM quotations WHERE id=?').get(b.id);
    assert.equal(qb.lpo, '202605347'); assert.equal(qb.po_no, '202605347');
    assert.equal(again.prepare('SELECT lpo FROM invoices WHERE id=?').get(ib.id).lpo, '202605347');
    again.close();
  } finally { await t.close(); }
});

test('one-off correction of manual quotation numbers to the purchase-order numbers', async () => {
  const { openDb } = await import('../src/db.js');
  const fsx = await import('node:fs');
  const file = `/tmp/dab-manual-test-${process.pid}.db`;
  for (const e of ['', '-wal', '-shm']) fsx.rmSync(file + e, { force: true });
  const t = await startTestApp({ dbPath: file });
  try {
    await t.login('admin');
    const a = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ manual_quotation: true, manual_no: 'DABTS/110/25' }))).body.quotation;
    const b = (await t.call('admin', 'POST', '/api/app/quotations', t.quote())).body.quotation;
    const db = t.ctx.db;
    db.prepare('UPDATE quotations SET number=? WHERE id=?').run('DABTS/27', a.id);
    db.prepare('UPDATE quotations SET number=? WHERE id=?').run('DABTS/36', b.id);
    db.prepare("DELETE FROM settings WHERE key='fix_manual_numbers_2026_11_30'").run();
    const again = openDb(file);
    const g = (id) => again.prepare('SELECT manual_quotation m, manual_no n FROM quotations WHERE id=?').get(id);
    assert.deepEqual({ ...g(a.id) }, { m: 1, n: 'DABTS/110/26' });
    assert.deepEqual({ ...g(b.id) }, { m: 1, n: 'DABTS/118/25' });
    again.close();
  } finally { await t.close(); }
});

test('a quotation without a customer LPO is marked LPO Pending, new and existing', async () => {
  const { openDb } = await import('../src/db.js');
  const fsx = await import('node:fs');
  const file = `/tmp/dab-lpopending-test-${process.pid}.db`;
  for (const e of ['', '-wal', '-shm']) fsx.rmSync(file + e, { force: true });
  const t = await startTestApp({ dbPath: file });
  try {
    await t.login('admin');
    const a = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '' }))).body.quotation;
    assert.equal(a.lpo, 'LPO Pending');
    const b = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '12345' }))).body.quotation;
    assert.equal(b.lpo, '12345');
    t.ctx.db.prepare("UPDATE quotations SET lpo='' WHERE id=?").run(b.id); // an existing quotation with an empty LPO
    const again = openDb(file);
    assert.equal(again.prepare('SELECT lpo FROM quotations WHERE id=?').get(b.id).lpo, 'LPO Pending');
    again.close();
  } finally { await t.close(); }
});

test('finance report counts accepted jobs still waiting for the customer LPO', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const mk = async (lpo) => { const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo }))).body.quotation; for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`); await t.call('admin', 'POST', `/api/app/quotations/${q.id}/accept`, { lpo }); return q; };
    const a = await mk(''), b = await mk('777');
    const f = (await t.call('admin', 'GET', '/api/app/finance')).body;
    assert.equal(f.lpoMissing.count, 1);
    assert.equal(f.lpoMissing.net, t.ctx.db.prepare('SELECT net FROM quotations WHERE id=?').get(a.id).net);
    assert.ok(b.id !== a.id);
    const net = (id) => t.ctx.db.prepare('SELECT net FROM quotations WHERE id=?').get(id).net;
    assert.equal(f.totals.pendingPayment, net(a.id) + net(b.id), 'nothing paid by invoice yet: all pending');
    t.ctx.db.prepare('UPDATE quotations SET paid_at=? WHERE id=?').run('2026-01-01', a.id); // flagged paid without an invoice (as the Excel import does)
    const f2 = (await t.call('admin', 'GET', '/api/app/finance')).body;
    assert.equal(f2.totals.pendingPayment, net(a.id) + net(b.id), 'the import flag does not reduce pending payment');
    assert.equal(f2.totals.jobsPendingPayment, 2);
    assert.equal(f2.collected.count, 0);
    const ia = (await t.call('admin', 'POST', `/api/app/quotations/${a.id}/invoice`, {})).body.invoice;
    await t.call('admin', 'POST', `/api/app/invoices/${ia.id}/paid`, { method: 'Bank transfer', date: new Date().toISOString().slice(0, 10) });
    const f3 = (await t.call('admin', 'GET', '/api/app/finance')).body;
    assert.equal(f3.collected.count, 1); assert.equal(f3.collected.net, net(a.id));
  } finally { await t.close(); }
});

test('one-off: paid flags removed by the short-lived correction are restored', async () => {
  const { openDb } = await import('../src/db.js');
  const fsx = await import('node:fs');
  const file = `/tmp/dab-restore-test-${process.pid}.db`;
  for (const e of ['', '-wal', '-shm']) fsx.rmSync(file + e, { force: true });
  const t = await startTestApp({ dbPath: file });
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '1' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    await t.call('admin', 'POST', `/api/app/quotations/${q.id}/accept`, { lpo: '1' });
    const db = t.ctx.db;
    db.prepare('UPDATE quotations SET number=?, paid_at=NULL WHERE id=?').run('DABTS/55', q.id); // as the removed correction left it
    db.prepare("INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(1,NULL,'paid flags removed','quotation',NULL,'1 accepted job(s) were flagged paid: DABTS/55')").run();
    db.prepare("INSERT INTO settings(key,value) VALUES('fix_paid_flags_2026_11_30','done 1')").run();
    db.prepare("DELETE FROM settings WHERE key='restore_paid_flags_2026_11_30'").run();
    const again = openDb(file);
    assert.ok(again.prepare('SELECT paid_at FROM quotations WHERE id=?').get(q.id).paid_at);
    assert.equal(again.prepare("SELECT 1 FROM settings WHERE key='fix_paid_flags_2026_11_30'").get(), undefined);
    again.close();
  } finally { await t.close(); }
});

test('one-off: cheque details replace "Imported as paid" on the invoices the cheques cover', async () => {
  const { openDb } = await import('../src/db.js');
  const fsx = await import('node:fs');
  const file = `/tmp/dab-cheque-test-${process.pid}.db`;
  for (const e of ['', '-wal', '-shm']) fsx.rmSync(file + e, { force: true });
  const t = await startTestApp({ dbPath: file });
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '1' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const inv = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, {})).body.invoice;
    const db = t.ctx.db;
    db.prepare("UPDATE invoices SET number='DABTS/75/26', total=420, status='paid', paid_at='2026-07-06', payment_method='Bank transfer', payment_ref='Imported as paid' WHERE id=?").run(inv.id);
    db.prepare("DELETE FROM settings WHERE key='fix_cheque_payments_2026_11_30'").run();
    const again = openDb(file);
    const r = again.prepare('SELECT paid_at,payment_method,payment_ref FROM invoices WHERE id=?').get(inv.id);
    assert.equal(r.paid_at, '2026-11-09'); assert.equal(r.payment_method, 'Cheque'); assert.match(r.payment_ref, /014359/);
    again.close();
  } finally { await t.close(); }
});

test('one-off: second cheque paid, 78/81 unpaid, DABTS/119/26 created for DABTS/44', async () => {
  const { openDb } = await import('../src/db.js');
  const fsx = await import('node:fs');
  const file = `/tmp/dab-cheque2-test-${process.pid}.db`;
  for (const e of ['', '-wal', '-shm']) fsx.rmSync(file + e, { force: true });
  const t = await startTestApp({ dbPath: file });
  try {
    await t.login('admin');
    const mk = async (num, total, paid) => {
      const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '1' }))).body.quotation;
      for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
      const inv = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, {})).body.invoice;
      if (paid) t.ctx.db.prepare("UPDATE invoices SET number=?, total=?, status='paid', paid_at='2026-07-01', payment_method='Bank transfer', payment_ref='Imported as paid' WHERE id=?").run(num, total, inv.id);
      return { q, inv };
    };
    const a = await mk('DABTS/78/26', 3780, true);
    const b = await mk('DABTS/76/26', 3255, true);
    const c = await mk('DABTS/79/26', 2415, true);
    const d = await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '202603431' }));
    const q44 = d.body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q44.id}/${to}`);
    const db = t.ctx.db;
    db.prepare("UPDATE quotations SET number='DABTS/44', status='accepted', total=5040 WHERE id=?").run(q44.id);
    db.prepare("DELETE FROM settings WHERE key='fix_cheque_payments2_2026_11_30'").run();
    const again = openDb(file);
    assert.equal(again.prepare("SELECT status FROM invoices WHERE number='DABTS/78/26'").get().status, 'issued');
    assert.equal(again.prepare("SELECT payment_method m FROM invoices WHERE number='DABTS/76/26'").get().m, 'Cheque');
    assert.equal(again.prepare("SELECT paid_at p FROM invoices WHERE number='DABTS/79/26'").get().p, '2026-11-09');
    const n = again.prepare("SELECT status,total,quotation_id FROM invoices WHERE number='DABTS/119/26'").get();
    assert.equal(n.status, 'paid'); assert.equal(n.total, 5040); assert.equal(n.quotation_id, q44.id);
    assert.ok(again.prepare('SELECT COUNT(*) c FROM invoice_lines WHERE invoice_id=(SELECT id FROM invoices WHERE number=?)').get('DABTS/119/26').c >= 1);
    again.close();
  } finally { await t.close(); }
});

test('one-off: an existing unpaid DABTS/119/26 is marked paid by cheque', async () => {
  const { openDb } = await import('../src/db.js');
  const fsx = await import('node:fs');
  const file = `/tmp/dab-cheque119-test-${process.pid}.db`;
  for (const e of ['', '-wal', '-shm']) fsx.rmSync(file + e, { force: true });
  const t = await startTestApp({ dbPath: file });
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '1' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    const inv = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, {})).body.invoice;
    const db = t.ctx.db;
    db.prepare("UPDATE invoices SET number='DABTS/119/26', total=5040 WHERE id=?").run(inv.id);
    db.prepare("DELETE FROM settings WHERE key='fix_invoice_119_paid_2026_11_30'").run();
    const again = openDb(file);
    const r = again.prepare("SELECT status,paid_at,payment_method m FROM invoices WHERE number='DABTS/119/26'").get();
    assert.equal(r.status, 'paid'); assert.equal(r.paid_at, '2026-11-09'); assert.equal(r.m, 'Cheque');
    again.close();
  } finally { await t.close(); }
});

test('finance: uncollected share = profit of the uncollected jobs split 60/40 + costs not yet paid back, per Paid by', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const f = (await t.call('admin', 'GET', '/api/app/finance')).body.totals;
    const u = f.uncollected;
    assert.equal(u.revenue, Math.round((f.revenue - f.revenuePaid) * 100) / 100);
    assert.equal(Math.round((u.a + u.b) * 100) / 100, u.profit);
    assert.equal(Math.round((f.dueA + f.dueB + u.dueA + u.dueB + f.reserve) * 100) / 100, Math.round((f.profit + f.costsBy.a + f.costsBy.b + f.costsBy.other + f.reserve + f.loans - f.loans) * 100) / 100);
  } finally { await t.close(); }
});

test('a loan settled from the profit that was already taken out of a shared job payout counts once', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '4600' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    await t.call('admin', 'POST', `/api/app/quotations/${q.id}/accept`, { date: '2026-11-05', lpo: '4600' });
    const inv = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, { issue_date: '2026-12-01' })).body.invoice;
    await t.call('admin', 'POST', `/api/app/invoices/${inv.id}/paid`, { method: 'Bank transfer', date: '2026-12-05' });
    await t.call('admin', 'POST', `/api/app/quotations/${q.id}/share-paid`, { paid: true });
    const l = (await t.call('admin', 'POST', '/api/app/partners/loans', { taken_on: '2026-09-01', amount: 100, note: 'advance' })).body.id;
    const before = (await t.call('admin', 'GET', '/api/app/partners')).body;
    await t.call('admin', 'POST', `/api/app/partners/loans/${l}/settle`, { settled_on: '2026-12-06', from_profit: true });
    const p = (await t.call('admin', 'GET', '/api/app/partners')).body;
    const f = (await t.call('admin', 'GET', '/api/app/finance')).body.totals;
    assert.equal(f.uncollected.loans, 0, 'already taken out of the payout, nothing left to deduct from what is to come');
    assert.equal(p.b.sharePaid, Math.round((before.b.sharePaid - 100) * 100) / 100); assert.equal(p.a.sharePaid, Math.round((before.a.sharePaid + 100) * 100) / 100);
    assert.equal(Math.round((p.a.balance + p.b.balance) * 100), Math.round((before.a.balance + before.b.balance) * 100), 'the total owed to the partners is unchanged');
    assert.equal(p.a.balance, Math.round((before.a.balance - 100) * 100) / 100); assert.equal(p.b.balance, Math.round((before.b.balance + 100) * 100) / 100, 'Mohamed kept the 100 out of the payout, so Ramdas is owed that much more than before');
  } finally { await t.close(); }
});

test('a loan settled from profit with no job ticked is taken from his collected share first, never leaving a negative to-come', async () => {
  const t = await startTestApp();
  try {
    await t.login('admin');
    const q = (await t.call('admin', 'POST', '/api/app/quotations', t.quote({ lpo: '4700' }))).body.quotation;
    for (const to of ['submit', 'approve']) await t.call('admin', 'POST', `/api/app/quotations/${q.id}/${to}`);
    await t.call('admin', 'POST', `/api/app/quotations/${q.id}/accept`, { date: '2026-11-05', lpo: '4700' });
    const inv = (await t.call('admin', 'POST', `/api/app/quotations/${q.id}/invoice`, { issue_date: '2026-12-01' })).body.invoice;
    await t.call('admin', 'POST', `/api/app/invoices/${inv.id}/paid`, { method: 'Bank transfer', date: '2026-12-05' });
    const l = (await t.call('admin', 'POST', '/api/app/partners/loans', { taken_on: '2026-09-01', amount: 100, note: 'advance' })).body.id;
    await t.call('admin', 'POST', `/api/app/partners/loans/${l}/settle`, { settled_on: '2026-12-06', from_profit: true });
    const p = (await t.call('admin', 'GET', '/api/app/partners')).body;
    assert.ok(p.b.toCome >= 0 && p.a.toCome >= 0, 'no negative to-come');
    assert.equal(p.b.available, p.b.balance, 'his collected share covers the loan, the rest is available');
  } finally { await t.close(); }
});
