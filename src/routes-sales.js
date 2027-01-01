// Sales, catalog, inventory, CSV import/export, and analytics routes.
// Extracted from app.js to keep the core server concise and maintainable.
import crypto from 'node:crypto';
import { send, readJson, readBody, SAVE_FAILED_MESSAGE } from './http.js';
import { getProfitSummary, getProductPerformance, productPerformanceToCsv } from './reports.js';
import { ensureSaleToken, evaluateCoupon, getRatingStats } from './commerce.js';
import { recordAudit } from './audit-shifts.js';
import { round2, round3, multiplyToMinor, fromMinor, sumMoney, computeItemsCost, PIASTER_SCALE } from './money.js';
import { getEffectivePrice, decorateProductPricing, getSaleMethodAmount, METHOD_LABELS_AR } from './growth-suite.js';
import { normalizeSku, skuKey, findSkuConflict, findBarcodeConflict, nextAutoSku, autoAssignMissingSkus } from './sku.js';
import { restoreBatchesFEFO } from './units-batches.js';

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        cell += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',' || c === ';' || c === '\t') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

export function createSalesCatalogHandlers(ctx) {
  const {
    data, clean, normDigits, save, product, byCode, low, move,
    totalsFor, redeemFor, loyalty, sell, report, books, notify, dayOf, today,
    catalogIndex = null, getDataVersion = () => 0, onSaleRefunded = null, flush,
  } = ctx;
  let overviewCache = { key: '', value: null };
  let saleByClientId = new Map();
  let lastSalesRef = null;
  let lastSalesLen = 0;
  const syncSaleClientIndex = () => {
    const arr = Array.isArray(data.sales) ? data.sales : [];
    if (arr !== lastSalesRef || arr.length < lastSalesLen) {
      saleByClientId = new Map();
      for (let i = 0; i < arr.length; i++) {
        const s = arr[i];
        if (s && s.clientId) saleByClientId.set(s.clientId, s);
      }
    } else if (arr.length > lastSalesLen) {
      for (let i = lastSalesLen; i < arr.length; i++) {
        const s = arr[i];
        if (s && s.clientId) saleByClientId.set(s.clientId, s);
      }
    }
    lastSalesRef = arr;
    lastSalesLen = arr.length;
  };
  const findSaleByClientId = (cid) => {
    if (!cid) return null;
    syncSaleClientIndex();
    const hit = saleByClientId.get(cid);
    return hit && hit.clientId === cid ? hit : null;
  };

  const newProduct = () => ({
    id: crypto.randomUUID(),
    name: '',
    sku: '',
    barcode: '',
    etaCode: '',
    etaUnitType: 'EA',
    category: data.settings.categories[0] || '',
    unit: data.settings.units[0] || '',
    price: 0,
    cost: 0,
    stock: 0,
    minStock: 0,
    active: true,
    createdAt: new Date().toISOString(),
  });

  function applyProduct(pr, b, { requireSku = true } = {}) {
    if (typeof b.name === 'string') pr.name = clean(b.name, 120);
    if (b.barcode !== undefined) pr.barcode = clean(normDigits(b.barcode), 40);
    if (b.sku !== undefined) pr.sku = normalizeSku(b.sku, normDigits);
    if (typeof b.etaCode === 'string') pr.etaCode = clean(normDigits(b.etaCode), 60);
    if (typeof b.etaUnitType === 'string' && b.etaUnitType.trim()) pr.etaUnitType = clean(b.etaUnitType.toUpperCase(), 12);
    for (const k of ['category', 'unit']) {
      if (typeof b[k] === 'string' && b[k].trim()) {
        pr[k] = clean(b[k], 40);
        const list = k === 'category' ? data.settings.categories : data.settings.units;
        if (!list.includes(pr[k])) list.push(pr[k]);
      }
    }
    for (const k of ['price', 'cost']) {
      if (b[k] != null && b[k] !== '') pr[k] = Math.max(0, round2(normDigits(b[k])));
    }
    if (b.minStock != null && b.minStock !== '') pr.minStock = Math.max(0, round3(normDigits(b.minStock)));
    if (typeof b.active === 'boolean') pr.active = b.active;
    if (typeof b.public === 'boolean') pr.public = b.public;
    if (typeof b.description === 'string') pr.description = clean(b.description, 500);
    if (typeof b.imageUrl === 'string') {
      const img = clean(b.imageUrl, 1000);
      pr.imageUrl = (!img || img.startsWith('/api/media/') || /^https?:\/\//i.test(img)) ? img : '';
    }
    if (typeof b.clearanceActive === 'boolean') pr.clearanceActive = b.clearanceActive;
    if (b.clearancePercent != null && b.clearancePercent !== '') {
      pr.clearancePercent = Math.min(90, Math.max(0, round2(normDigits(b.clearancePercent))));
    }
    if (typeof b.clearanceNote === 'string') pr.clearanceNote = clean(b.clearanceNote, 120);
    if (!pr.name) return 'Product name is required';
    if (requireSku && !pr.sku) {
      return 'كود المنتج الفريد (SKU / PLU) مطلوب ويجب أن يكون مختلفًا عن الباركود';
    }
    if (pr.sku) {
      const skuConflict = findSkuConflict(data.products, pr.sku, pr.id, normDigits);
      if (skuConflict) {
        return `كود المنتج "${pr.sku}" مستخدم بالفعل للمنتج "${skuConflict.name}"`;
      }
    }
    if (pr.barcode) {
      const bcConflict = findBarcodeConflict(data.products, pr.barcode, pr.id, normDigits);
      if (bcConflict) {
        return `الباركود "${pr.barcode}" مستخدم بالفعل للمنتج "${bcConflict.name}"`;
      }
    }
    return null;
  }

  const CSV_ALIAS = {
    name: ['name', 'الاسم', 'المنتج', 'الصنف'],
    barcode: ['barcode', 'الباركود'],
    sku: ['sku', 'code', 'الكود'],
    etaCode: ['etacode', 'eta_code', 'egs', 'gs1', 'كود الضرائب'],
    category: ['category', 'القسم', 'الفئة'],
    unit: ['unit', 'الوحدة'],
    price: ['price', 'السعر', 'سعر البيع'],
    cost: ['cost', 'التكلفة', 'سعر الشراء'],
    stock: ['stock', 'qty', 'quantity', 'الكمية', 'الرصيد'],
    min: ['min', 'minstock', 'الحد الأدنى'],
  };

  function parseProductCsvPreview(text) {
    const rows = parseCsv(String(text || '').replace(/^\uFEFF/, ''));
    if (rows.length < 2) return { error: 'The file needs a header row and at least one product' };
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = Object.fromEntries(Object.entries(CSV_ALIAS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))]));
    if (col.name < 0) return { error: 'No name column' };

    const seenBarcodes = new Set();
    const seenSkus = new Set();
    const parsed = [];
    let valid = 0;
    let invalid = 0;
    let creates = 0;
    let updates = 0;

    rows.slice(1).forEach((r, idx) => {
      const line = idx + 2;
      const v = (k) => (col[k] >= 0 ? normDigits(r[col[k]] ?? '').trim() : '');
      const name = clean(r[col.name], 120);
      const barcode = v('barcode');
      const sku = v('sku');
      const etaCode = v('etaCode');
      const category = v('category');
      const unit = v('unit');
      const rawPrice = v('price');
      const rawCost = v('cost');
      const rawStock = v('stock');
      const rawMin = v('min');

      const errors = [];
      const warnings = [];
      if (!name) errors.push('اسم المنتج مطلوب');
      const checkNum = (raw, label) => {
        if (raw === '') return null;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) {
          errors.push(`${label} غير صالح`);
          return null;
        }
        return n;
      };
      const price = checkNum(rawPrice, 'السعر');
      const cost = checkNum(rawCost, 'التكلفة');
      const stock = checkNum(rawStock, 'الكمية');
      const minStock = checkNum(rawMin, 'الحد الأدنى');

      if (barcode) {
        if (seenBarcodes.has(barcode)) warnings.push('باركود مكرر داخل الملف');
        seenBarcodes.add(barcode);
      }
      const normSku = normalizeSku(sku, normDigits);
      const skuNormKey = skuKey(normSku, normDigits);
      const existing = name
        ? ((barcode && data.products.find((x) => x.barcode === barcode))
          || (skuNormKey && data.products.find((x) => skuKey(x.sku, normDigits) === skuNormKey))
          || data.products.find((x) => x.name === name))
        : null;

      if (normSku) {
        if (seenSkus.has(skuNormKey)) warnings.push('كود SKU مكرر داخل الملف');
        seenSkus.add(skuNormKey);
        const skuConflict = findSkuConflict(data.products, normSku, existing?.id || null, normDigits);
        if (skuConflict) errors.push(`كود SKU "${normSku}" مستخدم للمنتج "${skuConflict.name}"`);
      } else if (!existing) {
        warnings.push('سيُنشأ كود منتج تلقائي لعدم وجود كود في الملف');
      }

      const isValid = errors.length === 0;
      const action = !isValid ? 'skip' : existing ? 'update' : 'create';
      if (isValid) {
        valid += 1;
        if (existing) updates += 1;
        else creates += 1;
      } else {
        invalid += 1;
      }

      parsed.push({
        line,
        action,
        valid: isValid,
        errors,
        warnings,
        name,
        barcode,
        sku,
        etaCode,
        category,
        unit,
        price: price === null ? '' : rawPrice,
        cost: cost === null ? '' : rawCost,
        stock: stock === null ? '' : rawStock,
        minStock: minStock === null ? '' : rawMin,
        raw: { name, barcode, sku, etaCode, category, unit, price: rawPrice, cost: rawCost, stock: rawStock, min: rawMin },
        existingId: existing?.id || null,
      });
    });

    return {
      summary: { total: parsed.length, valid, invalid, creates, updates },
      rows: parsed,
    };
  }

  async function importCsvPreview(req, res) {
    const text = (await readBody(req, 5 * 1024 * 1024)).toString('utf8');
    const out = parseProductCsvPreview(text);
    if (out.error) return send(res, 400, { error: out.error });
    return send(res, 200, {
      summary: out.summary,
      rows: out.rows.slice(0, 200).map(({ raw: _raw, existingId: _eid, ...pub }) => pub),
      truncated: out.rows.length > 200,
    });
  }

  async function importCsv(req, res) {
    const text = (await readBody(req, 5 * 1024 * 1024)).toString('utf8');
    const out = parseProductCsvPreview(text);
    if (out.error) return send(res, 400, { error: out.error });

    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (const row of out.rows) {
      if (!row.valid) { skipped++; continue; }
      const f = row.raw;
      const normSku = normalizeSku(f.sku, normDigits);
      const skuNormKey = skuKey(normSku, normDigits);
      let pr = (f.barcode && data.products.find((x) => x.barcode === f.barcode))
        || (skuNormKey && data.products.find((x) => skuKey(x.sku, normDigits) === skuNormKey))
        || data.products.find((x) => x.name === f.name);
      const effectiveSku = normSku || (pr?.sku ? pr.sku : nextAutoSku(data.products, normDigits));
      const fields = {
        name: f.name, barcode: f.barcode, sku: effectiveSku, etaCode: f.etaCode,
        category: f.category, unit: f.unit, price: f.price, cost: f.cost, minStock: f.min,
      };
      if (!pr) {
        pr = newProduct();
        const err = applyProduct(pr, Object.fromEntries(Object.entries(fields).filter(([, x]) => x !== '')), { requireSku: false });
        if (err) { skipped++; continue; }
        data.products.push(pr);
        created++;
      } else {
        const err = applyProduct(pr, Object.fromEntries(Object.entries(fields).filter(([, x]) => x !== '')), { requireSku: false });
        if (err) { skipped++; continue; }
        updated++;
      }
      if (f.stock !== '') {
        const target = round3(f.stock);
        if (target !== pr.stock) {
          const diff = round3(target - pr.stock);
          const wasEmpty = pr.stock === 0;
          move(pr, 'adjust', diff, { note: 'CSV import', by: req.actor });
          if (wasEmpty && diff > 0) books.postOpeningStock(pr, diff, req.actor);
          else books.postStockCount('csv-' + pr.id + '-' + Date.now(), fromMinor(multiplyToMinor(diff, pr.cost || 0, PIASTER_SCALE)), req.actor);
        }
      }
    }
    save();
    return send(res, 200, { created, updated, skipped });
  }

  const byName = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator()
    : { compare: (a, b) => { const left = String(a).toLowerCase(), right = String(b).toLowerCase(); return left < right ? -1 : left > right ? 1 : 0; } };
  // Used only to rank products, so a few seconds of staleness after a refund is acceptable.
  let soldMemo = { key: '', at: 0, map: new Map() };
  function soldLast30Days() {
    const key = `${data.sales.length}:${data.sales[data.sales.length - 1]?.id || ''}`;
    if (soldMemo.key === key && Date.now() - soldMemo.at < 5000) return soldMemo.map;
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const map = new Map();
    for (const sl of data.sales) {
      if (sl.refunded || sl.at < since) continue;
      for (const it of sl.items || []) map.set(it.productId, round3((map.get(it.productId) || 0) + (Number(it.qty) || 0)));
    }
    soldMemo = { key, at: Date.now(), map };
    return map;
  }

  return async function handleSalesCatalog(req, res, url, p, method, who) {
    const owner = who === 'owner';
    const ownerOnly = () => send(res, 403, { error: 'Only the owner can do this' });
    let m;

    if (p === '/api/products/next-sku' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { sku: nextAutoSku(data.products, normDigits) });
    }
    if (p === '/api/products/check-sku' && method === 'GET') {
      const rawSku = normalizeSku(url.searchParams.get('sku') || '', normDigits);
      const excludeId = clean(url.searchParams.get('excludeId') || '', 80) || null;
      if (!rawSku) return send(res, 200, { available: false, reason: 'empty', sku: '' });
      const conflict = findSkuConflict(data.products, rawSku, excludeId, normDigits);
      return send(res, 200, {
        available: !conflict,
        sku: rawSku,
        ...(conflict ? { conflictId: conflict.id, conflictName: conflict.name } : {}),
      });
    }
    if (p === '/api/products/auto-assign-skus' && method === 'POST') {
      if (!owner) return ownerOnly();
      const assigned = autoAssignMissingSkus(data.products, normDigits);
      if (assigned.length) {
        recordAudit(data, { action: 'product.auto_assign_skus', entity: 'product', actor: req.actor, after: { count: assigned.length } });
        save();
      }
      return send(res, 200, { ok: true, updated: assigned.length, assigned });
    }
    if (p === '/api/products/import/preview' && method === 'POST') {
      if (!owner) return ownerOnly();
      return importCsvPreview(req, res);
    }
    if (p === '/api/products/import' && method === 'POST') {
      if (!owner) return ownerOnly();
      return importCsv(req, res);
    }

    if (p === '/api/reports/breakdown' && method === 'GET') {
      if (!owner) return ownerOnly();
      const ok = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
      const from = ok(url.searchParams.get('from'));
      const to = ok(url.searchParams.get('to'));
      const dim = ['product', 'customer', 'employee', 'day', 'method', 'category'].includes(url.searchParams.get('dim'))
        ? url.searchParams.get('dim') : 'product';
      const catOf = new Map(data.products.map((x) => [x.id, x.category || 'بدون قسم']));
      const rows = new Map();
      const add = (key, label, rev, cost, qty, saleNo) => {
        const r = rows.get(key) || { key, label, sales: new Set(), qty: 0, revenue: 0, cost: 0 };
        r.sales.add(saleNo);
        r.qty = round3(r.qty + qty);
        r.revenue = round2(r.revenue + rev);
        r.cost = round2(r.cost + cost);
        rows.set(key, r);
      };
      let totalRev = 0;
      let totalCost = 0;
      const all = new Set();
      for (const x of data.sales) {
        if (x.refunded) continue;
        const d = dayOf(x.at);
        if ((from && d < from) || (to && d > to)) continue;
        const factor = x.subtotal > 0 ? (x.total - (x.tax || 0)) / x.subtotal : 0;
        all.add(x.no);
        const who2 = x.by === 'owner' ? 'المالك' : x.by === 'staff' ? 'كاشير' : x.by || '—';
        for (const l of x.items) {
          const rev = round2(fromMinor(multiplyToMinor(l.qty, l.price, PIASTER_SCALE)) * factor);
          const cost = fromMinor(multiplyToMinor(l.qty, l.cost || 0, PIASTER_SCALE));
          totalRev = round2(totalRev + rev);
          totalCost = round2(totalCost + cost);
          if (dim === 'product') add(l.productId, l.name, rev, cost, l.qty, x.no);
          else if (dim === 'customer') add(x.partyId || x.customer || 'cash', x.customer || 'نقدي (بدون تسجيل)', rev, cost, l.qty, x.no);
          else if (dim === 'employee') add(who2, who2, rev, cost, l.qty, x.no);
          else if (dim === 'day') add(d, d, rev, cost, l.qty, x.no);
          else if (dim === 'method') add(x.method, METHOD_LABELS_AR[x.method] || x.method, rev, cost, l.qty, x.no);
          else add(catOf.get(l.productId) || 'بدون قسم', catOf.get(l.productId) || 'بدون قسم', rev, cost, l.qty, x.no);
        }
      }
      const list = [...rows.values()]
        .map((r) => ({
          key: r.key,
          label: r.label,
          invoices: r.sales.size,
          qty: round3(r.qty),
          revenue: round2(r.revenue),
          cost: round2(r.cost),
          profit: round2(r.revenue - r.cost),
          margin: r.revenue ? Math.round(((r.revenue - r.cost) / r.revenue) * 1000) / 10 : 0,
        }))
        .sort((x, y) => (dim === 'day' ? x.key.localeCompare(y.key) : y.profit - x.profit));

      if (url.searchParams.get('format') === 'csv') {
        const head = ['البند', 'عدد الفواتير', 'الكمية', 'المبيعات (بدون ضريبة)', 'التكلفة', 'الربح', 'هامش %'];
        const csvCell = (v) => {
          let s = String(v ?? '');
          if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
          return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        };
        const body = '\uFEFF' + [head, ...list.map((r) => [r.label, r.invoices, r.qty, r.revenue, r.cost, r.profit, r.margin])]
          .map((r) => r.map(csvCell).join(',')).join('\r\n');
        return send(res, 200, body, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="profit-by-${dim}.csv"` });
      }
      return send(res, 200, { dim, from, to, rows: list, totals: { invoices: all.size, revenue: totalRev, cost: totalCost, profit: round2(totalRev - totalCost) } });
    }

    if (p === '/api/products' && method === 'GET') {
      const q = clean(url.searchParams.get('q'), 80).toLowerCase();
      let list = data.products.filter((x) => (url.searchParams.get('all') ? true : x.active !== false));
      if (q) list = list.filter((x) => x.name.toLowerCase().includes(q) || x.barcode.includes(q) || x.sku.toLowerCase().includes(q));
      if (url.searchParams.get('low')) list = list.filter(low);
      const sold = soldLast30Days();
      return send(res, 200, {
        products: list.sort((a, b) => byName.compare(a.name, b.name)).map((x) => ({
          ...x,
          basePrice: round2(x.price),
          ...decorateProductPricing(x),
          low: low(x),
          sold30: sold.get(x.id) || 0,
          fav: Boolean(x.fav),
          cost: owner ? x.cost : undefined,
        })),
      });
    }

    {
      const fm = p.match(/^\/api\/products\/([\w-]+)\/fav$/);
      if (fm && method === 'POST') {
        if (!owner) return send(res, 403, { error: 'للمالك بس' });
        const pr = data.products.find((x) => x.id === fm[1]);
        if (!pr) return send(res, 404, { error: 'المنتج مش موجود' });
        const b = await readJson(req);
        pr.fav = Boolean(b.fav);
        save();
        return send(res, 200, { ok: true, fav: pr.fav });
      }
    }

    if (p === '/api/scan' && method === 'GET') {
      const code = url.searchParams.get('code');
      const hit = catalogIndex ? catalogIndex.scanWithMeta(code) : (() => { const pr = byCode(code); return pr ? { product: pr, scale: null } : null; })();
      return hit?.product
        ? send(res, 200, {
          product: { ...hit.product, basePrice: round2(hit.product.price), ...decorateProductPricing(hit.product), cost: owner ? hit.product.cost : undefined },
          ...(hit.scale ? { scale: hit.scale } : {}),
        })
        : send(res, 404, { error: 'not_found' });
    }

    if (p === '/api/products' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const pr = newProduct();
      const err = applyProduct(pr, b);
      if (err) return send(res, 400, { error: err });
      data.products.push(pr);
      if (Number(b.stock) > 0) {
        move(pr, 'purchase', round3(b.stock), { cost: pr.cost, note: 'Opening stock', by: req.actor });
        books.postOpeningStock(pr, round3(b.stock), req.actor);
      }
      save();
      return send(res, 200, { product: pr });
    }

    if ((m = p.match(/^\/api\/products\/([\w-]+)$/))) {
      const pr = product(m[1]);
      if (!pr) return send(res, 404, { error: 'Not found' });
      if (method === 'GET') return send(res, 200, { product: pr, moves: data.moves.filter((x) => x.productId === pr.id).slice(-100).reverse() });
      if (!owner) return ownerOnly();
      if (method === 'PUT') {
        const err = applyProduct(pr, await readJson(req));
        if (err) return send(res, 400, { error: err });
        recordAudit(data, { action: 'product.update', entity: 'product', entityId: pr.id, actor: req.actor, after: { name: pr.name, price: pr.price, cost: pr.cost, stock: pr.stock } });
        save();
        return send(res, 200, { product: pr });
      }
      if (method === 'DELETE') {
        pr.active = false;
        recordAudit(data, { action: 'product.delete', entity: 'product', entityId: pr.id, actor: req.actor, after: { active: false, name: pr.name } });
        save();
        return send(res, 200, { ok: true });
      }
    }

    if (p === '/api/stock/receive' && method === 'POST') {
      const b = await readJson(req);
      const scopeWh = !owner && req.warehouseScope ? String(req.warehouseScope) : '';
      if (scopeWh && b.warehouseId && String(b.warehouseId) !== scopeWh) {
        return send(res, 403, { error: 'لا يمكنك استلام بضاعة في فرع أو مخزن آخر.' });
      }
      try {
        const items = (Array.isArray(b.items) ? b.items : []).map((it) => ({ ...it, batchNo: it.batchNo ?? b.batchNo, expiryDate: it.expiryDate ?? b.expiryDate }));
        if (!items.length) return send(res, 400, { error: 'No items to receive' });
        const bill = books.newBill({ items, supplierId: b.supplierId, supplier: b.supplier, ref: b.ref, method: b.method, note: b.note, warehouseId: scopeWh || b.warehouseId, taxEnabled: b.taxEnabled, taxRate: b.taxRate }, req.actor, 'received');
        data.purchaseBills.push(bill);
        try {
          books.receiveBill(bill, req.actor, { paid: b.paid, method: b.method, ref: b.ref, at: b.at ? new Date(b.at).toISOString() : null });
        } catch (err) {
          data.purchaseBills.pop();
          throw err;
        }
        save();
        return send(res, 200, { ok: true, count: bill.items.length, purchase: bill });
      } catch (err) {
        return send(res, err.status || 400, { error: err.message });
      }
    }

    if (p === '/api/stock/count' && method === 'POST') {
      const b = await readJson(req);
      const scopeWh = !owner && req.warehouseScope ? String(req.warehouseScope) : '';
      if (scopeWh && b.warehouseId && String(b.warehouseId) !== scopeWh) {
        return send(res, 403, { error: 'لا يمكنك جرد فرع أو مخزن آخر.' });
      }
      let countDiffMinor = 0;
      const countRef = 'cnt_' + Date.now().toString(36);
      for (const it of Array.isArray(b.items) ? b.items : []) {
        const pr = product(it.productId);
        if (!pr || it.qty === '' || it.qty == null) continue;
        const counted = round3(normDigits(it.qty));
        if (!(counted >= 0)) return send(res, 400, { error: 'Counted quantity cannot be negative' });
        const diff = round3(counted - pr.stock);
        if (diff) {
          move(pr, 'adjust', diff, { note: clean(b.note, 120) || 'Stock count', by: req.actor });
          countDiffMinor += multiplyToMinor(diff, pr.cost || 0, PIASTER_SCALE);
        }
      }
      if (countDiffMinor !== 0) books.postStockCount(countRef, fromMinor(countDiffMinor), req.actor);
      save();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/quote' && method === 'POST') {
      const b = await readJson(req);
      if (b.items !== undefined && !Array.isArray(b.items)) return send(res, 400, { error: 'Items must be an array' });
      const lines = [];
      for (const i of b.items || []) {
        const qty = round3(normDigits(i?.qty ?? 1));
        if (!Number.isFinite(qty) || qty <= 0) return send(res, 400, { error: 'Invalid item quantity' });
        if (i?.bundleId) {
          const bd = (data.bundles || []).find((x) => x.id === i.bundleId && x.active !== false);
          if (bd) lines.push({ qty, price: round2(bd.price) });
          continue;
        }
        const pr = product(i?.productId);
        if (pr) lines.push({ qty, price: i.price != null && owner ? Math.max(0, round2(normDigits(i.price))) : getEffectivePrice(pr) });
      }
      const sub = totalsFor(lines, 0).subtotal;
      const rawDisc = b.discount === undefined || b.discount === null || b.discount === '' ? 0 : Number(normDigits(b.discount));
      if (!Number.isFinite(rawDisc) || rawDisc < 0) return send(res, 400, { error: 'Invalid discount' });
      const bd = Math.min(sub, round2(rawDisc));
      let couponDiscount = 0;
      let couponError = '';
      if (b.couponCode) {
        const chk = evaluateCoupon(data, b.couponCode, Math.max(0, round2(sub - bd)));
        if (chk.valid) couponDiscount = chk.discount;
        else couponError = chk.error;
      }
      const rp = redeemFor(b.partyId, b.redeemPoints, Math.max(0, round2(sub - bd - couponDiscount)));
      return send(res, 200, {
        ...totalsFor(lines, round2(bd + couponDiscount + rp.value)),
        ...(b.couponCode ? { couponDiscount, couponError } : {}),
        ...(loyalty().on ? { redeemPoints: rp.points, redeemValue: rp.value } : {}),
      });
    }

    if (p === '/api/sales' && method === 'POST') {
      try {
        const b = await readJson(req);
        if (!Array.isArray(b.items) || !b.items.length) return send(res, 400, { error: 'The cart is empty' });
        const rawDisc = b.discount === undefined || b.discount === null || b.discount === '' ? 0 : Number(normDigits(b.discount));
        if (!Number.isFinite(rawDisc) || rawDisc < 0) return send(res, 400, { error: 'Invalid discount' });
        if (round2(rawDisc) > 0 && !req.perms.includes('discount')) {
          return send(res, 403, { error: 'الخصم محتاج صلاحية من المالك' });
        }
        const scopeWh = !owner && req.warehouseScope ? String(req.warehouseScope) : '';
        if (scopeWh && b.warehouseId && String(b.warehouseId) !== scopeWh) {
          return send(res, 403, { error: 'حسابك مقيّد بفرع محدد ولا يمكنك البيع من فرع آخر.' });
        }
        const cid = clean(b.clientId, 60);
        const dup = cid && findSaleByClientId(cid);
        if (dup) {
          ensureSaleToken(dup);
          return send(res, 200, { sale: dup, receiptUrl: `/receipt?t=${encodeURIComponent(dup.receiptToken)}`, duplicate: true });
        }
        let undoSale = null;
        const r = sell({ ...b, discount: rawDisc, ...(scopeWh ? { warehouseId: scopeWh } : {}) }, req.actor, { onUndo: (fn) => { undoSale = fn; } });
        if (r && r.error) return send(res, r.status || 400, r);
        if (r && r.sale) {
          if (cid) {
            r.sale.clientId = cid;
            syncSaleClientIndex();
            saleByClientId.set(cid, r.sale);
          }
          notify.event.sale(r.sale);
          save({ catalog: false });
          try {
            // One transaction, on disk before the cashier gets the receipt. A new sale only appends to
            // sales/journalEntries/ledgerEntries and edits these touched records, avoiding full-history scans.
            const { items, stockDeductions, partyId, batches } = r.sale;
            flush({
              exact: false,
              catalog: false,
              appendOnlyColls: new Set(['sales', 'journalEntries', 'ledgerEntries']),
              touched: {
                sales: new Set([r.sale.id]),
                products: new Set((stockDeductions || items).map((l) => String(l.productId))),
                parties: new Set(partyId ? [String(partyId)] : []),
                batches: new Set((batches || []).flatMap((a) => a.consumed.map((c) => String(c.batchId)))),
              },
            });
          } catch (err) {
            undoSale?.(); // nothing was stored, so nothing may stay in memory either
            if (cid && saleByClientId.get(cid) === r.sale) saleByClientId.delete(cid);
            save({ catalog: false });
            console.error('[store] sale not saved', err.message);
            return send(res, 500, { error: SAVE_FAILED_MESSAGE, code: 'storage' });
          }
        }
        return send(res, 200, r);
      } catch (err) {
        return send(res, err?.status || 400, { error: err && err.message ? err.message : 'Sale failed', ...(err?.code ? { code: err.code } : {}) });
      }
    }

    if (p === '/api/sales' && method === 'GET') {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('day') || '') ? url.searchParams.get('day') : today();
      const scopeWh = !owner && req.warehouseScope ? String(req.warehouseScope) : '';
      const list = data.sales
        .filter((x) => dayOf(x.at) === day && (!scopeWh || x.warehouseId === scopeWh))
        .sort((a, b) => b.at.localeCompare(a.at))
        .map((x) => { ensureSaleToken(x); return x; });
      const live = list.filter((x) => !x.refunded);
      return send(res, 200, {
        day,
        sales: list,
        totals: {
          count: live.length,
          total: sumMoney(live.map((x) => x.total)),
          cash: sumMoney(live.map((x) => getSaleMethodAmount(x, 'cash'))),
        },
      });
    }

    if ((m = p.match(/^\/api\/sales\/(\d+)$/)) && method === 'GET') {
      const x = data.sales.find((y) => y.no === Number(m[1]));
      if (x && !owner && req.warehouseScope && x.warehouseId !== req.warehouseScope) {
        return send(res, 403, { error: 'الفاتورة تابعة لفرع آخر.' });
      }
      if (x) ensureSaleToken(x);
      return x ? send(res, 200, { sale: x }) : send(res, 404, { error: 'Not found' });
    }

    if ((m = p.match(/^\/api\/sales\/(\d+)\/refund$/)) && method === 'POST') {
      if (!owner) return ownerOnly();
      const x = data.sales.find((y) => y.no === Number(m[1]));
      if (!x) return send(res, 404, { error: 'Not found' });
      if (x.refunded) return send(res, 409, { error: 'Already returned' });
      const b = await readJson(req);
      const reason = clean(b.reason, 200);
      if (!reason) return send(res, 400, { error: 'Refund reason is required' });
      const snapshot = JSON.stringify(data);
      const restoreSnapshot = () => {
        const saved = JSON.parse(snapshot);
        for (const key of Object.keys(data)) delete data[key];
        Object.assign(data, saved);
      };
      try {
        // Accounting is posted first so an accounting failure cannot leave inventory changed.
        books.postRefund(x, req.actor);
      } catch (err) {
        restoreSnapshot();
        return send(res, err?.status || 400, { error: err?.message || 'تعذر ترحيل مرتجع البيع', code: err?.code });
      }
      try {
        const toRestore = Array.isArray(x.stockDeductions) ? x.stockDeductions : x.items;
        for (const l of toRestore) {
          const pr = product(l.productId);
          if (pr) move(pr, 'return', l.qty, { cost: l.cost, ref: String(x.no), by: req.actor, warehouseId: x.warehouseId || '' });
        }
        for (const allocation of Array.isArray(x.batches) ? x.batches : []) {
          restoreBatchesFEFO(data, allocation.consumed || []);
        }
        x.refunded = true;
        x.refundedAt = new Date().toISOString();
        x.refundReason = reason;
        x.refundedBy = req.actor;
      } catch (err) {
        restoreSnapshot();
        return send(res, 400, { error: err?.message || 'تعذر إتمام المرتجع' });
      }
      if (x.partyId && (x.pointsEarned || x.pointsRedeemed)) {
        const pt = data.parties.find((q) => q.id === x.partyId);
        if (pt) pt.points = Math.max(0, Math.floor(Number(pt.points) || 0) - (x.pointsEarned || 0) + (x.pointsRedeemed || 0));
      }
      recordAudit(data, { action: 'sale.refund', entity: 'sale', entityId: x.id, actor: req.actor, before: { refunded: false }, after: { refunded: true, refundedAt: x.refundedAt, total: x.total } });
      notify.event.refund(x, req.actor);
      save();
      if (typeof onSaleRefunded === 'function') {
        try { onSaleRefunded(x); } catch { /* non-blocking */ }
      }
      return send(res, 200, { sale: x });
    }

    if (p === '/api/overview' && method === 'GET') {
      if (!owner) return ownerOnly();
      const t = today();
      const cacheKey = `${t}|${getDataVersion()}`;
      if (overviewCache.key === cacheKey && overviewCache.value) {
        return send(res, 200, overviewCache.value);
      }
      const days = [...Array(30)].map((_, i) => dayOf(new Date(Date.now() - (29 - i) * 864e5).toISOString()));
      const per = Object.fromEntries(days.map((d) => [d, 0]));
      const profitPerDay = Object.fromEntries(days.map((d) => [d, 0]));
      for (const x of data.sales) {
        if (x.refunded) continue;
        const d = dayOf(x.at);
        if (d in per) {
          per[d] = round2(per[d] + x.total);
          profitPerDay[d] = round2(profitPerDay[d] + (x.total - computeItemsCost(x.items)));
        }
      }
      const active = data.products.filter((x) => x.active !== false);
      const rs = getRatingStats(data);
      const payload = {
        today: report(t, t),
        month: report(t.slice(0, 8) + '01', t),
        perDay: days.map((d) => ({ day: d, total: per[d], profit: profitPerDay[d] })),
        stockValue: fromMinor(active.reduce((a, x) => a + multiplyToMinor(Math.max(0, x.stock), x.cost || 0, PIASTER_SCALE), 0)),
        retailValue: fromMinor(active.reduce((a, x) => a + multiplyToMinor(Math.max(0, x.stock), x.price || 0, PIASTER_SCALE), 0)),
        products: active.length,
        missingSkuCount: active.filter((x) => !normalizeSku(x.sku, normDigits)).length,
        low: active.filter(low).sort((a, b) => a.stock - b.stock).slice(0, 12),
        out: active.filter((x) => x.stock <= 0).length,
        ratings: { avg: rs.avg, count: rs.count },
        openPoCount: (data.purchaseOrders || []).filter((x) => ['draft', 'sent', 'partial'].includes(x.status)).length,
        activeCoupons: (data.coupons || []).filter((x) => x.active !== false).length,
        newLeadsCount: (data.leads || []).filter((x) => x.status === 'new').length,
      };
      overviewCache = { key: cacheKey, value: payload };
      return send(res, 200, payload);
    }

    if (p === '/api/report' && method === 'GET') {
      if (!owner) return ownerOnly();
      const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('from') || '') ? url.searchParams.get('from') : today().slice(0, 8) + '01';
      const to = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : today();
      return send(res, 200, report(from, to));
    }

    if (p === '/api/products.csv' && method === 'GET') {
      if (!owner) return ownerOnly();
      const q = (v) => {
        const s = String(v ?? '');
        const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const rows = [['name', 'barcode', 'sku', 'category', 'unit', 'price', 'cost', 'stock', 'min'].join(',')];
      for (const x of data.products.filter((y) => y.active !== false)) {
        rows.push([x.name, x.barcode, x.sku, x.category, x.unit, x.price, x.cost, x.stock, x.minStock].map(q).join(','));
      }
      return send(res, 200, '\uFEFF' + rows.join('\n'), { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="dukkan-products.csv"' });
    }

    if (p === '/api/sales.csv' && method === 'GET') {
      if (!owner) return ownerOnly();
      const q = (v) => {
        const s = String(v ?? '');
        const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const rows = [['no', 'date', 'items', 'subtotal', 'discount', 'tax', 'total', 'method', 'cashier', 'returned'].join(',')];
      for (const x of data.sales) {
        rows.push([x.no, x.at, x.items.map((i) => `${i.name} x${i.qty}`).join(' | '), x.subtotal, x.discount, x.tax, x.total, x.method, x.by, x.refunded ? 'yes' : ''].map(q).join(','));
      }
      return send(res, 200, '\uFEFF' + rows.join('\n'), { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="dukkan-sales.csv"' });
    }

    if (p === '/api/reports/summary' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { summary: getProfitSummary(data) });
    }

    if (p === '/api/reports/products' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { products: getProductPerformance(data) });
    }

    if (p === '/api/reports/products.csv' && method === 'GET') {
      if (!owner) return ownerOnly();
      const csv = productPerformanceToCsv(getProductPerformance(data));
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="product-performance.csv"',
      });
      return res.end(csv);
    }

    return false;
  };
}
