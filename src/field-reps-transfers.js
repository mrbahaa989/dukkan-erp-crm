// Field Sales Rep stock requests & rep-to-rep custody transfers.
// Extracted from src/field-reps.js using dependency injection to eliminate circular imports
// and keep each module focused, readable, and easy to unit-test.
import crypto from 'node:crypto';
import { recordAudit } from './audit-shifts.js';
import { getWarehouseStock } from './warehouses.js';

const clean = (v, max = 160) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export function createRepTransfers({
  ensureFieldReps,
  getRepById,
  pushRepAlert,
  nextSeq,
  getMainWarehouse,
  normalizeLineWithUnit,
  recordStockMove,
}) {
  // ---- Rep Stock Requests (Owner approval required before transfer) ----
  function createRepStockRequest(data, { repId, items = [], note = '', clientId = null, actor = 'rep' }) {
    const rep = getRepById(data, repId);
    if (!rep || rep.active === false) throw fail(404, 'المندوب غير موجود أو موقوف');
    if (clientId) {
      const dup = data.repStockRequests.find((r) => r.clientId === clientId);
      if (dup) return { request: dup, duplicate: true };
    }
    if (!Array.isArray(items) || items.length === 0) throw fail(400, 'أضف صنفًا واحدًا على الأقل للطلب');

    const normalized = [];
    for (const raw of items) {
      const prod = (data.products || []).find(
        (p) => p.active !== false && (p.id === raw.productId || (raw.barcode && p.barcode === clean(raw.barcode, 40)))
      );
      if (!prod) throw fail(400, 'صنف غير موجود في الكتالوج');
      normalized.push(normalizeLineWithUnit(prod, raw));
    }

    const reqObj = {
      id: crypto.randomUUID(),
      no: nextSeq(data, 'rep_req', data.repStockRequests.length),
      repId: rep.id,
      repName: rep.name,
      toWarehouseId: rep.vanWarehouseId,
      items: normalized,
      status: 'requested',
      note: clean(note, 240),
      clientId: clientId || null,
      createdBy: clean(actor, 60),
      createdAt: new Date().toISOString(),
      reviewedBy: null,
      reviewedAt: null,
      rejectReason: '',
    };
    data.repStockRequests.unshift(reqObj);
    pushRepAlert(data, {
      repId: rep.id,
      repName: rep.name,
      kind: 'stock_request',
      severity: 'info',
      message: `طلب بضاعة جديد #${reqObj.no} من ${rep.name} (${normalized.length} صنف)`,
      refId: reqObj.id,
    });
    recordAudit(data, {
      action: 'rep.request.create',
      entity: 'repStockRequest',
      entityId: reqObj.id,
      actor,
      after: { no: reqObj.no, repId: rep.id, itemsCount: normalized.length },
    });
    return { request: reqObj };
  }

  function approveRepStockRequest(data, { requestId, approvedItems = null, fromWarehouseId = null, actor = 'owner' }) {
    ensureFieldReps(data);
    const reqObj = data.repStockRequests.find((r) => r.id === requestId);
    if (!reqObj) throw fail(404, 'طلب البضاعة غير موجود');
    if (reqObj.status !== 'requested') throw fail(409, 'تمت معالجة هذا الطلب مسبقًا');
    const rep = getRepById(data, reqObj.repId);
    if (!rep) throw fail(404, 'المندوب غير موجود');

    const sourceWh = fromWarehouseId
      ? data.warehouses.find((w) => w.id === fromWarehouseId && w.active !== false)
      : getMainWarehouse(data);
    if (!sourceWh) throw fail(400, 'المخزن الرئيسي غير صالح');

    const overrideMap = new Map();
    if (Array.isArray(approvedItems)) {
      for (const ov of approvedItems) {
        if (ov && ov.productId) overrideMap.set(ov.productId, Number(ov.qty));
      }
    }

    const finalItems = [];
    for (const it of reqObj.items) {
      const prod = (data.products || []).find((p) => p.id === it.productId);
      if (!prod) continue;
      const rawQty = overrideMap.has(it.productId) ? overrideMap.get(it.productId) : it.qty;
      if (!Number.isFinite(rawQty) || rawQty <= 0) continue;
      const line = normalizeLineWithUnit(prod, { productId: prod.id, unit: it.unit, qty: rawQty });
      const avail = getWarehouseStock(prod, sourceWh.id);
      if (avail + 1e-9 < line.qtyInBase) {
        throw fail(
          400,
          `الرصيد في ${sourceWh.name} غير كافٍ للصنف ${prod.name} (المتوفر: ${avail} ${prod.unit || ''})`,
          {
            code: 'stock',
          }
        );
      }
      finalItems.push(line);
    }
    if (!finalItems.length) throw fail(400, 'لا توجد كميات صالحة للموافقة عليها');

    for (const line of finalItems) {
      const prod = data.products.find((p) => p.id === line.productId);
      recordStockMove(data, {
        product: prod,
        warehouseId: sourceWh.id,
        type: 'transfer_out',
        qtyDelta: -line.qtyInBase,
        note: `صرف عهدة طلب #${reqObj.no} إلى ${rep.name}`,
        ref: `REQ-${reqObj.no}`,
        by: actor,
        repId: rep.id,
        unit: line.unit,
        unitFactor: line.unitFactor,
        qtyInUnit: line.qty,
      });
      recordStockMove(data, {
        product: prod,
        warehouseId: rep.vanWarehouseId,
        type: 'rep_load',
        qtyDelta: line.qtyInBase,
        note: `استلام عهدة طلب #${reqObj.no} من ${sourceWh.name}`,
        ref: `REQ-${reqObj.no}`,
        by: actor,
        repId: rep.id,
        unit: line.unit,
        unitFactor: line.unitFactor,
        qtyInUnit: line.qty,
      });
    }

    reqObj.items = finalItems;
    reqObj.fromWarehouseId = sourceWh.id;
    reqObj.fromWarehouseName = sourceWh.name;
    reqObj.status = 'received';
    reqObj.reviewedBy = clean(actor, 60);
    reqObj.reviewedAt = new Date().toISOString();
    recordAudit(data, {
      action: 'rep.request.approve',
      entity: 'repStockRequest',
      entityId: reqObj.id,
      actor,
      after: { no: reqObj.no, repId: rep.id, itemsCount: finalItems.length },
    });
    return { request: reqObj };
  }

  function rejectRepStockRequest(data, { requestId, reason = '', actor = 'owner' }) {
    ensureFieldReps(data);
    const reqObj = data.repStockRequests.find((r) => r.id === requestId);
    if (!reqObj) throw fail(404, 'طلب البضاعة غير موجود');
    if (reqObj.status !== 'requested') throw fail(409, 'تمت معالجة هذا الطلب مسبقًا');
    reqObj.status = 'rejected';
    reqObj.rejectReason = clean(reason, 200);
    reqObj.reviewedBy = clean(actor, 60);
    reqObj.reviewedAt = new Date().toISOString();
    recordAudit(data, {
      action: 'rep.request.reject',
      entity: 'repStockRequest',
      entityId: reqObj.id,
      actor,
      after: { no: reqObj.no, reason: reqObj.rejectReason },
    });
    return { request: reqObj };
  }

  // ---- Rep-to-Rep Direct Transfer (Owner approval required) ----
  function createRepTransferRequest(
    data,
    { fromRepId, toRepId, items = [], note = '', clientId = null, actor = 'rep' }
  ) {
    const fromRep = getRepById(data, fromRepId);
    const toRep = getRepById(data, toRepId);
    if (!fromRep || fromRep.active === false) throw fail(404, 'المندوب المُرسِل غير موجود أو موقوف');
    if (!toRep || toRep.active === false) throw fail(404, 'المندوب المستلِم غير موجود أو موقوف');
    if (fromRep.id === toRep.id) throw fail(400, 'لا يمكن التحويل لنفس المندوب');
    if (clientId) {
      const dup = data.repTransferRequests.find((t) => t.clientId === clientId);
      if (dup) return { transfer: dup, duplicate: true };
    }
    if (!Array.isArray(items) || items.length === 0) throw fail(400, 'أضف صنفًا واحدًا على الأقل للتحويل');

    const normalized = [];
    for (const raw of items) {
      const prod = (data.products || []).find((p) => p.active !== false && p.id === raw.productId);
      if (!prod) throw fail(400, 'صنف غير موجود');
      const line = normalizeLineWithUnit(prod, raw);
      const avail = getWarehouseStock(prod, fromRep.vanWarehouseId);
      if (avail + 1e-9 < line.qtyInBase) {
        throw fail(400, `الكمية غير متوفرة في عهدة ${fromRep.name} للصنف ${prod.name}`, { code: 'stock' });
      }
      normalized.push(line);
    }

    const tr = {
      id: crypto.randomUUID(),
      no: nextSeq(data, 'rep_tr', data.repTransferRequests.length),
      fromRepId: fromRep.id,
      fromRepName: fromRep.name,
      toRepId: toRep.id,
      toRepName: toRep.name,
      items: normalized,
      status: 'requested',
      note: clean(note, 240),
      clientId: clientId || null,
      createdBy: clean(actor, 60),
      createdAt: new Date().toISOString(),
      reviewedBy: null,
      reviewedAt: null,
      rejectReason: '',
    };
    data.repTransferRequests.unshift(tr);
    pushRepAlert(data, {
      repId: fromRep.id,
      repName: fromRep.name,
      kind: 'rep_transfer',
      severity: 'info',
      message: `طلب تحويل بضاعة #${tr.no} من ${fromRep.name} إلى ${toRep.name}`,
      refId: tr.id,
    });
    recordAudit(data, {
      action: 'rep.transfer.request',
      entity: 'repTransfer',
      entityId: tr.id,
      actor,
      after: { no: tr.no, from: fromRep.name, to: toRep.name },
    });
    return { transfer: tr };
  }

  function approveRepTransferRequest(data, { transferId, actor = 'owner' }) {
    ensureFieldReps(data);
    const tr = data.repTransferRequests.find((t) => t.id === transferId);
    if (!tr) throw fail(404, 'طلب التحويل غير موجود');
    if (tr.status !== 'requested') throw fail(409, 'تمت معالجة هذا التحويل مسبقًا');
    const fromRep = getRepById(data, tr.fromRepId);
    const toRep = getRepById(data, tr.toRepId);
    if (!fromRep || !toRep) throw fail(404, 'بيانات أحد المندوبين غير موجودة');

    for (const line of tr.items) {
      const prod = (data.products || []).find((p) => p.id === line.productId);
      if (!prod) throw fail(400, `الصنف ${line.name} غير موجود`);
      const avail = getWarehouseStock(prod, fromRep.vanWarehouseId);
      if (avail + 1e-9 < line.qtyInBase) {
        throw fail(400, `الرصيد في عهدة ${fromRep.name} غير كافٍ للصنف ${prod.name}`, { code: 'stock' });
      }
    }

    for (const line of tr.items) {
      const prod = data.products.find((p) => p.id === line.productId);
      recordStockMove(data, {
        product: prod,
        warehouseId: fromRep.vanWarehouseId,
        type: 'rep_transfer_out',
        qtyDelta: -line.qtyInBase,
        note: `تحويل #${tr.no} إلى ${toRep.name}`,
        ref: `RTR-${tr.no}`,
        by: actor,
        repId: fromRep.id,
        unit: line.unit,
        unitFactor: line.unitFactor,
        qtyInUnit: line.qty,
      });
      recordStockMove(data, {
        product: prod,
        warehouseId: toRep.vanWarehouseId,
        type: 'rep_transfer_in',
        qtyDelta: line.qtyInBase,
        note: `تحويل #${tr.no} من ${fromRep.name}`,
        ref: `RTR-${tr.no}`,
        by: actor,
        repId: toRep.id,
        unit: line.unit,
        unitFactor: line.unitFactor,
        qtyInUnit: line.qty,
      });
    }

    tr.status = 'approved';
    tr.reviewedBy = clean(actor, 60);
    tr.reviewedAt = new Date().toISOString();
    recordAudit(data, {
      action: 'rep.transfer.approve',
      entity: 'repTransfer',
      entityId: tr.id,
      actor,
      after: { no: tr.no, from: fromRep.name, to: toRep.name },
    });
    return { transfer: tr };
  }

  function rejectRepTransferRequest(data, { transferId, reason = '', actor = 'owner' }) {
    ensureFieldReps(data);
    const tr = data.repTransferRequests.find((t) => t.id === transferId);
    if (!tr) throw fail(404, 'طلب التحويل غير موجود');
    if (tr.status !== 'requested') throw fail(409, 'تمت معالجة هذا التحويل مسبقًا');
    tr.status = 'rejected';
    tr.rejectReason = clean(reason, 200);
    tr.reviewedBy = clean(actor, 60);
    tr.reviewedAt = new Date().toISOString();
    recordAudit(data, {
      action: 'rep.transfer.reject',
      entity: 'repTransfer',
      entityId: tr.id,
      actor,
      after: { no: tr.no, reason: tr.rejectReason },
    });
    return { transfer: tr };
  }

  return {
    createRepStockRequest,
    approveRepStockRequest,
    rejectRepStockRequest,
    createRepTransferRequest,
    approveRepTransferRequest,
    rejectRepTransferRequest,
  };
}
