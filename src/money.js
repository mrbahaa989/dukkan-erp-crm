// Exact minor-unit monetary arithmetic engine for Dukkan ERP.
// Converts decimal amounts to integer piasters (1 EGP = 100 piasters) or
// milliemes (1 EGP = 1000 milliemes) using deterministic half-up rounding to
// avoid IEEE-754 floating-point drift across sales, tax, shifts, and ledgers.

const EPS = 1e-9;

export const PIASTER_SCALE = 100;
export const MILLIEME_SCALE = 1000;

/** Normalize Arabic-Indic digits (٠-٩) and trim whitespace. */
export function normalizeNumericInput(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const s = String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[,٬\s]/g, '')
    .replace(/٫/g, '.')
    .trim();
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** Deterministic half-up rounding to an integer. */
export function roundHalfUp(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return 0;
  return n > 0 ? Math.floor(n + 0.5 + EPS) : Math.ceil(n - 0.5 - EPS);
}

/** Convert decimal amount to integer minor units (default: piasters, scale=100). */
export function toMinor(amount, scale = PIASTER_SCALE) {
  const n = normalizeNumericInput(amount);
  return roundHalfUp(n * scale);
}

/** Convert integer minor units back to a clean decimal number. */
export function fromMinor(minor, scale = PIASTER_SCALE) {
  const intVal = roundHalfUp(minor);
  if (intVal === 0) return 0;
  return intVal / scale;
}

/** Exact half-up rounding to 2 decimal places (piasters). */
export function round2(amount) {
  return fromMinor(toMinor(amount, PIASTER_SCALE), PIASTER_SCALE);
}

/** Exact half-up rounding to 3 decimal places (milliemes / grams). */
export function round3(amount) {
  return fromMinor(toMinor(amount, MILLIEME_SCALE), MILLIEME_SCALE);
}

/** Multiply quantity (up to 3 decimals) by unit price (piasters) -> integer piasters. */
export function multiplyToMinor(qty, unitPrice, scale = PIASTER_SCALE) {
  const qtyMilli = toMinor(qty, MILLIEME_SCALE);
  const priceMinor = toMinor(unitPrice, scale);
  return roundHalfUp((qtyMilli * priceMinor) / MILLIEME_SCALE);
}

/** Sum an array of decimal amounts in integer minor units and return decimal. */
export function sumMoney(values, scale = PIASTER_SCALE) {
  let total = 0;
  for (const v of values) total += toMinor(v, scale);
  return fromMinor(total, scale);
}

/**
 * Compute exact invoice totals in integer piasters.
 * Supports tax-inclusive and tax-exclusive pricing with zero drift.
 */
export function computeTotals(items, discount = 0, { taxRate = 0, taxIncluded = true } = {}) {
  let subtotalMinor = 0;
  for (const item of Array.isArray(items) ? items : []) {
    subtotalMinor += multiplyToMinor(item.qty, item.price, PIASTER_SCALE);
  }
  const requestedDiscMinor = Math.max(0, toMinor(discount, PIASTER_SCALE));
  const discountMinor = Math.min(subtotalMinor, requestedDiscMinor);
  const baseMinor = subtotalMinor - discountMinor;
  const rate = Math.max(0, normalizeNumericInput(taxRate));

  let taxMinor = 0;
  let totalMinor = baseMinor;
  if (rate > 0 && baseMinor > 0) {
    if (taxIncluded) {
      const netMinor = roundHalfUp((baseMinor * 100) / (100 + rate));
      taxMinor = baseMinor - netMinor;
      totalMinor = baseMinor;
    } else {
      taxMinor = roundHalfUp((baseMinor * rate) / 100);
      totalMinor = baseMinor + taxMinor;
    }
  }

  return {
    subtotal: fromMinor(subtotalMinor),
    discount: fromMinor(discountMinor),
    tax: fromMinor(taxMinor),
    total: fromMinor(totalMinor),
    net: fromMinor(totalMinor - taxMinor),
    minor: {
      subtotal: subtotalMinor,
      discount: discountMinor,
      tax: taxMinor,
      net: totalMinor - taxMinor,
      total: totalMinor,
    },
  };
}

/**
 * Allocate a target integer total across line gross amounts (largest-remainder method)
 * so allocated line amounts ALWAYS sum strictly to targetMinor with zero lost piasters.
 */
export function allocateMinor(lineGrossMinors, targetMinor) {
  const n = lineGrossMinors.length;
  if (n === 0) return [];
  const totalGross = lineGrossMinors.reduce((acc, v) => acc + Math.max(0, v), 0);
  if (totalGross === 0) {
    const out = Array(n).fill(0);
    return out;
  }

  const exact = lineGrossMinors.map((g, idx) => {
    const raw = (Math.max(0, g) * targetMinor) / totalGross;
    const floor = Math.floor(raw + EPS);
    return { idx, floor, frac: raw - floor };
  });

  let remainder = targetMinor - exact.reduce((acc, x) => acc + x.floor, 0);
  const order = [...exact].sort((a, b) => b.frac - a.frac || a.idx - b.idx);
  for (let i = 0; i < order.length && remainder > 0; i++, remainder--) {
    order[i].floor += 1;
  }
  const result = Array(n).fill(0);
  for (const x of exact) result[x.idx] = x.floor;
  return result;
}

/** Compute exact percent discount in decimal piasters (capped to base). */
export function percentOfMoney(amount, percent, scale = PIASTER_SCALE) {
  const baseMinor = Math.max(0, toMinor(amount, scale));
  const pct = Math.max(0, Math.min(100, normalizeNumericInput(percent)));
  const pctMilli = toMinor(pct, MILLIEME_SCALE);
  return fromMinor(roundHalfUp((baseMinor * pctMilli) / (100 * MILLIEME_SCALE)), scale);
}

/** True if two monetary values are equal to the exact piaster. */
export function moneyEquals(a, b, scale = PIASTER_SCALE) {
  return toMinor(a, scale) === toMinor(b, scale);
}

/** Compute exact line cost (COGS) across items in integer piasters. */
export function computeItemsCost(items) {
  let totalMinor = 0;
  for (const item of Array.isArray(items) ? items : []) {
    totalMinor += multiplyToMinor(item.qty, item.cost || 0, PIASTER_SCALE);
  }
  return fromMinor(totalMinor);
}
