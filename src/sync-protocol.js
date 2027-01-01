// Sync protocol transport facade: validation, batch accept/pull, and re-exports.
import {
  ensureSyncState,
  registerSyncDevice,
  listSyncDevices,
  revokeSyncDevice,
  verifySyncDeviceToken,
  createPairingCode,
  listActivePairingCodes,
  revokePairingCode,
  claimPairingCode,
} from './sync-devices.js';
import {
  applySyncEvent,
  backfillMissingSyncAccounting,
} from './sync-apply.js';
import { ensureWarehouses, getWarehouseStock } from './warehouses.js';
import { round2, round3 } from './money.js';

export {
  ensureSyncState,
  registerSyncDevice,
  listSyncDevices,
  revokeSyncDevice,
  verifySyncDeviceToken,
  createPairingCode,
  listActivePairingCodes,
  revokePairingCode,
  claimPairingCode,
  applySyncEvent,
  backfillMissingSyncAccounting,
};

const ALLOWED_ENTITIES = new Set([
  'product', 'sale', 'purchase', 'stock-move', 'transfer', 'party', 'payment', 'journal-entry',
  'rep-sale', 'rep-collection', 'rep-return', 'rep-visit', 'rep-request', 'rep-transfer', 'rep-expense', 'rep-customer',
  'rep-location', 'rep-shift-start', 'rep-shift-end', 'rep-sos',
]);
const ALLOWED_OPERATIONS = new Set(['create', 'update', 'delete', 'post', 'void']);
const MAX_BATCH = 100;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const clean = (v, max = 120) => String(v ?? '').trim().slice(0, max);

export function validateSyncEvent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'العملية غير صالحة.';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(input.id || ''))) return 'معرّف العملية يجب أن يكون UUID صحيحًا.';
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(String(input.deviceId || ''))) return 'معرّف الجهاز غير صالح.';
  if (!Number.isSafeInteger(input.sequence) || input.sequence < 1) return 'رقم تسلسل العملية يجب أن يكون عددًا صحيحًا موجبًا.';
  if (!ALLOWED_ENTITIES.has(input.entity)) return 'نوع السجل غير مدعوم للمزامنة.';
  if (!ALLOWED_OPERATIONS.has(input.operation)) return 'نوع العملية غير مدعوم للمزامنة.';
  if (typeof input.entityId !== 'string' || input.entityId.length < 1 || input.entityId.length > 100) return 'معرّف السجل غير صالح.';
  if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) return 'بيانات العملية يجب أن تكون كائنًا.';
  let bytes;
  try { bytes = Buffer.byteLength(JSON.stringify(input.payload)); } catch { return 'بيانات العملية غير قابلة للقراءة.'; }
  if (bytes > MAX_PAYLOAD_BYTES) return 'حجم العملية أكبر من الحد المسموح (64 كيلوبايت).';
  if (input.createdAt && Number.isNaN(Date.parse(input.createdAt))) return 'تاريخ العملية غير صالح.';
  return null;
}

