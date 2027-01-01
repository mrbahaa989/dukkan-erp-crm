#!/usr/bin/env node
// Commercial Go-Live Audit & self-contained Disaster-Recovery (backup -> wipe -> restore) drill.
// Runs entirely in an isolated temporary directory — never touches live shop data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { checkIntegrationsReadiness } from '../src/integrations-readiness.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function checkRequiredFiles() {
  const required = [
    'desktop/package.json',
    'desktop/build/icon.ico',
    'mobile/rep-app/capacitor.config.json',
    'mobile/server-app/app/build.gradle',
    '.github/workflows/release.yml',
    '.github/workflows/build-windows-exe.yml',
    '.github/workflows/build-rep-apk.yml',
    'INSTALL-ONE-CLICK.bat',
    'install/install.ps1',
    'public/manifest.json',
    'public/sw.js',
    'public/handover-kit.html',
    'public/handover-kit.js',
    'docs/DELIVERY_CHECKLIST_AR.md',
    'docs/SHOP_VISIT_PLAYBOOK_AR.md',
    'docs/delivery-plans/README.md',
    'docs/delivery-plans/01-supermarket-grocery-spice.md',
    'docs/delivery-plans/02-restaurant-cafe-kds.md',
    'docs/delivery-plans/03-pharmacy.md',
    'docs/delivery-plans/04-wholesale-distribution-reps.md',
    'docs/delivery-plans/05-clothing-shoes-electronics.md',
    'docs/delivery-plans/CONTRACT-AND-HANDOVER-AR.md',
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  return { ok: missing.length === 0, checked: required.length, missing };
}

export async function runDisasterRecoveryDrill() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-dr-'));
  const dataDir = path.join(tmp, 'data');
  const restoreDir = path.join(tmp, 'restored');
  const ownerPass = `DrTest-${crypto.randomBytes(6).toString('hex')}`;
  let app1 = null;
  let app2 = null;
  try {
    app1 = createApp({ dataDir, env: {} });
    const port1 = await app1.start(0, '127.0.0.1');
    const base1 = `http://127.0.0.1:${port1}`;

    const post = async (base, url, body, cookie = '') => {
      const r = await fetch(base + url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(body),
      });
      return { res: r, data: await r.json().catch(() => ({})) };
    };

    const setup = await post(base1, '/api/setup', {
      businessName: 'متجر اختبار الاستعادة',
      businessType: 'supermarket',
      password: ownerPass,
      lang: 'ar',
    });
    if (!setup.res.ok) throw new Error(`setup failed: HTTP ${setup.res.status}`);
    const cookie1 = (setup.res.headers.get('set-cookie') || '').split(';')[0];

    const prod = await post(base1, '/api/products', {
      name: 'صنف اختبار استعادة',
      sku: 'DR-TEST-001',
      barcode: '6220001112223',
      price: 125.5,
      cost: 80,
      stock: 20,
    }, cookie1);
    if (!prod.res.ok) throw new Error(`product failed: HTTP ${prod.res.status}`);

    const sale = await post(base1, '/api/sales', {
      items: [{ productId: prod.data.product.id, qty: 2 }],
      method: 'cash',
      paid: 251,
    }, cookie1);
    if (!sale.res.ok) throw new Error(`sale failed: HTTP ${sale.res.status}`);
    const expectedTotal = sale.data.sale.total;

    const snapRes = await fetch(`${base1}/api/backup.db`, {
      headers: { cookie: cookie1 },
    });
    if (!snapRes.ok) throw new Error(`sqlite snapshot failed: HTTP ${snapRes.status}`);
    const snapBuf = Buffer.from(await snapRes.arrayBuffer());
    const snapSha = crypto.createHash('sha256').update(snapBuf).digest('hex');

    await app1.stop();
    app1 = null;

    // Simulate clean machine restore
    fs.mkdirSync(restoreDir, { recursive: true });
    fs.writeFileSync(path.join(restoreDir, 'dukkan.db'), snapBuf);

    app2 = createApp({ dataDir: restoreDir, env: {} });
    const port2 = await app2.start(0, '127.0.0.1');
    const base2 = `http://127.0.0.1:${port2}`;

    const login2 = await post(base2, '/api/login', { username: 'owner', password: ownerPass });
    if (!login2.res.ok) throw new Error(`login after restore failed: HTTP ${login2.res.status}`);
    const cookie2 = (login2.res.headers.get('set-cookie') || '').split(';')[0];

    const salesRes = await fetch(`${base2}/api/sales`, { headers: { cookie: cookie2 } });
    const salesJson = await salesRes.json();
    const matched = (salesJson.sales || []).find((x) => x.no === sale.data.sale.no);
    if (!matched || matched.total !== expectedTotal) {
      throw new Error('restored sale total mismatch');
    }

    const intRes = await fetch(`${base2}/api/command/integrity`, { headers: { cookie: cookie2 } });
    const intJson = await intRes.json();
    const score = intJson.healthScore ?? intJson.score;
    if (!intRes.ok || score !== 100) {
      throw new Error(`integrity check score ${score}`);
    }

    return {
      ok: true,
      snapshotBytes: snapBuf.length,
      snapshotSha256Prefix: snapSha.slice(0, 12),
      restoredSaleTotal: matched.total,
      integrityScore: score,
    };
  } finally {
    if (app1) await app1.stop().catch(() => {});
    if (app2) await app2.stop().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export async function runGoLiveAudit(env = process.env) {
  const packaging = checkRequiredFiles();
  const dr = await runDisasterRecoveryDrill();
  const integrations = checkIntegrationsReadiness(env);
  return {
    ok: packaging.ok && dr.ok,
    packaging,
    disasterRecovery: dr,
    integrations,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const result = await runGoLiveAudit(process.env);
  console.log('=== فحص الجاهزية التجارية النهائي — دكان ERP ===\n');
  console.log(`[${result.packaging.ok ? 'نجح' : 'فشل'}] حزمة الإصدارات وخطط التسليم: ${result.packaging.checked - result.packaging.missing.length}/${result.packaging.checked} ملف متوفر`);
  if (result.packaging.missing.length) {
    console.log('  ملفات ناقصة:', result.packaging.missing.join(', '));
  }
  console.log(`[${result.disasterRecovery.ok ? 'نجح' : 'فشل'}] تمرين النسخ الاحتياطي والاستعادة الكاملة: حجم=${result.disasterRecovery.snapshotBytes} بايت · بصمة=${result.disasterRecovery.snapshotSha256Prefix}… · الدقة=${result.disasterRecovery.integrityScore}%`);
  console.log(`[حالة] التكاملات الخارجية: ${result.integrations.readyCount}/${result.integrations.totalCount} جاهز (النواقص الأساسية: ${result.integrations.criticalMissing})`);
  if (!result.ok) process.exitCode = 1;
}
