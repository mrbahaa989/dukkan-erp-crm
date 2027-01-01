// Growth Suite pure domain helpers: pricing, split payments, expiry alerts, and dispatch board.
import {
  round2,
  round3,
  toMinor,
  fromMinor,
  multiplyToMinor,
  sumMoney,
  normalizeNumericInput,
  percentOfMoney,
  PIASTER_SCALE,
} from './money.js';
import { dayIn, resolveShopTimeZone, todayIn } from './day.js';

export const ALLOWED_PAY_METHODS = ['cash', 'card', 'wallet', 'instapay', 'transfer', 'credit'];
export const STORE_PAY_METHODS = ['cod', 'instapay', 'wallet', 'card'];
export const METHOD_LABELS_AR = {
  cash: 'كاش',
  card: 'كارت',
  wallet: 'محفظة إلكترونية',
  instapay: 'إنستاباي',
  transfer: 'تحويل بنكي',
  credit: 'آجل',
  mixed: 'دفع مختلط',
  cod: 'كاش عند الاستلام',
};

export const DEFAULT_RECEIPT_TEMPLATE = {
  printerMode: '80',
  headerNote: '',
  returnPolicy: 'الاستبدال والاسترجاع خلال 14 يومًا بالفاتورة الأصلية وبحالة المصنع.',
  paymentHint: '',
  showLogo: true,
  showTax: true,
  showBarcode: true,
  showQr: true,
  showWhatsapp: true,
};

export function ensureGrowthState(data) {
  if (!data.settings) data.settings = {};
  if (!data.settings.receiptTemplate || typeof data.settings.receiptTemplate !== 'object') {
    data.settings.receiptTemplate = { ...DEFAULT_RECEIPT_TEMPLATE };
  } else {
    data.settings.receiptTemplate = { ...DEFAULT_RECEIPT_TEMPLATE, ...data.settings.receiptTemplate };
  }
  if (!Array.isArray(data.deliveryZones)) data.deliveryZones = [];
  if (!Array.isArray(data.couriers)) data.couriers = [];
}

/** Return effective selling price for a product considering active smart clearance discount. */
export function getEffectivePrice(pr) {
  if (!pr) return 0;
  const base = Math.max(0, round2(pr.price));
  if (pr.clearanceActive && Number(pr.clearancePercent) > 0) {
    const pct = Math.min(90, Math.max(1, round2(pr.clearancePercent)));
    const disc = percentOfMoney(base, pct);
    return Math.max(0, round2(base - disc));
  }
  return base;
}

/** Public view helper decorating product with clearance metadata. */
export function decorateProductPricing(pr) {
  const base = Math.max(0, round2(pr.price));
  const eff = getEffectivePrice(pr);
  const active = Boolean(pr.clearanceActive && Number(pr.clearancePercent) > 0 && eff < base);
  return {
    price: eff,
    originalPrice: active ? base : null,
    clearanceActive: active,
    clearancePercent: active ? Math.min(90, Math.max(1, round2(pr.clearancePercent))) : 0,
    clearanceNote: active ? String(pr.clearanceNote || '') : '',
  };
}

/** Normalize & validate single or split payment inputs strictly in integer piasters. */
export function normalizeSalePayments(body, total, { lookupParty = null } = {}) {
  const totalMinor = Math.max(0, toMinor(total, PIASTER_SCALE));
  const rawList = Array.isArray(body.payments) ? body.payments : null;

  if (rawList && rawList.length > 0) {
    const normalized = [];
    for (const row of rawList) {
      const m = String(row?.method || '')
        .trim()
        .toLowerCase();
      if (!ALLOWED_PAY_METHODS.includes(m)) {
        return { error: `طريقة دفع غير صالحة: ${m || '—'}` };
      }
      const amtMinor = toMinor(normalizeNumericInput(row?.amount), PIASTER_SCALE);
      if (amtMinor <= 0) continue;
      normalized.push({
        method: m,
        amount: fromMinor(amtMinor),
        minor: amtMinor,
        reference: String(row?.reference || '')
          .trim()
          .slice(0, 60),
      });
    }
    if (!normalized.length) return { error: 'أضف مبلغًا واحدًا على الأقل في الدفع المختلط' };
    const sumMinor = normalized.reduce((a, x) => a + x.minor, 0);
    if (sumMinor !== totalMinor) {
      const diff = fromMinor(Math.abs(totalMinor - sumMinor));
      return {
        error:
          sumMinor < totalMinor
            ? `مجموع الدفع المختلط أقل من الإجمالي بـ ${diff}`
            : `مجموع الدفع المختلط أكبر من الإجمالي بـ ${diff}`,
        code: 'payment_mismatch',
      };
    }

    const creditMinor = normalized.filter((x) => x.method === 'credit').reduce((a, x) => a + x.minor, 0);
    let partyId = body.partyId || null;
    if (creditMinor > 0) {
      const party = typeof lookupParty === 'function' ? /** @type {any} */ (lookupParty)(partyId) : null;
      if (!party || party.type !== 'customer') {
        return { error: 'اختر عميلًا مسجلًا للجزء الآجل من الدفع المختلط', code: 'party' };
      }
      if (party.active === false) return { error: 'العميل موقوف' };
      const creditDec = fromMinor(creditMinor);
      if (party.creditLimit > 0 && round2(party.balance + creditDec) > party.creditLimit + 0.009) {
        return {
          error: `تجاوز حد الائتمان للعميل ${party.name}: المستحق سيصبح ${round2(party.balance + creditDec)} والحد ${party.creditLimit}`,
          code: 'credit_limit',
        };
      }
      partyId = party.id;
    }

    const cashMinor = normalized.filter((x) => x.method === 'cash').reduce((a, x) => a + x.minor, 0);
    const tenderedRaw =
      body.paid != null && body.paid !== '' ? toMinor(normalizeNumericInput(body.paid), PIASTER_SCALE) : cashMinor;
    const cashChange = cashMinor > 0 && tenderedRaw > cashMinor ? fromMinor(tenderedRaw - cashMinor) : 0;

    const uniqueMethods = [...new Set(normalized.map((x) => x.method))];
    const method = uniqueMethods.length === 1 ? uniqueMethods[0] : 'mixed';
    const cleanPayments = normalized.map(({ method: m, amount, reference }) =>
      reference ? { method: m, amount, reference } : { method: m, amount }
    );

    return {
      method,
      payments: cleanPayments,
      creditAmount: fromMinor(creditMinor),
      partyId,
      paid: fromMinor(totalMinor - creditMinor),
      cashReceived: fromMinor(cashMinor),
      change: cashChange,
      isSplit: uniqueMethods.length > 1,
    };
  }
  return null;
}

