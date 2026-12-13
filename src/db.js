import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SETTING_DEFAULTS = {
  company_name: 'Dar Al Bunyan Technical Services L.L.C',
  company_tagline: 'Where Vision Becomes Reality',
  company_address: 'Office M-28 CBD Building, Al Khubaisi, Deira, Dubai, UAE',
  company_trn: '104488509100003',
  company_phone: '+971 55 302 3182',
  company_email: '',
  bank_name: 'ADCB (Abu Dhabi Commercial Bank)',
  bank_account_name: 'DAR AL BUNYAN TECHNICAL SERVICES LLC.',
  bank_account_number: '13662148920001',
  bank_iban: 'AE770030013662148920001',
  bank_swift: 'ADCBAEAA',
  vat_rate: '5',
  quote_validity_days: '30',
  payment_terms_days: '30',
  margin_target: '30',
  margin_floor: '20',
  quote_prefix: 'DABTS/',
  next_quote_no: '1',
  invoice_prefix: 'DABTS/',
  invoice_suffix: '/26',
  next_invoice_no: '1',
  credit_prefix: 'DABTS/CN/',
  next_credit_no: '1',
  weekly_email: 'on', // Monday-morning reminder email to all users
  partner_a: 'Mohamed',
  partner_a_share: '60',
  partner_b: 'Ramdas',
  partner_b_share: '40',
  profit_reserve_pct: '0', // % of the collected profit held back before it is shared (bad debts / uncollected invoices)
  notify_email: '', // extra address copied on approval requests (optional)
  quote_terms: 'Prices are in UAE Dirhams (AED) and exclude VAT unless stated.\nThis quotation is valid for 30 days from the date of issue.\nPayment within 30 days of invoice.\nWork starts after receipt of the client LPO or written approval.',
  invoice_notes: 'Thank you for your business. Please quote the invoice number with your payment.',
};

export const COST_TYPES = ['Material', 'Labour', 'Subcontract', 'Fuel and Salik', 'Parking', 'Accomodation', 'Shope Rental', 'Utilities', 'Mobile and internet', 'Others'];
export const UNITS = ['Each', 'Job', 'Lot', 'Hour(s)', 'Day', 'Visit', 'M', 'Square Feet', 'Pieces', 'Box', 'Set'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('admin','operations')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  contact TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  trn TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  unit TEXT NOT NULL DEFAULT 'Each',
  price REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  subject TEXT NOT NULL,
  site TEXT NOT NULL DEFAULT '',
  quote_date TEXT NOT NULL,
  valid_until TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','pending','approved','rejected','sent','accepted','declined')),
  discount_pct REAL NOT NULL DEFAULT 0,
  vat_rate REAL NOT NULL DEFAULT 5,
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  net REAL NOT NULL DEFAULT 0,
  vat REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  cost_total REAL NOT NULL DEFAULT 0,
  lpo TEXT NOT NULL DEFAULT '',
  terms TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  share_paid INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  submitted_at INTEGER,
  decided_by INTEGER REFERENCES users(id),
  decided_at INTEGER,
  decision_note TEXT NOT NULL DEFAULT '',
  sent_at INTEGER,
  closed_at TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_quotes_status ON quotations(status);

CREATE TABLE IF NOT EXISTS quote_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quotation_id INTEGER NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL,
  product_id INTEGER REFERENCES products(id),
  description TEXT NOT NULL,
  qty REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT 'Each',
  unit_price REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL,
  cost REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_lines_quote ON quote_lines(quotation_id);

CREATE TABLE IF NOT EXISTS quote_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quotation_id INTEGER NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  user_id INTEGER,
  action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  quotation_id INTEGER REFERENCES quotations(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  subject TEXT NOT NULL DEFAULT '',
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL DEFAULT '',
  lpo TEXT NOT NULL DEFAULT '',
  net REAL NOT NULL,
  vat_rate REAL NOT NULL,
  vat REAL NOT NULL,
  total REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','paid','cancelled')),
  paid_at TEXT,
  payment_method TEXT NOT NULL DEFAULT '',
  payment_ref TEXT NOT NULL DEFAULT '',
  pay_token TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  sent_at INTEGER,
  created_by INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_invoices_quote ON invoices(quotation_id);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL,
  description TEXT NOT NULL,
  qty REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT 'Each',
  unit_price REAL NOT NULL,
  amount REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_sessions (
  id TEXT PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  provider TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','expired')),
  payment_ref TEXT,
  amount REAL NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paid_on TEXT NOT NULL,
  quotation_id INTEGER REFERENCES quotations(id),
  cost_type TEXT NOT NULL DEFAULT 'Others',
  description TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  total REAL NOT NULL,
  paid_by TEXT NOT NULL DEFAULT 'Pending',
  paid_back INTEGER NOT NULL DEFAULT 0,
  remarks TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_expenses_quote ON expenses(quotation_id);

-- Files (LPOs, receipts, photos) attached to a quotation, invoice or expense. Stored in Google Drive when
-- configured (drive_id + link), otherwise on the server disk under data/uploads (local_path).
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL CHECK (entity IN ('quotation','invoice','expense')),
  entity_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  storage TEXT NOT NULL CHECK (storage IN ('drive','local','link')),
  drive_id TEXT,
  link TEXT NOT NULL DEFAULT '',
  local_path TEXT,
  uploaded_by INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_attach_entity ON attachments(entity, entity_id);

-- Tax credit notes: cancel an issued (emailed or paid) tax invoice in full.
CREATE TABLE IF NOT EXISTS credit_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  client_id INTEGER NOT NULL,
  issue_date TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  net REAL NOT NULL,
  vat_rate REAL NOT NULL,
  vat REAL NOT NULL,
  total REAL NOT NULL,
  sent_at INTEGER,
  created_by INTEGER,
  created_at INTEGER NOT NULL
);

-- Money paid out to the partners (profit shares and costs paid back).
CREATE TABLE IF NOT EXISTS partner_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paid_on TEXT NOT NULL,
  partner TEXT NOT NULL CHECK (partner IN ('a','b')),
  amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at INTEGER NOT NULL
);

-- Personal loans taken by partner B (advanced by partner A); deducted from B's share and paid back to A.
CREATE TABLE IF NOT EXISTS partner_loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  taken_on TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at INTEGER NOT NULL
);

