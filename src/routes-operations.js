// Operations routes (units, batches, parties, warehouses, transfers, shifts, audit logs)
// extracted cleanly from src/app.js.
import { send, readJson } from './http.js';
import { ensureUnitsAndBatches, setProductUnits, upsertBatch, getExpiringBatches } from './units-batches.js';
import { ensureParties, upsertParty, getPartyStatement } from './parties.js';
import { ensureWarehouses, createWarehouse, createTransfer, receiveTransfer, rejectTransfer, getWarehouseStock } from './warehouses.js';
import { ensureAuditAndShifts, findOpenShift, openShift, closeShift, calculateShiftExpectedCash, recordAudit } from './audit-shifts.js';
import { round3 } from './money.js';

export function createOperationsHandlers({ data, clean, normDigits, save, books, notify }) {
  return async function handleOperations(req, res, url, p, method, who) {
    const owner = who === 'owner';
    const ownerOnly = () => send(res, 403, { error: 'Only the owner can do this' });
    ensureAuditAndShifts(data);
    ensureWarehouses(data, data?.settings?.lang || 'ar');
    ensureParties(data);
    ensureUnitsAndBatches(data);

    const prodUnitsMatch = p.match(/^\/api\/products\/([^/]+)\/units$/);
    if (prodUnitsMatch && method === 'PUT') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const out = setProductUnits(data, { productId: prodUnitsMatch[1], unitConversions: Array.isArray(b.unitConversions) ? b.unitConversions : [], actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error });
      save();
      return send(res, 200, { product: out.product });
    }
    if (p === '/api/batches' && method === 'GET') {
      const productId = url.searchParams.get('productId');
      return send(res, 200, { batches: (data.batches || []).filter((b) => !productId || b.productId === productId).slice(0, 300) });
    }
    if (p === '/api/batches' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const out = upsertBatch(data, { productId: b.productId, batchNo: b.batchNo, expiryDate: b.expiryDate || null, qty: Number(normDigits(b.qty ?? 0)), warehouseId: b.warehouseId || null, actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error });
      save();
      return send(res, 201, { batch: out.batch });
    }
    if (p === '/api/batches/expiring' && method === 'GET') {
      return send(res, 200, { batches: getExpiringBatches(data, Number(normDigits(url.searchParams.get('days') ?? 30)) || 30) });
    }

    if (p === '/api/parties' && method === 'GET') {
      const t = url.searchParams.get('type');
      return send(res, 200, { parties: (data.parties || []).filter((pt) => !t || pt.type === t) });
    }
    if (p === '/api/parties' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const out = !b.id
        ? (() => { try { return { party: books.createParty({ ...b, creditLimit: normDigits(b.creditLimit ?? 0), openingBalance: normDigits(b.openingBalance ?? 0), force: true }, req.actor) }; } catch (e) { return { error: e.message }; } })()
        : upsertParty(data, { id: b.id || null, type: b.type, name: b.name, phone: b.phone, address: b.address, taxNo: b.taxNo, creditLimit: Number(normDigits(b.creditLimit ?? 0)), openingBalance: Number(normDigits(b.openingBalance ?? 0)), actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error });
      save();
      return send(res, 201, { party: out.party });
    }
    const partyStmtMatch = p.match(/^\/api\/parties\/([^/]+)\/statement$/);
    if (partyStmtMatch && method === 'GET') {
      const stmt = getPartyStatement(data, partyStmtMatch[1]);
      return stmt ? send(res, 200, stmt) : send(res, 404, { error: 'Party not found' });
    }
    const partyPayMatch = p.match(/^\/api\/parties\/([^/]+)\/payments$/);
    if (partyPayMatch && method === 'POST') {
      const b = await readJson(req);
      try {
        const out = books.partyPayment({ partyId: partyPayMatch[1], amount: b.amount, method: b.method, ref: clean(b.ref, 60), note: clean(b.note, 200), by: req.actor });
        save();
        return send(res, 201, { party: out.party, entry: out.entry });
      } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    }
    const partyLedgerMatch = p.match(/^\/api\/parties\/([^/]+)\/ledger$/);
    if (partyLedgerMatch && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      try {
        const amt = Math.abs(Number(normDigits(b.amount ?? 0)));
        const out = books.partyAdjust({ partyId: partyLedgerMatch[1], delta: (b.kind === 'payment' || b.kind === 'credit' ? -amt : amt), note: clean(b.note, 200) || 'تسوية يدوية', by: req.actor });
        save();
        return send(res, 201, out);
      } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    }

    if (p === '/api/warehouses' && method === 'GET') {
      const list = (data.warehouses || []).map((w) => ({
        ...w,
        totalUnits: round3((data.products || []).reduce((sum, pr) => sum + getWarehouseStock(pr, w.id), 0)),
      }));
      return send(res, 200, { warehouses: list });
    }
    if (p === '/api/warehouses' && method === 'POST') {
      if (!owner) return send(res, 403, { error: 'Only the owner can create a warehouse' });
      const b = await readJson(req);
      const out = createWarehouse(data, { name: b.name, code: b.code, type: b.type, actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error });
      save();
      return send(res, 201, { warehouse: out.warehouse });
    }
    const whMatch = p.match(/^\/api\/warehouses\/([\w-]+)$/);
    if (whMatch && method === 'PUT') {
      if (!owner) return send(res, 403, { error: 'Only the owner can update a warehouse' });
      const b = await readJson(req);
      const wh = (data.warehouses || []).find((w) => w.id === whMatch[1]);
      if (!wh) return send(res, 404, { error: 'المخزن غير موجود' });
      const nextName = clean(b.name, 100);
      if (!nextName) return send(res, 400, { error: 'اسم المخزن مطلوب' });
      const prevName = wh.name;
      wh.name = nextName;
      recordAudit(data, { action: 'warehouse.update', entity: 'warehouse', entityId: wh.id, actor: req.actor, before: { name: prevName }, after: { name: nextName } });
      save();
      return send(res, 200, { warehouse: wh });
    }
    if (p === '/api/transfers' && method === 'GET') {
      return send(res, 200, { transfers: (data.transfers || []).slice(0, 200) });
    }
    if (p === '/api/transfers' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const items = Array.isArray(b.items) ? b.items.map((it) => ({ productId: it.productId, qty: Number(normDigits(it.qty)) })) : [];
      const out = createTransfer(data, { fromWarehouseId: b.fromWarehouseId, toWarehouseId: b.toWarehouseId, items, note: b.note, actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error, code: out.code });
      save();
      return send(res, 201, { transfer: out.transfer });
    }
    const trReceiveMatch = p.match(/^\/api\/transfers\/([^/]+)\/receive$/);
    if (trReceiveMatch && method === 'POST') {
      const out = receiveTransfer(data, { transferId: trReceiveMatch[1], actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error });
      save();
      return send(res, 200, { transfer: out.transfer });
    }
    const trRejectMatch = p.match(/^\/api\/transfers\/([^/]+)\/reject$/);
    if (trRejectMatch && method === 'POST') {
      if (!owner) return send(res, 403, { error: 'Only the owner can reject a transfer' });
      const b = await readJson(req);
      const out = rejectTransfer(data, { transferId: trRejectMatch[1], reason: b.reason, actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error });
      save();
      return send(res, 200, { transfer: out.transfer });
    }

    if (p === '/api/shifts/current' && method === 'GET') {
      const cur = findOpenShift(data, req.actor !== 'owner' ? req.actor : null) || findOpenShift(data);
      return send(res, 200, { shift: cur ? { ...cur, expectedCash: calculateShiftExpectedCash(data, cur) } : null });
    }
    if (p === '/api/shifts' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { shifts: (data.shifts || []).slice(0, 100).map((sh) => (sh.status === 'open' ? { ...sh, expectedCash: calculateShiftExpectedCash(data, sh) } : sh)) });
    }
    if (p === '/api/shifts/open' && method === 'POST') {
      const b = await readJson(req);
      const out = openShift(data, { openingCash: normDigits(b.openingCash ?? b.cash ?? 0), note: clean(b.note, 200), actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error });
      save();
      return send(res, 201, { shift: out.shift });
    }
    if (p === '/api/shifts/close' && method === 'POST') {
      const b = await readJson(req);
      const out = closeShift(data, { shiftId: b.shiftId || null, closingCash: normDigits(b.closingCash ?? b.cash ?? 0), note: clean(b.note, 200), actor: req.actor });
      if (out.error) return send(res, 400, { error: out.error });
      notify.event.shiftClosed(out.shift);
      save();
      return send(res, 200, { shift: out.shift });
    }
    if (p === '/api/audit-logs' && method === 'GET') {
      if (!owner) return ownerOnly();
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100));
      const entity = clean(url.searchParams.get('entity') || '', 40);
      return send(res, 200, { logs: (data.auditLogs || []).filter((e) => !entity || e.entity === entity).slice(0, limit) });
    }

    return send(res, 404, { error: 'Not found' });
  };
}