/** Extract exact amount collected via a specific method from a sale. */
export function getSaleMethodAmount(sale, targetMethod) {
  if (Array.isArray(sale.payments) && sale.payments.length > 0) {
    let minor = 0;
    for (const p of sale.payments) {
      if (p.method === targetMethod) minor += toMinor(p.amount, PIASTER_SCALE);
    }
    return fromMinor(minor);
  }
  const m = String(sale.method || 'cash');
  if (targetMethod === 'credit') return round2(sale.creditAmount || (m === 'credit' ? sale.total : 0));
  if (m === 'credit') return targetMethod === 'cash' ? round2(sale.paid || 0) : 0;
  return m === targetMethod ? round2(sale.total) : 0;
}

export function getExpiryAlerts(data, maxDays = 60) {
  const windowDays = Math.min(365, Math.max(1, Number(maxDays) || 60));
  const todayStr = todayIn(resolveShopTimeZone(data));
  const todayMs = Date.parse(todayStr + 'T00:00:00.000Z');
  const productMap = new Map((data.products || []).map((p) => [p.id, p]));
  const items = [];
  let expiredValue = 0;
  let d7Value = 0;
  let d30Value = 0;
  let d60Value = 0;
  let expiredCount = 0;
  let d7Count = 0;
  let d30Count = 0;
  let d60Count = 0;

  for (const b of data.batches || []) {
    const qty = round3(b.qty ?? b.remaining ?? 0);
    if (qty <= 0 || !b.expiryDate) continue;
    const expStr = String(b.expiryDate).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expStr)) continue;
    const daysLeft = Math.round((Date.parse(expStr + 'T00:00:00.000Z') - todayMs) / 86400000);
    if (daysLeft > windowDays) continue;

    const pr = productMap.get(b.productId);
    const cost = Math.max(0, round2(pr?.cost || 0));
    const basePrice = Math.max(0, round2(pr?.price || 0));
    const valueAtCost = fromMinor(multiplyToMinor(qty, cost, PIASTER_SCALE));
    const valueAtRetail = fromMinor(multiplyToMinor(qty, basePrice, PIASTER_SCALE));
    const bucket = daysLeft < 0 ? 'expired' : daysLeft <= 7 ? 'd7' : daysLeft <= 30 ? 'd30' : 'd60';

    if (bucket === 'expired') {
      expiredCount++;
      expiredValue += valueAtCost;
    } else if (bucket === 'd7') {
      d7Count++;
      d7Value += valueAtCost;
    } else if (bucket === 'd30') {
      d30Count++;
      d30Value += valueAtCost;
    } else {
      d60Count++;
      d60Value += valueAtCost;
    }

    items.push({
      batchId: b.id,
      batchNo: b.batchNo,
      productId: b.productId,
      productName: pr?.name || b.productName || 'صنف محذوف',
      category: pr?.category || '',
      unit: pr?.unit || '',
      qty,
      expiryDate: expStr,
      daysLeft,
      bucket,
      cost,
      basePrice,
      effectivePrice: pr ? getEffectivePrice(pr) : 0,
      valueAtCost,
      valueAtRetail,
      clearanceActive: Boolean(pr?.clearanceActive && Number(pr?.clearancePercent) > 0),
      clearancePercent: Number(pr?.clearancePercent) || 0,
      clearanceNote: String(pr?.clearanceNote || ''),
      suggestedPercent: daysLeft < 0 ? 0 : daysLeft <= 7 ? 40 : daysLeft <= 30 ? 25 : 15,
    });
  }

  items.sort((a, b) => a.daysLeft - b.daysLeft);
  return {
    today: todayStr,
    windowDays,
    summary: {
      totalBatches: items.length,
      expiredCount,
      d7Count,
      d30Count,
      d60Count,
      expiredValue: round2(expiredValue),
      d7Value: round2(d7Value),
      d30Value: round2(d30Value),
      d60Value: round2(d60Value),
      totalAtRisk: round2(expiredValue + d7Value + d30Value + d60Value),
    },
    items,
  };
}