-- Deleted records, kept 30 days so they can be restored.
CREATE TABLE IF NOT EXISTS trash (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  user_id INTEGER,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  data TEXT NOT NULL
);

-- Who did what and when.
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL DEFAULT '',
  entity_id INTEGER,
  summary TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_activity_ts ON activity(ts);

CREATE TABLE IF NOT EXISTS backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  storage TEXT NOT NULL,
  drive_id TEXT,
  link TEXT NOT NULL DEFAULT '',
  local_path TEXT,
  status TEXT NOT NULL,
  error TEXT
);

CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  error TEXT,
  attachment TEXT,
  ref TEXT
);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
  for (const [k, v] of Object.entries(SETTING_DEFAULTS)) ins.run(k, v);
  ins.run('_secret', crypto.randomBytes(32).toString('base64url'));
  // Fill company TRN and bank details on databases created before they were known (an empty value only; never overwrites one set in Settings).
  // the old placeholder address is replaced too
  db.prepare("UPDATE settings SET value=? WHERE key='company_address' AND value IN ('', 'Dubai, United Arab Emirates')").run(SETTING_DEFAULTS.company_address);
  for (const k of ['company_trn', 'company_phone', 'bank_name', 'bank_account_name', 'bank_account_number', 'bank_iban', 'bank_swift']) {
    db.prepare("UPDATE settings SET value=? WHERE key=? AND value=''").run(SETTING_DEFAULTS[k], k);
  }
  migrate(db);
  // Quotation numbers moved from "Q-41" to "DABTS/41": rename existing ones once, while the prefix is still the old default.
  if (db.prepare("SELECT value FROM settings WHERE key='quote_prefix'").get()?.value === 'Q-') {
    const pre = SETTING_DEFAULTS.quote_prefix;
    db.exec('BEGIN');
    try {
      for (const q of db.prepare("SELECT id, number FROM quotations WHERE number LIKE 'Q-%'").all()) {
        const nn = pre + q.number.slice(2);
        if (!db.prepare('SELECT 1 FROM quotations WHERE number=?').get(nn)) db.prepare('UPDATE quotations SET number=? WHERE id=?').run(nn, q.id);
      }
      db.prepare("UPDATE settings SET value=? WHERE key='quote_prefix'").run(pre);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return db;
}

const hasCol = (db, table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
const addCol = (db, table, col, def) => { if (!hasCol(db, table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); };
const flag = (db, key) => { if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(key)) return false; db.prepare("INSERT INTO settings(key,value) VALUES(?, '1')").run(key); return true; };

/** One-time changes to databases created by earlier versions. */
/** One-off data correction (requested 29 Nov 2026): for these 17 invoices the invoice date becomes the quotation date and the
 *  due date is 90 days later (the customer's payment terms). Runs once per database, logs each change in Activity. */
const FIX_INVOICE_DATES = [[4, 103], [14, 78], [17, 97], [19, 81], [21, 100], [22, 99], [23, 98], [25, 106], [27, 101], [30, 104], [33, 102], [34, 109], [36, 107], [54, 105], [57, 108], [64, 110], [65, 111]];
function fixInvoiceDates(db) {
  const KEY = 'fix_invoice_dates_2026_11_29';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  const find = db.prepare(`SELECT i.id,i.number,i.issue_date,i.due_date,q.number qn,q.quote_date FROM invoices i JOIN quotations q ON q.id=i.quotation_id WHERE i.number=? AND q.number=?`);
  const upd = db.prepare("UPDATE invoices SET issue_date=?, due_date=date(?, '+90 days') WHERE id=?");
  const log = db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)');
  let done = 0;
  for (const [q, inv] of FIX_INVOICE_DATES) {
    const r = find.get(`DABTS/${inv}/26`, `DABTS/${q}`);
    if (!r || !/^\d{4}-\d{2}-\d{2}$/.test(r.quote_date || '')) { console.warn(`[fix] invoice DABTS/${inv}/26 for quotation DABTS/${q} not found (or no quotation date): left unchanged`); continue; }
    upd.run(r.quote_date, r.quote_date, r.id);
    log.run(Date.now(), null, 'invoice dates corrected', 'invoice', r.id, `${r.number}: date ${r.issue_date} -> ${r.quote_date} (quotation ${r.qn} date), due ${r.due_date} -> +90 days`);
    done++;
  }
  if (done) db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, `done ${done}`);
}

