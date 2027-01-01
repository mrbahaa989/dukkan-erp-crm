// Server-authoritative sync event application & idempotent accounting backfill.
import crypto from 'node:crypto';
import { CODES } from './books.js';
import { findOpenShift, recordAudit } from './audit-shifts.js';
import { normalizeSalePayments, ALLOWED_PAY_METHODS, getEffectivePrice } from './growth-suite.js';
import { round2, round3, toMinor, fromMinor, multiplyToMinor, PIASTER_SCALE, computeTotals } from './money.js';
import { ensureSyncState } from './sync-devices.js';
import { ensureWarehouses, getWarehouseStock, setWarehouseStock, createTransfer, receiveTransfer } from './warehouses.js';
import {
  getRepById, getRepByActor, createRepSale, recordRepCollection, recordRepReturn,
  recordRepVisit, createRepStockRequest, createRepTransferRequest, recordRepExpense, createRepCustomer,
} from './field-reps.js';
import {
  recordRepLocationPing, startRepShift, endRepShift, triggerRepSos,
} from './rep-security.js';
import { normalizeSku, findSkuConflict, nextAutoSku } from './sku.js';
import { consumeBatchFEFO } from './units-batches.js';

const r2 = round2;
const r3 = round3;
const clean = (v, max = 120) => String(v ?? '').trim().slice(0, max);
const normPhone = (v) => String(v ?? '').replace(/\D/g, '');

function resolveCustomerParty(data, pl) {
  const parties = Array.isArray(data.parties) ? data.parties : [];
  if (pl.partyId) {
    const byId = parties.find((p) => p.id === pl.partyId && p.type === 'customer');
    if (byId) return byId;
  }
  const phone = normPhone(pl.customerPhone || pl.phone || '');
  if (phone.length >= 8) {
    const matches = parties.filter((p) => p.type === 'customer' && normPhone(p.phone).endsWith(phone.slice(-8)));
    if (matches.length === 1) return matches[0];
  }
  return null;
}

function postOpeningStockEntry(books, eventId, prod, qty, by, at) {
  if (!books || !prod) return null;
  const val = fromMinor(multiplyToMinor(qty, prod.cost || 0, PIASTER_SCALE));
  if (!(val > 0)) return null;
  return books.post({
    ref: 'sync-open:' + eventId,
    type: 'stock.opening',
    memo: `مخزون افتتاحي متزامن — ${prod.name}`,
    by,
    at,
    lines: [{ accountCode: CODES.INV, debit: val }, { accountCode: CODES.CAPITAL, credit: val }],
  });
}

function postStockMoveEntry(books, eventId, prod, delta, moveType, by, at) {
  if (!books || !prod) return null;
  const val = fromMinor(multiplyToMinor(Math.abs(delta), prod.cost || 0, PIASTER_SCALE));
  if (!(val > 0)) return null;
  const contra = moveType === 'purchase' ? CODES.CAPITAL : CODES.SHRINK;
  return books.post({
    ref: 'sync-move:' + eventId,
    type: moveType === 'purchase' ? 'stock.sync_in' : 'stock.count',
    memo: `حركة مخزون متزامنة (${moveType}) — ${prod.name}`,
    by,
    at,
    lines: delta > 0
      ? [{ accountCode: CODES.INV, debit: val }, { accountCode: contra, credit: val }]
      : [{ accountCode: contra, debit: val }, { accountCode: CODES.INV, credit: val }],
  });
}

function findShiftForSync(data, actor, isoAt) {
  const shifts = Array.isArray(data.shifts) ? data.shifts : [];
  const t = Date.parse(isoAt || '') || 0;
  if (t > 0) {
    const covering = shifts.find((s) => {
      const start = Date.parse(s.openedAt || '') || 0;
      const end = s.closedAt ? (Date.parse(s.closedAt) || Infinity) : Infinity;
      return s.status === 'open' && t >= start && t <= end;
    });
    if (covering) return covering;
  }
  return findOpenShift(data, actor);
}

/**
 * Safely applies a single validated sync event onto server-authoritative data.
 */
