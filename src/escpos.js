// Pure zero-dependency ESC/POS binary receipt builder for 80mm & 58mm thermal printers.
// Generates deterministic command buffers suitable for USB/Serial/TCP:9100 print bridges.

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export const CMD = {
  INIT: [ESC, 0x40],
  ALIGN_LEFT: [ESC, 0x61, 0x00],
  ALIGN_CENTER: [ESC, 0x61, 0x01],
  ALIGN_RIGHT: [ESC, 0x61, 0x02],
  BOLD_ON: [ESC, 0x45, 0x01],
  BOLD_OFF: [ESC, 0x45, 0x00],
  DOUBLE_ON: [GS, 0x21, 0x11],
  NORMAL_SIZE: [GS, 0x21, 0x00],
  CUT_PARTIAL: [GS, 0x56, 0x42, 0x03],
  DRAWER_KICK_PIN2: [ESC, 0x70, 0x00, 0x19, 0xfa],
  DRAWER_KICK_PIN5: [ESC, 0x70, 0x01, 0x19, 0xfa],
};

function lineWidthFor(mode) {
  return mode === 'thermal58' ? 32 : 48;
}

function encodeText(text) {
  return Buffer.from(String(text ?? ''), 'utf8');
}

function formatPair(left, right, width) {
  const l = String(left ?? '').slice(0, Math.max(4, width - 2));
  const r = String(right ?? '').slice(0, Math.max(4, width - 2));
  const gap = Math.max(1, width - [...l].length - [...r].length);
  return `${l}${' '.repeat(gap)}${r}`;
}

function buildQrCommands(data) {
  const payload = encodeText(data);
  if (!payload.length || payload.length > 700) return [];
  const storeLen = payload.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;
  return [
    // Model 2
    Buffer.from([GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    // Module size (6)
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x06]),
    // Error correction M (49)
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),
    // Store data
    Buffer.from([GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]),
    payload,
    // Print QR
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
  ];
}

export function buildEscPosTestTicket({
  businessName = 'DUKKAN ERP',
  printerMode = 'thermal',
  openDrawer = false,
  qrText = 'https://dukkan-erp.local/test',
  timestamp = new Date().toISOString(),
} = {}) {
  const width = lineWidthFor(printerMode);
  const sep = '-'.repeat(width);
  const chunks = [];
  const pushBytes = (arr) => chunks.push(Buffer.from(arr));
  const pushLine = (txt = '') => { chunks.push(encodeText(txt)); chunks.push(Buffer.from([LF])); };

  pushBytes(CMD.INIT);
  pushBytes(CMD.ALIGN_CENTER);
  pushBytes(CMD.DOUBLE_ON);
  pushBytes(CMD.BOLD_ON);
  pushLine(String(businessName).slice(0, 32));
  pushBytes(CMD.NORMAL_SIZE);
  pushBytes(CMD.BOLD_OFF);
  pushLine(`ESC/POS Test (${printerMode === 'thermal58' ? '58mm' : '80mm'})`);
  pushLine(String(timestamp).slice(0, 19).replace('T', ' '));
  pushLine(sep);

  pushBytes(CMD.ALIGN_LEFT);
  pushLine(formatPair('Item A x 1.250 kg', '125.50', width));
  pushLine(formatPair('Discount', '-10.00', width));
  pushLine(formatPair('VAT 14%', '14.18', width));
  pushLine(sep);
  pushBytes(CMD.BOLD_ON);
  pushLine(formatPair('TOTAL', '115.50 EGP', width));
  pushBytes(CMD.BOLD_OFF);
  pushLine(sep);

  pushBytes(CMD.ALIGN_CENTER);
  if (qrText) {
    for (const part of buildQrCommands(qrText)) chunks.push(part);
    pushLine('');
  }
  pushLine('Dukkan ERP Hardware Check OK');
  pushLine('');
  pushLine('');
  pushLine('');
  pushBytes(CMD.CUT_PARTIAL);
  if (openDrawer) {
    pushBytes(CMD.DRAWER_KICK_PIN2);
  }

  const buffer = Buffer.concat(chunks);
  return {
    printerMode: printerMode === 'thermal58' ? 'thermal58' : 'thermal',
    lineWidth: width,
    bytes: buffer.length,
    base64: buffer.toString('base64'),
    commands: {
      init: true,
      qr: Boolean(qrText),
      cut: true,
      cashDrawerPulse: Boolean(openDrawer),
    },
    buffer,
  };
}