/** One-off data corrections (requested 30 Nov 2026), each guarded so it only touches the exact records described:
 *  1. Quotation DABTS/23 and its invoice DABTS/98/26 are 2,300.00 net, as on LPO 202604051 (they were 2,350.00).
 *  2. LPO 202605219 was cancelled and replaced by 202605347: quotation DABTS/64 (and its invoice DABTS/110/26) carry the new one. */
function fixLpoCorrections(db) {
  const KEY = 'fix_lpo_corrections_2026_11_30';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  const log = db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)');
  const q = (n) => db.prepare('SELECT * FROM quotations WHERE number=?').get(n);
  let done = 0;
  const q23 = q('DABTS/23');
  const inv98 = q23 && db.prepare('SELECT * FROM invoices WHERE number=? AND quotation_id=?').get('DABTS/98/26', q23.id);
  const lines = q23 ? db.prepare('SELECT * FROM quote_lines WHERE quotation_id=?').all(q23.id) : [];
  const ilines = inv98 ? db.prepare('SELECT * FROM invoice_lines WHERE invoice_id=?').all(inv98.id) : [];
  if (q23 && inv98 && q23.net === 2350 && inv98.net === 2350 && lines.length === 1 && ilines.length === 1 && !q23.discount_pct) {
    const vat = Math.round(2300 * q23.vat_rate) / 100;
    db.prepare('UPDATE quote_lines SET unit_price=2300, amount=2300*qty WHERE id=?').run(lines[0].id);
    db.prepare('UPDATE quotations SET subtotal=2300, discount=0, net=2300, vat=?, total=? WHERE id=?').run(vat, 2300 + vat, q23.id);
    db.prepare('UPDATE invoice_lines SET unit_price=2300, amount=2300*qty WHERE id=?').run(ilines[0].id);
    db.prepare('UPDATE invoices SET net=2300, vat=?, total=? WHERE id=?').run(vat, 2300 + vat, inv98.id);
    log.run(Date.now(), null, 'amount corrected', 'quotation', q23.id, 'DABTS/23: 2,350.00 -> 2,300.00 net, as on LPO 202604051');
    log.run(Date.now(), null, 'amount corrected', 'invoice', inv98.id, 'DABTS/98/26: 2,350.00 -> 2,300.00 net, as on LPO 202604051');
    done++;
  } else if (q23) console.warn('[fix] DABTS/23 / DABTS/98/26 not in the expected state: left unchanged');
  const q64 = q('DABTS/64');
  if (q64 && q64.lpo === '202605219') {
    db.prepare('UPDATE quotations SET lpo=?, po_no=? WHERE id=?').run('202605347', '202605347', q64.id);
    db.prepare("UPDATE invoices SET lpo='202605347' WHERE quotation_id=? AND status<>'cancelled'").run(q64.id);
    log.run(Date.now(), null, 'LPO replaced', 'quotation', q64.id, 'DABTS/64: LPO 202605219 (cancelled) -> 202605347');
    done++;
  } else if (q64) console.warn('[fix] DABTS/64 does not carry LPO 202605219: left unchanged');
  if (done) db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, `done ${done}`);
}