export function applySyncEvent(data, event, opts = {}) {
  const pl = event.payload || {};
  const nowIso = new Date().toISOString();
  const evTime = Date.parse(pl.updatedAt || event.createdAt || '') || 0;
  const books = opts.books || null;
  const isOwner = opts.isOwner !== false;
  const perms = Array.isArray(opts.perms) ? opts.perms : null;
  const hasPerm = (perm) => isOwner || !perms || perms.includes(perm);
  const actorTag = opts.actorName ? clean(opts.actorName, 40).replace(/\s+/g, '_') : '';
  const actor = actorTag && actorTag !== 'owner' ? `sync:${event.deviceId}:${actorTag}` : `sync:${event.deviceId}`;

  if (!isOwner && perms) {
    if (event.entity === 'product' && !hasPerm('products')) {
      return { status: 'pending_review', reason: 'تعديل أو إضافة المنتجات عبر المزامنة يتطلب صلاحية المنتجات أو المالك' };
    }
    if (event.entity === 'stock-move' && !hasPerm('stock')) {
      return { status: 'pending_review', reason: 'حركات المخزون اليدوية عبر المزامنة تتطلب صلاحية المخزون أو المالك' };
    }
    if (event.entity === 'sale' && !hasPerm('sell')) {
      return { status: 'pending_review', reason: 'ترحيل المبيعات عبر المزامنة يتطلب صلاحية البيع' };
    }
    if (event.entity === 'party') {
      const existingParty = (data.parties || []).find((p) => p.id === event.entityId);
      if (existingParty && !hasPerm('customers')) {
        return { status: 'pending_review', reason: 'تعديل بيانات عميل/مورد حالي يتطلب صلاحية العملاء أو المالك' };
      }
      if (!existingParty && !hasPerm('customers') && !(hasPerm('sell') && pl.type !== 'supplier')) {
        return { status: 'pending_review', reason: 'إضافة مورد جديد عبر المزامنة تتطلب صلاحية العملاء أو المالك' };
      }
    }
  }

  if (event.entity === 'product') {
    data.products ||= [];
    const existing = data.products.find((p) => p.id === event.entityId || (pl.barcode && p.barcode === clean(pl.barcode, 40)));
    if (event.operation === 'delete') {
      if (!existing) return { status: 'pending_review', reason: 'المنتج غير موجود للحذف' };
      existing.active = false;
      existing.updatedAt = nowIso;
      return { status: 'applied' };
    }
    if (event.operation === 'create' || event.operation === 'update') {
      const name = clean(pl.name, 120);
      const price = Number(pl.price);
      if (!existing && (!name || !Number.isFinite(price) || price < 0)) {
        return { status: 'pending_review', reason: 'بيانات المنتج غير مكتملة (الاسم أو السعر)' };
      }
      if (existing) {
        const curTime = Date.parse(existing.updatedAt || existing.createdAt || '') || 0;
        const incomingPriceValid = pl.price !== undefined && Number.isFinite(price) && price >= 0;
        const incomingCostValid = pl.cost !== undefined && Number.isFinite(Number(pl.cost)) && Number(pl.cost) >= 0;
        const priceChanged = incomingPriceValid && toMinor(price, PIASTER_SCALE) !== toMinor(existing.price || 0, PIASTER_SCALE);
        const costChanged = incomingCostValid && toMinor(Number(pl.cost), PIASTER_SCALE) !== toMinor(existing.cost || 0, PIASTER_SCALE);
        const basePriceDiverged = pl.basePrice !== undefined && Number.isFinite(Number(pl.basePrice))
          && toMinor(Number(pl.basePrice), PIASTER_SCALE) !== toMinor(existing.price || 0, PIASTER_SCALE);
        const staleUpdate = Boolean(evTime && curTime && evTime < curTime);

        // Hold price/cost conflicts for owner review instead of silently overwriting
        if ((priceChanged || costChanged) && (staleUpdate || basePriceDiverged) && opts.forceAcceptPrice !== true) {
          return {
            status: 'conflict',
            reason: 'تعارض سعر/تكلفة مع تعديل أحدث على الخادم — بانتظار مراجعة المالك',
            conflict: {
              kind: 'price_conflict',
              productId: existing.id,
              productName: existing.name,
              serverPrice: r2(existing.price || 0),
              incomingPrice: incomingPriceValid ? r2(price) : r2(existing.price || 0),
              serverCost: r2(existing.cost || 0),
              incomingCost: incomingCostValid ? r2(Number(pl.cost)) : r2(existing.cost || 0),
              serverUpdatedAt: existing.updatedAt || existing.createdAt || null,
              incomingUpdatedAt: pl.updatedAt || event.createdAt || null,
            },
          };
        }
        if (staleUpdate && !priceChanged && !costChanged) {
          return { status: 'pending_review', reason: 'يوجد تعديل أحدث للمنتج على الخادم' };
        }
        if (name) existing.name = name;
        if (incomingPriceValid) existing.price = r2(price);
        if (incomingCostValid) existing.cost = r2(pl.cost);
        if (pl.category !== undefined) existing.category = clean(pl.category, 60);
        if (pl.unit !== undefined) existing.unit = clean(pl.unit, 40);
        if (pl.sku !== undefined) {
          const nextSku = normalizeSku(pl.sku);
          if (nextSku) {
            const conflict = findSkuConflict(data.products, nextSku, existing.id);
            if (conflict) {
              return { status: 'conflict', reason: `كود SKU "${nextSku}" مستخدم للمنتج "${conflict.name}"` };
            }
            existing.sku = nextSku;
          }
        }
        if (pl.barcode !== undefined) existing.barcode = clean(pl.barcode, 40);
        if (pl.minStock !== undefined && Number.isFinite(Number(pl.minStock))) existing.minStock = Math.max(0, r3(pl.minStock));
        if (pl.active !== undefined) existing.active = Boolean(pl.active);
        existing.updatedAt = pl.updatedAt || nowIso;
        return { status: 'applied' };
      }
      const incomingSku = normalizeSku(pl.sku);
      if (incomingSku) {
        const conflict = findSkuConflict(data.products, incomingSku, null);
        if (conflict) {
          return { status: 'conflict', reason: `كود SKU "${incomingSku}" مستخدم للمنتج "${conflict.name}"` };
        }
      }
      const createdProd = {
        id: event.entityId, name, sku: incomingSku || nextAutoSku(data.products), barcode: clean(pl.barcode, 40),
        category: clean(pl.category || data.settings?.categories?.[0] || '', 60),
        unit: clean(pl.unit || data.settings?.units?.[0] || '', 40),
        price: r2(price),
        cost: Number.isFinite(Number(pl.cost)) && Number(pl.cost) >= 0 ? r2(pl.cost) : 0,
        stock: Number.isFinite(Number(pl.stock)) ? r3(pl.stock) : 0,
        minStock: Number.isFinite(Number(pl.minStock)) ? Math.max(0, r3(pl.minStock)) : 0,
        active: pl.active !== false,
        createdAt: event.createdAt || nowIso, updatedAt: pl.updatedAt || nowIso,
      };
      data.products.push(createdProd);
      if (books && createdProd.stock > 0 && createdProd.cost > 0) {
        postOpeningStockEntry(books, event.id, createdProd, createdProd.stock, actor, createdProd.createdAt);
      }
      return { status: 'applied' };
    }
  }

  if (event.entity === 'party' && (event.operation === 'create' || event.operation === 'update')) {
    data.parties ||= [];
    const existing = data.parties.find((p) => p.id === event.entityId);
    const name = clean(pl.name, 120);
    const type = pl.type === 'supplier' ? 'supplier' : 'customer';
    if (!existing && !name) return { status: 'pending_review', reason: 'اسم العميل/المورد مطلوب' };
    if (existing) {
      if (name) existing.name = name;
      if (pl.phone !== undefined) existing.phone = clean(pl.phone, 40);
      if (pl.address !== undefined) existing.address = clean(pl.address, 200);
      if (pl.email !== undefined) existing.email = clean(pl.email, 120);
      if (pl.notes !== undefined) existing.notes = clean(pl.notes, 300);
      if (pl.creditLimit !== undefined && Number.isFinite(Number(pl.creditLimit))) existing.creditLimit = Math.max(0, r2(pl.creditLimit));
      existing.updatedAt = pl.updatedAt || nowIso;
      return { status: 'applied' };
    }
    data.parties.push({
      id: event.entityId, type, name,
      phone: clean(pl.phone, 40), address: clean(pl.address, 200),
      email: clean(pl.email, 120), notes: clean(pl.notes, 300),
      creditLimit: Number.isFinite(Number(pl.creditLimit)) ? Math.max(0, r2(pl.creditLimit)) : 0,
      balance: 0, points: 0, active: pl.active !== false,
      createdAt: event.createdAt || nowIso, updatedAt: pl.updatedAt || nowIso,
    });
    return { status: 'applied' };
  }

  if (event.entity === 'stock-move' && event.operation === 'create') {
    data.products ||= [];
    data.moves ||= [];
    const prod = data.products.find((p) => p.id === pl.productId || (pl.barcode && p.barcode === clean(pl.barcode, 40)));
    const delta = Number(pl.qty);
    if (!prod) return { status: 'pending_review', reason: 'المنتج غير موجود لحركة المخزون' };
    if (!Number.isFinite(delta) || delta === 0) return { status: 'pending_review', reason: 'كمية حركة المخزون غير صالحة' };
    if (data.moves.some((m) => m.syncEventId === event.id)) {
      if (books) postStockMoveEntry(books, event.id, prod, delta, pl.type || 'adjust', actor, event.createdAt || nowIso);
      return { status: 'applied' };
    }
    const moveType = ['sale', 'purchase', 'adjust', 'return'].includes(pl.type) ? pl.type : 'adjust';
    const at = event.createdAt || nowIso;
    const whId = clean(pl.warehouseId || opts.warehouseId || '', 80);
    if (whId) {
      ensureWarehouses(data, data.settings?.lang);
      const validWh = (data.warehouses || []).find((w) => w.id === whId && w.active !== false);
      if (validWh) {
        const curWh = getWarehouseStock(prod, validWh.id);
        setWarehouseStock(prod, validWh.id, r3(curWh + delta));
      } else {
        prod.stock = r3((Number(prod.stock) || 0) + delta);
      }
    } else {
      prod.stock = r3((Number(prod.stock) || 0) + delta);
    }
    prod.updatedAt = nowIso;
    data.moves.unshift({
      id: crypto.randomUUID(), syncEventId: event.id, productId: prod.id,
      ...(whId ? { warehouseId: whId } : {}),
      type: moveType, qty: r3(delta), after: prod.stock, cost: r2(prod.cost || 0),
      ref: clean(pl.ref || event.deviceId, 60), by: actor, at,
    });
    if (books) postStockMoveEntry(books, event.id, prod, r3(delta), moveType, actor, at);
    return { status: 'applied' };
  }

  if (event.entity === 'transfer' && event.operation === 'create') {
    if (!hasPerm('stock')) {
      return { status: 'pending_review', reason: 'التحويل بين الفروع يتطلب صلاحية المخزون أو المالك' };
    }
    ensureWarehouses(data, data.settings?.lang);
    const existingTr = (data.transfers || []).find((t) => t.syncEventId === event.id);
    if (existingTr) return { status: 'applied' };
    const tr = createTransfer(data, {
      fromWarehouseId: clean(pl.fromWarehouseId, 80),
      toWarehouseId: clean(pl.toWarehouseId, 80),
      items: Array.isArray(pl.items) ? pl.items : [],
      note: clean(pl.note || '', 240),
      actor,
    });
    if (tr.error) return { status: 'pending_review', reason: tr.error };
    if (tr.transfer) {
      tr.transfer.syncEventId = event.id;
      if (pl.status !== 'in_transit' && pl.receiveImmediately !== false) {
        const rec = receiveTransfer(data, { transferId: tr.transfer.id, actor });
        if (rec.error) return { status: 'pending_review', reason: rec.error };
      }
    }
    return { status: 'applied' };
  }

  if (event.entity === 'sale' && event.operation === 'create') {
    data.sales ||= [];
    data.products ||= [];
    data.moves ||= [];
    const existingSale = data.sales.find((s) => s.clientId === event.id || s.syncEntityId === event.entityId);
    if (existingSale) {
      if (books) {
        if (!existingSale.id) existingSale.id = existingSale.syncEntityId || existingSale.clientId || crypto.randomUUID();
        books.postSale(existingSale, existingSale.by || actor);
      }
      return { status: 'applied' };
    }
    if (!Array.isArray(pl.items) || !pl.items.length) {
      return { status: 'pending_review', reason: 'فاتورة المزامنة تحتاج قائمة أصناف لتطبيقها على المخزون' };
    }

    const items = [];
    const requestedByProd = new Map();
    const allowNegative = Boolean(data.settings?.allowNegative);
    const trustedPrices = isOwner && opts.trustedPrices === true;
    for (const raw of pl.items) {
      const qty = Number(raw?.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        return { status: 'pending_review', reason: 'بند فاتورة غير صالح في عملية المزامنة' };
      }
      const prod = data.products.find((p) => p.active !== false && (p.id === raw.productId || (raw.barcode && p.barcode === clean(raw.barcode, 40))));
      if (books && !prod) {
        return { status: 'pending_review', reason: `صنف غير مطابق على الخادم: ${clean(raw.name || raw.barcode || raw.productId || 'صنف غير معروف', 60)}` };
      }
      const expectedPrice = prod ? r2(getEffectivePrice(prod)) : null;
      const hasRawPrice = raw?.price !== undefined && raw?.price !== null && raw?.price !== '';
      const rawPrice = hasRawPrice ? Number(raw.price) : expectedPrice;
      if (rawPrice === null || !Number.isFinite(rawPrice) || rawPrice < 0) {
        return { status: 'pending_review', reason: 'بند فاتورة غير صالح في عملية المزامنة' };
      }
      if (prod && !trustedPrices && toMinor(rawPrice, PIASTER_SCALE) !== toMinor(expectedPrice, PIASTER_SCALE)) {
        return { status: 'pending_review', reason: `اختلاف سعر الصنف «${prod.name}»: المرسل ${r2(rawPrice)} مقابل سعر الكتالوج ${expectedPrice}` };
      }
      const safeQty = r3(qty);
      if (prod) requestedByProd.set(prod.id, r3((requestedByProd.get(prod.id) || 0) + safeQty));
      items.push({
        productId: prod ? prod.id : clean(raw.productId || '', 100),
        name: clean(raw.name || prod?.name || 'صنف', 120),
        unit: clean(raw.unit || prod?.unit || '', 40),
        qty: safeQty,
        price: prod && !trustedPrices ? expectedPrice : r2(rawPrice),
        cost: prod ? r2(prod.cost || 0) : r2(raw.cost || 0),
        _prod: prod || null,
      });
    }

    if (!allowNegative) {
      for (const [prodId, reqQty] of requestedByProd) {
        const prod = data.products.find((p) => p.id === prodId);
        const available = Number(prod?.stock) || 0;
        if (prod && reqQty > available + 1e-9) {
          return { status: 'pending_review', reason: `Not enough stock: ${prod.name} (${prod.stock})` };
        }
      }
    }

    const subtotalMinor = items.reduce((a, l) => a + multiplyToMinor(l.qty, l.price, PIASTER_SCALE), 0);
    const subtotal = fromMinor(subtotalMinor);

    const hasRawDiscount = pl.discount !== undefined && pl.discount !== null && pl.discount !== '';
    const rawDiscount = hasRawDiscount ? Number(pl.discount) : 0;
    if (!Number.isFinite(rawDiscount) || rawDiscount < 0) return { status: 'pending_review', reason: 'قيمة الخصم غير صالحة في عملية المزامنة' };
    const discountMinor = toMinor(rawDiscount, PIASTER_SCALE);
    if (discountMinor > 0 && !hasPerm('discount')) return { status: 'pending_review', reason: 'الخصم محتاج صلاحية من المالك' };
    if (discountMinor > subtotalMinor) return { status: 'pending_review', reason: 'قيمة الخصم تتجاوز إجمالي الفاتورة' };
    const discount = fromMinor(discountMinor);

    const hasRawTax = pl.tax !== undefined && pl.tax !== null && pl.tax !== '';
    const rawTax = hasRawTax ? Number(pl.tax) : 0;
    if (!Number.isFinite(rawTax) || rawTax < 0) return { status: 'pending_review', reason: 'قيمة الضريبة غير صالحة في عملية المزامنة' };
    const taxMinor = toMinor(rawTax, PIASTER_SCALE);
    let tax = fromMinor(taxMinor);
    let serverIncluded = null;
    if (!trustedPrices && opts.forceAcceptPrice !== true) {
      const expected = computeTotals(items, discount, { taxRate: Number(data.settings?.taxRate) || 0, taxIncluded: data.settings?.taxIncluded !== false });
      serverIncluded = data.settings?.taxIncluded !== false;
      if (hasRawTax && Math.abs(taxMinor - toMinor(expected.tax, PIASTER_SCALE)) > 1) {
        return { status: 'pending_review', reason: `اختلاف الضريبة: المرسل ${tax} مقابل المحسوب على الخادم ${expected.tax}` };
      }
      tax = expected.tax;
    }
    const taxIncluded = serverIncluded ?? (pl.taxIncluded === true
      || (pl.taxIncluded === undefined && taxMinor > 0 && pl.total !== undefined
        && Math.abs(toMinor(pl.total, PIASTER_SCALE) - (subtotalMinor - discountMinor)) <= 1));
    const totalMinor = taxIncluded
      ? Math.max(0, subtotalMinor - discountMinor)
      : Math.max(0, subtotalMinor - discountMinor + toMinor(tax, PIASTER_SCALE));
    const total = fromMinor(totalMinor);

    const lookupParty = (id) => resolveCustomerParty(data, { ...pl, partyId: id || pl.partyId });
    let method = ALLOWED_PAY_METHODS.includes(pl.method) ? pl.method : (pl.method === 'mixed' ? 'mixed' : 'cash');
    let payments = null;
    let partyId = null;
    let creditAmount = 0;
    let paid = total;
    let change = 0;
    let customerName = clean(pl.customer || '', 80);

    if (Array.isArray(pl.payments) && pl.payments.length > 0) {
      const split = normalizeSalePayments(pl, total, { lookupParty });
      if (split?.error) return { status: 'pending_review', reason: split.error };
      if (split) {
        ({ method, payments, creditAmount, partyId, paid, change } = split);
        if (partyId && !customerName) {
          customerName = (data.parties || []).find((x) => x.id === partyId)?.name || customerName;
        }
      }
    } else if (method === 'credit') {
      const party = resolveCustomerParty(data, pl);
      if (books && (!party || party.active === false)) {
        return { status: 'pending_review', reason: 'فاتورة آجلة بدون عميل مسجّل ومطابق على الخادم' };
      }
      paid = Math.min(total, Math.max(0, r2(pl.paid ?? 0)));
      creditAmount = r2(Math.max(0, total - paid));
      if (party) {
        if (books && party.creditLimit > 0 && r2((party.balance || 0) + creditAmount) > party.creditLimit + 0.009) {
          return { status: 'pending_review', reason: `تجاوز حد الائتمان للعميل ${party.name}` };
        }
        partyId = party.id;
        if (!customerName) customerName = party.name;
      }
    } else {
      const tendered = pl.paid !== undefined && Number.isFinite(Number(pl.paid)) ? r2(pl.paid) : total;
      if (method === 'cash' && tendered < total - 0.009) {
        return { status: 'pending_review', reason: `الدفع النقدي أقل من الإجمالي: ${tendered} < ${total}` };
      }
      if (method !== 'cash' && method !== 'credit' && Math.abs(tendered - total) > 0.009) {
        return { status: 'pending_review', reason: `مبلغ الدفع (${tendered}) لا يساوي إجمالي الفاتورة (${total})` };
      }
      paid = tendered;
      change = method === 'cash' ? Math.max(0, r2(tendered - total)) : 0;
      const party = resolveCustomerParty(data, pl);
      if (party) {
        partyId = party.id;
        if (!customerName) customerName = party.name;
      }
    }

    data.settings ||= {};
    const syncSnapshot = JSON.stringify(data);
    const restoreSyncSnapshot = () => {
      const saved = JSON.parse(syncSnapshot);
      for (const key of Object.keys(data)) delete data[key];
      Object.assign(data, saved);
    };
    const no = Number(data.settings.nextNo) || 1001;
    data.settings.nextNo = no + 1;
    const requestedWhId = clean(pl.warehouseId || opts.warehouseId || '', 80);
    let activeWh = null;
    if (requestedWhId) {
      ensureWarehouses(data, data.settings?.lang);
      activeWh = (data.warehouses || []).find((w) => w.id === requestedWhId && w.active !== false) || null;
    }

    const at = event.createdAt || nowIso;
    const shift = findShiftForSync(data, actor, at);
    const sale = {
      id: data.sales.some((s) => s.id === (event.entityId || event.id)) ? crypto.randomUUID() : (event.entityId || event.id || crypto.randomUUID()),
      no, at, items, subtotal, discount, tax, total, method,
      ...(payments ? { payments } : {}),
      ...(activeWh ? { warehouseId: activeWh.id } : {}),
      paid, change, creditAmount, partyId, customer: customerName,
      shiftId: shift?.id || null, by: actor, clientId: event.id,
      syncEntityId: event.entityId,
      receiptToken: crypto.randomBytes(12).toString('base64url'),
      batches: [],
      refunded: false,
      refundedAt: null,
    };
    try {
      if (books) books.postSale(sale, actor);
    } catch (err) {
      restoreSyncSnapshot();
      return { status: 'pending_review', reason: err?.message || 'تعذر ترحيل فاتورة المزامنة محاسبيًا' };
    }

    try {
    const batchAllocations = [];
    for (const l of items) {
      if (l._prod) {
        if (activeWh) {
          const curWh = getWarehouseStock(l._prod, activeWh.id);
          setWarehouseStock(l._prod, activeWh.id, r3(curWh - l.qty));
        } else {
          l._prod.stock = r3((Number(l._prod.stock) || 0) - l.qty);
        }
        data.moves.unshift({
          id: crypto.randomUUID(), syncEventId: event.id, productId: l._prod.id,
          ...(activeWh ? { warehouseId: activeWh.id } : {}),
          type: 'sale', qty: r3(-l.qty), after: l._prod.stock, cost: l.cost,
          ref: `#${no}`, by: actor, at,
        });
        const fefo = consumeBatchFEFO(data, { productId: l._prod.id, qty: l.qty, warehouseId: activeWh?.id || requestedWhId || null });
        if (fefo.consumed?.length) batchAllocations.push({ productId: l._prod.id, consumed: fefo.consumed });
      }
      delete l._prod;
    }

    if (batchAllocations.length) sale.batches = batchAllocations;
    data.sales.unshift(sale);
    recordAudit(data, {
      action: 'sync.sale.apply', entity: 'sale', entityId: sale.id, actor,
      after: { no: sale.no, total: sale.total, method: sale.method, shiftId: sale.shiftId, partyId: sale.partyId, warehouseId: sale.warehouseId || null },
    });
    } catch (err) {
      restoreSyncSnapshot();
      return { status: 'pending_review', reason: err?.message || 'تعذر إتمام فاتورة المزامنة' };
    }
    return { status: 'applied' };
  }

  if (String(event.entity || '').startsWith('rep-') && event.operation === 'create') {
    const manager = isOwner || Boolean(perms?.includes('reps'));
    if (!manager && !opts.repId) return { status: 'pending_review', reason: 'حركات المندوب لازم تيجي من موبايله المربوط' };
    const rep = (opts.repId ? getRepById(data, opts.repId) : pl.repId && getRepById(data, clean(pl.repId, 80)))
      || getRepByActor(data, { userId: opts.userId || '', actorName: opts.actorName || '', warehouseId: pl.warehouseId || opts.warehouseId || '' });
    if (!rep) return { status: 'pending_review', reason: 'لم يتم العثور على ملف مندوب مطابق لهذا الجهاز' };
    try {
      if (event.entity === 'rep-sale') {
        createRepSale(data, { repId: rep.id, payload: pl, books, actor, clientId: event.entityId || event.id, isOwner });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-collection') {
        recordRepCollection(data, {
          repId: rep.id, partyId: pl.partyId, amount: Number(pl.amount), method: pl.method,
          note: pl.note, ref: pl.ref, clientId: event.entityId || event.id, books, actor, isOwner,
        });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-return') {
        recordRepReturn(data, {
          repId: rep.id, partyId: pl.partyId || null, items: Array.isArray(pl.items) ? pl.items : [],
          condition: pl.condition, refundMethod: pl.refundMethod, note: pl.note,
          clientId: event.entityId || event.id, books, actor, isOwner,
        });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-visit') {
        recordRepVisit(data, {
          repId: rep.id, partyId: pl.partyId, outcome: pl.outcome, reason: pl.reason,
          note: pl.note, geo: pl.geo || null, checkInAt: pl.checkInAt, checkOutAt: pl.checkOutAt,
          saleId: pl.saleId || null, clientId: event.entityId || event.id, actor,
        });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-request') {
        createRepStockRequest(data, { repId: rep.id, items: Array.isArray(pl.items) ? pl.items : [], note: pl.note, clientId: event.entityId || event.id, actor });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-transfer') {
        createRepTransferRequest(data, { fromRepId: rep.id, toRepId: pl.toRepId, items: Array.isArray(pl.items) ? pl.items : [], note: pl.note, clientId: event.entityId || event.id, actor });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-expense') {
        recordRepExpense(data, { repId: rep.id, kind: pl.kind, amount: Number(pl.amount), note: pl.note, receiptRef: pl.receiptRef, clientId: event.entityId || event.id, actor });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-customer') {
        createRepCustomer(data, { repId: rep.id, payload: pl, books, actor, clientId: event.entityId || event.id });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-location') {
        recordRepLocationPing(data, {
          repId: rep.id,
          lat: pl.lat ?? pl.geo?.lat,
          lng: pl.lng ?? pl.geo?.lng,
          accuracy: pl.accuracy ?? pl.geo?.accuracy,
          speed: pl.speed ?? pl.geo?.speed,
          isMock: Boolean(pl.isMock),
          battery: pl.battery,
          capturedAt: pl.capturedAt || event.createdAt,
          clientId: event.entityId || event.id,
        });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-shift-start') {
        startRepShift(data, { repId: rep.id, geo: pl.geo || null, isMock: Boolean(pl.isMock), consentAccepted: Boolean(pl.consentAccepted), clientId: event.entityId || event.id, actor });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-shift-end') {
        endRepShift(data, { repId: rep.id, geo: pl.geo || null, clientId: event.entityId || event.id, actor });
        return { status: 'applied' };
      }
      if (event.entity === 'rep-sos') {
        triggerRepSos(data, { repId: rep.id, geo: pl.geo || null, note: pl.note || '', clientId: event.entityId || event.id, actor });
        return { status: 'applied' };
      }
    } catch (err) {
      return { status: 'pending_review', reason: err?.message || 'تعذر تطبيق حركة المندوب المتزامنة' };
    }
  }

  return { status: 'pending_review', reason: 'نوع العملية يحتاج مراجعة يدوية' };
}

