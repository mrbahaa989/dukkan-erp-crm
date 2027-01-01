// Egypt Tax Authority (ETA) document builders & pre-submission validator (exact piaster math).
// Supports e-Invoice v1.0 (B2B/B2C, I/C/D) and e-Receipt v1.2 (S/R, previousUUID chain, referenceOldUUID).
import { allocateMinor, fromMinor, multiplyToMinor, roundHalfUp, toMinor, PIASTER_SCALE } from './money.js';
import { computeEtaUuid, validateEtaSettings } from './eta-client.js';

export const ERECEIPT_NATIONAL_ID_THRESHOLD = 15000; // EGP threshold under ETA e-Receipt v1.2
export const EINVOICE_NATIONAL_ID_THRESHOLD = 50000; // EGP threshold for B2C e-Invoice v1.0

const PAYMENT_CODE_MAP = {
  cash: 'C',
  card: 'V',
  wallet: 'V',
  instapay: 'V',
  transfer: 'V',
  bank: 'V',
  credit: 'O',
  mixed: 'O',
};

function getLineTaxBreakdown(sale, settings, productsById) {
  const rate = Math.max(0, Number(settings.taxRate || 0));
  const taxIncluded = settings.taxIncluded !== false;
  const items = Array.isArray(sale.items) ? sale.items : [];
  const lineGrossMinors = items.map((l) => multiplyToMinor(l.qty, l.price, PIASTER_SCALE));
  const totalMinor = toMinor(sale.total, PIASTER_SCALE);
  const taxTotalMinor = toMinor(sale.tax || 0, PIASTER_SCALE);
  const netInvoiceMinor = Math.max(0, totalMinor - taxTotalMinor);

  const allocatedNetMinors = allocateMinor(lineGrossMinors, netInvoiceMinor);
  const allocatedTaxMinors = allocateMinor(lineGrossMinors, taxTotalMinor);

  const lines = items.map((l, idx) => {
    const prod = productsById.get(l.productId);
    const grossMinor = lineGrossMinors[idx];
    const lineNetMinor = allocatedNetMinors[idx];
    const lineTaxMinor = allocatedTaxMinors[idx];
    const lineSalesMinor = rate > 0 && taxIncluded
      ? roundHalfUp((grossMinor * 100) / (100 + rate))
      : grossMinor;
    const discountMinor = Math.max(0, lineSalesMinor - lineNetMinor);
    const qty = Math.max(0.001, Number(l.qty) || 1);
    const itemCode = String(prod?.etaCode || prod?.barcode || prod?.sku || l.productId || `ITEM-${idx + 1}`).trim();
    const itemType = /^EG-\d{9}-/i.test(itemCode) ? 'EGS' : /^\d{8,14}$/.test(itemCode) ? 'GS1' : 'EGS';
    const hasOfficialCode = Boolean(
      /^EG-\d{9}-/i.test(String(prod?.etaCode || '')) ||
      /^\d{8,14}$/.test(String(prod?.etaCode || prod?.barcode || ''))
    );
    return {
      idx,
      name: String(l.name || 'صنف').slice(0, 150),
      qty,
      itemCode,
      itemType,
      unitType: String(prod?.etaUnitType || 'EA').toUpperCase(),
      salesMinor: lineSalesMinor,
      netMinor: lineNetMinor,
      taxMinor: lineTaxMinor,
      discountMinor,
      totalMinor: lineNetMinor + lineTaxMinor,
      rate,
      hasOfficialCode,
    };
  });

  return { lines, totalMinor, taxTotalMinor, netInvoiceMinor, rate };
}

/**
 * Resolve ETA receiver/buyer object supporting B2B (9-digit tax RIN) and B2C (optional/required national ID).
 * @param {any} sale
 * @param {any} [party]
 * @param {any} [settings]
 */