/** One-off (requested 30 Nov 2026): manual quotation numbers as printed on the customer's purchase orders. */
const FIX_MANUAL_NOS = [['DABTS/27', 'DABTS/110/25', 'DABTS/110/26'], ['DABTS/14', 'DABTS/102/25', 'DABTS/102/26'], ['DABTS/64', 'DABTS/132/26', 'DABTS/147/26'],
  ['DABTS/36', '', 'DABTS/118/25'], ['DABTS/57', '', 'DABTS/118/26'], ['DABTS/34', '', 'DABTS/124/26']];
function fixManualNumbers(db) {
  const KEY = 'fix_manual_numbers_2026_11_30';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  const log = db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)');
  let done = 0;
  for (const [num, from, to] of FIX_MANUAL_NOS) {
    const q = db.prepare('SELECT id,manual_no FROM quotations WHERE number=?').get(num);
    if (!q) continue;
    if ((q.manual_no || '') !== from) { console.warn(`[fix] ${num} manual number is "${q.manual_no}", not "${from}": left unchanged`); continue; }
    db.prepare('UPDATE quotations SET manual_quotation=1, manual_no=? WHERE id=?').run(to, q.id);
    log.run(Date.now(), null, 'manual number corrected', 'quotation', q.id, `${num}: manual quotation number "${from}" -> "${to}" (as on the purchase order)`);
    done++;
  }
  if (done) db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, `done ${done}`);
}

/** One-off (30 Nov 2026): undo the short-lived "paid flags removed" correction. Jobs flagged paid by the Excel imports count as paid again,
 *  exactly the jobs listed in that correction's Activity entry (their paid date is the invoice date, else the acceptance or quotation date). */
function restorePaidFlags(db) {
  const KEY = 'restore_paid_flags_2026_11_30';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  const entries = db.prepare("SELECT summary FROM activity WHERE action='paid flags removed'").all();
  const find = db.prepare('SELECT id,status,paid_at,closed_at,quote_date FROM quotations WHERE number=?');
  const inv = db.prepare("SELECT issue_date FROM invoices WHERE quotation_id=? AND status<>'cancelled' ORDER BY id DESC LIMIT 1");
  const upd = db.prepare('UPDATE quotations SET paid_at=? WHERE id=?');
  let done = 0;
  for (const e of entries) for (const n of new Set(e.summary.match(/DABTS\/\d+(?![\d/])/g) || [])) {
    const q = find.get(n);
    if (!q || q.status !== 'accepted' || q.paid_at) continue;
    upd.run(inv.get(q.id)?.issue_date || q.closed_at || q.quote_date, q.id);
    done++;
  }
  if (entries.length) db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)').run(Date.now(), null, 'paid flags restored', 'quotation', null, `${done} job(s) count as paid again, as before the correction`);
  db.prepare('DELETE FROM settings WHERE key=?').run('fix_paid_flags_2026_11_30');
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, `done ${done}`);
}

/** One-off (30 Nov 2026): real payment details for invoices that were marked paid by the import, from the two ADCB cheques received.
 *  Cheque 1 (12-Oct-2026, 16,527.00) = DABTS/73/26 + DABTS/74/26; cheque 2 (09-Nov-2026, 16,170.00) lists DABTS/75/26 (420.00) and DABTS/77/26 (5,040.00) with amounts equal to the app's. */
