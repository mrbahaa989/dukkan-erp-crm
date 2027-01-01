// Field Sales Rep inventory breakdown, period metrics, settlements, and owner dashboard.
// Extracted from src/field-reps.js using dependency injection to eliminate circular imports
// and keep each module focused, readable, and easy to unit-test.
import crypto from 'node:crypto';
import { CODES } from './books.js';
import { recordAudit } from './audit-shifts.js';
import { getWarehouseStock } from './warehouses.js';
import { round2 as r2, round3 as r3 } from './money.js';
import { getEffectivePrice } from './growth-suite.js';
import { getActiveRepShift, computeRepRiskReport } from './rep-security.js';
import { dayIn, resolveShopTimeZone, todayIn } from './day.js';

const clean = (v, max = 160) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export function createRepAnalytics({
  ensureFieldReps,
  getRepById,
  pushRepAlert,
  nextSeq,
  getMainWarehouse,
  getOrCreateMainDamagedWarehouse,
  recordStockMove,
}) {
  function getRepInventorySummary(data, repId) {
    const rep = getRepById(data, repId);
    if (!rep) throw fail(404, 'المندوب غير موجود');
    const sinceMs = rep.lastSettlementAt ? Date.parse(rep.lastSettlementAt) || 0 : 0;

    const statsMap = new Map();
    const touch = (p) => {
      if (!statsMap.has(p.id)) {
        statsMap.set(p.id, {
          productId: p.id,
          name: p.name,
          sku: p.sku || '',
          barcode: p.barcode || '',
          unit: p.unit || 'قطعة',
          price: r2(getEffectivePrice(p)),
          cost: r2(p.cost || 0),
          unitConversions: Array.isArray(p.unitConversions) ? p.unitConversions : [],
          received: 0,
          sold: 0,
          returnedGood: 0,
          returnedDamaged: 0,
          transferredIn: 0,
          transferredOut: 0,
          remainingGood: getWarehouseStock(p, rep.vanWarehouseId),
          remainingDamaged: getWarehouseStock(p, rep.damagedWarehouseId),
        });
      }
      return statsMap.get(p.id);
    };

    for (const p of data.products || []) {
      if (p.active === false) continue;
      const g = getWarehouseStock(p, rep.vanWarehouseId);
      const d = getWarehouseStock(p, rep.damagedWarehouseId);
      if (g > 0 || d > 0) touch(p);
    }

    for (const mv of data.moves || []) {
      if (mv.repId !== rep.id) continue;
      const mvMs = Date.parse(mv.at || '') || 0;
      if (sinceMs && mvMs <= sinceMs) continue;
      const p = (data.products || []).find((x) => x.id === mv.productId);
      if (!p) continue;
      const row = touch(p);
      const absQty = Math.abs(Number(mv.qty) || 0);
      if (mv.type === 'rep_load') row.received = r3(row.received + absQty);
      else if (mv.type === 'rep_sale') row.sold = r3(row.sold + absQty);
      else if (mv.type === 'rep_return_good') row.returnedGood = r3(row.returnedGood + absQty);
      else if (mv.type === 'rep_return_damaged') row.returnedDamaged = r3(row.returnedDamaged + absQty);
      else if (mv.type === 'rep_transfer_in') row.transferredIn = r3(row.transferredIn + absQty);
      else if (mv.type === 'rep_transfer_out') row.transferredOut = r3(row.transferredOut + absQty);
    }

    const items = [...statsMap.values()].sort((a, b) => b.remainingGood + b.sold - (a.remainingGood + a.sold));
    const totals = items.reduce(
      (acc, it) => ({
        received: r3(acc.received + it.received),
        sold: r3(acc.sold + it.sold),
        returnedGood: r3(acc.returnedGood + it.returnedGood),
        returnedDamaged: r3(acc.returnedDamaged + it.returnedDamaged),
        remainingGood: r3(acc.remainingGood + it.remainingGood),
        remainingDamaged: r3(acc.remainingDamaged + it.remainingDamaged),
        stockValueAtCost: r2(acc.stockValueAtCost + it.remainingGood * it.cost),
        stockValueAtPrice: r2(acc.stockValueAtPrice + it.remainingGood * it.price),
      }),
      {
        received: 0,
        sold: 0,
        returnedGood: 0,
        returnedDamaged: 0,
        remainingGood: 0,
        remainingDamaged: 0,
        stockValueAtCost: 0,
        stockValueAtPrice: 0,
      }
    );

    return {
      rep: { id: rep.id, code: rep.code, name: rep.name, lastSettlementAt: rep.lastSettlementAt },
      items,
      totals,
    };
  }

  function computeRepPeriodMetrics(data, rep) {
    const openSales = (data.sales || []).filter((s) => s.repId === rep.id && !s.refunded && !s.repSettlementId);
    let salesTotal = 0;
    let cashSales = 0;
    let bankSales = 0;
    let creditSales = 0;
    let downPayments = 0;
    let creditWarnings = 0;

    for (const s of openSales) {
      salesTotal = r2(salesTotal + (Number(s.total) || 0));
      if (s.creditOverrideWarning) creditWarnings += 1;
      if (Array.isArray(s.payments) && s.payments.length > 0) {
        for (const pm of s.payments) {
          const a = Number(pm.amount) || 0;
          if (pm.method === 'cash') cashSales = r2(cashSales + a);
          else if (pm.method === 'credit') creditSales = r2(creditSales + a);
          else bankSales = r2(bankSales + a);
        }
      } else if (s.method === 'credit') {
        creditSales = r2(creditSales + (Number(s.creditAmount) || 0));
        downPayments = r2(downPayments + Math.max(0, (Number(s.total) || 0) - (Number(s.creditAmount) || 0)));
      } else if (s.method === 'cash') {
        cashSales = r2(cashSales + (Number(s.total) || 0));
      } else {
        bankSales = r2(bankSales + (Number(s.total) || 0));
      }
    }

    const openCollections = (data.ledgerEntries || []).filter(
      (e) => e.repId === rep.id && e.kind === 'payment' && !e.repSettlementId && !String(e.ref || '').startsWith('S-')
    );
    const collectionsCash = r2(
      openCollections.filter((e) => (e.method || 'cash') === 'cash').reduce((a, e) => a + (Number(e.amount) || 0), 0)
    );
    const collectionsBank = r2(
      openCollections.filter((e) => e.method === 'bank').reduce((a, e) => a + (Number(e.amount) || 0), 0)
    );

    const openReturns = (data.repReturns || []).filter(
      (r) => r.repId === rep.id && r.status === 'approved' && !r.repSettlementId
    );
    const cashReturns = r2(
      openReturns.filter((r) => r.refundMethod === 'cash').reduce((a, r) => a + (Number(r.total) || 0), 0)
    );
    const creditReturns = r2(
      openReturns.filter((r) => r.refundMethod === 'credit').reduce((a, r) => a + (Number(r.total) || 0), 0)
    );
    const pendingDamagedReturns = (data.repReturns || []).filter(
      (r) => r.repId === rep.id && r.status === 'pending_approval'
    ).length;

    const openExpenses = (data.repExpenses || []).filter(
      (e) => e.repId === rep.id && e.status === 'pending' && !e.repSettlementId
    );
    const expensesTotal = r2(openExpenses.reduce((a, e) => a + (Number(e.amount) || 0), 0));

    const actualCashCollected = r2(Math.max(0, cashSales + downPayments + collectionsCash - cashReturns));
    const commissionDue = r2(actualCashCollected * ((Number(rep.commissionRate) || 0) / 100));
    const expectedCash = r2(actualCashCollected - expensesTotal);

    const shopTz = resolveShopTimeZone(data);
    const todayIso = todayIn(shopTz);
    const visitsToday = (data.repVisits || []).filter(
      (v) => v.repId === rep.id && v.createdAt && dayIn(shopTz, v.createdAt) === todayIso
    );
    const route = data.repRoutes.find((r) => r.repId === rep.id);
    const routeStopsCount = route ? route.stops.length : 0;

    return {
      invoicesCount: openSales.length,
      salesTotal,
      cashSales,
      bankSales,
      creditSales,
      downPayments,
      collectionsCash,
      collectionsBank,
      cashReturns,
      creditReturns,
      expensesTotal,
      actualCashCollected,
      commissionRate: r2(rep.commissionRate || 0),
      commissionDue,
      expectedCash,
      creditWarnings,
      pendingStockRequests: data.repStockRequests.filter((r) => r.repId === rep.id && r.status === 'requested').length,
      pendingDamagedReturns,
      visitsToday: visitsToday.length,
      routeStopsCount,
      openExpenses,
      openSalesIds: openSales.map((s) => s.id),
      openCollectionIds: openCollections.map((c) => c.id),
      openReturnIds: openReturns.map((r) => r.id),
    };
  }

  function previewRepSettlement(data, repId) {
    const rep = getRepById(data, repId);
    if (!rep) throw fail(404, 'المندوب غير موجود');
    const metrics = computeRepPeriodMetrics(data, rep);
    const inventory = getRepInventorySummary(data, rep.id);
    return {
      rep: {
        id: rep.id,
        code: rep.code,
        name: rep.name,
        commissionRate: rep.commissionRate,
        maxDiscountPercent: rep.maxDiscountPercent,
        cashVarianceBalance: r2(rep.cashVarianceBalance || 0),
        commissionPayableBalance: r2(rep.commissionPayableBalance || 0),
        strictVarianceLock: Boolean(rep.strictVarianceLock),
        lastSettlementAt: rep.lastSettlementAt,
      },
      metrics,
      inventory: inventory.items,
      inventoryTotals: inventory.totals,
    };
  }

  function closeRepSettlement(
    data,
    {
      repId,
      actualCash = 0,
      stockCounts = [],
      returnMode = 'return_all',
      returnDamaged = true,
      payCommissionNow = true,
      writeOffShortage = false,
      note = '',
      approveVariance = false,
      books = null,
      actor = 'owner',
    }
  ) {
    const rep = getRepById(data, repId);
    if (!rep) throw fail(404, 'المندوب غير موجود');
    const metrics = computeRepPeriodMetrics(data, rep);
    const inventory = getRepInventorySummary(data, rep.id);
    const countedCash = r2(Math.max(0, Number(actualCash) || 0));
    const cashVariance = r2(countedCash - metrics.expectedCash);

    const countMap = new Map();
    for (const row of Array.isArray(stockCounts) ? stockCounts : []) {
      if (row && row.productId) countMap.set(row.productId, Number(row.actualQty));
    }

    const stockVariances = [];
    for (const item of inventory.items) {
      if (!countMap.has(item.productId)) continue;
      const raw = countMap.get(item.productId);
      if (!Number.isFinite(raw) || raw < 0) continue;
      const diff = r3(raw - item.remainingGood);
      if (Math.abs(diff) > 1e-6) {
        stockVariances.push({
          productId: item.productId,
          name: item.name,
          unit: item.unit,
          bookQty: item.remainingGood,
          countedQty: r3(raw),
          variance: diff,
          valueAtCost: r2(Math.abs(diff) * item.cost),
        });
      }
    }

    const hasVariance = Math.abs(cashVariance) > 0.009 || stockVariances.length > 0;
    if (hasVariance && rep.strictVarianceLock && (!approveVariance || !clean(note, 240))) {
      throw fail(
        400,
        'القفل الصارم مفعّل: يوجد فرق كاش أو مخزون غير مفسّر. أضف ملاحظة المراجعة وفعّل موافقة المالك للإقفال.',
        {
          code: 'variance_locked',
          cashVariance,
          stockVariances,
        }
      );
    }

    const settlementId = crypto.randomUUID();
    const settlementNo = nextSeq(data, 'rep_settle', data.repSettlements.length);
    const mainWh = getMainWarehouse(data);
    const nowIso = new Date().toISOString();

    for (const sv of stockVariances) {
      const prod = (data.products || []).find((p) => p.id === sv.productId);
      if (!prod) continue;
      recordStockMove(data, {
        product: prod,
        warehouseId: rep.vanWarehouseId,
        type: 'rep_settlement_adjust',
        qtyDelta: sv.variance,
        note: `فرق جرد تسوية #${settlementNo}: ${clean(note, 100)}`,
        ref: `SET-${settlementNo}`,
        by: actor,
        repId: rep.id,
      });
    }

    const returnedItems = [];
    if (returnMode === 'return_all') {
      for (const item of inventory.items) {
        const prod = (data.products || []).find((p) => p.id === item.productId);
        if (!prod) continue;
        const qtyLeft = getWarehouseStock(prod, rep.vanWarehouseId);
        if (qtyLeft > 0) {
          recordStockMove(data, {
            product: prod,
            warehouseId: rep.vanWarehouseId,
            type: 'rep_settlement_return_out',
            qtyDelta: -qtyLeft,
            note: `إرجاع متبقي تسوية #${settlementNo}`,
            ref: `SET-${settlementNo}`,
            by: actor,
            repId: rep.id,
          });
          recordStockMove(data, {
            product: prod,
            warehouseId: mainWh.id,
            type: 'rep_settlement_return_in',
            qtyDelta: qtyLeft,
            note: `استلام متبقي عهدة ${rep.name} تسوية #${settlementNo}`,
            ref: `SET-${settlementNo}`,
            by: actor,
            repId: rep.id,
          });
          returnedItems.push({ productId: prod.id, name: prod.name, unit: prod.unit, qty: qtyLeft, bucket: 'good' });
        }
      }
    }

    if (returnDamaged) {
      const mainDmgWh = getOrCreateMainDamagedWarehouse(data, actor);
      for (const item of inventory.items) {
        const prod = (data.products || []).find((p) => p.id === item.productId);
        if (!prod) continue;
        const dmgLeft = getWarehouseStock(prod, rep.damagedWarehouseId);
        if (dmgLeft > 0) {
          recordStockMove(data, {
            product: prod,
            warehouseId: rep.damagedWarehouseId,
            type: 'rep_damaged_return_out',
            qtyDelta: -dmgLeft,
            note: `تسليم تالف تسوية #${settlementNo}`,
            ref: `SET-${settlementNo}`,
            by: actor,
            repId: rep.id,
          });
          recordStockMove(data, {
            product: prod,
            warehouseId: mainDmgWh.id,
            type: 'rep_damaged_return_in',
            qtyDelta: dmgLeft,
            note: `استلام تالف من ${rep.name} تسوية #${settlementNo}`,
            ref: `SET-${settlementNo}`,
            by: actor,
            repId: rep.id,
          });
          returnedItems.push({ productId: prod.id, name: prod.name, unit: prod.unit, qty: dmgLeft, bucket: 'damaged' });
        }
      }
    }

    if (books) {
      for (const ex of metrics.openExpenses) {
        books.post({
          ref: `rep-exp:${ex.id}`,
          type: 'rep.expense',
          memo: `مصروف طريق (${ex.kindLabel}) — ${rep.name} ${ex.note ? '— ' + ex.note : ''}`,
          by: actor,
          at: nowIso,
          lines: [
            { accountCode: ex.accountCode || '5150', debit: ex.amount },
            { accountCode: CODES.CASH, credit: ex.amount },
          ],
        });
      }
      if (metrics.commissionDue > 0 && payCommissionNow) {
        books.post({
          ref: `rep-comm:${settlementId}`,
          type: 'rep.commission',
          memo: `عمولة تحصيل (${rep.commissionRate}%) — ${rep.name} تسوية #${settlementNo}`,
          by: actor,
          at: nowIso,
          lines: [
            { accountCode: '5130', debit: metrics.commissionDue },
            { accountCode: CODES.CASH, credit: metrics.commissionDue },
          ],
        });
      }
      if (cashVariance < -0.009) {
        const shortage = Math.abs(cashVariance);
        if (writeOffShortage) {
          books.post({
            ref: `rep-var:${settlementId}`,
            type: 'rep.variance',
            memo: `عجز كاش تسوية #${settlementNo} — ${rep.name}`,
            by: actor,
            at: nowIso,
            lines: [
              { accountCode: CODES.SHRINK, debit: shortage },
              { accountCode: CODES.CASH, credit: shortage },
            ],
          });
        }
      } else if (cashVariance > 0.009) {
        books.post({
          ref: `rep-var:${settlementId}`,
          type: 'rep.variance',
          memo: `زيادة كاش تسوية #${settlementNo} — ${rep.name}`,
          by: actor,
          at: nowIso,
          lines: [
            { accountCode: CODES.CASH, debit: cashVariance },
            { accountCode: CODES.OTHER_INC, credit: cashVariance },
          ],
        });
      }
      const shrinkLoss = r2(stockVariances.filter((v) => v.variance < 0).reduce((a, v) => a + v.valueAtCost, 0));
      if (shrinkLoss > 0) {
        books.post({
          ref: `rep-stockvar:${settlementId}`,
          type: 'rep.stock_variance',
          memo: `عجز جرد عهدة #${settlementNo} — ${rep.name}`,
          by: actor,
          at: nowIso,
          lines: [
            { accountCode: CODES.SHRINK, debit: shrinkLoss },
            { accountCode: CODES.INV, credit: shrinkLoss },
          ],
        });
      }
    }

    if (!writeOffShortage && Math.abs(cashVariance) > 0.009) {
      rep.cashVarianceBalance = r2((Number(rep.cashVarianceBalance) || 0) + cashVariance);
    }
    if (!payCommissionNow && metrics.commissionDue > 0) {
      rep.commissionPayableBalance = r2((Number(rep.commissionPayableBalance) || 0) + metrics.commissionDue);
    }

    for (const sid of metrics.openSalesIds) {
      const s = data.sales.find((x) => x.id === sid);
      if (s) s.repSettlementId = settlementId;
    }
    for (const cid of metrics.openCollectionIds) {
      const c = data.ledgerEntries.find((x) => x.id === cid);
      if (c) c.repSettlementId = settlementId;
    }
    for (const rid of metrics.openReturnIds) {
      const r = data.repReturns.find((x) => x.id === rid);
      if (r) r.repSettlementId = settlementId;
    }
    for (const ex of metrics.openExpenses) {
      ex.status = 'settled';
      ex.repSettlementId = settlementId;
    }

    const settlement = {
      id: settlementId,
      no: settlementNo,
      repId: rep.id,
      repName: rep.name,
      repCode: rep.code,
      periodFrom: rep.lastSettlementAt || rep.createdAt,
      periodTo: nowIso,
      returnMode,
      invoicesCount: metrics.invoicesCount,
      salesTotal: metrics.salesTotal,
      cashSales: metrics.cashSales,
      bankSales: metrics.bankSales,
      creditSales: metrics.creditSales,
      collectionsCash: metrics.collectionsCash,
      collectionsBank: metrics.collectionsBank,
      cashReturns: metrics.cashReturns,
      expensesTotal: metrics.expensesTotal,
      actualCashCollected: metrics.actualCashCollected,
      commissionRate: metrics.commissionRate,
      commissionDue: metrics.commissionDue,
      commissionPaidNow: Boolean(payCommissionNow),
      expectedCash: metrics.expectedCash,
      actualCash: countedCash,
      cashVariance,
      stockVariances,
      returnedItems,
      writeOffShortage: Boolean(writeOffShortage),
      approveVariance: Boolean(approveVariance),
      note: clean(note, 300),
      closedBy: clean(actor, 60),
      closedAt: nowIso,
    };
    data.repSettlements.unshift(settlement);
    rep.lastSettlementAt = nowIso;

    if (hasVariance) {
      pushRepAlert(data, {
        repId: rep.id,
        repName: rep.name,
        kind: 'settlement_variance',
        severity: 'bad',
        message: `فرق في تسوية #${settlementNo} للمندوب ${rep.name}: كاش ${cashVariance} | فروقات أصناف: ${stockVariances.length}`,
        refId: settlement.id,
      });
    }
    recordAudit(data, {
      action: 'rep.settlement.close',
      entity: 'repSettlement',
      entityId: settlement.id,
      actor,
      after: { no: settlementNo, repId: rep.id, cashVariance, commissionDue: metrics.commissionDue, returnMode },
    });
    return { settlement };
  }

  function getOwnerRepsDashboard(data) {
    ensureFieldReps(data);
    const riskReport = computeRepRiskReport(data);
    const riskMap = new Map(riskReport.map((r) => [r.repId, r]));
    const reps = data.repProfiles.map((rep) => {
      const metrics = computeRepPeriodMetrics(data, rep);
      const inv = getRepInventorySummary(data, rep.id);
      const dev = (data.syncDevices || []).find(
        (d) => !d.revoked && (d.id === rep.boundDeviceId || d.warehouseId === rep.vanWarehouseId)
      );
      const activeShift = getActiveRepShift(data, rep.id);
      const risk = riskMap.get(rep.id) || {
        score: 0,
        level: 'low',
        levelLabel: 'طبيعي',
        reasons: [],
        activeSos: false,
      };
      const pendingCreditRequests = (data.repCreditRequests || []).filter(
        (c) => c.repId === rep.id && c.status === 'pending'
      ).length;
      return {
        ...rep,
        metrics: {
          invoicesCount: metrics.invoicesCount,
          salesTotal: metrics.salesTotal,
          cashSales: metrics.cashSales,
          creditSales: metrics.creditSales,
          collectionsCash: metrics.collectionsCash,
          expensesTotal: metrics.expensesTotal,
          actualCashCollected: metrics.actualCashCollected,
          commissionDue: metrics.commissionDue,
          expectedCash: metrics.expectedCash,
          creditWarnings: metrics.creditWarnings,
          pendingStockRequests: metrics.pendingStockRequests,
          pendingDamagedReturns: metrics.pendingDamagedReturns,
          pendingCreditRequests,
          visitsToday: metrics.visitsToday,
          routeStopsCount: metrics.routeStopsCount,
        },
        stockTotals: inv.totals,
        activeShift: activeShift
          ? { id: activeShift.id, startedAt: activeShift.startedAt, startGeo: activeShift.startGeo }
          : null,
        lastLocation: rep.lastLocation || null,
        mockLocationLocked: Boolean(rep.mockLocationLocked),
        risk,
        boundDevice:
          dev && dev.id === rep.boundDeviceId
            ? {
                id: dev.id,
                label: dev.label,
                boundAt: rep.boundAt || dev.firstSeenAt,
                lastSeenAt: dev.lastSeenAt,
                appVersion: dev.deviceInfo?.appVersion || '',
                model: dev.deviceInfo?.model || '',
              }
            : null,
        lastSyncAt: dev?.lastSeenAt || null,
      };
    });

    const totals = reps.reduce(
      (a, r) => ({
        repsCount: a.repsCount + (r.active ? 1 : 0),
        activeShiftsCount: a.activeShiftsCount + (r.activeShift ? 1 : 0),
        stockUnitsInField: r3(a.stockUnitsInField + r.stockTotals.remainingGood),
        damagedUnitsInField: r3(a.damagedUnitsInField + r.stockTotals.remainingDamaged),
        stockValueInField: r2(a.stockValueInField + r.stockTotals.stockValueAtCost),
        salesTotal: r2(a.salesTotal + r.metrics.salesTotal),
        expectedCash: r2(a.expectedCash + r.metrics.expectedCash),
        commissionDue: r2(a.commissionDue + r.metrics.commissionDue),
        pendingApprovals:
          a.pendingApprovals +
          r.metrics.pendingStockRequests +
          r.metrics.pendingDamagedReturns +
          r.metrics.pendingCreditRequests,
        highRiskCount: a.highRiskCount + (r.risk.level === 'high' || r.risk.activeSos ? 1 : 0),
      }),
      {
        repsCount: 0,
        activeShiftsCount: 0,
        stockUnitsInField: 0,
        damagedUnitsInField: 0,
        stockValueInField: 0,
        salesTotal: 0,
        expectedCash: 0,
        commissionDue: 0,
        pendingApprovals: 0,
        highRiskCount: 0,
      }
    );

    const pendingRequests = data.repStockRequests.filter((r) => r.status === 'requested').length;
    const pendingTransfers = data.repTransferRequests.filter((t) => t.status === 'requested').length;
    const pendingReturns = data.repReturns.filter((r) => r.status === 'pending_approval').length;
    const pendingCredits = (data.repCreditRequests || []).filter((c) => c.status === 'pending').length;
    totals.pendingApprovals = pendingRequests + pendingTransfers + pendingReturns + pendingCredits;

    return {
      settings: data.repSettings,
      totals,
      reps,
      riskReport,
      alerts: data.repAlerts.filter((al) => !al.read).slice(0, 30),
      pendingCounts: {
        stockRequests: pendingRequests,
        transfers: pendingTransfers,
        damagedReturns: pendingReturns,
        creditRequests: pendingCredits,
      },
    };
  }

  return {
    getRepInventorySummary,
    computeRepPeriodMetrics,
    previewRepSettlement,
    closeRepSettlement,
    getOwnerRepsDashboard,
  };
}
