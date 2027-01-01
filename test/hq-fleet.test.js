// Tests for Dukkan HQ SQLite WAL fleet store, instance token auth,
// heartbeat ingestion, error deduplication, remote commands, broadcasts, and grace period.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHqStore } from '../src/hq-store.js';
import { createFleetAgent } from '../src/fleet-agent.js';
import { createSaasServer } from '../src/saas-server.js';
import { dayIn, todayIn } from '../src/day.js';

test('hq-store: creates instance, verifies scrypt token, ingests heartbeat, deduplicates errors, and queues remote commands', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-hq-'));
  const hq = createHqStore(dir);
  try {
    const created = hq.createInstance({ businessName: 'سوبر ماركت الفجر', storeCode: 'fagr-1', plan: 'pro', validDays: 30, graceDays: 7 });
    assert.equal(created.ok, true);
    assert.equal(created.instance.storeCode, 'FAGR-1');
    assert.ok(created.token.startsWith('dkhq_'));

    // Reject wrong token
    assert.equal(hq.authenticateInstance('dkhq_invalid'), null);
    const authed = hq.authenticateInstance(created.token);
    assert.ok(authed);

    // Queue a direct notice command and create a broadcast
    hq.queueCommand(created.instance.id, 'notice', { title: 'ترحيب', message: 'أهلا بك في دكان' });
    const bc = hq.createBroadcast({ title: 'تحديث', message: 'نسخة جديدة متاحة', targetPlan: 'pro', severity: 'info' });
    assert.equal(bc.ok, true);

    // Ingest heartbeat with duplicate error twice
    const hb = hq.recordHeartbeat(authed, {
      appVersion: '1.8.0',
      metrics: { salesTodayCount: 12, salesTodayTotal: 3450.5, productsCount: 250, staffCount: 3, activeSessions: 2, syncDevices: 1, dbBytes: 102400 },
      errors: [
        { message: 'Printer offline', route: '/api/sales', count: 1 },
        { message: 'Printer offline', route: '/api/sales', count: 2 },
      ],
    }, '127.0.0.1');
    assert.equal(hb.ok, true);
    assert.equal(hb.commands.length, 1);
    assert.equal(hb.broadcasts.length, 1);

    const ov = hq.getOverview();
    assert.equal(ov.summary.totalInstances, 1);
    assert.equal(ov.summary.online, 1);
    assert.equal(ov.summary.salesTodayTotal, 3450.5);
    assert.equal(ov.summary.openErrors, 1);
    assert.equal(ov.errors[0].count, 3);

    // Resolve error
    hq.resolveError(ov.errors[0].id);
    assert.equal(hq.getOverview().summary.openErrors, 0);

    // Suspend / kill switch propagates policy
    const killed = hq.updateInstance(created.instance.id, { status: 'killed', suspendReason: 'مراجعة الحساب' });
    assert.equal(killed.status, 'killed');
    assert.equal(killed.suspendReason, 'مراجعة الحساب');

    // Token rotation invalidates old token
    const rot = hq.rotateToken(created.instance.id);
    assert.equal(hq.authenticateInstance(created.token), null);
    assert.ok(hq.authenticateInstance(rot.token));
  } finally {
    hq.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hq HTTP + fleet agent end-to-end with 7-day offline grace period', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-hq-http-'));
  const adminKey = 'hq-super-secret-key-2026';
  const srv = createSaasServer({ dataDir: dir, env: { SAAS_MODE: 'true', SAAS_ADMIN_KEY: adminKey, ALLOW_LOCAL_WEBHOOK: '1' } });
  const port = await srv.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    // Reject unauthenticated access to HQ admin endpoints
    const unauth = await fetch(`${base}/api/saas/admin/hq/overview`);
    assert.equal(unauth.status, 401);

    // Admin login
    const login = await fetch(`${base}/api/saas/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: adminKey }),
    });
    assert.equal(login.status, 200);
    const ck = (login.headers.get('set-cookie') || '').split(';')[0];

    // Provision customer copy
    const prov = await fetch(`${base}/api/saas/admin/hq/instances`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ck },
      body: JSON.stringify({ businessName: 'محل الأمل', storeCode: 'AMAL-1', plan: 'pro', validDays: 30, graceDays: 7 }),
    });
    assert.equal(prov.status, 201);
    const { token, instance } = await prov.json();

    // Reject bad bearer token on heartbeat
    const badHb = await fetch(`${base}/api/hq/heartbeat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer dkhq_wrong' },
      body: JSON.stringify({}),
    });
    assert.equal(badHb.status, 401);

    // Start fleet agent against local HQ server
    const data = { meta: {}, settings: { businessName: 'محل الأمل', currency: 'جنيه' }, sales: [{ at: new Date().toISOString(), total: 500, refunded: false }], products: [{ active: true, stock: 10, minStock: 0 }], users: [], sessions: [], syncDevices: [] };
    const agent = createFleetAgent({
      data,
      store: { info: () => ({ bytes: 4096, kind: 'sqlite' }) },
      env: { HQ_SERVER_URL: base, HQ_INSTANCE_TOKEN: token },
      dayOf: (iso) => dayIn('Africa/Cairo', iso),
      today: () => todayIn('Africa/Cairo'),
      allowLocal: true,
    });

    const hbOut = await agent.sendHeartbeat();
    assert.equal(hbOut.ok, true);
    assert.equal(agent.effectiveAccess().mode, 'ok');

    // Verify 7-day grace warning after 8 days offline
    const eightDaysLater = Date.now() + 8 * 86400000;
    assert.equal(agent.effectiveAccess(eightDaysLater).mode, 'grace_warning');

    // Verify remote read-only takes effect on next heartbeat
    await fetch(`${base}/api/saas/admin/hq/instances/${instance.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: ck },
      body: JSON.stringify({ status: 'read_only', suspendReason: 'مراجعة التجديد' }),
    });
    await agent.sendHeartbeat();
    assert.equal(agent.effectiveAccess().mode, 'read_only');
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