const CHEQUE_PAYMENTS = [
  ['DABTS/73/26', 14910, '2026-10-12', 'ADCB cheque 014171 dated 12-Oct-2026 (16,527.00 for DABTS/73/26 + DABTS/74/26)'],
  ['DABTS/74/26', 1617, '2026-10-12', 'ADCB cheque 014171 dated 12-Oct-2026 (16,527.00 for DABTS/73/26 + DABTS/74/26)'],
  ['DABTS/75/26', 420, '2026-11-09', 'ADCB cheque 014359 dated 09-Nov-2026 (16,170.00, remittance lists DABTS/75/26, 76, 77, 78)'],
  ['DABTS/77/26', 5040, '2026-11-09', 'ADCB cheque 014359 dated 09-Nov-2026 (16,170.00, remittance lists DABTS/75/26, 76, 77, 78)']];
function fixChequePayments(db) {
  const KEY = 'fix_cheque_payments_2026_11_30';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  let done = 0;
  for (const [num, total, date, ref] of CHEQUE_PAYMENTS) {
    const inv = db.prepare('SELECT id,quotation_id,total,status,payment_ref FROM invoices WHERE number=?').get(num);
    if (!inv) continue;
    if (inv.status !== 'paid' || inv.payment_ref !== 'Imported as paid' || Math.abs(inv.total - total) > 0.005) { console.warn(`[fix] ${num} is not as expected for the cheque details: left unchanged`); continue; }
    db.prepare("UPDATE invoices SET paid_at=?, payment_method='Cheque', payment_ref=? WHERE id=?").run(date, ref, inv.id);
    db.prepare('UPDATE quotations SET paid_at=? WHERE id=?').run(date, inv.quotation_id);
    db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)').run(Date.now(), null, 'payment details corrected', 'invoice', inv.id, `${num}: paid ${date} by ${ref}`);
    done++;
  }
  if (done) db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, `done ${done}`);
}

/** One-off (30 Nov 2026, second pass): user confirmed cheque 2 (09-Nov-2026, 16,170.00) = DABTS/75, 76, 77, 79, 119 and cheque 1 = 73, 74;
 *  every other imported-as-paid invoice (78/26, 81/26) is unpaid. DABTS/119/26 is raised for quotation DABTS/44 (4,800 + VAT = 5,040, PO 202603431). */
function fixChequePayments2(db) {
  const KEY = 'fix_cheque_payments2_2026_11_30';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  const ref2 = 'ADCB cheque 014359 dated 09-Nov-2026 (16,170.00 for DABTS/75, 76, 77, 79, 119)';
  const log = (id, what) => db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)').run(Date.now(), null, 'payment details corrected', 'invoice', id, what);
  let done = 0;
  for (const [num, total] of [['DABTS/76/26', 3255], ['DABTS/79/26', 2415]]) {
    const inv = db.prepare('SELECT id,quotation_id,total,status,payment_ref FROM invoices WHERE number=?').get(num);
    if (!inv || inv.status !== 'paid' || inv.payment_ref !== 'Imported as paid' || Math.abs(inv.total - total) > 0.005) continue;
    db.prepare("UPDATE invoices SET paid_at='2026-11-09', payment_method='Cheque', payment_ref=? WHERE id=?").run(ref2, inv.id);
    db.prepare("UPDATE quotations SET paid_at='2026-11-09' WHERE id=?").run(inv.quotation_id);
    log(inv.id, `${num}: paid 2026-11-09 by ${ref2}`); done++;
  }
  for (const num of ['DABTS/78/26', 'DABTS/81/26']) {
    const inv = db.prepare('SELECT id,quotation_id,status,payment_ref FROM invoices WHERE number=?').get(num);
    if (!inv || inv.status !== 'paid' || inv.payment_ref !== 'Imported as paid') continue;
    db.prepare("UPDATE invoices SET status='issued', paid_at=NULL, payment_method='', payment_ref='' WHERE id=?").run(inv.id);
    db.prepare('UPDATE quotations SET paid_at=NULL WHERE id=?').run(inv.quotation_id);
    log(inv.id, `${num}: not in the cheques, marked unpaid`); done++;
  }
  const q = db.prepare("SELECT * FROM quotations WHERE number='DABTS/44'").get();
  if (q && q.status === 'accepted' && Math.abs(q.total - 5040) < 0.005
      && !db.prepare("SELECT 1 FROM invoices WHERE quotation_id=? AND status<>'cancelled'").get(q.id)
      && !db.prepare("SELECT 1 FROM invoices WHERE number='DABTS/119/26'").get()) {
    const id = Number(db.prepare(`INSERT INTO invoices(number,quotation_id,client_id,subject,issue_date,due_date,lpo,net,vat_rate,vat,total,status,paid_at,payment_method,payment_ref,pay_token,notes,created_at)
      VALUES('DABTS/119/26',?,?,?,?,?,?,?,?,?,?,'paid','2026-11-09','Cheque',?,?,'',?)`).run(q.id, q.client_id, q.subject, q.quote_date, q.quote_date, q.lpo, q.net, q.vat_rate, q.vat, q.total, ref2,
      Math.random().toString(36).slice(2) + Date.now().toString(36), Date.now()).lastInsertRowid);
    for (const [i, l] of db.prepare('SELECT * FROM quote_lines WHERE quotation_id=? ORDER BY pos').all(q.id).entries())
      db.prepare('INSERT INTO invoice_lines(invoice_id,pos,description,qty,unit,unit_price,amount) VALUES(?,?,?,?,?,?,?)').run(id, i + 1, l.description, l.qty, l.unit, l.unit_price, l.amount);
    db.prepare("UPDATE quotations SET paid_at='2026-11-09' WHERE id=?").run(q.id);
    log(id, `DABTS/119/26 created for DABTS/44 and paid 2026-11-09 by ${ref2}`); done++;
  }
  if (done) db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, `done ${done}`);
}