export function acceptSyncBatch(data, deviceId, events, opts = {}) {
  ensureSyncState(data);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(String(deviceId || ''))) return { status: 400, error: 'معرّف الجهاز غير صالح.' };
  if (!Array.isArray(events) || events.length < 1 || events.length > MAX_BATCH) return { status: 400, error: 'أرسل من 1 إلى 100 عملية في الدفعة الواحدة.' };
  const ids = new Set();
  const sequences = new Set();
  for (const event of events) {
    const issue = validateSyncEvent(event);
    if (issue) return { status: 400, error: issue, eventId: event?.id || null };
    if (event.deviceId !== deviceId) return { status: 400, error: 'الجهاز المرسل لا يطابق معرّف العملية.' };
    if (ids.has(event.id) || sequences.has(event.sequence)) return { status: 409, error: 'الدفعة تحتوي على معرّف أو تسلسل مكرر.' };
    ids.add(event.id); sequences.add(event.sequence);
  }
  const known = new Set(data.syncEvents.map((e) => e.id));
  const accepted = [];
  const shouldApply = opts.apply !== false;
  let appliedCount = 0;
  let queuedCount = 0;
  let conflictsCount = 0;
  for (const event of events) {
    if (known.has(event.id)) { accepted.push({ id: event.id, duplicate: true }); continue; }
    data.syncCursor += 1;
    const nowIso = new Date().toISOString();
    const outcome = shouldApply ? applySyncEvent(data, event, opts) : { status: 'pending_review', reason: 'وضع النقل فقط' };
    if (outcome.status === 'applied') appliedCount += 1;
    else if (outcome.status === 'conflict') conflictsCount += 1;
    else queuedCount += 1;
    data.syncEvents.push({
      id: event.id, deviceId, sequence: event.sequence, entity: event.entity,
      operation: event.operation, entityId: event.entityId, payload: event.payload,
      createdAt: event.createdAt || nowIso, receivedAt: nowIso,
      cursor: data.syncCursor, status: outcome.status,
      ...(outcome.status === 'applied' ? { appliedAt: nowIso } : { applyReason: outcome.reason || '' }),
      ...(outcome.conflict ? { conflict: outcome.conflict } : {}),
    });
    accepted.push({
      id: event.id, duplicate: false, cursor: data.syncCursor, status: outcome.status,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
      ...(outcome.conflict ? { conflict: outcome.conflict } : {}),
    });
  }
  if (data.syncEvents.length > 100_000) data.syncEvents.splice(0, 10_000);
  const existingDev = data.syncDevices.find((d) => d.id === deviceId);
  const nowIso = new Date().toISOString();
  if (existingDev) {
    existingDev.lastSeenAt = nowIso;
    existingDev.lastCursor = data.syncCursor;
    if (opts.actorName) existingDev.lastActor = clean(opts.actorName, 60);
  } else {
    data.syncDevices.push({ id: deviceId, firstSeenAt: nowIso, lastSeenAt: nowIso, lastCursor: data.syncCursor, ...(opts.actorName ? { lastActor: clean(opts.actorName, 60) } : {}) });
  }
  return { status: 200, accepted, appliedCount, queuedCount, conflictsCount, cursor: data.syncCursor };
}

export function applyPendingSyncEvents(data, opts = {}) {
  ensureSyncState(data);
  let applied = 0;
  let remaining = 0;
  const nowIso = new Date().toISOString();
  for (const ev of data.syncEvents) {
    if (ev.status !== 'pending_review') continue;
    // Retried rep events keep the rep's own price and discount limits.
    const isRep = String(ev.entity || '').startsWith('rep-');
    const outcome = applySyncEvent(data, ev, isRep ? { ...opts, isOwner: false, perms: ['reps'] } : opts);
    if (outcome.status === 'applied') {
      ev.status = 'applied';
      ev.appliedAt = nowIso;
      delete ev.applyReason;
      applied += 1;
    } else {
      ev.applyReason = outcome.reason || '';
      remaining += 1;
    }
  }
  return { applied, remaining };
}

function redactEventCosts(event) {
  const pl = event.payload;
  if (!pl || typeof pl !== 'object') return event;
  const cloned = { ...pl };
  if ('cost' in cloned) delete cloned.cost;
  if (Array.isArray(cloned.items)) {
    cloned.items = cloned.items.map((it) => {
      if (!it || typeof it !== 'object') return it;
      const copy = { ...it };
      delete copy.cost;
      return copy;
    });
  }
  return { ...event, payload: cloned };
}

