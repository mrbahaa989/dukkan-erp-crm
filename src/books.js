// Dukkan "books": core double-entry accounting engine + parties sub-ledgers + sales/purchases/expenses.
// Reports live in books-reports.js and HTTP routes live in books-routes.js.
import crypto from 'node:crypto';
import { round2 as r2, round3 as r3, toMinor, fromMinor, roundHalfUp, computeItemsCost } from './money.js';
import { checkPeriodLock } from './command-center.js';
import { createBooksReports } from './books-reports.js';
import { createBooksRouter } from './books-routes.js';

const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const EPS = 0.009;

export const CODES = { CASH: '1010', BANK: '1020', AR: '1120', INV: '1140', TAX_INPUT: '1150', AP: '2010', TAX: '2150', CAPITAL: '3010', DRAW: '3020', REV: '4010', RETURNS: '4020', OTHER_INC: '4090', COGS: '5010', SHRINK: '5210' };

export const CHART = [
  { code: '1010', name: 'الصندوق (نقدية)', type: 'asset', normalSide: 'debit' },
  { code: '1020', name: 'البنك والمحافظ والبطاقات', type: 'asset', normalSide: 'debit' },
  { code: '1120', name: 'العملاء (مدينون)', type: 'asset', normalSide: 'debit' },
  { code: '1140', name: 'المخزون', type: 'asset', normalSide: 'debit' },
  { code: '1150', name: 'ضريبة مدخلات قابلة للخصم', type: 'asset', normalSide: 'debit' },
  { code: '2010', name: 'الموردون (دائنون)', type: 'liability', normalSide: 'credit' },
  { code: '2150', name: 'ضريبة القيمة المضافة المستحقة', type: 'liability', normalSide: 'credit' },
  { code: '3010', name: 'رأس المال والأرصدة الافتتاحية', type: 'equity', normalSide: 'credit' },
  { code: '3020', name: 'مسحوبات المالك', type: 'equity', normalSide: 'debit' },
  { code: '4010', name: 'إيرادات المبيعات', type: 'revenue', normalSide: 'credit' },
  { code: '4020', name: 'مردودات المبيعات', type: 'revenue', normalSide: 'debit' },
  { code: '4090', name: 'إيرادات أخرى', type: 'revenue', normalSide: 'credit' },
  { code: '5010', name: 'تكلفة البضاعة المباعة', type: 'expense', normalSide: 'debit' },
  { code: '5110', name: 'مصروفات تشغيل عامة', type: 'expense', normalSide: 'debit' },
  { code: '5120', name: 'إيجار', type: 'expense', normalSide: 'debit' },
  { code: '5130', name: 'رواتب وأجور', type: 'expense', normalSide: 'debit' },
  { code: '5140', name: 'كهرباء ومياه وغاز', type: 'expense', normalSide: 'debit' },
  { code: '5150', name: 'نقل ومواصلات', type: 'expense', normalSide: 'debit' },
  { code: '5160', name: 'دعاية وتسويق', type: 'expense', normalSide: 'debit' },
  { code: '5170', name: 'صيانة', type: 'expense', normalSide: 'debit' },
  { code: '5180', name: 'اتصالات وإنترنت', type: 'expense', normalSide: 'debit' },
  { code: '5190', name: 'مصروفات أخرى', type: 'expense', normalSide: 'debit' },
  { code: '5210', name: 'فروق وعجز الجرد', type: 'expense', normalSide: 'debit' },
];
const OLD_ENGLISH = /^[A-Za-z&' ]+$/;

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export function createBooks(ctx) {
  const { data, product, move, clean, normDigits, recordAudit, upsertBatch, save, dayOf, today, send, readJson } = ctx;

  function ensure() {
    for (const k of ['journalEntries', 'purchaseBills', 'expenses', 'interactions', 'parties', 'ledgerEntries', 'accounts']) if (!Array.isArray(data[k])) data[k] = [];
    if (!data.seq || typeof data.seq !== 'object') data.seq = {};
    if (!data.booksEnabledAt) data.booksEnabledAt = new Date().toISOString();
    let changed = false;
    for (const c of CHART) {
      const ex = data.accounts.find((a) => a.code === c.code);
      if (!ex) { data.accounts.push({ id: 'acc-' + c.code, ...c, balance: 0 }); changed = true; }
      else if (OLD_ENGLISH.test(String(ex.name || ''))) { ex.name = c.name; changed = true; }
    }
    if (changed) rebuildBalances();
  }
  const nextSeq = (k, floor = 0) => { data.seq[k] = Math.max(n(data.seq[k]), floor) + 1; return data.seq[k]; };
  const acc = (code) => data.accounts.find((a) => a.code === String(code));
  const cashAcc = (method) => (method === 'cash' ? CODES.CASH : CODES.BANK);
  const partyOf = (id) => data.parties.find((p) => p.id === id);

  function signed(a, d, c) { return a.normalSide === 'credit' ? c - d : d - c; }
  function signedMinor(a, dMinor, cMinor) { return a.normalSide === 'credit' ? cMinor - dMinor : dMinor - cMinor; }
  function rebuildBalances() {
    const tot = new Map();
    for (const j of data.journalEntries) {
      for (const l of j.lines) {
        const t = tot.get(l.accountCode) || { d: 0, c: 0 };
        t.d += toMinor(n(l.debit));
        t.c += toMinor(n(l.credit));
        tot.set(l.accountCode, t);
      }
    }
    for (const a of data.accounts) {
      const t = tot.get(a.code) || { d: 0, c: 0 };
      a.balance = fromMinor(signedMinor(a, t.d, t.c));
    }
  }

  /**
   * @param {{ ref?: string | null, type?: string, memo?: string, lines: Array<{ accountCode: string, debit?: number, credit?: number, memo?: string }>, at?: string | null, partyId?: string | null, by?: string, docNo?: number | string | null }} params
   */
  function post({ ref = null, type = 'manual', memo = '', lines, at = null, partyId = null, by = 'system', docNo = null }) {
    ensure();
    if (ref && data.journalEntries.some((j) => j.syncRef === ref)) return null;
    const effectiveAt = at || new Date().toISOString();
    if (type !== 'reconcile') {
      const lockErr = checkPeriodLock(data, effectiveAt, dayOf);
      if (lockErr) throw fail(lockErr.status, lockErr.error, { code: lockErr.code });
    }
    const ls = (lines || [])
      .map((l) => ({
        accountCode: String(l.accountCode),
        debit: fromMinor(toMinor(Math.max(0, n(l.debit)))),
        credit: fromMinor(toMinor(Math.max(0, n(l.credit)))),
        memo: l.memo || '',
      }))
      .filter((l) => l.debit > 0 || l.credit > 0);
    if (ls.length < 2) return null;
    for (const l of ls) if (!acc(l.accountCode)) throw fail(400, 'حساب غير موجود: ' + l.accountCode);
    if (ls.some((l) => l.debit > 0 && l.credit > 0)) throw fail(400, 'السطر الواحد لا يكون مدينًا ودائنًا معًا');
    const tdMinor = ls.reduce((s, l) => s + toMinor(l.debit), 0);
    const tcMinor = ls.reduce((s, l) => s + toMinor(l.credit), 0);
    const td = fromMinor(tdMinor);
    const tc = fromMinor(tcMinor);
    if (Math.abs(tdMinor - tcMinor) > 0) throw fail(400, `القيد غير متوازن: مدين ${td} ≠ دائن ${tc}`);
    for (const l of ls) {
      const a = acc(l.accountCode);
      a.balance = fromMinor(toMinor(n(a.balance)) + signedMinor(a, toMinor(l.debit), toMinor(l.credit)));
    }
    const entry = { id: crypto.randomUUID(), no: nextSeq('journal', data.journalEntries.length), date: effectiveAt, memo, syncRef: ref || null, refType: type, docNo, partyId, by, lines: ls, totalDebit: td, totalCredit: tc, engine: 'books' };
    data.journalEntries.push(entry);
    return entry;
  }

  function ledger(party, kind, delta, { ref = '', note = '', by = 'system', at = '', journalNo = null } = {}) {
    const beforeMinor = toMinor(party.balance);
    const deltaMinor = toMinor(delta);
    party.balance = fromMinor(beforeMinor + deltaMinor);
    party.updatedAt = new Date().toISOString();
    const cleanDelta = fromMinor(deltaMinor);
    const e = { id: crypto.randomUUID(), partyId: party.id, kind, amount: fromMinor(Math.abs(deltaMinor)), delta: cleanDelta, balanceAfter: party.balance, ref: String(ref || ''), note: clean(note, 200), by, at: at || new Date().toISOString(), journalNo };
    data.ledgerEntries.unshift(e);
    return e;
  }

  function creditCheck(partyId, extra) {
    const p = partyOf(partyId);
    if (!p || p.type !== 'customer') throw fail(400, 'اختر عميلًا مسجلًا للبيع الآجل', { code: 'party' });
    if (p.active === false) throw fail(400, 'العميل موقوف');
    if (p.creditLimit > 0 && fromMinor(toMinor(p.balance) + toMinor(extra)) > p.creditLimit + EPS) throw fail(400, `تجاوز حد الائتمان للعميل ${p.name}: المستحق سيصبح ${fromMinor(toMinor(p.balance) + toMinor(extra))} والحد ${p.creditLimit}`, { code: 'credit_limit' });
    return p;
  }

  const cleanTags = (t) => (Array.isArray(t) ? t : String(t || '').split(/[,،]/)).map((x) => clean(x, 24)).filter(Boolean).slice(0, 8);

  function createParty(b, by = 'owner') {
    ensure();
    const name = clean(b.name, 120);
    if (!name) throw fail(400, 'اسم الجهة مطلوب');
    const type = b.type === 'supplier' ? 'supplier' : 'customer';
    const phone = clean(normDigits(b.phone), 40);
    const dup = phone && data.parties.find((p) => p.type === type && p.phone === phone && p.active !== false);
    if (dup && !b.force) throw fail(409, `رقم الهاتف ده مسجل بالفعل باسم: ${dup.name}`, { code: 'duplicate', partyId: dup.id });
    const opening = r2(normDigits(b.openingBalance ?? 0));
    const limit = Math.max(0, r2(normDigits(b.creditLimit ?? 0)));
    const prefix = type === 'supplier' ? 'SUP' : 'CUS';
    const party = { id: crypto.randomUUID(), code: `${prefix}-${nextSeq('party_' + type, data.parties.filter((p) => p.type === type).length)}`, type, name, phone, address: clean(b.address, 200), taxNo: clean(b.taxNo, 50), email: clean(b.email, 120), city: clean(b.city, 60), notes: clean(b.notes, 1000), tags: cleanTags(b.tags), birthday: clean(b.birthday, 10), stage: b.stage === 'lead' ? 'lead' : 'customer', creditLimit: limit, openingBalance: opening, balance: 0, active: true, createdAt: new Date().toISOString() };
    data.parties.push(party);
    if (opening !== 0) {
      const sign = type === 'customer' ? 1 : -1;
      const d = opening * sign;
      const control = type === 'customer' ? CODES.AR : CODES.AP;
      const j = post({ ref: 'open:' + party.id, type: 'party.opening', memo: 'رصيد افتتاحي — ' + name, partyId: party.id, by, lines: d > 0 ? [{ accountCode: control, debit: Math.abs(opening) }, { accountCode: CODES.CAPITAL, credit: Math.abs(opening) }] : [{ accountCode: CODES.CAPITAL, debit: Math.abs(opening) }, { accountCode: control, credit: Math.abs(opening) }] });
      ledger(party, 'opening', opening, { ref: party.code, note: 'رصيد افتتاحي', by, journalNo: j?.no });
    }
    recordAudit(data, { action: 'party.create', entity: 'party', entityId: party.id, actor: by, after: { name, type, opening } });
    return party;
  }

  function updateParty(id, b, by = 'owner') {
    const p = partyOf(id);
    if (!p) throw fail(404, 'غير موجود');
    if (b.name !== undefined) { const nm = clean(b.name, 120); if (!nm) throw fail(400, 'الاسم مطلوب'); p.name = nm; }
    if (b.phone !== undefined) {
      const ph = clean(normDigits(b.phone), 40);
      const dup = ph && data.parties.find((x) => x.id !== p.id && x.type === p.type && x.phone === ph && x.active !== false);
      if (dup && !b.force) throw fail(409, `رقم الهاتف ده مسجل بالفعل باسم: ${dup.name}`, { code: 'duplicate' });
      p.phone = ph;
    }
    for (const [k, len] of [['address', 200], ['taxNo', 50], ['email', 120], ['city', 60], ['notes', 1000], ['birthday', 10]]) if (b[k] !== undefined) p[k] = clean(b[k], len);
    if (b.tags !== undefined) p.tags = cleanTags(b.tags);
    if (b.stage !== undefined) p.stage = b.stage === 'lead' ? 'lead' : 'customer';
    if (b.creditLimit !== undefined) p.creditLimit = Math.max(0, r2(normDigits(b.creditLimit)));
    if (typeof b.active === 'boolean') p.active = b.active;
    p.updatedAt = new Date().toISOString();
    recordAudit(data, { action: 'party.update', entity: 'party', entityId: p.id, actor: by, after: { name: p.name } });
    return p;
  }

  function partyPayment({ partyId, amount, method = 'cash', note = '', ref = '', by = 'owner', at }) {
    ensure();
    const p = partyOf(partyId);
    if (!p) throw fail(404, 'الجهة غير موجودة');
    const amt = r2(normDigits(amount));
    if (!(amt > 0)) throw fail(400, 'المبلغ لازم يكون أكبر من صفر');
    const m = method === 'cash' ? 'cash' : 'bank';
    const isCustomer = p.type === 'customer';
    const j = post({ ref: null, type: isCustomer ? 'receipt' : 'payment', memo: (isCustomer ? 'تحصيل من ' : 'سداد إلى ') + p.name, partyId: p.id, by, at, lines: isCustomer ? [{ accountCode: cashAcc(m), debit: amt }, { accountCode: CODES.AR, credit: amt }] : [{ accountCode: CODES.AP, debit: amt }, { accountCode: cashAcc(m), credit: amt }] });
    const e = ledger(p, 'payment', -amt, { ref, note: note || (isCustomer ? 'تحصيل' : 'سداد'), by, at, journalNo: j?.no });
    e.method = m;
    recordAudit(data, { action: isCustomer ? 'party.receipt' : 'party.payment', entity: 'party', entityId: p.id, actor: by, after: { amount: amt, method: m, balance: p.balance } });
    return { party: p, entry: e, journal: j };
  }

  function partyAdjust({ partyId, delta, note = '', by = 'owner', at = null }) {
    const p = partyOf(partyId);
    if (!p) throw fail(404, 'الجهة غير موجودة');
    const d = r2(normDigits(delta));
    if (!d) throw fail(400, 'قيمة التسوية لازم تكون غير صفر');
    if (!clean(note, 200)) throw fail(400, 'اكتب سبب التسوية');
    const a = Math.abs(d);
    let lines;
    if (p.type === 'customer') lines = d > 0 ? [{ accountCode: CODES.AR, debit: a }, { accountCode: CODES.OTHER_INC, credit: a }] : [{ accountCode: '5190', debit: a }, { accountCode: CODES.AR, credit: a }];
    else lines = d > 0 ? [{ accountCode: '5190', debit: a }, { accountCode: CODES.AP, credit: a }] : [{ accountCode: CODES.AP, debit: a }, { accountCode: CODES.OTHER_INC, credit: a }];
    const j = post({ type: 'party.adjust', memo: 'تسوية رصيد ' + p.name + ' — ' + note, partyId: p.id, by, at, lines });
    const e = ledger(p, 'adjust', d, { note, by, at: at || '', journalNo: j?.no });
    recordAudit(data, { action: 'party.adjust', entity: 'party', entityId: p.id, actor: by, after: { delta: d, note } });
    return { party: p, entry: e };
  }

  const saleCogs = (sale) => computeItemsCost(sale.items || []);

  function resolveDownPaymentMethod(sale) {
    if (Array.isArray(sale.payments) && sale.payments.length > 0) {
      const paidMethods = [...new Set(sale.payments.filter((pm) => pm.method !== 'credit' && r2(pm.amount || 0) > 0).map((pm) => pm.method))];
      if (paidMethods.length === 1) return paidMethods[0];
      if (paidMethods.length > 1) return paidMethods.every((m) => m === 'cash') ? 'cash' : 'mixed';
    }
    if (sale.downPaymentMethod) return sale.downPaymentMethod;
    return 'cash';
  }

  function prepareSale(b, total) {
    const method = ['cash', 'card', 'wallet', 'instapay', 'transfer', 'credit'].includes(b.method) ? b.method : 'cash';
    if (method !== 'credit') return { method, partyId: b.partyId && partyOf(b.partyId) ? b.partyId : null, creditAmount: 0, paid: null };
    const paid = Math.min(total, Math.max(0, r2(normDigits(b.paid ?? 0))));
    const creditAmount = r2(total - paid);
    const p = creditCheck(b.partyId, creditAmount);
    const downPaymentMethod = ['cash', 'card', 'wallet', 'instapay', 'transfer', 'bank'].includes(b.downPaymentMethod) ? b.downPaymentMethod : 'cash';
    return { method, partyId: p.id, creditAmount, paid, downPaymentMethod };
  }

  function postSale(sale, by) {
    ensure();
    const credit = r2(sale.creditAmount || 0);
    const net = fromMinor(toMinor(sale.total) - toMinor(sale.tax));
    const cogs = saleCogs(sale);
    const downPayMethod = resolveDownPaymentMethod(sale);
    /** @type {Array<{ accountCode: string, debit?: number, credit?: number }>} */
    const lines = [];
    let nonCreditCash = 0;
    if (Array.isArray(sale.payments) && sale.payments.length > 0) {
      let cashMinor = 0, bankMinor = 0, creditMinor = 0;
      for (const pm of sale.payments) {
        const amtMinor = toMinor(pm.amount || 0);
        if (amtMinor <= 0) continue;
        if (pm.method === 'cash') cashMinor += amtMinor;
        else if (pm.method === 'credit') creditMinor += amtMinor;
        else bankMinor += amtMinor;
      }
      nonCreditCash = fromMinor(cashMinor + bankMinor);
      if (cashMinor > 0) lines.push({ accountCode: CODES.CASH, debit: fromMinor(cashMinor) });
      if (bankMinor > 0) lines.push({ accountCode: CODES.BANK, debit: fromMinor(bankMinor) });
      if (creditMinor > 0) lines.push({ accountCode: CODES.AR, debit: fromMinor(creditMinor) });
    } else {
      const cashPart = fromMinor(toMinor(sale.total) - toMinor(credit));
      nonCreditCash = cashPart;
      const payAcc = sale.method === 'credit' ? cashAcc(downPayMethod) : cashAcc(sale.method);
      if (cashPart > 0) lines.push({ accountCode: payAcc, debit: cashPart });
      if (credit > 0) lines.push({ accountCode: CODES.AR, debit: credit });
    }
    lines.push({ accountCode: CODES.REV, credit: net });
    if (sale.tax > 0) lines.push({ accountCode: CODES.TAX, credit: sale.tax });
    if (cogs > 0) { lines.push({ accountCode: CODES.COGS, debit: cogs }); lines.push({ accountCode: CODES.INV, credit: cogs }); }
    const j = post({ ref: 'sale:' + sale.id, type: 'sale', memo: 'فاتورة بيع #' + sale.no, docNo: sale.no, partyId: sale.partyId || null, by, at: sale.at, lines });
    if (j && sale.partyId && (sale.method === 'credit' || credit > 0)) {
      const p = partyOf(sale.partyId);
      if (p) {
        if (sale.method === 'credit') {
          ledger(p, 'debit', sale.total, { ref: 'S-' + sale.no, note: 'فاتورة بيع آجل', by, at: sale.at, journalNo: j.no });
          if (nonCreditCash > 0) { const e = ledger(p, 'payment', -nonCreditCash, { ref: 'S-' + sale.no, note: 'دفعة مقدمة', by, at: sale.at, journalNo: j.no }); e.method = downPayMethod; }
        } else if (credit > 0) {
          ledger(p, 'debit', credit, { ref: 'S-' + sale.no, note: 'جزء آجل من دفع مختلط', by, at: sale.at, journalNo: j.no });
        }
      }
    }
    return j;
  }

  function postRefund(sale, by, at = null) {
    ensure();
    const credit = r2(sale.creditAmount || 0);
    const net = fromMinor(toMinor(sale.total) - toMinor(sale.tax));
    const cogs = saleCogs(sale);
    const downPayMethod = resolveDownPaymentMethod(sale);
    /** @type {Array<{ accountCode: string, debit?: number, credit?: number }>} */
    const lines = [{ accountCode: CODES.RETURNS, debit: net }];
    if (sale.tax > 0) lines.push({ accountCode: CODES.TAX, debit: sale.tax });
    let nonCreditCash = 0;
    if (Array.isArray(sale.payments) && sale.payments.length > 0) {
      let cashMinor = 0, bankMinor = 0, creditMinor = 0;
      for (const pm of sale.payments) {
        const amtMinor = toMinor(pm.amount || 0);
        if (amtMinor <= 0) continue;
        if (pm.method === 'cash') cashMinor += amtMinor;
        else if (pm.method === 'credit') creditMinor += amtMinor;
        else bankMinor += amtMinor;
      }
      nonCreditCash = fromMinor(cashMinor + bankMinor);
      if (cashMinor > 0) lines.push({ accountCode: CODES.CASH, credit: fromMinor(cashMinor) });
      if (bankMinor > 0) lines.push({ accountCode: CODES.BANK, credit: fromMinor(bankMinor) });
      if (creditMinor > 0) lines.push({ accountCode: CODES.AR, credit: fromMinor(creditMinor) });
    } else {
      const cashPart = fromMinor(toMinor(sale.total) - toMinor(credit));
      nonCreditCash = cashPart;
      const payAcc = sale.method === 'credit' ? cashAcc(downPayMethod) : cashAcc(sale.method);
      if (cashPart > 0) lines.push({ accountCode: payAcc, credit: cashPart });
      if (credit > 0) lines.push({ accountCode: CODES.AR, credit: credit });
    }
    if (cogs > 0) { lines.push({ accountCode: CODES.INV, debit: cogs }); lines.push({ accountCode: CODES.COGS, credit: cogs }); }
    const j = post({ ref: 'refund:' + sale.id, type: 'sale.refund', memo: 'مرتجع فاتورة #' + sale.no, docNo: sale.no, partyId: sale.partyId || null, by, at, lines });
    if (sale.partyId && (sale.method === 'credit' || credit > 0)) {
      const p = partyOf(sale.partyId);
      if (p) {
        if (sale.method === 'credit') {
          if (nonCreditCash > 0) { const e = ledger(p, 'debit', nonCreditCash, { ref: 'S-' + sale.no, note: 'رد الدفعة المقدمة (مرتجع)', by, at: at || '', journalNo: j?.no }); e.method = downPayMethod; }
          ledger(p, 'refund', -sale.total, { ref: 'S-' + sale.no, note: 'مرتجع فاتورة', by, at: at || '', journalNo: j?.no });
        } else if (credit > 0) {
          ledger(p, 'refund', -credit, { ref: 'S-' + sale.no, note: 'مرتجع الجزء الآجل', by, at: at || '', journalNo: j?.no });
        }
      }
    }
    return j;
  }

  function normBillItems(items) {
    const out = [];
    for (const it of Array.isArray(items) ? items : []) {
      const pr = product(it.productId);
      const qty = r3(normDigits(it.qty));
      if (!pr || !(qty > 0)) throw fail(400, 'صنف أو كمية غير صحيحة');
      const cost = it.cost != null && String(it.cost).trim() !== '' ? Math.max(0, r2(normDigits(it.cost))) : pr.cost;
      out.push({ productId: pr.id, name: pr.name, qty, cost, total: r2(qty * cost), returned: 0, batchNo: clean(it.batchNo, 60), expiryDate: clean(it.expiryDate, 30) || null });
    }
    if (!out.length) throw fail(400, 'ضيف صنف واحد على الأقل');
    return out;
  }

  function newBill(b, by, status) {
    ensure();
    const items = normBillItems(b.items);
    const supplier = b.supplierId ? partyOf(b.supplierId) : null;
    if (b.supplierId && (!supplier || supplier.type !== 'supplier')) throw fail(400, 'المورد غير موجود');
    const subtotalMinor = items.reduce((s, i) => s + toMinor(i.total), 0);
    const subtotal = fromMinor(subtotalMinor);
    const taxEnabled = Boolean(b.taxEnabled);
    const rawRate = b.taxRate != null && String(b.taxRate).trim() !== '' ? normDigits(b.taxRate) : n(data.settings.taxRate, 14);
    const taxRate = taxEnabled ? Math.min(100, Math.max(0, r2(rawRate))) : 0;
    const taxMinor = taxEnabled ? roundHalfUp((subtotalMinor * taxRate) / 100) : 0;
    const taxAmount = fromMinor(taxMinor);
    const total = fromMinor(subtotalMinor + taxMinor);
    const method = b.method === 'bank' || b.method === 'card' || b.method === 'wallet' ? 'bank' : 'cash';
    return {
      id: crypto.randomUUID(),
      no: nextSeq(status === 'ordered' ? 'po' : 'bill'),
      kind: status === 'ordered' ? 'order' : 'bill',
      status: status === 'ordered' ? 'ordered' : 'pending',
      supplierId: supplier?.id || null,
      supplierName: supplier?.name || clean(b.supplier, 80) || '',
      ref: clean(b.ref, 40),
      items,
      subtotal,
      taxEnabled,
      taxRate,
      taxAmount,
      total,
      paid: 0,
      method,
      note: clean(b.note, 300),
      warehouseId: b.warehouseId || null,
      expectedAt: clean(b.expectedAt, 10) || null,
      createdAt: new Date().toISOString(),
      receivedAt: null,
      by,
      returns: [],
    };
  }

  function receiveBill(bill, by, opts = {}) {
    if (bill.status === 'received') throw fail(409, 'تم الاستلام قبل كده');
    const effectiveAt = opts.at || new Date().toISOString();
    const lockErr = checkPeriodLock(data, effectiveAt, dayOf);
    if (lockErr) throw fail(lockErr.status, lockErr.error, { code: lockErr.code });
    const supplier = bill.supplierId ? partyOf(bill.supplierId) : null;
    const total = r2(bill.total);
    const taxAmount = bill.taxEnabled ? r2(bill.taxAmount || 0) : 0;
    const subtotal = bill.subtotal != null ? r2(bill.subtotal) : fromMinor(toMinor(total) - toMinor(taxAmount));
    const paidRaw = opts.paid !== undefined ? opts.paid : (bill._paidInput ?? 0);
    if ('_paidInput' in bill) delete bill._paidInput;
    if (opts.method) bill.method = opts.method === 'bank' || opts.method === 'card' || opts.method === 'wallet' ? 'bank' : 'cash';
    if (opts.ref) bill.ref = clean(opts.ref, 40);
    const paid = supplier ? Math.min(total, Math.max(0, r2(normDigits(paidRaw)))) : total;
    const credit = fromMinor(toMinor(total) - toMinor(paid));
    let negStockVarianceMinor = 0;
    for (const it of bill.items) {
      const pr = product(it.productId);
      if (!pr) throw fail(400, 'صنف محذوف: ' + it.name);
      const oldCost = n(pr.cost);
      const oldStock = n(pr.stock);
      if (oldStock < 0) {
        const coveredQty = Math.min(Math.abs(oldStock), it.qty);
        negStockVarianceMinor += roundHalfUp(coveredQty * (it.cost - oldCost) * 100);
      }
      const before = Math.max(0, oldStock);
      pr.cost = before + it.qty > 0 ? r2((before * oldCost + it.qty * it.cost) / (before + it.qty)) : it.cost;
      move(pr, 'purchase', it.qty, { cost: it.cost, note: bill.supplierName, ref: 'B-' + bill.no, by });
      if (it.batchNo || it.expiryDate) upsertBatch(data, { productId: pr.id, batchNo: it.batchNo || `RCV-B${bill.no}`, expiryDate: it.expiryDate, qty: it.qty, warehouseId: bill.warehouseId, actor: by });
    }
    bill.status = 'received'; bill.kind = 'bill'; bill.receivedAt = effectiveAt; bill.paid = paid;
    if (!bill.billNo) bill.billNo = bill.no;
    /** @type {Array<{ accountCode: string, debit?: number, credit?: number }>} */
    const lines = [{ accountCode: CODES.INV, debit: subtotal }];
    if (taxAmount > 0) lines.push({ accountCode: CODES.TAX_INPUT, debit: taxAmount });
    if (paid > 0) lines.push({ accountCode: cashAcc(bill.method), credit: paid });
    if (credit > 0) lines.push({ accountCode: CODES.AP, credit: credit });
    if (negStockVarianceMinor > 0) {
      const v = fromMinor(negStockVarianceMinor);
      lines.push({ accountCode: CODES.COGS, debit: v });
      lines.push({ accountCode: CODES.INV, credit: v });
    } else if (negStockVarianceMinor < 0) {
      const v = fromMinor(Math.abs(negStockVarianceMinor));
      lines.push({ accountCode: CODES.INV, debit: v });
      lines.push({ accountCode: CODES.COGS, credit: v });
    }
    const j = post({ ref: 'bill:' + bill.id, type: 'purchase', memo: 'فاتورة شراء #' + bill.no + (bill.supplierName ? ' — ' + bill.supplierName : ''), docNo: bill.no, partyId: supplier?.id || null, by, at: effectiveAt, lines });
    if (supplier) {
      ledger(supplier, 'debit', total, { ref: 'B-' + bill.no, note: 'فاتورة شراء' + (bill.ref ? ' ' + bill.ref : ''), by, at: effectiveAt, journalNo: j?.no });
      if (paid > 0) { const e = ledger(supplier, 'payment', -paid, { ref: 'B-' + bill.no, note: 'دفعة عند الاستلام', by, at: effectiveAt, journalNo: j?.no }); e.method = bill.method; }
    }
    recordAudit(data, { action: 'purchase.receive', entity: 'purchase', entityId: bill.id, actor: by, after: { no: bill.no, subtotal, taxAmount, total, paid, supplier: bill.supplierName } });
    return bill;
  }

  function purchaseReturn(billId, b, by) {
    const bill = data.purchaseBills.find((x) => x.id === billId);
    if (!bill || bill.status !== 'received') throw fail(404, 'فاتورة الشراء غير موجودة أو لم تُستلم');
    const effectiveAt = b.at || new Date().toISOString();
    const lockErr = checkPeriodLock(data, effectiveAt, dayOf);
    if (lockErr) throw fail(lockErr.status, lockErr.error, { code: lockErr.code });
    const lines = [];
    let netMinor = 0;
    for (const it of Array.isArray(b.items) ? b.items : []) {
      const bi = bill.items.find((x) => x.productId === it.productId);
      const qty = r3(normDigits(it.qty));
      if (!bi || !(qty > 0)) continue;
      if (qty > r3(bi.qty - bi.returned) + 0.0005) throw fail(400, `كمية المرتجع أكبر من المتاح للصنف ${bi.name}`);
      const pr = product(bi.productId);
      if (pr && !data.settings.allowNegative && pr.stock < qty) throw fail(400, `الرصيد الحالي للصنف ${bi.name} أقل من كمية المرتجع`);
      lines.push({ bi, pr, qty });
      netMinor += roundHalfUp(qty * bi.cost * 100);
    }
    if (!lines.length) throw fail(400, 'اختر أصناف المرتجع');
    const taxRate = bill.taxEnabled ? n(bill.taxRate, 0) : 0;
    const taxReturnMinor = taxRate > 0 ? roundHalfUp((netMinor * taxRate) / 100) : 0;
    const amount = fromMinor(netMinor + taxReturnMinor);
    const taxReturn = fromMinor(taxReturnMinor);
    const supplier = bill.supplierId ? partyOf(bill.supplierId) : null;
    const mode = supplier && b.mode !== 'cash' ? 'credit' : 'cash';
    const method = b.method === 'bank' ? 'bank' : 'cash';
    let invValueMinor = 0;
    for (const { bi, pr, qty } of lines) { bi.returned = r3(bi.returned + qty); invValueMinor += roundHalfUp(qty * (pr ? pr.cost : bi.cost) * 100); if (pr) move(pr, 'purchase_return', -qty, { cost: bi.cost, ref: 'B-' + bill.no, by }); }
    const invValue = fromMinor(invValueMinor);
    const variance = fromMinor(netMinor - invValueMinor);
    const rid = crypto.randomUUID();
    /** @type {Array<{ accountCode: string, debit?: number, credit?: number }>} */
    const jl = [mode === 'credit' ? { accountCode: CODES.AP, debit: amount } : { accountCode: cashAcc(method), debit: amount }, { accountCode: CODES.INV, credit: invValue }];
    if (taxReturn > 0) jl.push({ accountCode: CODES.TAX_INPUT, credit: taxReturn });
    if (variance > 0) jl.push({ accountCode: CODES.SHRINK, credit: variance }); else if (variance < 0) jl.push({ accountCode: CODES.SHRINK, debit: -variance });
    const j = post({ ref: 'billret:' + rid, type: 'purchase.return', memo: 'مرتجع مشتريات على فاتورة #' + bill.no, docNo: bill.no, partyId: supplier?.id || null, by, at: effectiveAt, lines: jl });
    if (supplier && mode === 'credit') ledger(supplier, 'return', -amount, { ref: 'B-' + bill.no, note: 'مرتجع مشتريات', by, at: effectiveAt, journalNo: j?.no });
    bill.returns.push({ id: rid, at: effectiveAt, amount, taxReturn, mode, items: lines.map((l) => ({ productId: l.bi.productId, qty: l.qty })) });
    recordAudit(data, { action: 'purchase.return', entity: 'purchase', entityId: bill.id, actor: by, after: { amount, taxReturn, mode } });
    return bill;
  }

  function addExpense(b, by) {
    ensure();
    const a = acc(b.category);
    if (!a || a.type !== 'expense' || a.code === CODES.COGS) throw fail(400, 'اختر بند مصروف صحيح');
    const amount = r2(normDigits(b.amount));
    if (!(amount > 0)) throw fail(400, 'المبلغ لازم يكون أكبر من صفر');
    const method = b.method === 'bank' ? 'bank' : 'cash';
    const ex = { id: crypto.randomUUID(), no: nextSeq('expense'), category: a.code, categoryName: a.name, amount, method, payee: clean(b.payee, 80), note: clean(b.note, 200), at: b.at ? new Date(b.at).toISOString() : new Date().toISOString(), by, voided: false };
    const j = post({ ref: 'exp:' + ex.id, type: 'expense', memo: `مصروف: ${a.name}${ex.payee ? ' — ' + ex.payee : ''}`, docNo: ex.no, by, at: ex.at, lines: [{ accountCode: a.code, debit: amount }, { accountCode: cashAcc(method), credit: amount }] });
    ex.journalNo = j?.no;
    data.expenses.unshift(ex);
    recordAudit(data, { action: 'expense.create', entity: 'expense', entityId: ex.id, actor: by, after: { amount, category: a.code } });
    return ex;
  }

  function voidExpense(id, by, at = null) {
    const ex = data.expenses.find((x) => x.id === id);
    if (!ex) throw fail(404, 'غير موجود');
    if (ex.voided) throw fail(409, 'ملغي بالفعل');
    const effectiveAt = at || new Date().toISOString();
    post({ ref: 'expvoid:' + ex.id, type: 'expense.void', memo: 'إلغاء مصروف #' + ex.no, docNo: ex.no, by, at: effectiveAt, lines: [{ accountCode: cashAcc(ex.method), debit: ex.amount }, { accountCode: ex.category, credit: ex.amount }] });
    ex.voided = true; ex.voidedAt = effectiveAt;
    recordAudit(data, { action: 'expense.void', entity: 'expense', entityId: ex.id, actor: by, after: { amount: ex.amount } });
    return ex;
  }

  function equity(b, by) {
    const amount = r2(normDigits(b.amount));
    if (!(amount > 0)) throw fail(400, 'المبلغ لازم يكون أكبر من صفر');
    const method = b.method === 'bank' ? 'bank' : 'cash';
    const isDraw = b.kind === 'draw';
    if (!isDraw && b.kind !== 'capital') throw fail(400, 'نوع غير صحيح');
    const at = b.at ? new Date(b.at).toISOString() : undefined;
    return post({ type: isDraw ? 'equity.draw' : 'equity.capital', memo: (isDraw ? 'مسحوبات المالك' : 'إضافة رأس مال') + (b.note ? ' — ' + clean(b.note, 100) : ''), by, at, lines: isDraw ? [{ accountCode: CODES.DRAW, debit: amount }, { accountCode: cashAcc(method), credit: amount }] : [{ accountCode: cashAcc(method), debit: amount }, { accountCode: CODES.CAPITAL, credit: amount }] });
  }

  function postStockCount(refId, diffValue, by) {
    const v = r2(diffValue);
    if (!v) return null;
    return post({ ref: 'count:' + refId + ':' + Math.random().toString(36).slice(2, 6), type: 'stock.count', memo: v > 0 ? 'زيادة جرد' : 'عجز جرد', by, lines: v > 0 ? [{ accountCode: CODES.INV, debit: v }, { accountCode: CODES.SHRINK, credit: v }] : [{ accountCode: CODES.SHRINK, debit: -v }, { accountCode: CODES.INV, credit: -v }] });
  }

  function postOpeningStock(pr, qty, by) {
    const v = r2(qty * pr.cost);
    if (v <= 0) return null;
    return post({ ref: 'open-stock:' + pr.id + ':' + Date.now() + ':' + Math.random().toString(36).slice(2, 6), type: 'stock.opening', memo: 'مخزون افتتاحي — ' + pr.name, by, lines: [{ accountCode: CODES.INV, debit: v }, { accountCode: CODES.CAPITAL, credit: v }] });
  }

  const reports = createBooksReports({ data, CODES, ensure, acc, partyOf, signed, post, recordAudit, clean, dayOf, today, fail });
  const handle = createBooksRouter({
    data, CODES, ensure, acc, partyOf, post,
    createParty, updateParty, partyPayment, partyAdjust,
    newBill, receiveBill, purchaseReturn, addExpense, voidExpense, equity,
    reports, recordAudit, clean, normDigits, save, send, readJson,
  });

  return {
    ensure, post, rebuildBalances, prepareSale, postSale, postRefund,
    newBill, receiveBill, createParty, partyPayment, partyAdjust,
    postStockCount, postOpeningStock, addExpense,
    trialBalance: reports.trialBalance,
    incomeStatement: reports.incomeStatement,
    balanceSheet: reports.balanceSheet,
    health: reports.health,
    reconcile: reports.reconcile,
    aging: reports.aging,
    dashboard: reports.dashboard,
    listParties: reports.listParties,
    handle,
    cashbookNet: (fromIso, toIso) => reports.cashNet(fromIso, toIso),
  };
}
