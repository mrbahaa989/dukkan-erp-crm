import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { isPaymobEventFresh, validatePaymobAmountCurrency } from '../src/saas-paymob.js';
import { buildWhatsAppTemplatePayload, isWhatsAppOptOut } from '../src/whatsapp.js';
import { encryptSnapshotPayload, decryptSnapshotPayload, computeBackupHealth, writeSnapshot, sendMonitoringAlert } from '../src/backups-helper.js';
import { runScheduledBackup } from '../scripts/scheduled-backup.mjs';
import { restoreBackupFile } from '../scripts/restore-backup.mjs';
import { SAAS_PLANS } from '../src/saas-plans.js';
import { evaluateScaleStatus } from '../src/system-telemetry.js';

test('Paymob freshness and amount/currency guards block stale or mismatched payloads', () => {
  const now = Date.parse('2026-12-30T12:00:00Z');
  assert.equal(isPaymobEventFresh({ created_at: '2026-12-30T11:30:00Z' }, { nowMs: now }), true);
  assert.equal(isPaymobEventFresh({ created_at: '2026-12-28T10:00:00Z' }, { nowMs: now }), false);
  assert.equal(isPaymobEventFresh({ created_at: '2026-12-30T14:00:00Z' }, { nowMs: now }), false);
  assert.equal(isPaymobEventFresh({}, { nowMs: now }), true);

  assert.equal(validatePaymobAmountCurrency({ amount_cents: 15000, currency: 'EGP' }, 15000, 'EGP').ok, true);
  assert.equal(validatePaymobAmountCurrency({ amount_cents: 14900, currency: 'EGP' }, 15000, 'EGP').reason, 'amount_mismatch');
  assert.equal(validatePaymobAmountCurrency({ amount_cents: 15000, currency: 'USD' }, 15000, 'EGP').reason, 'currency_mismatch');
});

test('WhatsApp template builder and opt-out detection support AR and EN', () => {
  const tpl = buildWhatsAppTemplatePayload('201012345678', 'order_update', 'en', ['#102', 'Shipped']);
  assert.equal(tpl.type, 'template');
  assert.equal(tpl.template.language.code, 'en_US');
  assert.equal(tpl.template.components[0].parameters.length, 2);

  assert.equal(isWhatsAppOptOut('STOP'), true);
  assert.equal(isWhatsAppOptOut('إلغاء'), true);
  assert.equal(isWhatsAppOptOut('توقف!'), true);
  assert.equal(isWhatsAppOptOut('عايز اطلب منتج'), false);
});