export function pullSyncEvents(data, after = 0, limit = 100, opts = {}) {
  ensureSyncState(data);
  const cursor = Number(after);
  const take = Number(limit);
  if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isInteger(take) || take < 1 || take > 500) {
    return { status: 400, error: 'مؤشر المزامنة أو حجم الدفعة غير صالح.' };
  }
  const includeCost = opts.includeCost !== false;
  const raw = data.syncEvents.filter((event) => event.cursor > cursor).slice(0, take);
  const events = includeCost ? raw : raw.map(redactEventCosts);
  return { status: 200, events, nextCursor: raw.at(-1)?.cursor ?? cursor, serverCursor: data.syncCursor };
}

export function listSyncQueue(data, { includeCost = true, limit = 50 } = {}) {
  ensureSyncState(data);
  const take = Math.min(200, Math.max(1, Number(limit) || 50));
  const sanitize = (ev) => {
    const out = includeCost ? { ...ev } : redactEventCosts(ev);
    if (!includeCost && out.conflict) {
      const c = { ...out.conflict };
      delete c.serverCost;
      delete c.incomingCost;
      out.conflict = c;
    }
    return out;
  };
  const conflicts = data.syncEvents.filter((e) => e.status === 'conflict').slice(-take).reverse().map(sanitize);
  const pending = data.syncEvents.filter((e) => e.status === 'pending_review').slice(-take).reverse().map(sanitize);
  const recent = data.syncEvents.filter((e) => e.status === 'applied' || e.status === 'resolved_server').slice(-take).reverse().map(sanitize);
  return { conflicts, pending, recent, cursor: data.syncCursor };
}

export function resolveSyncConflict(data, eventId, resolution, opts = {}) {
  ensureSyncState(data);
  const ev = data.syncEvents.find((e) => e.id === eventId);
  if (!ev) return { ok: false, status: 404, error: 'الحدث غير موجود.' };
  if (ev.status !== 'conflict' && ev.status !== 'pending_review') {
    return { ok: false, status: 409, error: 'تم البت في هذا التعارض مسبقًا.' };
  }
  const nowIso = new Date().toISOString();
  if (resolution === 'keep_server') {
    ev.status = 'resolved_server';
    ev.resolvedAt = nowIso;
    ev.resolution = 'keep_server';
    ev.resolvedBy = clean(opts.actorName || 'owner', 60);
    return { ok: true, status: 200, event: ev };
  }
  if (resolution === 'accept_incoming') {
    const outcome = applySyncEvent(data, ev, { ...opts, isOwner: true, forceAcceptPrice: true });
    if (outcome.status !== 'applied') {
      return { ok: false, status: 400, error: outcome.reason || 'تعذر تطبيق التعديل الوارد.' };
    }
    ev.status = 'applied';
    ev.appliedAt = nowIso;
    ev.resolvedAt = nowIso;
    ev.resolution = 'accept_incoming';
    ev.resolvedBy = clean(opts.actorName || 'owner', 60);
    delete ev.applyReason;
    return { ok: true, status: 200, event: ev };
  }
  return { ok: false, status: 400, error: 'اختر إجراءً صالحًا لحل التعارض.' };
}