/** One-off (30 Nov 2026, third pass): DABTS/119/26 (cheque 09-Nov-2026) was not created by fixChequePayments2: retry on its own, logging why if it still cannot. */
function fixInvoice119(db) {
  const KEY = 'fix_invoice_119_2026_11_30';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  const ref2 = 'ADCB cheque 014359 dated 09-Nov-2026 (16,170.00 for DABTS/75, 76, 77, 79, 119)';
  const q = db.prepare("SELECT * FROM quotations WHERE number='DABTS/44'").get();
  if (!q) { console.warn('[fix] DABTS/119/26: quotation DABTS/44 not found'); return; }
  if (db.prepare("SELECT 1 FROM invoices WHERE number='DABTS/119/26'").get()) { db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, 'exists'); return; }
  const have = db.prepare("SELECT * FROM invoices WHERE quotation_id=? AND status<>'cancelled'").get(q.id);
  if (have) { console.warn(`[fix] DABTS/119/26: DABTS/44 already has invoice ${have.number} (${have.status}, ${have.total}): left unchanged`); return; }
  if (q.status !== 'accepted') { console.warn(`[fix] DABTS/119/26: DABTS/44 is ${q.status}, not accepted: left unchanged`); return; }
  const id = Number(db.prepare(`INSERT INTO invoices(number,quotation_id,client_id,subject,issue_date,due_date,lpo,net,vat_rate,vat,total,status,paid_at,payment_method,payment_ref,pay_token,notes,created_at)
    VALUES('DABTS/119/26',?,?,?,?,?,?,?,?,?,?,'paid','2026-11-09','Cheque',?,?,'',?)`).run(q.id, q.client_id, q.subject, q.quote_date, q.quote_date, q.lpo, q.net, q.vat_rate, q.vat, q.total, ref2,
    Math.random().toString(36).slice(2) + Date.now().toString(36), Date.now()).lastInsertRowid);
  for (const [i, l] of db.prepare('SELECT * FROM quote_lines WHERE quotation_id=? ORDER BY pos').all(q.id).entries())
    db.prepare('INSERT INTO invoice_lines(invoice_id,pos,description,qty,unit,unit_price,amount) VALUES(?,?,?,?,?,?,?)').run(id, i + 1, l.description, l.qty, l.unit, l.unit_price, l.amount);
  db.prepare("UPDATE quotations SET paid_at='2026-11-09' WHERE id=?").run(q.id);
  db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)').run(Date.now(), null, 'payment details corrected', 'invoice', id, `DABTS/119/26 created for DABTS/44 and paid 2026-11-09 by ${ref2}`);
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, 'created');
}

