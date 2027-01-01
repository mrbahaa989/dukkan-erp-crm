// Mandatory unique product code (SKU / PLU) helpers and O(1) catalog lookup index.
// Keeps scale PLU codes separate from barcodes and handles Arabic-to-English digit normalization.
import { parseScaleBarcode } from './scale-barcode.js';

const defaultNormDigits = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export function normalizeSku(raw, normDigits = defaultNormDigits) {
  return String(normDigits(raw ?? ''))
    .trim()
    .replace(/\s+/g, '-')
    .toUpperCase()
    .slice(0, 40);
}

export function skuKey(raw, normDigits = defaultNormDigits) {
  return normalizeSku(raw, normDigits).toLowerCase();
}

export function pluKey(raw, normDigits = defaultNormDigits) {
  const s = skuKey(raw, normDigits);
  if (!s) return '';
  if (/^\d+$/.test(s)) return s.replace(/^0+/, '') || '0';
  return '';
}

export function findSkuConflict(products, rawSku, excludeId = null, normDigits = defaultNormDigits) {
  const key = skuKey(rawSku, normDigits);
  if (!key) return null;
  for (const x of products || []) {
    if (!x || x.id === excludeId) continue;
    if (skuKey(x.sku, normDigits) === key) return x;
  }
  return null;
}

export function findBarcodeConflict(products, rawBarcode, excludeId = null, normDigits = defaultNormDigits) {
  const code = String(normDigits(rawBarcode ?? '')).trim();
  if (!code) return null;
  for (const x of products || []) {
    if (!x || x.id === excludeId) continue;
    if (String(normDigits(x.barcode ?? '')).trim() === code) return x;
  }
  return null;
}

export function nextAutoSku(products, normDigits = defaultNormDigits, { start = 1001 } = {}) {
  const used = new Set();
  for (const x of products || []) {
    const k = skuKey(x?.sku, normDigits);
    if (k) used.add(k);
    const pk = pluKey(x?.sku, normDigits);
    if (pk) used.add(pk);
  }
  let n = Math.max(1, Math.floor(start));
  while (used.has(String(n))) n += 1;
  return String(n);
}

export function autoAssignMissingSkus(products, normDigits = defaultNormDigits, { start = 1001 } = {}) {
  const used = new Set();
  for (const x of products || []) {
    const k = skuKey(x?.sku, normDigits);
    if (k) used.add(k);
    const pk = pluKey(x?.sku, normDigits);
    if (pk) used.add(pk);
  }
  let n = Math.max(1, Math.floor(start));
  const assigned = [];
  for (const x of products || []) {
    if (!x || normalizeSku(x.sku, normDigits)) continue;
    while (used.has(String(n))) n += 1;
    const code = String(n);
    x.sku = code;
    used.add(code);
    assigned.push({ id: x.id, name: x.name, sku: code });
    n += 1;
  }
  return assigned;
}

/**
 * Creates a fast O(1) in-memory catalog index for product lookups by ID, barcode, SKU, and scale PLU.
 * Rebuilds automatically when version or product array length changes.
 */
export function createCatalogIndex(data, getVersion, normDigits = defaultNormDigits) {
  let indexedVersion = -1;
  let indexedLength = -1;
  let byId = new Map();
  let byBarcode = new Map();
  let bySku = new Map();
  let byPlu = new Map();

  function ensure() {
    const ver = typeof getVersion === 'function' ? getVersion() : -1;
    const products = Array.isArray(data.products) ? data.products : [];
    if (ver >= 0 && ver === indexedVersion && products.length === indexedLength) return;

    const idMap = new Map();
    const bcMap = new Map();
    const skuMap = new Map();
    const pluMap = new Map();

    for (const p of products) {
      if (!p) continue;
      idMap.set(p.id, p);
      if (p.active === false) continue;
      const bc = String(normDigits(p.barcode ?? '')).trim();
      if (bc && !bcMap.has(bc)) bcMap.set(bc, p);
      const sk = skuKey(p.sku, normDigits);
      if (sk && !skuMap.has(sk)) skuMap.set(sk, p);
      const pk = pluKey(p.sku, normDigits);
      if (pk && !pluMap.has(pk)) pluMap.set(pk, p);
    }

    byId = idMap;
    byBarcode = bcMap;
    bySku = skuMap;
    byPlu = pluMap;
    indexedVersion = ver;
    indexedLength = products.length;
  }

  return {
    invalidate() {
      indexedVersion = -1;
      indexedLength = -1;
    },
    getById(id) {
      ensure();
      return byId.get(id) || null;
    },
    findByCode(rawCode) {
      const c = String(normDigits(rawCode ?? '')).trim();
      if (!c) return null;
      ensure();
      // 1. Direct exact barcode match (O(1))
      const directBc = byBarcode.get(c);
      if (directBc) return directBc;
      // 2. Direct SKU match (case-insensitive, O(1))
      const sk = skuKey(c, normDigits);
      if (sk && bySku.has(sk)) return bySku.get(sk);
      // 3. Scale PLU stripped numeric match (e.g., 00125 matches SKU 125)
      const pk = pluKey(c, normDigits);
      if (pk && byPlu.has(pk)) return byPlu.get(pk);
      // 4. EAN-13 variable-measure scale barcode match
      const parsed = parseScaleBarcode(c, data.settings?.scaleBarcode || {});
      if (parsed && parsed.matched) {
        const p1 = bySku.get(String(parsed.itemCode).toLowerCase()) || byPlu.get(String(parsed.itemCodeTrimmed));
        if (p1) return p1;
        const p2 = byBarcode.get(String(parsed.itemCode)) || byBarcode.get(String(parsed.itemCodeTrimmed));
        if (p2) return p2;
      }
      return null;
    },
    scanWithMeta(rawCode) {
      const c = String(normDigits(rawCode ?? '')).trim();
      if (!c) return null;
      ensure();
      const direct = byBarcode.get(c) || bySku.get(skuKey(c, normDigits));
      if (direct) return { product: direct, scale: null };
      const parsed = parseScaleBarcode(c, data.settings?.scaleBarcode || {});
      if (parsed && parsed.matched) {
        const prod = bySku.get(String(parsed.itemCode).toLowerCase())
          || byPlu.get(String(parsed.itemCodeTrimmed))
          || byBarcode.get(String(parsed.itemCode))
          || byBarcode.get(String(parsed.itemCodeTrimmed));
        if (prod) return { product: prod, scale: parsed };
      }
      const pk = pluKey(c, normDigits);
      if (pk && byPlu.has(pk)) return { product: byPlu.get(pk), scale: null };
      return null;
    },
  };
}