export function computeBranchesSummary(data, { from = '', to = '', branchId = '' } = {}) {
  ensureWarehouses(data, data.settings?.lang);
  ensureSyncState(data);
  const fromMs = from ? (Date.parse(from) || 0) : 0;
  const toMs = to ? (Date.parse(to) || Infinity) : Infinity;
  const warehouses = (data.warehouses || []).filter((w) => w && w.active !== false);
  const mainId = warehouses[0]?.id || 'wh-main';
  const thirtyDaysAgoMs = Date.now() - 30 * 86_400_000;

  const summary = warehouses.map((wh) => {
    const sales = (data.sales || []).filter((s) => {
      if (!s || s.refunded) return false;
      const t = Date.parse(s.at || '') || 0;
      if (t < fromMs || t > toMs) return false;
      const whId = s.warehouseId || mainId;
      return whId === wh.id;
    });
    const revenue = round2(sales.reduce((sum, s) => sum + (Number(s.total) || 0), 0));
    const cogs = round2(sales.reduce((sum, s) => (
      sum + (s.items || []).reduce((a, it) => a + (Number(it.qty) || 0) * (Number(it.cost) || 0), 0)
    ), 0));
    const profit = round2(revenue - cogs);
    const marginPct = revenue > 0 ? round2((profit / revenue) * 100) : 0;
    const avgBasket = sales.length > 0 ? round2(revenue / sales.length) : 0;

    const soldQtyMap = new Map();
    const topMap = new Map();
    for (const s of sales) {
      const sMs = Date.parse(s.at || '') || 0;
      for (const it of s.items || []) {
        const pid = it.productId || it.name || '';
        const q = Number(it.qty) || 0;
        const rev = q * (Number(it.price) || 0);
        if (sMs >= thirtyDaysAgoMs) soldQtyMap.set(pid, (soldQtyMap.get(pid) || 0) + q);
        const cur = topMap.get(pid) || { id: pid, name: it.name || pid, qty: 0, revenue: 0 };
        cur.qty = round3(cur.qty + q);
        cur.revenue = round2(cur.revenue + rev);
        topMap.set(pid, cur);
      }
    }
    const topProducts = [...topMap.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5);

    let stockUnits = 0;
    let inventoryValue = 0;
    let lowStockCount = 0;
    let deadStockCount = 0;
    const reorderList = [];
    for (const p of data.products || []) {
      if (!p || p.active === false) continue;
      const qty = getWarehouseStock(p, wh.id);
      stockUnits += qty;
      inventoryValue += qty * (Number(p.cost) || 0);
      const min = Number(p.minStock) || 0;
      if (min > 0 && qty <= min) {
        lowStockCount++;
        reorderList.push({ id: p.id, name: p.name, stock: round3(qty), minStock: round3(min), deficit: round3(Math.max(0, min - qty)) });
      }
      if (qty > 0 && (soldQtyMap.get(p.id) || 0) === 0 && (Number(p.sold30) || 0) === 0) {
        deadStockCount++;
      }
    }
    reorderList.sort((a, b) => b.deficit - a.deficit);
    const devices = (data.syncDevices || []).filter((d) => !d.revoked && d.tokenHash && (d.warehouseId || mainId) === wh.id).length;
    return {
      id: wh.id,
      code: wh.code,
      name: wh.name,
      type: wh.type || 'warehouse',
      salesCount: sales.length,
      revenue,
      profit,
      marginPct,
      avgBasket,
      stockUnits: round3(stockUnits),
      inventoryValue: round2(inventoryValue),
      lowStockCount,
      deadStockCount,
      topProducts,
      reorderList: reorderList.slice(0, 8),
      devices,
    };
  });

  const totSales = summary.reduce((a, b) => a + b.salesCount, 0);
  const totRev = round2(summary.reduce((a, b) => a + b.revenue, 0));
  const totProfit = round2(summary.reduce((a, b) => a + b.profit, 0));
  const cleanBranchId = clean(branchId || '', 80);
  const selectedBranch = cleanBranchId ? (summary.find((b) => b.id === cleanBranchId) || null) : null;

  return {
    branches: summary,
    selectedBranch,
    totals: {
      salesCount: totSales,
      revenue: totRev,
      profit: totProfit,
      marginPct: totRev > 0 ? round2((totProfit / totRev) * 100) : 0,
      avgBasket: totSales > 0 ? round2(totRev / totSales) : 0,
      stockUnits: round3(summary.reduce((a, b) => a + b.stockUnits, 0)),
      inventoryValue: round2(summary.reduce((a, b) => a + b.inventoryValue, 0)),
      lowStockCount: summary.reduce((a, b) => a + b.lowStockCount, 0),
      deadStockCount: summary.reduce((a, b) => a + b.deadStockCount, 0),
      devices: summary.reduce((a, b) => a + b.devices, 0),
    },
  };
}