/** One-off (30 Nov 2026, fourth pass): invoice DABTS/119/26 already exists (unpaid) on DABTS/44: record cheque 2 on it. */
function fixInvoice119Paid(db) {
  const KEY = 'fix_invoice_119_paid_2026_11_30';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  const inv = db.prepare("SELECT id,quotation_id,total,status FROM invoices WHERE number='DABTS/119/26'").get();
  if (!inv) return;
  const ref2 = 'ADCB cheque 014359 dated 09-Nov-2026 (16,170.00 for DABTS/75, 76, 77, 79, 119)';
  if (inv.status === 'issued' && Math.abs(inv.total - 5040) < 0.005) {
    db.prepare("UPDATE invoices SET status='paid', paid_at='2026-11-09', payment_method='Cheque', payment_ref=? WHERE id=?").run(ref2, inv.id);
    if (inv.quotation_id) db.prepare("UPDATE quotations SET paid_at='2026-11-09' WHERE id=?").run(inv.quotation_id);
    db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)').run(Date.now(), null, 'payment details corrected', 'invoice', inv.id, `DABTS/119/26: paid 2026-11-09 by ${ref2}`);
  } else console.warn(`[fix] DABTS/119/26 is ${inv.status} / ${inv.total}: left unchanged`);
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, 'done');
}

/** One-off (2 Dec 2026): DABTS/103/26 is a genuinely unpaid invoice, so its job DABTS/4 must not carry a paid date. */
function fixUnpaid103(db) {
  const KEY = 'fix_unpaid_103_2026_12_02';
  if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(KEY)) return;
  const inv = db.prepare("SELECT id,quotation_id,status FROM invoices WHERE number='DABTS/103/26'").get();
  if (!inv) return;
  if (inv.status === 'issued' && inv.quotation_id && db.prepare('UPDATE quotations SET paid_at=NULL WHERE id=? AND paid_at IS NOT NULL').run(inv.quotation_id).changes)
    db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)').run(Date.now(), null, 'job marked unpaid', 'invoice', inv.id, 'DABTS/103/26 is unpaid: job paid date removed');
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(KEY, 'done');
}

/** An invoice (and its credit note) always belongs to the same customer as its quotation: after the customer of a quotation
 *  is corrected, invoices already issued follow. Returns the number of invoices changed. */
export function syncInvoiceClients(db, user = null) {
  const bad = db.prepare(`SELECT i.id,i.number,i.client_id old,q.client_id new_id FROM invoices i JOIN quotations q ON q.id=i.quotation_id WHERE i.client_id<>q.client_id`).all();
  const name = db.prepare('SELECT name FROM clients WHERE id=?');
  const log = db.prepare('INSERT INTO activity(ts,user_id,action,entity,entity_id,summary) VALUES(?,?,?,?,?,?)');
  for (const r of bad) {
    db.prepare('UPDATE invoices SET client_id=? WHERE id=?').run(r.new_id, r.id);
    db.prepare('UPDATE credit_notes SET client_id=? WHERE invoice_id=?').run(r.new_id, r.id);
    log.run(Date.now(), user?.id || null, 'invoice customer corrected', 'invoice', r.id, `${r.number}: ${name.get(r.old)?.name || r.old} -> ${name.get(r.new_id)?.name || r.new_id} (customer of its quotation)`);
  }
  // an admin correction to the quotation's LPO after the invoice was issued must follow through,
  // otherwise the invoice (and the statement of account, which reads invoices.lpo) keeps the stale value
  const lpoBad = db.prepare(`SELECT i.id,i.number,q.lpo new_lpo FROM invoices i JOIN quotations q ON q.id=i.quotation_id WHERE i.lpo<>q.lpo`).all();
  for (const r of lpoBad) {
    db.prepare('UPDATE invoices SET lpo=? WHERE id=?').run(r.new_lpo, r.id);
    log.run(Date.now(), user?.id || null, 'invoice LPO corrected', 'invoice', r.id, `${r.number}: LPO updated to match its quotation (${r.new_lpo})`);
  }
  return bad.length + lpoBad.length;
}