function resolvePartyInfo(sale, party = null, settings = {}) {
  const taxNo = String(sale?.buyerTaxId || party?.taxNo || '').replace(/\D/g, '');
  const nationalId = String(sale?.buyerNationalId || party?.nationalId || '').replace(/\D/g, '');
  const isBusiness = /^\d{9}$/.test(taxNo);
  const name = String(sale?.customer || party?.name || (isBusiness ? 'شركة' : 'عميل نقدي')).trim();

  if (isBusiness) {
    return {
      type: 'B',
      id: taxNo,
      name,
      address: {
        country: 'EG',
        governate: String(party?.governate || settings.etaGovernate || ''),
        regionCity: String(party?.city || settings.etaCity || ''),
        street: String(party?.address || settings.address || ''),
        buildingNumber: String(party?.building || '0'),
      },
      isBusiness: true,
      hasValidId: true,
    };
  }
  const hasNatId = /^\d{14}$/.test(nationalId);
  return {
    type: 'P',
    id: hasNatId ? nationalId : '',
    name,
    isBusiness: false,
    hasValidId: hasNatId,
  };
}

/** Build an Egyptian ETA e-Invoice v1.0 document (B2B/B2C) using exact piaster math. */
export function buildEtaInvoice(sale, settings, productsById, { party = null, documentType = 'I', referenceUuid = '', internalId = '' } = {}) {
  const { lines, totalMinor, taxTotalMinor, netInvoiceMinor, rate } = getLineTaxBreakdown(sale, settings, productsById);
  const receiver = resolvePartyInfo(sale, party, settings);
  const invoiceLines = lines.map((l) => ({
    description: l.name,
    itemType: l.itemType,
    itemCode: l.itemCode,
    unitType: l.unitType,
    quantity: l.qty,
    internalCode: String(l.idx + 1),
    salesTotal: fromMinor(l.salesMinor),
    total: fromMinor(l.totalMinor),
    valueDifference: 0,
    totalTaxableFees: 0,
    netTotal: fromMinor(l.netMinor),
    itemsDiscount: 0,
    unitValue: {
      currencySold: 'EGP',
      amountEGP: fromMinor(roundHalfUp(l.salesMinor / l.qty)),
    },
    discount: {
      rate: l.salesMinor > 0 ? Math.round((l.discountMinor / l.salesMinor) * 10000) / 100 : 0,
      amount: fromMinor(l.discountMinor),
    },
    taxableItems: rate > 0 ? [{ taxType: 'T1', amount: fromMinor(l.taxMinor), subType: 'V009', rate }] : [],
  }));

  const docType = ['I', 'C', 'D'].includes(String(documentType).toUpperCase())
    ? String(documentType).toUpperCase()
    : 'I';

  const doc = {
    issuer: {
      type: 'B',
      id: String(settings.taxId || '').replace(/\D/g, ''),
      name: String(settings.businessName || ''),
      address: {
        branchID: String(settings.etaBranchId ?? '0'),
        country: 'EG',
        governate: String(settings.etaGovernate || ''),
        regionCity: String(settings.etaCity || ''),
        street: String(settings.address || ''),
        buildingNumber: String(settings.etaBuilding || '0'),
      },
    },
    receiver: receiver.isBusiness
      ? { type: 'B', id: receiver.id, name: receiver.name, address: receiver.address }
      : { type: 'P', id: receiver.id, name: receiver.name },
    documentType: docType,
    documentTypeVersion: '1.0',
    dateTimeIssued: new Date(sale.at || Date.now()).toISOString().replace(/\.\d+Z$/, 'Z'),
    taxpayerActivityCode: String(settings.etaActivityCode || ''),
    internalID: internalId || (docType === 'C' ? `CN-${sale.no}` : docType === 'D' ? `DN-${sale.no}` : String(sale.no)),
    invoiceLines,
    totalDiscountAmount: fromMinor(lines.reduce((a, l) => a + l.discountMinor, 0)),
    totalSalesAmount: fromMinor(lines.reduce((a, l) => a + l.salesMinor, 0)),
    netAmount: fromMinor(netInvoiceMinor),
    taxTotals: rate > 0 ? [{ taxType: 'T1', amount: fromMinor(taxTotalMinor) }] : [],
    totalAmount: fromMinor(totalMinor),
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: 0,
  };
  if (referenceUuid) doc.references = [String(referenceUuid)];
  return doc;
}

