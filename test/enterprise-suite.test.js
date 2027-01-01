import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { recordAudit, verifyAuditChain } from '../src/audit-shifts.js';
import { SAAS_PLANS, checkPlanAccess } from '../src/saas-plans.js';
import { createHqStore } from '../src/hq-store.js';
import { createHqHandlers } from '../src/hq-routes.js';
import { generateEd25519Keypair, buildLicensePayload, signLicensePayload, verifyLicenseKey } from '../scripts/license-keygen.mjs';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-ent-suite-'));
}

test('audit hash chain detects tampering accurately', () => {
  const data = { auditLogs: [] };
  recordAudit(data, { action: 'sale.create', entity: 'sale', entityId: 's1', actor: 'owner', after: { total: 100 } });
  recordAudit(data, { action: 'sale.refund', entity: 'sale', entityId: 's1', actor: 'owner', after: { total: 100 } });
  const ok = verifyAuditChain(data);
  assert.equal(ok.ok, true);
  assert.equal(ok.checked, 2);

  // Tamper with first log entry
  data.auditLogs[0].after.total = 999;
  const bad = verifyAuditChain(data);
  assert.equal(bad.ok, false);
  assert.ok(bad.brokenAt != null);
});

test('pricing plans scale up to 7,900 EGP/month and gate growth/enterprise features', () => {
  assert.equal(SAAS_PLANS.starter.monthlyPrice, 750);
  assert.equal(SAAS_PLANS.starter.yearlyPrice, 7500);
  assert.equal(SAAS_PLANS.scale.monthlyPrice, 2900);
  assert.equal(SAAS_PLANS.scale.yearlyPrice, 29000);
  assert.equal(SAAS_PLANS.enterprise.monthlyPrice, 7900);
  assert.equal(SAAS_PLANS.enterprise.yearlyPrice, 79000);

  const starterTenant = { status: 'active', plan: 'starter', currentPeriodEnd: new Date(Date.now() + 86400000 * 10).toISOString() };
  assert.equal(checkPlanAccess(starterTenant, {}, 'POST', '/api/enterprise/api-keys')?.status, 403);
  assert.equal(checkPlanAccess(starterTenant, {}, 'POST', '/api/enterprise/portal/tokens')?.status, 403);
  assert.equal(checkPlanAccess(starterTenant, {}, 'POST', '/api/command/branches/transfer')?.status, 403);
  assert.equal(checkPlanAccess(starterTenant, {}, 'POST', '/api/command/winback/campaign')?.status, 403);

  const scaleTenant = { status: 'active', plan: 'scale', currentPeriodEnd: new Date(Date.now() + 86400000 * 10).toISOString() };
  assert.equal(checkPlanAccess(scaleTenant, {}, 'POST', '/api/command/branches/transfer'), null);
  assert.equal(checkPlanAccess(scaleTenant, {}, 'POST', '/api/command/winback/campaign'), null);

  const entTenant = { status: 'active', plan: 'enterprise', currentPeriodEnd: new Date(Date.now() + 86400000 * 10).toISOString() };
  assert.equal(checkPlanAccess(entTenant, {}, 'POST', '/api/enterprise/api-keys'), null);
  assert.equal(checkPlanAccess(entTenant, {}, 'POST', '/api/enterprise/portal/tokens'), null);
});