export function getDispatchBoard(data) {
  ensureGrowthState(data);
  const shopTz = resolveShopTimeZone(data);
  const todayStr = todayIn(shopTz);
  const openOrders = (data.orders || []).filter((o) => ['new', 'preparing', 'out'].includes(o.status));
  const deliveredToday = (data.orders || []).filter((o) => {
    if (o.status !== 'delivered') return false;
    const ts = o.deliveredAt || o.updatedAt;
    return ts ? dayIn(shopTz, ts) === todayStr : false;
  });

  const byCourier = new Map();
  for (const c of data.couriers) {
    byCourier.set(c.id, {
      id: c.id,
      name: c.name,
      phone: c.phone || '',
      vehicle: c.vehicle || 'موتوسيكل',
      active: c.active !== false,
      outOrders: [],
      deliveredToday: [],
      codExpected: 0,
      codCollectedToday: 0,
      prepaidCount: 0,
    });
  }

  const ensureSlot = (o) => {
    const id = o.courierId || (o.courierName ? `name:${o.courierName}` : 'unassigned');
    if (!byCourier.has(id)) {
      byCourier.set(id, {
        id,
        name: o.courierName || 'غير معيّن بعد',
        phone: o.courierPhone || '',
        vehicle: '',
        active: true,
        outOrders: [],
        deliveredToday: [],
        codExpected: 0,
        codCollectedToday: 0,
        prepaidCount: 0,
      });
    }
    return byCourier.get(id);
  };

  for (const o of openOrders.filter((x) => x.status === 'out')) {
    const slot = ensureSlot(o);
    slot.outOrders.push({
      id: o.id,
      no: o.no,
      customerName: o.customerName || 'عميل',
      phone: o.phone || '',
      address: o.address || '',
      zoneName: o.zoneName || '',
      etaMinutes: o.etaMinutes || null,
      deliveryFee: round2(o.deliveryFee || 0),
      total: round2(o.total || 0),
      paymentMethod: o.paymentMethod || 'cod',
      paymentRef: o.paymentRef || '',
      trackingUrl: o.trackingToken
        ? `/track?code=${encodeURIComponent(o.trackingCode || '')}&t=${encodeURIComponent(o.trackingToken)}`
        : '',
    });
    const isPrepaid = ['instapay', 'wallet', 'card'].includes(String(o.paymentMethod || 'cod'));
    if (isPrepaid) slot.prepaidCount += 1;
    else slot.codExpected = sumMoney([slot.codExpected, o.total || 0]);
  }

  for (const o of deliveredToday) {
    const slot = ensureSlot(o);
    slot.deliveredToday.push({
      id: o.id,
      no: o.no,
      total: round2(o.total || 0),
      paymentMethod: o.paymentMethod || 'cash',
    });
    if ((o.paymentMethod || 'cash') === 'cash' || (o.paymentMethod || '') === 'cod') {
      slot.codCollectedToday = sumMoney([slot.codCollectedToday, o.total || 0]);
    }
  }

  const unassigned = openOrders
    .filter((o) => o.status === 'new' || o.status === 'preparing')
    .map((o) => ({
      id: o.id,
      no: o.no,
      status: o.status,
      customerName: o.customerName || 'عميل',
      phone: o.phone || '',
      address: o.address || '',
      zoneName: o.zoneName || '',
      etaMinutes: o.etaMinutes || null,
      deliveryFee: round2(o.deliveryFee || 0),
      total: round2(o.total || 0),
      paymentMethod: o.paymentMethod || 'cod',
      paymentRef: o.paymentRef || '',
      createdAt: o.createdAt,
    }));

  return {
    today: todayStr,
    zones: data.deliveryZones,
    couriers: data.couriers,
    board: [...byCourier.values()],
    unassigned,
    summary: {
      unassignedCount: unassigned.length,
      outCount: openOrders.filter((o) => o.status === 'out').length,
      deliveredTodayCount: deliveredToday.length,
      totalCodOut: sumMoney([...byCourier.values()].map((c) => c.codExpected)),
    },
  };
}
