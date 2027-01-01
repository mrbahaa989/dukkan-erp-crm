// Accounting reports, control-account health/reconciliation, CRM segmentation & dashboard.
// Uses single-pass aggregation and Map indexes to stay fast as ledger volume grows.
import crypto from 'node:crypto';
import { round2 as r2, round3 as r3, toMinor, fromMinor } from './money.js';

const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const EPS = 0.009;

export function createBooksReports({
  data,
  CODES,
  ensure,
  acc,
  partyOf,
  signed,
  post,
  recordAudit,
  clean,
  dayOf,
  today,
  fail,
}) {
  const inRange = (iso, from, to) => {
    const d = dayOf(iso);
    return (!from || d >= from) && (!to || d <= to);
  };
  const signedMinor = (a, dMinor, cMinor) => (a.normalSide === 'credit' ? cMinor - dMinor : dMinor - cMinor);
  const signedBal = (a, t) => (t ? fromMinor(signedMinor(a, t.d, t.c)) : 0);

  function totalsByAccount({ from = '', to = '', before = false } = {}) {
    const m = new Map();
    for (const j of data.journalEntries) {
      const d = dayOf(j.date);
      if (before ? !(d < from) : (from && d < from) || (to && d > to)) continue;
      for (const l of j.lines) {
        const t = m.get(l.accountCode) || { d: 0, c: 0 };
        t.d += toMinor(n(l.debit));
        t.c += toMinor(n(l.credit));
        m.set(l.accountCode, t);
      }
    }
    return m;
  }

  function trialBalance(to = '') {
    ensure();
    const m = totalsByAccount({ to });
    let tdMinor = 0,
      tcMinor = 0;
    const rows = data.accounts
      .slice()
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((a) => {
        const t = m.get(a.code) || { d: 0, c: 0 };
        const netMinor = t.d - t.c;
        const debitMinor = netMinor > 0 ? netMinor : 0;
        const creditMinor = netMinor < 0 ? -netMinor : 0;
        tdMinor += debitMinor;
        tcMinor += creditMinor;
        return {
          code: a.code,
          name: a.name,
          type: a.type,
          debit: fromMinor(debitMinor),
          credit: fromMinor(creditMinor),
          balance: signedBal(a, t),
        };
      })
      .filter((r) => r.debit || r.credit || ['asset', 'liability'].includes(r.type));
    return { rows, totalDebit: fromMinor(tdMinor), totalCredit: fromMinor(tcMinor), balanced: tdMinor === tcMinor };
  }

  function incomeStatement(from = '', to = '') {
    ensure();
    const m = totalsByAccount({ from, to });
    const rev = [],
      exp = [];
    for (const a of data.accounts) {
      const t = m.get(a.code);
      if (!t) continue;
      if (a.type === 'revenue') {
        const amountMinor = t.c - t.d;
        if (amountMinor) rev.push({ code: a.code, name: a.name, amount: fromMinor(amountMinor) });
      }
      if (a.type === 'expense') {
        const amountMinor = t.d - t.c;
        if (amountMinor) exp.push({ code: a.code, name: a.name, amount: fromMinor(amountMinor) });
      }
    }
    const totalRevenueMinor = rev.reduce((s, x) => s + toMinor(x.amount), 0);
    const cogsMinor = toMinor(exp.find((x) => x.code === CODES.COGS)?.amount || 0);
    const opex = exp.filter((x) => x.code !== CODES.COGS);
    const totalOpexMinor = opex.reduce((s, x) => s + toMinor(x.amount), 0);
    const grossProfitMinor = totalRevenueMinor - cogsMinor;
    const netIncomeMinor = grossProfitMinor - totalOpexMinor;
    const totalRevenue = fromMinor(totalRevenueMinor);
    return {
      from,
      to,
      revenues: rev,
      totalRevenue,
      cogs: fromMinor(cogsMinor),
      grossProfit: fromMinor(grossProfitMinor),
      expenses: opex,
      totalExpenses: fromMinor(totalOpexMinor),
      netIncome: fromMinor(netIncomeMinor),
      margin: totalRevenueMinor ? r2((netIncomeMinor / totalRevenueMinor) * 100) : 0,
    };
  }

  function balanceSheet(to = '') {
    ensure();
    const m = totalsByAccount({ to });
    /** @type {{ asset: any[], liability: any[], equity: any[] }} */
    const grp = { asset: [], liability: [], equity: [] };
    let profitMinor = 0;
    for (const a of data.accounts) {
      const t = m.get(a.code);
      if (!t) continue;
      if (a.type === 'revenue') profitMinor += t.c - t.d;
      else if (a.type === 'expense') profitMinor -= t.d - t.c;
      else {
        const amountMinor = (t.d - t.c) * (a.type === 'asset' ? 1 : -1);
        if (amountMinor) grp[a.type].push({ code: a.code, name: a.name, amount: fromMinor(amountMinor) });
      }
    }
    grp.equity.push({ code: '—', name: 'أرباح (خسائر) الفترة المحتجزة', amount: fromMinor(profitMinor) });
    const sumMinor = (arr) => arr.reduce((s, x) => s + toMinor(x.amount), 0);
    const assetsMinor = sumMinor(grp.asset),
      liabilitiesMinor = sumMinor(grp.liability),
      eqMinor = sumMinor(grp.equity);
    return {
      to,
      assets: grp.asset,
      liabilities: grp.liability,
      equity: grp.equity,
      totalAssets: fromMinor(assetsMinor),
      totalLiabilities: fromMinor(liabilitiesMinor),
      totalEquity: fromMinor(eqMinor),
      balanced: assetsMinor === liabilitiesMinor + eqMinor,
    };
  }

  function generalLedger(code, from = '', to = '') {
    const a = acc(code);
    if (!a) throw fail(404, 'الحساب غير موجود');
    const prior = totalsByAccount({ from, before: true });
    let runMinor = from ? signedMinor(a, prior.get(a.code)?.d || 0, prior.get(a.code)?.c || 0) : 0;
    const opening = fromMinor(runMinor);
    const rows = [];
    const sorted = data.journalEntries
      .slice()
      .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.no - y.no));
    for (const j of sorted) {
      if (!inRange(j.date, from, to)) continue;
      for (const l of j.lines)
        if (l.accountCode === a.code) {
          runMinor += signedMinor(a, toMinor(n(l.debit)), toMinor(n(l.credit)));
          rows.push({
            no: j.no,
            date: j.date,
            memo: j.memo,
            type: j.refType,
            debit: l.debit,
            credit: l.credit,
            balance: fromMinor(runMinor),
          });
        }
    }
    return { account: a, opening, rows, closing: fromMinor(runMinor) };
  }

  function vatReport(from = '', to = '') {
    const m = totalsByAccount({ from, to });
    const tax = m.get(CODES.TAX) || { d: 0, c: 0 };
    const inputTax = CODES.TAX_INPUT ? m.get(CODES.TAX_INPUT) || { d: 0, c: 0 } : { d: 0, c: 0 };
    const rev = m.get(CODES.REV) || { d: 0, c: 0 };
    const ret = m.get(CODES.RETURNS) || { d: 0, c: 0 };
    const taxableSales = fromMinor(rev.c - rev.d - (ret.d - ret.c));
    const outputTaxNetMinor = tax.c - tax.d;
    const inputTaxNetMinor = inputTax.d - inputTax.c;
    return {
      from,
      to,
      taxableSales,
      taxCollected: fromMinor(tax.c),
      taxReturned: fromMinor(tax.d),
      outputTaxDue: fromMinor(outputTaxNetMinor),
      inputTaxPaid: fromMinor(inputTax.d),
      inputTaxReturned: fromMinor(inputTax.c),
      inputTaxNet: fromMinor(inputTaxNetMinor),
      netTaxDue: fromMinor(outputTaxNetMinor - inputTaxNetMinor),
      rate: n(data.settings.taxRate),
    };
  }

  function aging(type) {
    const now = Date.now();
    // Single-pass group of ledgerEntries by partyId (avoids O(P*E) scans)
    const entriesByParty = new Map();
    for (const e of data.ledgerEntries) {
      let arr = entriesByParty.get(e.partyId);
      if (!arr) {
        arr = [];
        entriesByParty.set(e.partyId, arr);
      }
      arr.push(e);
    }
    const rows = [];
    for (const p of data.parties) {
      if (p.type !== type || p.active === false || !(p.balance > EPS)) continue;
      const entries = (entriesByParty.get(p.id) || []).slice().reverse();
      let credits = 0;
      const debits = [];
      for (const e of entries) {
        if (e.delta < 0) credits += -e.delta;
        else if (e.delta > 0) debits.push(e);
      }
      credits = r2(credits);
      const buckets = { current: 0, d30: 0, d60: 0, d90: 0 };
      for (const e of debits) {
        let open = e.delta;
        const used = Math.min(open, credits);
        open = r2(open - used);
        credits = r2(credits - used);
        if (open <= 0) continue;
        const days = Math.floor((now - Date.parse(e.at)) / 864e5);
        if (days <= 30) buckets.current += open;
        else if (days <= 60) buckets.d30 += open;
        else if (days <= 90) buckets.d60 += open;
        else buckets.d90 += open;
      }
      rows.push({
        id: p.id,
        name: p.name,
        phone: p.phone,
        balance: p.balance,
        current: r2(buckets.current),
        d30: r2(buckets.d30),
        d60: r2(buckets.d60),
        d90: r2(buckets.d90),
      });
    }
    rows.sort((a, b) => b.balance - a.balance);
    return { type, rows, total: r2(rows.reduce((s, x) => s + x.balance, 0)) };
  }

  function cashbook(from = '', to = '') {
    const prior = totalsByAccount({ from, before: true });
    const sorted = data.journalEntries
      .slice()
      .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.no - y.no));
    const cashAccObj = acc(CODES.CASH);
    const bankAccObj = acc(CODES.BANK);
    /** @type {Record<string, { key: string, name: string, opening: number, run: number, rows: any[], totalIn: number, totalOut: number }>} */
    const state = {
      [CODES.CASH]: {
        key: 'cash',
        name: cashAccObj.name,
        opening: from ? signedBal(cashAccObj, prior.get(CODES.CASH)) : 0,
        run: from ? signedBal(cashAccObj, prior.get(CODES.CASH)) : 0,
        rows: [],
        totalIn: 0,
        totalOut: 0,
      },
      [CODES.BANK]: {
        key: 'bank',
        name: bankAccObj.name,
        opening: from ? signedBal(bankAccObj, prior.get(CODES.BANK)) : 0,
        run: from ? signedBal(bankAccObj, prior.get(CODES.BANK)) : 0,
        rows: [],
        totalIn: 0,
        totalOut: 0,
      },
    };
    for (const j of sorted) {
      if (!inRange(j.date, from, to)) continue;
      for (const l of j.lines) {
        const s = state[l.accountCode];
        if (!s) continue;
        const din = n(l.debit);
        const dout = n(l.credit);
        s.run = r2(s.run + din - dout);
        s.totalIn += din;
        s.totalOut += dout;
        s.rows.push({ no: j.no, date: j.date, memo: j.memo, in: l.debit, out: l.credit, balance: s.run });
      }
    }
    return {
      cash: {
        name: state[CODES.CASH].name,
        opening: state[CODES.CASH].opening,
        rows: state[CODES.CASH].rows,
        closing: state[CODES.CASH].run,
        totalIn: r2(state[CODES.CASH].totalIn),
        totalOut: r2(state[CODES.CASH].totalOut),
      },
      bank: {
        name: state[CODES.BANK].name,
        opening: state[CODES.BANK].opening,
        rows: state[CODES.BANK].rows,
        closing: state[CODES.BANK].run,
        totalIn: r2(state[CODES.BANK].totalIn),
        totalOut: r2(state[CODES.BANK].totalOut),
      },
    };
  }

  function health() {
    ensure();
    const tb = trialBalance();
    const bal = (code) => r2(acc(code)?.balance || 0);
    let arSum = 0,
      apSum = 0;
    for (const p of data.parties) {
      if (p.type === 'customer') arSum += n(p.balance);
      else if (p.type === 'supplier') apSum += n(p.balance);
    }
    arSum = r2(arSum);
    apSum = r2(apSum);
    const invValue = r2(data.products.reduce((s, p) => s + n(p.stock) * n(p.cost), 0));
    const checks = [
      {
        key: 'trial',
        label: 'ميزان المراجعة متوازن (مدين = دائن)',
        ok: tb.balanced,
        ledger: tb.totalDebit,
        other: tb.totalCredit,
        fixable: false,
      },
      {
        key: 'ar',
        label: 'حساب العملاء = مجموع أرصدة العملاء',
        ok: Math.abs(bal(CODES.AR) - arSum) <= EPS,
        ledger: bal(CODES.AR),
        other: arSum,
        fixable: true,
      },
      {
        key: 'ap',
        label: 'حساب الموردين = مجموع أرصدة الموردين',
        ok: Math.abs(bal(CODES.AP) - apSum) <= EPS,
        ledger: bal(CODES.AP),
        other: apSum,
        fixable: true,
      },
      {
        key: 'inv',
        label: 'حساب المخزون = قيمة المخزون (الكمية × التكلفة)',
        ok: Math.abs(bal(CODES.INV) - invValue) <= Math.max(1, Math.abs(invValue) * 0.005),
        ledger: bal(CODES.INV),
        other: invValue,
        fixable: true,
      },
    ];
    const bs = balanceSheet();
    checks.push({
      key: 'bs',
      label: 'الميزانية: الأصول = الخصوم + حقوق الملكية',
      ok: bs.balanced,
      ledger: bs.totalAssets,
      other: r2(bs.totalLiabilities + bs.totalEquity),
      fixable: false,
    });
    return { ok: checks.every((c) => c.ok), checks, entries: data.journalEntries.length };
  }

  function reconcile(by) {
    const out = [];
    const h = health();
    const adj = (key, memo, diff, lines) => {
      const j = post({ type: 'reconcile', memo, by, ref: null, lines });
      out.push({ key, diff, journal: j?.no });
    };
    for (const c of h.checks.filter((x) => !x.ok && x.fixable)) {
      const d = r2(c.other - c.ledger);
      const a = Math.abs(d);
      if (c.key === 'ar')
        adj(
          'ar',
          'تسوية حساب العملاء مع كشوف العملاء',
          d,
          d > 0
            ? [
                { accountCode: CODES.AR, debit: a },
                { accountCode: CODES.CAPITAL, credit: a },
              ]
            : [
                { accountCode: CODES.CAPITAL, debit: a },
                { accountCode: CODES.AR, credit: a },
              ]
        );
      if (c.key === 'ap')
        adj(
          'ap',
          'تسوية حساب الموردين مع كشوف الموردين',
          d,
          d > 0
            ? [
                { accountCode: CODES.CAPITAL, debit: a },
                { accountCode: CODES.AP, credit: a },
              ]
            : [
                { accountCode: CODES.AP, debit: a },
                { accountCode: CODES.CAPITAL, credit: a },
              ]
        );
      if (c.key === 'inv')
        adj(
          'inv',
          'تسوية حساب المخزون مع قيمة المخزون الفعلية',
          d,
          d > 0
            ? [
                { accountCode: CODES.INV, debit: a },
                { accountCode: CODES.CAPITAL, credit: a },
              ]
            : [
                { accountCode: CODES.SHRINK, debit: a },
                { accountCode: CODES.INV, credit: a },
              ]
        );
    }
    if (out.length) recordAudit(data, { action: 'books.reconcile', entity: 'books', actor: by, after: out });
    return out;
  }

  function salesIndex() {
    const idx = new Map();
    for (const s of data.sales) {
      if (s.refunded || !s.partyId) continue;
      const r = idx.get(s.partyId) || { count: 0, total: 0, last: null, first: null };
      r.count++;
      r.total = r2(r.total + s.total);
      if (!r.last || s.at > r.last) r.last = s.at;
      if (!r.first || s.at < r.first) r.first = s.at;
      idx.set(s.partyId, r);
    }
    return idx;
  }

  function segments(p, st, vipSet) {
    const tags = [];
    if (p.type !== 'customer') return tags;
    if (!st || !st.count) tags.push(p.stage === 'lead' ? 'عميل محتمل' : 'بدون مشتريات');
    else {
      const days = Math.floor((Date.now() - Date.parse(st.last)) / 864e5);
      if (vipSet.has(p.id)) tags.push('VIP');
      if (days <= 30) tags.push('نشط');
      else if (days > 60) tags.push('خامل');
      if (st.count === 1 && days <= 30) tags.push('جديد');
    }
    if (p.balance > EPS) tags.push('مديون');
    return tags;
  }

  function listParties({ type = '', q = '', segment = '' } = {}) {
    ensure();
    const idx = salesIndex();
    const buyers = data.parties
      .filter((p) => p.type === 'customer' && (idx.get(p.id)?.count || 0) >= 3)
      .sort((a, b) => idx.get(b.id).total - idx.get(a.id).total);
    const vipSet = new Set(buyers.slice(0, Math.max(1, Math.ceil(buyers.length * 0.1))).map((p) => p.id));
    const billsBy = new Map();
    for (const b of data.purchaseBills)
      if (b.status === 'received' && b.supplierId) {
        const r = billsBy.get(b.supplierId) || { count: 0, total: 0, last: null };
        r.count++;
        r.total = r2(r.total + b.total);
        if (!r.last || b.receivedAt > r.last) r.last = b.receivedAt;
        billsBy.set(b.supplierId, r);
      }
    const openTasks = new Map();
    for (const i of data.interactions)
      if (i.followUpAt && !i.done) openTasks.set(i.partyId, (openTasks.get(i.partyId) || 0) + 1);
    const ql = q.toLowerCase();
    let list = data.parties.filter(
      (p) =>
        (!type || p.type === type) &&
        p.active !== false &&
        (!ql ||
          p.name.toLowerCase().includes(ql) ||
          (p.phone || '').includes(ql) ||
          (p.code || '').toLowerCase().includes(ql))
    );
    list = list.map((p) => {
      const st = p.type === 'customer' ? idx.get(p.id) : billsBy.get(p.id);
      return {
        ...p,
        stats: st ? { count: st.count, total: st.total, last: st.last } : { count: 0, total: 0, last: null },
        segments: segments(p, p.type === 'customer' ? idx.get(p.id) : null, vipSet),
        openTasks: openTasks.get(p.id) || 0,
      };
    });
    if (segment) list = list.filter((p) => p.segments.includes(segment));
    return list.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }

  function partyDetail(id) {
    const p =
      listParties({ type: '', q: '' }).find((x) => x.id === id) ||
      (() => {
        const raw = partyOf(id);
        return raw ? { ...raw, stats: { count: 0, total: 0, last: null }, segments: [], openTasks: 0 } : null;
      })();
    if (!p) return null;
    const entries = data.ledgerEntries
      .filter((e) => e.partyId === id)
      .slice()
      .reverse();
    const docs =
      p.type === 'customer'
        ? data.sales
            .filter((s) => s.partyId === id)
            .slice(-50)
            .reverse()
            .map((s) => ({
              no: s.no,
              at: s.at,
              total: s.total,
              method: s.method,
              refunded: s.refunded,
              creditAmount: s.creditAmount || 0,
            }))
        : data.purchaseBills
            .filter((b) => b.supplierId === id)
            .slice(-50)
            .reverse()
            .map((b) => ({
              id: b.id,
              no: b.no,
              at: b.receivedAt || b.createdAt,
              total: b.total,
              paid: b.paid,
              status: b.status,
            }));
    const interactions = data.interactions
      .filter((i) => i.partyId === id)
      .slice()
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 100);
    return { party: p, ledger: entries.slice().reverse().slice(0, 300).reverse(), docs, interactions };
  }

  function addInteraction(b, by) {
    const p = partyOf(b.partyId);
    if (!p) throw fail(404, 'العميل غير موجود');
    const text = clean(b.text, 1000);
    if (!text) throw fail(400, 'اكتب ملاحظة أو نتيجة التواصل');
    const kind = ['call', 'visit', 'whatsapp', 'note', 'complaint', 'offer'].includes(b.kind) ? b.kind : 'note';
    const follow = /^\d{4}-\d{2}-\d{2}$/.test(b.followUpAt || '') ? b.followUpAt : null;
    const it = {
      id: crypto.randomUUID(),
      partyId: p.id,
      kind,
      text,
      by,
      at: new Date().toISOString(),
      followUpAt: follow,
      done: false,
      doneAt: null,
    };
    data.interactions.unshift(it);
    p.lastContactAt = it.at;
    if (data.interactions.length > 20000) data.interactions.length = 20000;
    return it;
  }

  function tasks() {
    const t = today();
    const partyMap = new Map(data.parties.map((p) => [p.id, p]));
    const rows = data.interactions
      .filter((i) => i.followUpAt && !i.done)
      .map((i) => {
        const p = partyMap.get(i.partyId);
        return {
          ...i,
          partyName: p?.name || '—',
          phone: p?.phone || '',
          overdue: i.followUpAt < t,
          today: i.followUpAt === t,
        };
      });
    return rows.sort((a, b) => a.followUpAt.localeCompare(b.followUpAt));
  }

  function dashboard() {
    ensure();
    const t = today();
    const month = t.slice(0, 7);
    const days = [...Array(7)].map((_, i) => dayOf(new Date(Date.now() - (6 - i) * 864e5).toISOString()));
    const per = Object.fromEntries(days.map((d) => [d, 0]));
    const top = {};
    let todayCount = 0;
    let todayTotal = 0;
    let todayVat = 0;
    let monthGross = 0;
    let monthVat = 0;
    for (const s of data.sales) {
      if (s.refunded) continue;
      const d = dayOf(s.at);
      if (d === t) {
        todayCount += 1;
        todayTotal += n(s.total);
        todayVat += n(s.tax);
      }
      if (d in per) per[d] = r2(per[d] + n(s.total));
      if (d.slice(0, 7) === month) {
        monthGross += n(s.total);
        monthVat += n(s.tax);
        for (const i of s.items) {
          const r = (top[i.productId] ||= { name: i.name, qty: 0, revenue: 0 });
          r.qty = r3(r.qty + i.qty);
          r.revenue = r2(r.revenue + i.qty * i.price);
        }
      }
    }
    const monthPL = incomeStatement(month + '-01', t);
    const todayPL = incomeStatement(t, t);
    const low = data.products.filter((p) => p.active !== false && p.minStock > 0 && p.stock <= p.minStock);
    const ar = aging('customer');
    const overdue = ar.rows.filter((r) => r.d30 + r.d60 + r.d90 > 0);
    const dueTasks = tasks().filter((x) => x.overdue || x.today);
    const h = health();
    const expiryCutoff = dayOf(new Date(Date.now() + 14 * 864e5).toISOString());
    const soon = (data.batches || []).filter(
      (b) => b.expiryDate && n(b.qty ?? b.remaining ?? b.stock) > 0 && String(b.expiryDate).slice(0, 10) <= expiryCutoff
    );
    const alerts = [];
    if (!h.ok) alerts.push({ level: 'danger', text: 'الدفاتر فيها فروقات تحتاج مراجعة', href: '#accounting' });
    if (low.length) alerts.push({ level: 'warn', text: `${low.length} صنف قرب يخلص أو خلص`, href: '#products?low=1' });
    if (overdue.length)
      alerts.push({
        level: 'warn',
        text: `${overdue.length} عميل عليه مديونية متأخرة أكثر من 30 يوم`,
        href: '#customers?segment=مديون',
      });
    if (dueTasks.length)
      alerts.push({
        level: 'info',
        text: `${dueTasks.length} متابعة عملاء مستحقة النهاردة أو متأخرة`,
        href: '#customers?tab=tasks',
      });
    if (soon.length)
      alerts.push({ level: 'warn', text: `${soon.length} دفعة بضاعة تنتهي صلاحيتها خلال 14 يوم`, href: '#products' });
    const todayGross = r2(todayTotal);
    const todayVatR = r2(todayVat);
    const monthGrossR = r2(monthGross);
    const monthVatR = r2(monthVat);
    return {
      today: {
        count: todayCount,
        total: todayGross,
        grossTotal: todayGross,
        netRevenue: todayPL.totalRevenue,
        vatTotal: todayVatR,
        profit: todayPL.grossProfit,
      },
      month: {
        revenue: monthPL.totalRevenue,
        netRevenue: monthPL.totalRevenue,
        grossTotal: monthGrossR,
        vatTotal: monthVatR,
        grossProfit: monthPL.grossProfit,
        expenses: monthPL.totalExpenses,
        netIncome: monthPL.netIncome,
      },
      cash: r2(acc(CODES.CASH)?.balance || 0),
      bank: r2(acc(CODES.BANK)?.balance || 0),
      receivables: ar.total,
      payables: aging('supplier').total,
      inventoryValue: r2(acc(CODES.INV)?.balance || 0),
      lowStock: low.length,
      lowItems: low.slice(0, 6).map((p) => ({ id: p.id, name: p.name, stock: p.stock, min: p.minStock })),
      topDebtors: ar.rows.slice(0, 5),
      tasks: dueTasks.slice(0, 6),
      week: days.map((d) => ({ day: d, total: per[d] })),
      topProducts: Object.values(top)
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 5),
      alerts,
      booksOk: h.ok,
      productsCount: data.products.filter((p) => p.active !== false).length,
      salesCount: data.sales.length,
      customersCount: data.parties.filter((p) => p.type === 'customer' && p.active !== false).length,
      suppliersCount: data.parties.filter((p) => p.type === 'supplier' && p.active !== false).length,
    };
  }

  function cashNet(fromIso, toIso) {
    const a = Date.parse(fromIso) || 0,
      b = Date.parse(toIso) || Date.now();
    let netMinor = 0;
    for (const j of data.journalEntries) {
      const t = Date.parse(j.date);
      if (t < a || t > b) continue;
      for (const l of j.lines) if (l.accountCode === CODES.CASH) netMinor += toMinor(n(l.debit)) - toMinor(n(l.credit));
    }
    return fromMinor(netMinor);
  }

  return {
    inRange,
    totalsByAccount,
    trialBalance,
    incomeStatement,
    balanceSheet,
    generalLedger,
    vatReport,
    aging,
    cashbook,
    health,
    reconcile,
    listParties,
    partyDetail,
    addInteraction,
    tasks,
    dashboard,
    cashNet,
  };
}