test('enterprise-suite E2E: encrypted backup, portal isolation, scoped /api/v1/*, webhook SSRF block, and branch RBAC', async () => {
  const dir = tmpDir();
  const app = createApp({ dataDir: dir, env: { ...process.env, NODE_ENV: 'test', DUKKAN_STORAGE: 'json' } });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'شركة دكان الكبرى', password: 'Strong-Password-2026' }),
    });
    const cookie = setupRes.headers.get('set-cookie').split(';')[0];
    const hdr = { 'content-type': 'application/json', cookie };

    // 1. Audit verify endpoint
    const aud = await (await fetch(`${base}/api/audit-logs/verify`, { headers: { cookie } })).json();
    assert.equal(aud.ok, true);

    // 2. Encrypted backup export + verify + wrong passphrase reject
    const bkOut = await (await fetch(`${base}/api/backups/encrypted`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ passphrase: 'Backup-Password-2026' }),
    })).json();
    assert.equal(bkOut.alg, 'aes-256-gcm');

    const verOk = await (await fetch(`${base}/api/backups/encrypted/verify`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ envelope: bkOut, passphrase: 'Backup-Password-2026' }),
    })).json();
    assert.equal(verOk.ok, true);

    const verBad = await fetch(`${base}/api/backups/encrypted/verify`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ envelope: bkOut, passphrase: 'Wrong-Password-9999' }),
    });
    assert.equal(verBad.status, 400);

    // 3. Create two customers & test isolated /portal token + revoke
    const p1 = (await (await fetch(`${base}/api/books/parties`, {
      method: 'POST', headers: hdr, body: JSON.stringify({ name: 'عميل أ', type: 'customer', phone: '01011111111' }),
    })).json()).party;
    const tokRes = await (await fetch(`${base}/api/enterprise/portal/tokens`, {
      method: 'POST', headers: hdr, body: JSON.stringify({ partyId: p1.id, label: 'حساب أ' }),
    })).json();
    assert.ok(tokRes.token && tokRes.token.startsWith('dkp_'));

    const portalOk = await fetch(`${base}/api/portal/summary`, { headers: { 'x-portal-token': tokRes.token } });
    assert.equal(portalOk.status, 200);
    const portalData = await portalOk.json();
    assert.equal(portalData.party.name, 'عميل أ');

    const portalReq = await fetch(`${base}/api/portal/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-portal-token': tokRes.token },
      body: JSON.stringify({ kind: 'payment_notice', amount: 1500, message: 'تم التحويل عبر إنستاباي' }),
    });
    assert.equal(portalReq.status, 201);

    // Revoke token -> must 401
    const delTok = await fetch(`${base}/api/enterprise/portal/tokens/${tokRes.id}`, { method: 'DELETE', headers: hdr, body: '{}' });
    assert.equal(delTok.status, 200);
    const portalRevoked = await fetch(`${base}/api/portal/summary`, { headers: { 'x-portal-token': tokRes.token } });
    assert.equal(portalRevoked.status, 401);

    // 4. Scoped API key (/api/v1/*)
    const noKey = await fetch(`${base}/api/v1/products`);
    assert.equal(noKey.status, 401);
    const keyRes = await (await fetch(`${base}/api/enterprise/api-keys`, {
      method: 'POST', headers: hdr, body: JSON.stringify({ name: 'ReadOnly', scopes: ['products:read'] }),
    })).json();
    assert.ok(keyRes.key.startsWith('dk_api_'));
    const prodApi = await fetch(`${base}/api/v1/products`, { headers: { 'x-api-key': keyRes.key } });
    assert.equal(prodApi.status, 200);
    const salesDenied = await fetch(`${base}/api/v1/sales`, { headers: { 'x-api-key': keyRes.key } });
    assert.equal(salesDenied.status, 403, 'API key without sales:read scope must be denied');

    // 5. Webhook SSRF block (private/loopback URLs must be rejected)
    const ssrfRes = await fetch(`${base}/api/enterprise/webhooks`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ name: 'SSRF Probe', url: 'http://127.0.0.1:9000/hook', events: ['sale.created'] }),
    });
    assert.equal(ssrfRes.status, 400);

    // 6. Branch-scoped employee RBAC enforcement
    const wh1 = { id: 'wh-branch-1', name: 'فرع المعادي', code: 'BR1', active: true };
    const wh2 = { id: 'wh-branch-2', name: 'فرع التجمع', code: 'BR2', active: true };
    app.data.warehouses = [wh1, wh2];
    const prodRes = await (await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ name: 'شاي', sku: 'SKU-TEA-01', price: 50, cost: 30, stock: 20 }),
    })).json();
    assert.ok(prodRes.product?.id);

    const userRes = await (await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ name: 'كاشير المعادي', pin: '4321', role: 'cashier', warehouseId: 'wh-branch-1' }),
    })).json();
    assert.equal(userRes.user.warehouseId, 'wh-branch-1');

    const staffLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'كاشير المعادي', password: '4321' }),
    });
    assert.equal(staffLogin.status, 200);
    const staffCookie = staffLogin.headers.get('set-cookie').split(';')[0];

    // Cross-branch sale MUST be blocked with 403
    const crossSale = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: staffCookie },
      body: JSON.stringify({ warehouseId: 'wh-branch-2', items: [{ productId: prodRes.product.id, qty: 1 }], method: 'cash', paid: 50 }),
    });
    assert.equal(crossSale.status, 403);

    // Same-branch sale succeeds and is stamped with wh-branch-1
    const okSale = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: staffCookie },
      body: JSON.stringify({ items: [{ productId: prodRes.product.id, qty: 1 }], method: 'cash', paid: 50 }),
    });
    assert.equal(okSale.status, 200);
    const okSaleJson = await okSale.json();
    assert.equal(okSaleJson.sale.warehouseId, 'wh-branch-1');
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('license-keygen Ed25519 round-trip and HQ license ledger (offline + server-signed)', async () => {
  const { privatePem, publicPem, publicDerBase64 } = generateEd25519Keypair();
  const payload = buildLicensePayload({
    shop: 'هايبر النور',
    storeCode: 'STR-ABC123',
    plan: 'enterprise',
    days: 365,
    maxBranches: 10,
  });
  const key = signLicensePayload(payload, privatePem);
  const verifiedPem = verifyLicenseKey(key, publicPem);
  const verifiedDer = verifyLicenseKey(key, publicDerBase64);
  assert.equal(verifiedPem?.storeCode, 'STR-ABC123');
  assert.equal(verifiedDer?.plan, 'enterprise');
  assert.equal(verifyLicenseKey(key + 'x', publicPem), null, 'Tampered signature must fail');

  // HQ store + routes (server-signed mode with ephemeral test key)
  const dir = tmpDir();
  const hqStore = createHqStore(dir);
  try {
    const handler = createHqHandlers({
      hqStore,
      env: { LICENSE_PRIVATE_KEY_PEM: privatePem },
      isAdminAuthed: () => true,
      sameOriginOk: () => true,
    });
    let status = 0;
    let bodyOut = null;
    const mockRes = {
      writeHead(s) { status = s; },
      setHeader() {},
      end(str) { bodyOut = JSON.parse(String(str || '{}')); },
    };
    const bodyBuf = Buffer.from(JSON.stringify({ shopName: 'عميل مؤسسي', storeCode: 'STR-999', plan: 'enterprise', days: 365 }));
    const { Readable } = await import('node:stream');
    const mockReq = Object.assign(Readable.from([bodyBuf]), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });
    await handler(mockReq, mockRes, new URL('http://localhost/api/saas/admin/hq/licenses/issue'), '/api/saas/admin/hq/licenses/issue', 'POST');
    assert.equal(status, 201);
    assert.equal(bodyOut.serverSigned, true);
    assert.ok(verifyLicenseKey(bodyOut.licenseKey, publicPem));
    assert.ok(bodyOut.cliCommand.includes('scripts/license-keygen.mjs sign'));

    const revoked = hqStore.revokeLicense(bodyOut.license.id, 'hq-admin');
    assert.equal(revoked.status, 'revoked');
  } finally {
    hqStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
