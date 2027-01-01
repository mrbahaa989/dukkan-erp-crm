import crypto from 'node:crypto';
import { round2 as r2 } from './money.js';

export function ensureAuditAndShifts(data) {
  if (!Array.isArray(data.auditLogs)) data.auditLogs = [];
  if (!Array.isArray(data.shifts)) data.shifts = [];
}

/**
 * @param {any} data
 * @param {{ action: any, entity: any, entityId?: any, actor?: string, before?: any, after?: any, meta?: any }} opts
 */
export function recordAudit(data, { action, entity, entityId = null, actor = 'system', before = null, after = null, meta = null }) {
  ensureAuditAndShifts(data);
  const prev = data.auditLogs[0];
  const prevHash = prev?.hash || 'GENESIS';
  const entry = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    action: String(action || ''),
    entity: String(entity || ''),
    entityId: entityId == null ? null : String(entityId),
    actor: String(actor || 'system'),
    before,
    after,
    meta,
    prevHash,
  };
  entry.hash = crypto.createHash('sha256').update(JSON.stringify({
    prevHash: entry.prevHash,
    id: entry.id,
    at: entry.at,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    actor: entry.actor,
    after: entry.after,
  })).digest('hex');
  data.auditLogs.unshift(entry);
  if (data.auditLogs.length > 5000) data.auditLogs.length = 5000;
  return entry;
}

/** Verify integrity of chained audit log entries (detects tampering or silent deletion). */
export function verifyAuditChain(data) {
  ensureAuditAndShifts(data);
  const logs = data.auditLogs;
  let checked = 0;
  for (let i = 0; i < logs.length; i++) {
    const e = logs[i];
    if (!e || !e.hash) continue; // skip legacy unchained entries
    checked += 1;
    const expected = crypto.createHash('sha256').update(JSON.stringify({
      prevHash: e.prevHash || 'GENESIS',
      id: e.id,
      at: e.at,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId,
      actor: e.actor,
      after: e.after,
    })).digest('hex');
    if (expected !== e.hash) {
      return { ok: false, checked, brokenAtId: e.id, brokenAt: e.at, reason: 'تم اكتشاف تعديل في محتوى سجل المراجعة.' };
    }
    const older = logs[i + 1];
    if (older && older.hash && e.prevHash !== older.hash) {
      return { ok: false, checked, brokenAtId: e.id, brokenAt: e.at, reason: 'تم اكتشاف انقطاع في تسلسل سجل المراجعة.' };
    }
  }
  return { ok: true, checked, total: logs.length };
}

/** @param {any} data @param {string | null} [openedBy] */
export function findOpenShift(data, openedBy = null) {
  ensureAuditAndShifts(data);
  if (openedBy) {
    const byUser = data.shifts.find((s) => s.status === 'open' && s.openedBy === openedBy);
    if (byUser) return byUser;
  }
  return data.shifts.find((s) => s.status === 'open') || null;
}

export function openShift(data, { openingCash = 0, note = '', actor = 'owner' }) {
  ensureAuditAndShifts(data);
  const existing = findOpenShift(data, actor);
  if (existing) {
    return { error: 'Shift is already open', shift: existing };
  }
  const cash = r2(openingCash);
  if (!Number.isFinite(cash) || cash < 0) {
    return { error: 'Invalid opening cash amount' };
  }
  const shift = {
    id: crypto.randomUUID(),
    no: data.shifts.length + 1,
    status: 'open',
    openedBy: actor,
    openedAt: new Date().toISOString(),
    openingCash: cash,
    note: String(note || '').trim().slice(0, 200),
    closedBy: null,
    closedAt: null,
    closingCash: null,
    expectedCash: null,
    variance: null,
    closeNote: '',
  };
  data.shifts.unshift(shift);
  recordAudit(data, {
    action: 'shift.open',
    entity: 'shift',
    entityId: shift.id,
    actor,
    after: { id: shift.id, no: shift.no, openingCash: shift.openingCash },
  });
  return { shift };
}