/** Build an Egyptian ETA Credit Note (documentType 'C') for a refunded sale. */
export function buildEtaCreditNote(sale, settings, productsById, referenceUuid = '', opts = {}) {
  return buildEtaInvoice(sale, settings, productsById, {
    ...opts,
    documentType: 'C',
    referenceUuid,
    internalId: opts.internalId || `CN-${sale.no}`,
  });
}

/** Build an Egyptian ETA Debit Note (documentType 'D') for price/tax adjustments. */
export function buildEtaDebitNote(sale, settings, productsById, referenceUuid = '', opts = {}) {
  return buildEtaInvoice(sale, settings, productsById, {
    ...opts,
    documentType: 'D',
    referenceUuid,
    internalId: opts.internalId || `DN-${sale.no}`,
  });
}

/**
 * Build an Egyptian ETA e-Receipt v1.2 payload with official canonical SHA-256 UUID chain.
 * Supports Sales ('S') and Return ('R') receipts, per-device previousUUID, and referenceOldUUID.
 */
export function buildEtaReceipt(sale, settings, productsById, previousUUID = '', opts = {}) {
  const { lines, totalMinor, taxTotalMinor, netInvoiceMinor, rate } = getLineTaxBreakdown(sale, settings, productsById);
  const receiptType = opts.receiptType === 'R' ? 'R' : 'S';
  const buyer = resolvePartyInfo(sale, opts.party || null, settings);
  const header = {
    dateTimeIssued: new Date(opts.dateTimeIssued || sale.at || Date.now()).toISOString().replace(/\.\d+Z$/, 'Z'),
    receiptNumber: opts.receiptNumber || (receiptType === 'R' ? `RET-${sale.no}` : `POS-${sale.no}`),
    uuid: '',
    previousUUID: String(previousUUID || ''),
    currency: 'EGP',
  };
  if (opts.referenceOldUUID) header.referenceOldUUID = String(opts.referenceOldUUID);
  if (receiptType === 'R' && opts.referenceUUID) header.referenceUUID = String(opts.referenceUUID);

  const receiptBody = {
    header,
    documentType: { receiptType, typeVersion: '1.2' },
    seller: {
      rin: String(settings.taxId || '').replace(/\D/g, ''),
      companyTradeName: String(settings.businessName || ''),
      branchCode: String(settings.etaBranchId ?? '0'),
      branchAddress: {
        country: 'EG',
        governate: String(settings.etaGovernate || ''),
        regionCity: String(settings.etaCity || ''),
        street: String(settings.address || ''),
        buildingNumber: String(settings.etaBuilding || '0'),
      },
      deviceSerialNumber: String(opts.deviceSerial || settings.etaDeviceSerial || 'DUKKAN-POS-01'),
      activityCode: String(settings.etaActivityCode || ''),
    },
    buyer: buyer.isBusiness
      ? { type: 'B', id: buyer.id, name: buyer.name }
      : { type: 'P', id: buyer.id, name: buyer.name },
    itemData: lines.map((l) => ({
      internalCode: String(l.idx + 1),
      description: l.name,
      itemType: l.itemType,
      itemCode: l.itemCode,
      unitType: l.unitType,
      quantity: l.qty,
      unitPrice: fromMinor(roundHalfUp(l.salesMinor / l.qty)),
      netSale: fromMinor(l.netMinor),
      totalSale: fromMinor(l.salesMinor),
      total: fromMinor(l.totalMinor),
      commercialDiscountData: l.discountMinor > 0 ? [{ amount: fromMinor(l.discountMinor), description: 'خصم تجاري' }] : [],
      taxableItems: rate > 0 ? [{ taxType: 'T1', amount: fromMinor(l.taxMinor), subType: 'V009', rate }] : [],
    })),
    totalSales: fromMinor(lines.reduce((a, l) => a + l.salesMinor, 0)),
    totalCommercialDiscount: fromMinor(lines.reduce((a, l) => a + l.discountMinor, 0)),
    netAmount: fromMinor(netInvoiceMinor),
    taxTotals: rate > 0 ? [{ taxType: 'T1', amount: fromMinor(taxTotalMinor) }] : [],
    totalAmount: fromMinor(totalMinor),
    paymentMethod: PAYMENT_CODE_MAP[sale.method] || 'C',
  };

  const uuid = computeEtaUuid(receiptBody);
  return { ...receiptBody, header: { ...receiptBody.header, uuid } };
}