/** Idempotent startup backfill for previously synced sales, stock-moves, and opening stock. */
export function backfillMissingSyncAccounting(data, { books = null } = {}) {
  const result = { salesPosted: 0, movesPosted: 0, openingPosted: 0, skipped: 0 };
  if (!books) return result;
  ensureSyncState(data);
  const existingRefs = new Set((data.journalEntries || []).map((j) => j.syncRef).filter(Boolean));
  const productMap = new Map((data.products || []).map((p) => [p.id, p]));

  const syncedSales = (data.sales || [])
    .filter((s) => !s.refunded && (String(s.by || '').startsWith('sync:') || Boolean(s.clientId) || Boolean(s.syncEntityId)))
    .sort((a, b) => (Date.parse(a.at || '') || 0) - (Date.parse(b.at || '') || 0));

  for (const sale of syncedSales) {
    if (!sale.id) sale.id = sale.syncEntityId || sale.clientId || crypto.randomUUID();
    const ref = 'sale:' + sale.id;
    if (existingRefs.has(ref)) continue;

    for (const it of sale.items || []) {
      if ((it.cost === undefined || it.cost === null) && productMap.has(it.productId)) {
        it.cost = r2(productMap.get(it.productId).cost || 0);
      }
    }

    const needsParty = sale.method === 'credit'
      || (Array.isArray(sale.payments) && sale.payments.some((p) => p.method === 'credit' && Number(p.amount) > 0))
      || Number(sale.creditAmount || 0) > 0;
    if (needsParty) {
      const party = resolveCustomerParty(data, sale);
      if (!party) { result.skipped += 1; continue; }
      sale.partyId = party.id;
      if (sale.method === 'credit' && sale.creditAmount === undefined) {
        sale.creditAmount = r2(Math.max(0, (Number(sale.total) || 0) - (Number(sale.paid) || 0)));
      }
    }

    if (!sale.shiftId) {
      const sh = findShiftForSync(data, sale.by || 'sync:backfill', sale.at);
      if (sh) sale.shiftId = sh.id;
    }

    const posted = books.postSale(sale, sale.by || 'sync:backfill');
    if (posted) { existingRefs.add(ref); result.salesPosted += 1; }
  }

  for (const ev of data.syncEvents || []) {
    if (ev.status !== 'applied') continue;
    const pl = ev.payload || {};
    const actor = `sync:${ev.deviceId || 'backfill'}`;
    if (ev.entity === 'product' && ev.operation === 'create') {
      const ref = 'sync-open:' + ev.id;
      if (existingRefs.has(ref)) continue;
      const prod = productMap.get(ev.entityId);
      const initStock = Number(pl.stock) || 0;
      if (prod && initStock > 0 && prod.cost > 0) {
        const j = postOpeningStockEntry(books, ev.id, prod, initStock, actor, ev.createdAt || prod.createdAt);
        if (j) { existingRefs.add(ref); result.openingPosted += 1; }
      }
    } else if (ev.entity === 'stock-move' && ev.operation === 'create') {
      const ref = 'sync-move:' + ev.id;
      if (existingRefs.has(ref)) continue;
      const prod = productMap.get(pl.productId) || (data.products || []).find((p) => pl.barcode && p.barcode === clean(pl.barcode, 40));
      const delta = Number(pl.qty) || 0;
      if (prod && delta !== 0) {
        const moveType = ['sale', 'purchase', 'adjust', 'return'].includes(pl.type) ? pl.type : 'adjust';
        const j = postStockMoveEntry(books, ev.id, prod, delta, moveType, actor, ev.createdAt);
        if (j) { existingRefs.add(ref); result.movesPosted += 1; }
      }
    }
  }

  const totalPosted = result.salesPosted + result.movesPosted + result.openingPosted;
  if (totalPosted > 0 || result.skipped > 0) {
    recordAudit(data, { action: 'sync.backfill', entity: 'books', actor: 'system', after: result });
  }
  return result;
}