export function calculateShiftBreakdown(data, shift) {
  const fromTime = Date.parse(shift.openedAt) || 0;
  const toTime = shift.closedAt ? (Date.parse(shift.closedAt) || Date.now()) : Date.now();
  let invoiceCount = 0;
  let refundCount = 0;
  let cashSales = 0;
  let cashRefunds = 0;
  let cardSales = 0;
  let walletSales = 0;
  let instapaySales = 0;
  let transferSales = 0;
  let creditSales = 0;
  let cashExpenses = 0;

  const addBucket = (m, amt) => {
    if (m === 'cash') cashSales += amt;
    else if (m === 'card') cardSales += amt;
    else if (m === 'wallet') walletSales += amt;
    else if (m === 'instapay') instapaySales += amt;
    else if (m === 'transfer') transferSales += amt;
    else if (m === 'credit') creditSales += amt;
    else cashSales += amt;
  };

  for (const sale of data.sales || []) {
    if (sale.refunded) {
      const refundTime = Date.parse(sale.refundedAt) || 0;
      if (refundTime < fromTime || refundTime > toTime) continue;
    } else {
      const t = Date.parse(sale.at) || 0;
      if (t < fromTime || t > toTime) continue;
    }
    const tot = Number(sale.total) || 0;
    const m = String(sale.method || 'cash');
    if (sale.refunded) {
      refundCount += 1;
      if (Array.isArray(sale.payments) && sale.payments.length > 0) {
        for (const pm of sale.payments) if (pm.method === 'cash') cashRefunds += Number(pm.amount) || 0;
      } else if (m === 'cash') {
        cashRefunds += tot;
      } else if (m === 'credit' && Number(sale.paid) > 0) {
        cashRefunds += Number(sale.paid) || 0;
      }
    } else {
      invoiceCount += 1;
      if (Array.isArray(sale.payments) && sale.payments.length > 0) {
        for (const pm of sale.payments) addBucket(pm.method, Number(pm.amount) || 0);
      } else if (m === 'credit') {
        const down = Number(sale.paid) || 0;
        const cr = Number(sale.creditAmount ?? Math.max(0, tot - down)) || 0;
        if (down > 0) cashSales += down;
        if (cr > 0) creditSales += cr;
      } else {
        addBucket(m, tot);
      }
    }
  }
  for (const exp of data.expenses || []) {
    if (exp.voided) continue;
    const t = Date.parse(exp.at || exp.date || '') || 0;
    if (t < fromTime || t > toTime) continue;
    if ((exp.method || 'cash') === 'cash') cashExpenses += Number(exp.amount) || 0;
  }
  const openingCash = r2(shift.openingCash || 0);
  const expectedCash = calculateShiftExpectedCash(data, shift);
  return {
    openingCash,
    invoiceCount,
    refundCount,
    cashSales: r2(cashSales),
    cashRefunds: r2(cashRefunds),
    cardSales: r2(cardSales),
    walletSales: r2(walletSales),
    instapaySales: r2(instapaySales),
    transferSales: r2(transferSales),
    creditSales: r2(creditSales),
    cashExpenses: r2(cashExpenses),
    totalSales: r2(cashSales + cardSales + walletSales + instapaySales + transferSales + creditSales),
    expectedCash,
    closingCash: shift.closingCash == null ? null : r2(shift.closingCash),
    variance: shift.variance == null ? null : r2(shift.variance),
  };
}

export function calculateShiftExpectedCash(data, shift) {
  const fromTime = Date.parse(shift.openedAt) || 0;
  const toTime = shift.closedAt ? (Date.parse(shift.closedAt) || Date.now()) : Date.now();
  if (data.booksEnabledAt && shift.openedAt >= data.booksEnabledAt && Array.isArray(data.journalEntries)) {
    let net = 0;
    for (const j of data.journalEntries) {
      const at = Date.parse(j.date) || 0;
      if (at < fromTime || at > toTime) continue;
      for (const l of j.lines) if (l.accountCode === '1010') net += (Number(l.debit) || 0) - (Number(l.credit) || 0);
    }
    return r2((Number(shift.openingCash) || 0) + net);
  }
  let cashSales = 0;
  let cashRefunds = 0;
  let cashExpenses = 0;

  for (const sale of data.sales || []) {
    const transactionTime = sale.refunded
      ? (Date.parse(sale.refundedAt) || 0)
      : (Date.parse(sale.at) || 0);
    if (transactionTime < fromTime || transactionTime > toTime) continue;
    let cashSlice = 0;
    if (Array.isArray(sale.payments) && sale.payments.length > 0) {
      for (const pm of sale.payments) if (pm.method === 'cash') cashSlice += Number(pm.amount) || 0;
    } else if ((sale.method || 'cash') === 'cash') {
      cashSlice = Number(sale.total) || 0;
    } else if (sale.method === 'credit' && Number(sale.paid) > 0) {
      cashSlice = Number(sale.paid) || 0;
    }
    if (!(cashSlice > 0)) continue;
    if (sale.refunded) cashRefunds += cashSlice;
    else cashSales += cashSlice;
  }
  for (const exp of data.expenses || []) {
    if (exp.voided) continue;
    const t = Date.parse(exp.at || exp.date || '') || 0;
    if (t < fromTime || t > toTime) continue;
    if ((exp.method || 'cash') === 'cash') cashExpenses += Number(exp.amount) || 0;
  }
  return r2((Number(shift.openingCash) || 0) + cashSales - cashRefunds - cashExpenses);
}

export function closeShift(data, { shiftId = null, closingCash = 0, note = '', actor = 'owner' }) {
  ensureAuditAndShifts(data);
  const shift = shiftId
    ? data.shifts.find((s) => s.id === shiftId && s.status === 'open')
    : findOpenShift(data, actor) || findOpenShift(data);

  if (!shift) {
    return { error: 'No open shift found' };
  }
  const counted = r2(closingCash);
  if (!Number.isFinite(counted) || counted < 0) {
    return { error: 'Invalid closing cash amount' };
  }

  const before = { ...shift };
  const expectedCash = calculateShiftExpectedCash(data, shift);
  const variance = r2(counted - expectedCash);
  const cleanNote = String(note || '').trim().slice(0, 200);
  if (Math.abs(variance) > 0.009 && !cleanNote) {
    return { error: 'Variance requires a closing reason' };
  }

  shift.status = 'closed';
  shift.closedBy = actor;
  shift.closedAt = new Date().toISOString();
  shift.closingCash = counted;
  shift.expectedCash = expectedCash;
  shift.variance = variance;
  shift.closeNote = cleanNote;

  recordAudit(data, {
    action: 'shift.close',
    entity: 'shift',
    entityId: shift.id,
    actor,
    before,
    after: {
      status: shift.status,
      closingCash: shift.closingCash,
      expectedCash: shift.expectedCash,
      variance: shift.variance,
    },
  });

  return { shift };
}
