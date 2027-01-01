import { hourIn } from './day.js';
// Core POS sales execution, FEFO batch consumption, loyalty redemption,
// integer-piaster totals, and sales reporting engine extracted from src/app.js.
import crypto from 'node:crypto';
import { findOpenShift, recordAudit } from './audit-shifts.js';
import { postJson } from './net-safety.js';
import { ensureSaleToken, evaluateCoupon } from './commerce.js';
import { getEffectivePrice, normalizeSalePayments } from './growth-suite.js';
import { ensureWarehouses, getWarehouseStock, setWarehouseStock } from './warehouses.js';
import { round2, round3, computeTotals, sumMoney, computeItemsCost, multiplyToMinor, fromMinor, PIASTER_SCALE } from './money.js';


export function createPosEngine({ data, clean, normDigits, save, product, move, books, dayOf, today, tz, allowLocalWebhook = false, onSaleCreated = null, onWebhookEvent = null }) {
  function totalsFor(items, discount) {
    const t = computeTotals(items, discount, {
      taxRate: Number(data.settings.taxRate) || 0,
      taxIncluded: data.settings.taxIncluded !== false,
    });
    return { subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total };
  }

  /**
   * @param {any} targetData
   * @param {{ productId?: string, qty?: number, warehouseId?: string|null }} [opts]
   */
  function consumeBatchFEFO(targetData, { productId, qty, warehouseId = null } = {}) {
    const consumed = [];
    let remaining = Number(qty || 0);
    if (!targetData || !Array.isArray(targetData.batches) || remaining <= 0) return { consumed, remaining };
    const nowDay = today();
    const candidates = targetData.batches
      .filter((b) => {
        if (!b || b.productId !== productId) return false;
        if (warehouseId && b.warehouseId && b.warehouseId !== warehouseId) return false;
        const avail = Number(b.qty ?? b.remaining ?? b.stock ?? 0);
        if (!(avail > 0)) return false;
        if (b.expiryDate && String(b.expiryDate).slice(0, 10) < nowDay) return false;
        return true;
      })
      .sort((a, b) => String(a.expiryDate || '9999-12-31').localeCompare(String(b.expiryDate || '9999-12-31')));

    for (const b of candidates) {
      if (remaining <= 0) break;
      const key = 'qty' in b ? 'qty' : ('remaining' in b ? 'remaining' : 'stock');
      const avail = Number(b[key] || 0);
      const take = Math.min(avail, remaining);
      b[key] = round3(avail - take);
      remaining = round3(remaining - take);
      consumed.push({ batchId: b.id || b.batchNo || null, qty: take, expiryDate: b.expiryDate || null });
    }
    return { consumed, remaining };
  }

  const loyalty = () => ({
    on: Boolean(data.settings.loyaltyOn),
    earnEvery: Math.max(1, Number(data.settings.loyaltyEarnEvery) || 10),
    pointValue: Math.max(0.01, Number(data.settings.loyaltyPointValue) || 0.5),
  });

  function redeemFor(partyId, requested, payable) {
    const L = loyalty();
    const party = partyId ? data.parties.find((x) => x.id === partyId) : null;
    const want = Math.floor(Number(normDigits(requested)) || 0);
    if (!L.on || !party || want <= 0) return { points: 0, value: 0 };
    const points = Math.max(0, Math.min(want, Math.floor(Number(party.points) || 0), Math.floor(Math.max(0, payable) / L.pointValue)));
    return { points, value: round2(points * L.pointValue) };
  }

  function sell(b, by, opts = {}) {
    const s = data.settings;
    const lines = [];
    const deductions = [];
    const requiredByProduct = new Map();
    for (const it of Array.isArray(b.items) ? b.items : []) {
      const qty = round3(normDigits(it.qty));
      if (!(qty > 0)) return { error: 'Unknown product or quantity' };
      if (it.bundleId) {
        const bd = (data.bundles || []).find((x) => x.id === it.bundleId && x.active !== false);
        if (!bd) return { error: 'الباقة غير موجودة' };
        let bundleCostMinor = 0;
        for (const bi of bd.items || []) {
          const cp = product(bi.productId);
          const cQty = round3((Number(bi.qty) || 1) * qty);
          if (!cp) return { error: 'أحد أصناف الباقة غير موجود' };
          requiredByProduct.set(cp.id, round3((requiredByProduct.get(cp.id) || 0) + cQty));
          bundleCostMinor += multiplyToMinor(cQty, cp.cost || 0, PIASTER_SCALE);
          deductions.push({ productId: cp.id, qty: cQty, cost: cp.cost || 0 });
        }
        const unitCost = qty > 0 ? round2(fromMinor(bundleCostMinor) / qty) : 0;
        const price = it.price != null && (by === 'owner' || opts.trustedPrices) ? Math.max(0, round2(it.price)) : round2(bd.price);
        lines.push({ productId: `bundle:${bd.id}`, bundleId: bd.id, name: `باقة: ${bd.name}`, qty, price, cost: unitCost });
        continue;
      }
      const p = product(it.productId);
      if (!p) return { error: 'Unknown product or quantity' };
      requiredByProduct.set(p.id, round3((requiredByProduct.get(p.id) || 0) + qty));
      const price = it.price != null && (by === 'owner' || opts.trustedPrices) ? Math.max(0, round2(it.price)) : getEffectivePrice(p);
      lines.push({ productId: p.id, name: p.name, qty, price, cost: p.cost });
      deductions.push({ productId: p.id, qty, cost: p.cost });
    }
    if (!lines.length) return { error: 'The cart is empty' };
    if (!s.allowNegative) {
      for (const [productId, reqQty] of requiredByProduct) {
        const cp = product(productId);
        if (cp && reqQty > (Number(cp.stock) || 0) + 1e-9) {
          return { error: `Not enough stock: ${cp.name} (${cp.stock})`, code: 'stock', productId: cp.id };
        }
      }
    }
    const subRaw = totalsFor(lines, 0).subtotal;
    const baseDisc = Math.max(0, round2(normDigits(b.discount)));
    let couponDiscount = 0;
    /** @type {any} */
    let couponObj = null;
    if (b.couponCode) {
      const chk = evaluateCoupon(data, b.couponCode, Math.max(0, round2(subRaw - baseDisc)));
      if (!chk.valid) return { error: chk.error, code: 'coupon' };
      couponDiscount = Number(chk.discount || 0);
      couponObj = chk.coupon;
    }
    const rp = redeemFor(b.partyId, b.redeemPoints, Math.max(0, round2(subRaw - baseDisc - couponDiscount)));
    const t = totalsFor(lines, round2(baseDisc + couponDiscount + rp.value));

    const splitPrep = normalizeSalePayments(b, t.total, /** @type {any} */ ({
      lookupParty: (id) => (id ? data.parties.find((x) => x.id === id) : null),
    }));
    if (splitPrep && splitPrep.error) return { error: splitPrep.error, code: splitPrep.code || 'sale' };

    let prep;
    let method;
    let paid;
    let change;
    /** @type {any[] | null} */
    let paymentsArr = null;
    if (splitPrep) {
      method = splitPrep.method;
      paid = splitPrep.paid;
      change = splitPrep.change;
      paymentsArr = splitPrep.payments ?? null;
      prep = { partyId: splitPrep.partyId, creditAmount: splitPrep.creditAmount };
    } else {
      try { prep = books.prepareSale(b, t.total, by); } catch (e) { return { error: e.message, code: e.code || 'sale' }; }
      method = prep.method;
      paid = method === 'cash' ? Math.max(t.total, round2(b.paid ?? t.total)) : method === 'credit' ? prep.paid : t.total;
      change = method === 'cash' ? round2(paid - t.total) : 0;
    }
    const partyRec = prep.partyId ? data.parties.find((x) => x.id === prep.partyId) : null;
    const prevNextSale = s.nextSale;
    const prevSeq = data.meta?.seq ? { ...data.meta.seq } : null;
    const prevCouponUsed = couponObj ? couponObj.usedCount : undefined;
    const prevJeLen = Array.isArray(data.journalEntries) ? data.journalEntries.length : 0;
    const prevLeLen = Array.isArray(data.ledgerEntries) ? data.ledgerEntries.length : 0;
    const prevMvLen = Array.isArray(data.moves) ? data.moves.length : 0;
    const prevAuLen = Array.isArray(data.auditLogs) ? data.auditLogs.length : 0;
    const prevSlLen = Array.isArray(data.sales) ? data.sales.length : 0;
    const prevAccounts = Array.isArray(data.accounts) ? data.accounts.map((a) => [a, a.balance]) : [];
    const prevParty = partyRec ? { rec: partyRec, balance: partyRec.balance, points: partyRec.points, updatedAt: partyRec.updatedAt } : null;
    const seenProdIds = new Set();
    const prevProducts = [];
    for (const d of deductions) {
      if (seenProdIds.has(d.productId)) continue;
      seenProdIds.add(d.productId);
      const prObj = product(d.productId);
      if (prObj) prevProducts.push({ rec: prObj, stock: prObj.stock, warehouseStocks: prObj.warehouseStocks ? { ...prObj.warehouseStocks } : undefined });
    }
    const prevBatches = Array.isArray(data.batches)
      ? data.batches.filter((bt) => bt && seenProdIds.has(bt.productId)).map((bt) => ({ rec: bt, qty: bt.qty, remaining: bt.remaining, stock: bt.stock }))
      : [];
    const restoreSnapshot = () => {
      s.nextSale = prevNextSale;
      if (prevSeq && data.meta) data.meta.seq = { ...prevSeq };
      if (couponObj) couponObj.usedCount = prevCouponUsed;
      if (Array.isArray(data.journalEntries) && data.journalEntries.length > prevJeLen) data.journalEntries.length = prevJeLen;
      if (Array.isArray(data.ledgerEntries) && data.ledgerEntries.length > prevLeLen) data.ledgerEntries.splice(0, data.ledgerEntries.length - prevLeLen);
      if (Array.isArray(data.moves) && data.moves.length > prevMvLen) data.moves.length = prevMvLen;
      if (Array.isArray(data.auditLogs) && data.auditLogs.length > prevAuLen) data.auditLogs.splice(0, data.auditLogs.length - prevAuLen);
      if (Array.isArray(data.sales) && data.sales.length > prevSlLen) data.sales.length = prevSlLen;
      for (const [acc, bal] of prevAccounts) acc.balance = bal;
      if (prevParty) {
        prevParty.rec.balance = prevParty.balance;
        prevParty.rec.points = prevParty.points;
        prevParty.rec.updatedAt = prevParty.updatedAt;
      }
      for (const sp of prevProducts) {
        sp.rec.stock = sp.stock;
        if (sp.warehouseStocks !== undefined) sp.rec.warehouseStocks = { ...sp.warehouseStocks };
        else delete sp.rec.warehouseStocks;
      }
      for (const sb of prevBatches) {
        if ('qty' in sb.rec) sb.rec.qty = sb.qty;
        if ('remaining' in sb.rec) sb.rec.remaining = sb.remaining;
        if ('stock' in sb.rec) sb.rec.stock = sb.stock;
      }
    };
    /** @type {any} */
    const sale = {
      id: crypto.randomUUID(),
      no: s.nextSale++,
      items: lines,
      ...t,
      method,
      ...(paymentsArr ? { payments: paymentsArr } : {}),
      ...(prep.downPaymentMethod ? { downPaymentMethod: prep.downPaymentMethod } : {}),
      paid,
      change,
      creditAmount: prep.creditAmount,
      partyId: prep.partyId,
      customer: partyRec ? partyRec.name : clean(b.customer, 80),
      by,
      at: new Date().toISOString(),
      refunded: false,
      refundedAt: null,
      ...(couponObj ? { couponCode: couponObj.code, couponDiscount } : {}),
      ...(opts.channel ? { channel: opts.channel } : {}),
      ...(opts.orderNo ? { orderNo: opts.orderNo } : {}),
    };
    ensureSaleToken(sale);
    try {
      // Post accounting before inventory/customer mutations. Any failure below
      // is still recoverable through the snapshot guard.
      books.postSale(sale, by);
    } catch (err) {
      restoreSnapshot();
      return { error: err?.message || 'تعذر ترحيل الحسابات للفاتورة', code: err?.code || 'accounting', status: err?.status || 400 };
    }
    try {
      if (lines.some((l) => l.bundleId)) sale.stockDeductions = deductions;
    if (couponObj) couponObj.usedCount = Number(couponObj.usedCount || 0) + 1;

    const reqWhId = clean(b.warehouseId || '', 80);
    /** @type {any} */
    let validWh = null;
    if (reqWhId) {
      ensureWarehouses(data, data.settings?.lang);
      validWh = (data.warehouses || []).find((w) => w.id === reqWhId && w.active !== false) || null;
      if (validWh) sale.warehouseId = validWh.id;
    }

    const batchAllocations = [];
    for (const d of deductions) {
      const prObj = product(d.productId);
      if (validWh) {
        const curWh = getWarehouseStock(prObj, validWh.id);
        setWarehouseStock(prObj, validWh.id, round3(curWh - d.qty));
        data.moves.push({
          id: crypto.randomUUID(),
          productId: prObj.id,
          warehouseId: validWh.id,
          type: 'sale',
          qty: round3(-d.qty),
          cost: round2(d.cost),
          note: '',
          ref: String(sale.no),
          by,
          at: sale.at,
        });
        if (data.moves.length > 200_000) data.moves.splice(0, 20_000);
      } else {
        move(prObj, 'sale', -d.qty, { cost: d.cost, ref: String(sale.no), by });
      }
      const fefo = consumeBatchFEFO(data, { productId: d.productId, qty: d.qty, warehouseId: validWh?.id || b.warehouseId || null });
      if (fefo.consumed?.length) batchAllocations.push({ productId: d.productId, consumed: fefo.consumed });
    }
    const openShiftNow = findOpenShift(data, by);
    if (batchAllocations.length) sale.batches = batchAllocations;
    if (openShiftNow) sale.shiftId = openShiftNow.id;

    recordAudit(data, { action: 'sale.create', entity: 'sale', entityId: sale.id, actor: by, after: { no: sale.no, total: sale.total, method: sale.method, shiftId: sale.shiftId || null, itemsCount: lines.length } });
    const L = loyalty();
    if (L.on && sale.partyId) {
      const party = data.parties.find((x) => x.id === sale.partyId);
      if (party) {
        const earned = Math.floor(sale.total / L.earnEvery);
        party.points = Math.max(0, Math.floor(Number(party.points) || 0) - rp.points + earned);
        sale.pointsEarned = earned;
        sale.pointsRedeemed = rp.points;
        sale.pointsValue = rp.value;
      }
    }
    data.sales.push(sale);
    save({ catalog: false });
    opts.onUndo?.(restoreSnapshot); // lets the caller roll back if the write to disk fails
    if (typeof onSaleCreated === 'function') {
      try { /** @type {any} */ (onSaleCreated)(sale); } catch { /* non-blocking */ }
    }
    if (typeof onWebhookEvent === 'function') {
      try {
        /** @type {any} */ (onWebhookEvent)('sale.created', {
          saleId: sale.id, no: sale.no, total: sale.total, tax: sale.tax, method: sale.method,
          customer: sale.customer, warehouseId: sale.warehouseId || null, at: sale.at,
        });
      } catch { /* non-blocking */ }
    }
    if (s.webhookUrl) {
      postJson(
        s.webhookUrl,
        { event: 'order.paid', order: { no: `POS-${sale.no}`, total: sale.total, customer: { name: sale.customer }, items: lines.map((l) => ({ name: l.name, price: l.price, qty: l.qty })) } },
        { allowLocal: Boolean(allowLocalWebhook) },
      ).catch(() => {});
    }
    } catch (err) {
      restoreSnapshot();
      return { error: err?.message || 'تعذر إتمام الفاتورة', code: 'sale' };
    }
    return { sale, receiptUrl: `/receipt?t=${encodeURIComponent(sale.receiptToken)}` };
  }

  function report(from, to) {
    const sales = data.sales.filter((x) => !x.refunded && dayOf(x.at) >= from && dayOf(x.at) <= to);
    const revenue = sumMoney(sales.map((x) => x.total));
    const cogs = sumMoney(sales.map((x) => computeItemsCost(x.items)));
    const byProduct = {};
    for (const x of sales) {
      for (const i of x.items) {
        byProduct[i.productId] ||= { name: i.name, qty: 0, revenue: 0, profit: 0 };
        const r = byProduct[i.productId];
        const lineRev = fromMinor(multiplyToMinor(i.qty, i.price, PIASTER_SCALE));
        const lineCost = fromMinor(multiplyToMinor(i.qty, i.cost || 0, PIASTER_SCALE));
        r.qty = round3(r.qty + i.qty);
        r.revenue = round2(r.revenue + lineRev);
        r.profit = round2(r.profit + (lineRev - lineCost));
      }
    }
    const productMap = new Map((data.products || []).map((p) => [p.id, p]));
    const byCat = {};
    for (const x of sales) {
      for (const i of x.items) {
        const c = productMap.get(i.productId)?.category || '—';
        const lineRev = fromMinor(multiplyToMinor(i.qty, i.price, PIASTER_SCALE));
        byCat[c] = round2((byCat[c] || 0) + lineRev);
      }
    }
    const byMethod = {};
    for (const x of sales) byMethod[x.method] = round2((byMethod[x.method] || 0) + x.total);
    const hours = Array.from({ length: 24 }, () => 0);
    const zone = tz();
    for (const x of sales) {
      const hr = hourIn(zone, x.at);
      hours[hr] = round2(hours[hr] + x.total);
    }
    return {
      from,
      to,
      count: sales.length,
      revenue,
      cogs,
      profit: round2(revenue - cogs),
      avgTicket: sales.length ? round2(revenue / sales.length) : 0,
      discounts: sumMoney(sales.map((x) => x.discount)),
      tax: sumMoney(sales.map((x) => x.tax)),
      top: Object.values(byProduct).sort((a, b) => b.revenue - a.revenue).slice(0, 10),
      byCategory: Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k, v })),
      byMethod: Object.entries(byMethod).map(([k, v]) => ({ k, v })),
      hours: hours.map(round2),
      refunds: data.sales.filter((x) => x.refunded && x.refundedAt && dayOf(x.refundedAt) >= from && dayOf(x.refundedAt) <= to).length,
    };
  }

  return { totalsFor, consumeBatchFEFO, loyalty, redeemFor, sell, report };
}
