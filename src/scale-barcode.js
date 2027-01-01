// Weighted scale barcode parser (EAN-13 variable-measure barcodes)
// Common supermarket / spice shop format in Egypt & GCC:
//   [prefix: 2 digits, e.g. 20, 21, 22] [PLU/item code: 5 digits] [weight(g) or price(piasters): 5 digits] [check digit: 1 digit]

import { normalizeNumericInput, round3, round2 } from './money.js';

export const DEFAULT_SCALE_CONFIG = {
  enabled: true,
  prefixes: ['20', '21', '22', '23'],
  mode: 'weight', // 'weight' (grams -> kg) or 'price' (piasters -> EGP)
  codeLength: 5,
  valueLength: 5,
  weightDivisor: 1000, // 1000 = grams to kilograms
  priceDivisor: 100, // 100 = piasters to EGP
};

/** Compute standard EAN-13 check digit for the first 12 digits. */
export function ean13CheckDigit(first12) {
  const s = String(first12 || '');
  if (!/^\d{12}$/.test(s)) return null;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(s[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Parse a potential variable-measure scale barcode.
 * Returns { matched: true, prefix, itemCode, mode, value, weightKg?, price?, checksumValid }
 * or { matched: false, reason }.
 */
export function parseScaleBarcode(rawCode, config = {}) {
  const cfg = { ...DEFAULT_SCALE_CONFIG, ...config };
  const code = String(rawCode ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\s+/g, '')
    .trim();

  if (!cfg.enabled) return { matched: false, reason: 'disabled' };
  if (!/^\d{13}$/.test(code)) return { matched: false, reason: 'not_ean13' };

  const prefix = code.slice(0, 2);
  const prefixes = Array.isArray(cfg.prefixes) && cfg.prefixes.length ? cfg.prefixes : DEFAULT_SCALE_CONFIG.prefixes;
  if (!prefixes.includes(prefix)) return { matched: false, reason: 'prefix_mismatch' };

  const codeLen = Math.max(3, Math.min(7, Number(cfg.codeLength) || 5));
  const valLen = Math.max(3, Math.min(7, Number(cfg.valueLength) || 5));
  if (2 + codeLen + valLen > 12) return { matched: false, reason: 'invalid_config' };

  const expectedCheck = ean13CheckDigit(code.slice(0, 12));
  const actualCheck = Number(code[12]);
  const checksumValid = expectedCheck === actualCheck;

  const itemCode = code.slice(2, 2 + codeLen);
  const rawValue = Number(code.slice(2 + codeLen, 2 + codeLen + valLen));
  const mode = cfg.mode === 'price' ? 'price' : 'weight';

  if (mode === 'price') {
    const divisor = Math.max(1, normalizeNumericInput(cfg.priceDivisor) || 100);
    return {
      matched: true,
      barcode: code,
      prefix,
      itemCode,
      itemCodeTrimmed: itemCode.replace(/^0+/, '') || '0',
      mode: 'price',
      rawValue,
      price: round2(rawValue / divisor),
      checksumValid,
    };
  }

  const divisor = Math.max(1, normalizeNumericInput(cfg.weightDivisor) || 1000);
  return {
    matched: true,
    barcode: code,
    prefix,
    itemCode,
    itemCodeTrimmed: itemCode.replace(/^0+/, '') || '0',
    mode: 'weight',
    rawValue,
    weightKg: round3(rawValue / divisor),
    checksumValid,
  };
}
