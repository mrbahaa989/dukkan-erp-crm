// High-speed in-memory catalog & barcode/SKU index for Dukkan ERP.
// Turns O(n) POS scans and product searches into O(1) Map lookups with automatic invalidation.
import { parseScaleBarcode } from './scale-barcode.js';

export function createCatalogIndex(data, { normDigits = (s) => String(s || '') } = {}) {
  let lastVersion = -1;
  let lastLen = -1;
  let lastRef = null;
  /** @type {Map<string, any>} */
  const byId = new Map();
  /** @type {Map<string, any>} */
  const byBarcode = new Map();
  /** @type {Map<string, any>} */
  const bySku = new Map();
  /** @type {Array<{ product: any, text: string }>} */
  let searchRows = [];
  let version = 0;
  let catalogVersion = 0;

  function bumpVersion() {
    version += 1;
    catalogVersion += 1;
    return version;
  }

  function bumpDataVersion() {
    version += 1;
    return version;
  }

  function getVersion() {
    return version;
  }

  function getCatalogVersion() {
    return catalogVersion;
  }

  function rebuild() {
    const arr = Array.isArray(data.products) ? data.products : [];
    byId.clear();
    byBarcode.clear();
    bySku.clear();
    searchRows = [];
    for (const p of arr) {
      if (!p || !p.id) continue;
      byId.set(p.id, p);
      if (p.active === false) continue;
      const bc = normDigits(p.barcode || '').trim();
      const sku = normDigits(p.sku || '').trim().toLowerCase();
      if (bc && !byBarcode.has(bc)) byBarcode.set(bc, p);
      if (sku && !bySku.has(sku)) bySku.set(sku, p);
      // Also index unit conversion barcodes if present
      if (Array.isArray(p.unitConversions)) {
        for (const uc of p.unitConversions) {
          const ubc = normDigits(uc?.barcode || '').trim();
          if (ubc && !byBarcode.has(ubc)) byBarcode.set(ubc, p);
        }
      }
      const text = `${p.name || ''} ${bc} ${sku} ${p.category || ''}`.toLowerCase();
      searchRows.push({ product: p, text });
    }
    lastVersion = catalogVersion;
    lastLen = arr.length;
    lastRef = arr;
  }

  function ensureFresh() {
    const arr = Array.isArray(data.products) ? data.products : [];
    if (lastVersion !== catalogVersion || lastLen !== arr.length || lastRef !== arr) {
      rebuild();
    }
  }

  function getById(id) {
    ensureFresh();
    return byId.get(id) || null;
  }

  function getByCode(rawCode) {
    ensureFresh();
    const c = normDigits(rawCode || '').trim();
    if (!c) return null;
    return byBarcode.get(c) || bySku.get(c.toLowerCase()) || null;
  }

  /**
   * Resolve either an exact barcode/SKU OR a variable-weight/price EAN-13 scale barcode.
   * Returns `{ product, scale }` or null.
   */
  function scanWithMeta(rawCode) {
    ensureFresh();
    const cleanCode = normDigits(rawCode || '').trim();
    if (!cleanCode) return null;
    const exact = byBarcode.get(cleanCode) || bySku.get(cleanCode.toLowerCase());
    if (exact) return { product: exact, scale: null };
    const parsed = parseScaleBarcode(cleanCode, data.settings?.scaleConfig);
    if (parsed && parsed.matched && parsed.itemCode) {
      const codeRaw = String(parsed.itemCode);
      const codeTrim = String(parsed.itemCodeTrimmed || codeRaw.replace(/^0+/, '') || '0');
      const found =
        byBarcode.get(codeRaw) ||
        byBarcode.get(codeTrim) ||
        bySku.get(codeRaw.toLowerCase()) ||
        bySku.get(codeTrim.toLowerCase()) ||
        bySku.get(`plu-${codeTrim}`);
      if (found) return { product: found, scale: parsed };
    }
    return null;
  }

  function search(rawQuery, limit = 50) {
    ensureFresh();
    const q = normDigits(rawQuery || '').trim().toLowerCase();
    if (!q) return searchRows.slice(0, limit).map((r) => r.product);
    // Exact barcode/SKU hits always come first for instantaneous cashier workflow
    const exact = byBarcode.get(q) || bySku.get(q);
    /** @type {any[]} */
    const out = [];
    const seen = new Set();
    if (exact) {
      out.push(exact);
      seen.add(exact.id);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    for (const row of searchRows) {
      if (out.length >= limit) break;
      if (seen.has(row.product.id)) continue;
      let ok = true;
      for (const tk of tokens) {
        if (!row.text.includes(tk)) { ok = false; break; }
      }
      if (ok) {
        out.push(row.product);
        seen.add(row.product.id);
      }
    }
    return out;
  }

  return {
    bumpVersion,
    bumpDataVersion,
    getVersion,
    getCatalogVersion,
    rebuild,
    getById,
    getByCode,
    scanWithMeta,
    search,
    stats() {
      ensureFresh();
      return { activeProducts: searchRows.length, barcodes: byBarcode.size, skus: bySku.size, version };
    },
  };
}