function migrate(db) {
  addCol(db, 'quotations', 'paid_at', 'TEXT'); // date the customer paid (set by the invoice, or by hand for jobs without one)
  addCol(db, 'quotations', 'manual_quotation', 'INTEGER NOT NULL DEFAULT 0'); // 1 = quotation was made manually (outside the app) and entered afterwards
  addCol(db, 'quotations', 'manual_no', "TEXT NOT NULL DEFAULT ''"); // the number of the manual quotation, e.g. DABTS/118/25
  if (!hasCol(db, 'quotations', 'po_no')) { // PO number: a separate field; started from the LPO already on each quotation
    addCol(db, 'quotations', 'po_no', "TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE quotations SET po_no=lpo WHERE lpo<>'' AND lower(lpo) NOT LIKE '%pending%'");
  }
  db.exec("UPDATE quotations SET lpo='LPO Pending' WHERE trim(lpo)=''"); // a quotation without a customer LPO number is marked LPO Pending
  fixInvoiceDates(db);
  fixLpoCorrections(db);
  fixManualNumbers(db);
  restorePaidFlags(db);
  fixChequePayments(db);
  fixChequePayments2(db);
  fixInvoice119(db);
  fixInvoice119Paid(db);
  fixUnpaid103(db);
  syncInvoiceClients(db);
  addCol(db, 'partner_loans', 'settled_on', "TEXT NOT NULL DEFAULT ''"); // '' = still open
  addCol(db, 'partner_loans', 'settled_by', 'INTEGER');
  addCol(db, 'invoices', 'cheque_no', "TEXT NOT NULL DEFAULT ''"); // the customer's cheque number, when paid by cheque
  for (const r of db.prepare("SELECT id, payment_ref FROM invoices WHERE payment_method='Cheque' AND cheque_no='' AND payment_ref LIKE '%cheque %'").all()) {
    const m = /cheque\s+(\d{3,})/i.exec(r.payment_ref);
    if (m) db.prepare('UPDATE invoices SET cheque_no=? WHERE id=?').run(m[1], r.id);
  }
  addCol(db, 'partner_loans', 'settled_from_profit', 'INTEGER NOT NULL DEFAULT 0'); // 1 = repaid out of partner B's profit share: the deduction stays
  addCol(db, 'quotations', 'remarks', "TEXT NOT NULL DEFAULT ''"); // internal remarks, never printed
  addCol(db, 'expenses', 'status', "TEXT NOT NULL DEFAULT 'approved'"); // pending / approved / returned
  addCol(db, 'attachments', 'is_lpo', 'INTEGER NOT NULL DEFAULT 0');
  addCol(db, 'expenses', 'review_note', "TEXT NOT NULL DEFAULT ''");
  addCol(db, 'expenses', 'approved_by', 'INTEGER');
  addCol(db, 'expenses', 'approved_at', 'INTEGER');
  db.exec('BEGIN');
  try {
    // Personal loans used to be an expense type: move them to their own table.
    if (flag(db, '_mig_loans')) {
      const loans = db.prepare("SELECT * FROM expenses WHERE cost_type LIKE '%loan%'").all();
      const ins = db.prepare('INSERT INTO partner_loans(taken_on,amount,note,created_by,created_at) VALUES(?,?,?,?,?)');
      for (const e of loans) {
        ins.run(e.paid_on, e.total, [e.description, e.remarks].filter(Boolean).join(' - ') || 'Personal loan', e.created_by, e.created_at);
        db.prepare("DELETE FROM attachments WHERE entity='expense' AND entity_id=?").run(e.id);
        db.prepare('DELETE FROM expenses WHERE id=?').run(e.id);
      }
    }
    // Jobs imported from the Excel sheet were all paid by the customers: record that (and pay their invoices).
    if (flag(db, '_mig_imported_paid')) {
      const imported = db.prepare("SELECT DISTINCT q.id, q.closed_at, q.quote_date FROM quotations q JOIN quote_events e ON e.quotation_id=q.id WHERE e.action='imported from Excel' AND q.status='accepted' AND q.paid_at IS NULL").all();
      for (const q of imported) {
        const inv = db.prepare("SELECT * FROM invoices WHERE quotation_id=? AND status<>'cancelled'").get(q.id);
        if (inv && inv.status === 'issued') db.prepare("UPDATE invoices SET status='paid', paid_at=?, payment_method='Bank transfer', payment_ref='Imported as paid' WHERE id=?").run(inv.issue_date, inv.id);
        db.prepare('UPDATE quotations SET paid_at=? WHERE id=?').run(inv?.paid_at || inv?.issue_date || q.closed_at || q.quote_date, q.id);
      }
    }
    // Invoices marked paid before this version: their job is paid.
    db.exec("UPDATE quotations SET paid_at=(SELECT i.paid_at FROM invoices i WHERE i.quotation_id=quotations.id AND i.status='paid' LIMIT 1) WHERE paid_at IS NULL AND EXISTS (SELECT 1 FROM invoices i WHERE i.quotation_id=quotations.id AND i.status='paid')");
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function getSettings(db) {
  const out = { ...SETTING_DEFAULTS };
  for (const r of db.prepare('SELECT key,value FROM settings').all()) if (!r.key.startsWith('_')) out[r.key] = r.value;
  return out;
}

/** Runs fn inside a transaction (rolls back on error). */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