/**
 * Build a thermal ESC/POS binary invoice buffer for mobile Bluetooth printers (58mm/80mm).
 * @param {any} [params]
 */
export function buildEscPosInvoice({
  businessName = 'DUKKAN ERP',
  phone = '',
  currency = 'EGP',
  printerMode = 'thermal58',
  sale = {},
  repName = '',
  qrText = '',
} = {}) {
  const width = lineWidthFor(printerMode);
  const sep = '-'.repeat(width);
  const chunks = [];
  const pushBytes = (arr) => chunks.push(Buffer.from(arr));
  const pushLine = (txt = '') => { chunks.push(encodeText(txt)); chunks.push(Buffer.from([LF])); };
  const fmt = (n) => Number(n || 0).toFixed(2);

  pushBytes(CMD.INIT);
  pushBytes(CMD.ALIGN_CENTER);
  pushBytes(CMD.DOUBLE_ON);
  pushBytes(CMD.BOLD_ON);
  pushLine(String(businessName).slice(0, 32));
  pushBytes(CMD.NORMAL_SIZE);
  pushBytes(CMD.BOLD_OFF);
  if (phone) pushLine(String(phone).slice(0, 24));
  pushLine(`Invoice #${sale.no ?? '-'}`);
  pushLine(String(sale.at || new Date().toISOString()).slice(0, 19).replace('T', ' '));
  if (repName) pushLine(`Rep: ${String(repName).slice(0, 24)}`);
  if (sale.customer) pushLine(`Customer: ${String(sale.customer).slice(0, 24)}`);
  pushLine(sep);

  pushBytes(CMD.ALIGN_LEFT);
  for (const it of Array.isArray(sale.items) ? sale.items : []) {
    const unit = it.unit ? ` ${it.unit}` : '';
    const title = String(it.name || 'Item').slice(0, Math.max(8, width - 10));
    const lineTotal = fmt((Number(it.qty) || 0) * (Number(it.price) || 0));
    pushLine(title);
    pushLine(formatPair(`  ${Number(it.qty || 0)}${unit} x ${fmt(it.price)}`, lineTotal, width));
  }
  pushLine(sep);
  pushLine(formatPair('Subtotal', fmt(sale.subtotal ?? sale.total), width));
  if (Number(sale.discount) > 0) pushLine(formatPair('Discount', `-${fmt(sale.discount)}`, width));
  if (Number(sale.tax) > 0) pushLine(formatPair('Tax', fmt(sale.tax), width));
  pushBytes(CMD.BOLD_ON);
  pushLine(formatPair('TOTAL', `${fmt(sale.total)} ${currency}`, width));
  pushBytes(CMD.BOLD_OFF);
  pushLine(formatPair('Method', String(sale.method || 'cash'), width));
  if (Number(sale.paid) > 0) pushLine(formatPair('Paid', fmt(sale.paid), width));
  if (Number(sale.creditAmount) > 0) pushLine(formatPair('Balance Due', fmt(sale.creditAmount), width));
  if (Number(sale.change) > 0) pushLine(formatPair('Change', fmt(sale.change), width));
  pushLine(sep);

  pushBytes(CMD.ALIGN_CENTER);
  if (qrText) {
    for (const part of buildQrCommands(qrText)) chunks.push(part);
    pushLine('');
  }
  pushLine('Thank you!');
  pushLine('');
  pushLine('');
  pushLine('');
  pushBytes(CMD.CUT_PARTIAL);

  const buffer = Buffer.concat(chunks);
  return {
    printerMode: printerMode === 'thermal58' ? 'thermal58' : 'thermal',
    lineWidth: width,
    bytes: buffer.length,
    base64: buffer.toString('base64'),
    buffer,
  };
}