test('Backup encryption, health summary, and SSRF-safe monitoring alert guard', async () => {
  const secret = 'strong-backup-secret-12345';
  const raw = JSON.stringify({ products: [{ id: '1' }], sales: [] });
  const enc = encryptSnapshotPayload(raw, secret);
  assert.notEqual(enc, raw);
  assert.equal(decryptSnapshotPayload(enc, secret), raw);
  assert.throws(() => decryptSnapshotPayload(enc, 'wrong-secret-12345678'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-bk-health-'));
  try {
    assert.equal(computeBackupHealth(dir).status, 'missing');
    writeSnapshot(dir, { admin: {}, meta: { secret: 'x' }, products: [], sales: [] }, 'manual');
    const h = computeBackupHealth(dir);
    assert.equal(h.ok, true);
    assert.equal(h.status, 'healthy');
    assert.equal(h.count, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const blocked = await sendMonitoringAlert({ url: 'http://169.254.169.254/latest/meta-data/', event: 'test' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.skipped, true);
});

test('Scheduled backup encrypts JSON output when BACKUP_ENCRYPTION_KEY is provided', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sb-data-'));
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sb-out-'));
  const key = 'commercial-test-encryption-key-2026';
  const app = createApp({ dataDir });
  try {
    app.data.products.push({ id: 'p1', name: 'Item', price: 10, stock: 5 });
    app.flush();
  } finally {
    await app.stop();
  }
  try {
    const res = runScheduledBackup({ dataDir, backupDir, encryptionKey: key });
    assert.equal(res.ok, true);
    assert.equal(res.encrypted, true);
    const encFile = res.files.find((f) => f.endsWith('.json.enc'));
    assert.ok(encFile, 'expected .json.enc file');
    const rawEnc = fs.readFileSync(path.join(backupDir, encFile), 'utf8');
    assert.equal(rawEnc.includes('"products"'), false);
    const decrypted = JSON.parse(decryptSnapshotPayload(rawEnc, key));
    assert.equal(decrypted.products.length, 1);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
});

test('Legal pages, WhatsApp opt-out outbound block, and deep health work end-to-end', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-comm-'));
  const app = createApp({
    dataDir,
    env: {
      ...process.env,
      WHATSAPP_ACCESS_TOKEN: 'dummy-token',
      WHATSAPP_PHONE_NUMBER_ID: '123456',
      WHATSAPP_GRAPH_API_VERSION: 'v21.0',
    },
  });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    for (const p of ['/privacy', '/terms', '/refund', '/legal.js']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, `${p} should return 200`);
    }
    const privacyHtml = await (await fetch(`${base}/privacy`)).text();
    assert.match(privacyHtml, /سياسة الخصوصية/);
    assert.match(privacyHtml, /Privacy Policy/);

    const unauth = await fetch(`${base}/api/system/health-deep`);
    assert.equal(unauth.status, 401);

    app.data.admin = { user: 'owner', pass: 'x' };
    app.data.whatsappOptOuts = ['201099998888'];
    const cookie = `dukkan_session=${app.issueSession('owner')}`;

    const blockedWa = await fetch(`${base}/api/whatsapp/send`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ to: '201099998888', text: 'Promo' }),
    });
    assert.equal(blockedWa.status, 403);
    const blockedBody = await blockedWa.json();
    assert.equal(blockedBody.code, 'whatsapp_opted_out');

    const notifyBlock = await app.notify.sendText('201099998888', 'Hello');
    assert.equal(notifyBlock.sent, false);
    assert.equal(notifyBlock.optedOut, true);

    const okRes = await fetch(`${base}/api/system/health-deep`, { headers: { cookie } });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(typeof body.uptimeSec, 'number');
    assert.ok(body.backup && body.integrations && body.etaQueue);
    assert.equal(body.counts.whatsappOptOuts, 1);
    assert.equal(JSON.stringify(body).includes('PAYMOB_SECRET_KEY='), false);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('restoreBackupFile verifies, detects tampering, decrypts, and restores with safety copy', async () => {
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-rst-src-'));
  const bkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-rst-bk-'));
  const dstDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-rst-dst-'));
  const key = 'restore-cli-strong-key-2026!';
  const srcApp = createApp({ dataDir: srcDir });
  try {
    srcApp.data.products.push({ id: 'rp1', name: 'Restore Item', price: 99, stock: 7 });
    srcApp.flush();
  } finally {
    await srcApp.stop();
  }
  const dstApp = createApp({ dataDir: dstDir });
  try {
    dstApp.data.products.push({ id: 'old1', name: 'Old Item', price: 10, stock: 1 });
    dstApp.flush();
  } finally {
    await dstApp.stop();
  }

  try {
    const bk = runScheduledBackup({ dataDir: srcDir, backupDir: bkDir, encryptionKey: key });
    const encName = bk.files.find((f) => f.endsWith('.json.enc'));
    assert.ok(encName);
    const encPath = path.join(bkDir, encName);

    const vOk = restoreBackupFile({ filePath: encPath, encryptionKey: key, verifyOnly: true });
    assert.equal(vOk.ok, true);
    assert.equal(vOk.sha256Verified, true);
    assert.equal(vOk.productsCount, 1);

    assert.throws(() => restoreBackupFile({ filePath: encPath, encryptionKey: 'wrong-key-123456', verifyOnly: true }));

    const restored = restoreBackupFile({ filePath: encPath, dataDir: dstDir, encryptionKey: key });
    assert.equal(restored.ok, true);
    assert.ok(restored.safetyBackupFile, 'expected before-restore safety backup');

    const checkApp = createApp({ dataDir: dstDir });
    try {
      assert.equal(checkApp.data.products.some((p) => p.id === 'rp1'), true);
    } finally {
      await checkApp.stop();
    }

    // Tamper encrypted file and ensure SHA-256 verification rejects it
    fs.appendFileSync(encPath, 'x');
    assert.throws(() => restoreBackupFile({ filePath: encPath, encryptionKey: key, verifyOnly: true }), /SHA-256/);
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(bkDir, { recursive: true, force: true });
    fs.rmSync(dstDir, { recursive: true, force: true });
  }
});

test('Customer self-delete anonymizes PII while preserving order totals, and warehouse rename enforces owner RBAC + audit', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-p2-'));
  const app = createApp({
    dataDir,
    env: {
      ...process.env,
      MONITOR_ALERT_WEBHOOK_URL: 'http://169.254.169.254/latest/meta-data/',
    },
  });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'متجر اختبار', businessType: 'supermarket', password: 'Owner-Strong-Password-2026', lang: 'ar' }),
    });
    assert.equal(setup.status, 200);
    const ownerCookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    const mkEmp = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'كاشير اختبار', role: 'cashier', pin: '4321' }),
    });
    assert.equal(mkEmp.status, 201);
    const empLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'كاشير اختبار', password: '4321' }),
    });
    assert.equal(empLogin.status, 200);
    const staffCookie = (empLogin.headers.get('set-cookie') || '').split(';')[0];

    // Register customer
    const reg = await fetch(`${base}/api/public/account/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'سارة أحمد', phone: '01011223344', email: 'sara@example.com', password: 'StrongPassword123' }),
    });
    assert.equal(reg.status, 201);
    const custCookie = (reg.headers.get('set-cookie') || '').split(';')[0];
    const regBody = await reg.json();

    // Link a sample order to this customer account
    app.data.orders.push({
      id: 'ord-p2-1',
      code: 'ORD-P2',
      accountId: regBody.account.id,
      customerName: 'سارة أحمد',
      phone: '01011223344',
      address: '123 Nile St',
      note: 'Call before arrival',
      items: [{ name: 'Tea', qty: 2, price: 50 }],
      total: 100,
      status: 'delivered',
    });

    // Wrong password rejected
    const badDel = await fetch(`${base}/api/public/account/delete`, {
      method: 'POST',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'WrongPassword' }),
    });
    assert.equal(badDel.status, 403);

    // Valid password deletes account and anonymizes order PII
    const okDel = await fetch(`${base}/api/public/account/delete`, {
      method: 'POST',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'StrongPassword123' }),
    });
    assert.equal(okDel.status, 200);
    const anonOrd = app.data.orders.find((o) => o.id === 'ord-p2-1');
    assert.equal(anonOrd.accountId, null);
    assert.equal(anonOrd.customerName, 'عميل محذوف');
    assert.equal(anonOrd.phone, '');
    assert.equal(anonOrd.address, '');
    assert.equal(anonOrd.total, 100);
    assert.equal(anonOrd.items.length, 1);

    // Session invalidated
    const afterMe = await fetch(`${base}/api/public/account/me`, { headers: { cookie: custCookie } });
    assert.equal(afterMe.status, 401);

    // Warehouse rename RBAC & audit log
    const whList = await (await fetch(`${base}/api/warehouses`, { headers: { cookie: ownerCookie } })).json();
    const whId = whList.warehouses[0].id;
    const staffRename = await fetch(`${base}/api/warehouses/${whId}`, {
      method: 'PUT',
      headers: { cookie: staffCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Unauthorized Name' }),
    });
    assert.equal(staffRename.status, 403);

    const ownerRename = await fetch(`${base}/api/warehouses/${whId}`, {
      method: 'PUT',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'المخزن الرئيسي المحدّث' }),
    });
    assert.equal(ownerRename.status, 200);
    const renamed = await ownerRename.json();
    assert.equal(renamed.warehouse.name, 'المخزن الرئيسي المحدّث');
    assert.equal(app.data.auditLogs.some((e) => e.action === 'warehouse.update' && e.entityId === whId), true);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Pricing matches across src/saas-plans.js, landing.js, and landing-schema.json; Enterprise metrics & scale alerts work', async () => {
  // Pricing drift guard
  const landingJs = fs.readFileSync(path.resolve('public/landing.js'), 'utf8');
  const pagesSaasJs = fs.readFileSync(path.resolve('public/pages-saas.js'), 'utf8');
  const handoverJs = fs.readFileSync(path.resolve('public/handover-kit.js'), 'utf8');
  const handoverHtml = fs.readFileSync(path.resolve('public/handover-kit.html'), 'utf8');
  const ownerJs = fs.readFileSync(path.resolve('public/pages-owner.js'), 'utf8');
  const saasAdminJs = fs.readFileSync(path.resolve('public/saas-admin.js'), 'utf8');
  const readmeMd = fs.readFileSync(path.resolve('README.md'), 'utf8');
  for (const id of ['starter', 'scale', 'enterprise']) {
    const p = SAAS_PLANS[id];
    assert.ok(landingJs.includes(`${id}: { monthly: ${p.monthlyPrice}, yearly: ${p.yearlyPrice} }`), `landing.js out of sync for ${id}`);
    assert.ok(pagesSaasJs.includes(`monthly: ${p.monthlyPrice}, yearly: ${p.yearlyPrice}`), `pages-saas.js out of sync for ${id}`);
  }
  const fmt = (n) => n.toLocaleString('en-US');
  const st = SAAS_PLANS.starter;
  const sc = SAAS_PLANS.scale;
  const en = SAAS_PLANS.enterprise;
  assert.ok(handoverJs.includes(`starter_m: '${fmt(st.monthlyPrice)}'`), 'handover-kit.js starter_m mismatch');
  assert.ok(handoverJs.includes(`scale_m: '${fmt(sc.monthlyPrice)}'`), 'handover-kit.js scale_m mismatch');
  assert.ok(handoverJs.includes(`ent_m: '${fmt(en.monthlyPrice)}'`), 'handover-kit.js ent_m mismatch');
  assert.ok(handoverHtml.includes(`${fmt(st.monthlyPrice)} ج / شهر`), 'handover-kit.html starter mismatch');
  assert.ok(handoverHtml.includes(`${fmt(sc.monthlyPrice)} ج / شهر`), 'handover-kit.html scale mismatch');
  assert.ok(handoverHtml.includes(`${fmt(en.monthlyPrice)} ج / شهر`), 'handover-kit.html enterprise mismatch');
  assert.ok(ownerJs.includes(`${fmt(st.monthlyPrice)} / ${fmt(sc.monthlyPrice)} / ${fmt(en.monthlyPrice)}`), 'pages-owner.js mismatch');
  assert.ok(saasAdminJs.includes(`(${fmt(st.monthlyPrice)} ج)`), 'saas-admin.js starter mismatch');
  assert.ok(saasAdminJs.includes(`(${fmt(sc.monthlyPrice)} ج)`), 'saas-admin.js scale mismatch');
  assert.ok(saasAdminJs.includes(`(${fmt(en.monthlyPrice)} ج)`), 'saas-admin.js enterprise mismatch');
  assert.ok(readmeMd.includes(`${fmt(st.monthlyPrice)} / ${fmt(sc.monthlyPrice)} / ${fmt(en.monthlyPrice)}`), 'README.md mismatch');
  const stalePricingFiles = [
    'public/pages-saas.js', 'public/handover-kit.js', 'public/handover-kit.html',
    'public/pages-owner.js', 'public/saas-admin.js', 'README.md',
    'docs/OWNER_MANUAL_AR.md', 'docs/SHOP_VISIT_PLAYBOOK_AR.md',
    'docs/delivery-plans/README.md', 'docs/delivery-plans/CONTRACT-AND-HANDOVER-AR.md',
  ];
  for (const rel of stalePricingFiles) {
    const txt = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/35,?000|20,?000/.test(txt) || rel === 'docs/ENTERPRISE-SCALING-GUIDE.md', `stale old pricing found in ${rel}`);
  }
  const schema = JSON.parse(fs.readFileSync(path.resolve('public/landing-schema.json'), 'utf8'));
  assert.equal(schema.offers.lowPrice, String(st.monthlyPrice));
  assert.equal(schema.offers.highPrice, String(en.monthlyPrice));
  assert.ok(st.monthlyPrice < sc.monthlyPrice);
  assert.ok(sc.monthlyPrice < en.monthlyPrice);

  // Scale status thresholds
  assert.equal(evaluateScaleStatus({ counts: { sales: 100, products: 50 }, memoryMb: { heapUsed: 80 }, dbSizeMb: 2 }).level, 'healthy');
  assert.equal(evaluateScaleStatus({ counts: { sales: 60000, products: 50 }, memoryMb: { heapUsed: 80 }, dbSizeMb: 2 }).level, 'monitor');
  assert.equal(evaluateScaleStatus({ counts: { sales: 200000, products: 50 }, memoryMb: { heapUsed: 80 }, dbSizeMb: 2 }).level, 'scale_recommended');

  // Prometheus /api/system/metrics & enriched /api/system/health-deep
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-ent-metrics-'));
  const app = createApp({ dataDir });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    assert.equal((await fetch(`${base}/api/system/metrics`)).status, 401);
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'Enterprise Test', businessType: 'supermarket', password: 'Owner-Strong-Password-2026', lang: 'ar' }),
    });
    const ownerCookie = (setup.headers.get('set-cookie') || '').split(';')[0];

    const deep = await (await fetch(`${base}/api/system/health-deep`, { headers: { cookie: ownerCookie } })).json();
    assert.equal(deep.ok, true);
    assert.ok(deep.cpu && typeof deep.cpu.cores === 'number');
    assert.ok(deep.db && typeof deep.db.sizeMb === 'number');
    assert.ok(deep.scale && deep.scale.level === 'healthy');

    const metricsRes = await fetch(`${base}/api/system/metrics`, { headers: { cookie: ownerCookie } });
    assert.equal(metricsRes.status, 200);
    assert.match(metricsRes.headers.get('content-type') || '', /text\/plain/);
    const metricsText = await metricsRes.text();
    assert.match(metricsText, /dukkan_uptime_seconds/);
    assert.match(metricsText, /dukkan_db_size_mb/);
    assert.match(metricsText, /dukkan_scale_status 0/);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