/** Validate a sale against Egyptian ETA v1.0 / v1.2 requirements and return Arabic issues. */
export function validateEtaSale(sale, settings, productsById, format = 'einvoice', { party = null, allowRefundAsReturn = false } = {}) {
  const issues = [];
  const settingsCheck = validateEtaSettings(settings);
  for (const c of settingsCheck.checks) {
    if (!c.ok) issues.push({ field: `settings.${c.key}`, level: 'error', message: `إعداد ناقص: ${c.label}` });
  }
  if (!sale) {
    issues.push({ field: 'sale', level: 'error', message: 'الفاتورة غير موجودة' });
    return { valid: false, issues, format };
  }
  if (sale.refunded && !allowRefundAsReturn) {
    issues.push({
      field: 'status',
      level: 'error',
      message: format === 'ereceipt'
        ? 'لا يمكن إرسال إيصال مرتجع كإيصال بيع جديد (يُرسل كإيصال مرتجع R مربوط بالمرجع الأصلي)'
        : 'لا يمكن إرسال فاتورة مرتجعة كمستند بيع جديد (يلزم إشعار دائن C)',
    });
  }
  const items = Array.isArray(sale.items) ? sale.items : [];
  if (!items.length) {
    issues.push({ field: 'items', level: 'error', message: 'الفاتورة لا تحتوي على أي أصناف' });
  }

  const receiver = resolvePartyInfo(sale, party, settings);
  const totalNum = Number(sale.total || 0);
  if (format === 'ereceipt' && !receiver.isBusiness && totalNum >= ERECEIPT_NATIONAL_ID_THRESHOLD && !receiver.hasValidId) {
    issues.push({
      field: 'buyer.id',
      level: 'error',
      message: `وفقًا لمنظومة الإيصال الإلكتروني (v1.2): الفواتير الفردية بقيمة ${ERECEIPT_NATIONAL_ID_THRESHOLD.toLocaleString('en-US')} ج.م فأكثر تتطلب الرقم القومي للمشتري (14 رقمًا).`,
    });
  }
  if (format === 'einvoice' && !receiver.isBusiness && totalNum >= EINVOICE_NATIONAL_ID_THRESHOLD && !receiver.hasValidId) {
    issues.push({
      field: 'receiver.id',
      level: 'warning',
      message: `الفواتير الفردية بقيمة ${EINVOICE_NATIONAL_ID_THRESHOLD.toLocaleString('en-US')} ج.م فأكثر يُشترط لها رقم قومي للمشتري (14 رقمًا) أو رقم تسجيل ضريبي (B2B).`,
    });
  }
  if (format === 'einvoice' && receiver.isBusiness && (!receiver.address?.governate || !receiver.address?.regionCity)) {
    issues.push({
      field: 'receiver.address',
      level: 'error',
      message: 'فاتورة الشركات (B2B) تتطلب استكمال المحافظة والمدينة في عنوان العميل أو المنشأة.',
    });
  }

  const { lines, totalMinor } = getLineTaxBreakdown(sale, settings, productsById);
  const sumLinesMinor = lines.reduce((a, l) => a + l.totalMinor, 0);
  if (totalMinor > 0 && sumLinesMinor !== totalMinor) {
    issues.push({ field: 'total', level: 'error', message: `عدم تطابق مجموع السطور (${fromMinor(sumLinesMinor)}) مع إجمالي الفاتورة (${fromMinor(totalMinor)})` });
  }
  for (const l of lines) {
    if (!l.hasOfficialCode) {
      issues.push({ field: `line.${l.idx + 1}.itemCode`, level: 'warning', message: `الصنف «${l.name}» يفتقد كود GS1/EGS ضريبي رسمي (يستخدم كودًا داخليًا مؤقتًا)` });
    }
  }
  const hasErrors = issues.some((i) => i.level === 'error');
  return { valid: !hasErrors, issues, format, receiverType: receiver.type };
}
