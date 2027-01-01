import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { BackoffLimiter } from '../src/auth.js';
import { ensureLicenseMeta, computeLicenseSeal, licenseState } from '../src/license.js';

const json = { 'content-type': 'application/json' };

async function withServer(fn, opts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sec-sess-'));
  const app = createApp({ dataDir, env: { TRUST_PROXY: 'false', ...(opts.env || {}) }, setupToken: opts.setupToken });
  const base = `http://127.0.0.1:${await app.start(0)}`;
  try {
    await fn({ app, base, dataDir });
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

test('setup enforces localhost-only when SETUP_TOKEN is unset and rejects spoofed proxy remote setup', async () => {
  await withServer(async ({ base }) => {
    const info = await (await fetch(`${base}/api/session`)).json();
    assert.equal(info.needsSetup, true);
    assert.equal(info.setupTokenRequired, false);
    assert.equal(info.setupLocalOnly, true);

    // Remote client via reverse proxy must be rejected when SETUP_TOKEN is unset
    const remote = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { ...json, 'x-forwarded-for': '203.0.113.55' },
      body: JSON.stringify({ businessName: 'محل بعيد', password: 'Strong-Remote-Password-2026' }),
    });
    assert.equal(remote.status, 403);

    // A client-typed loopback address must not pass either
    const forged = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { ...json, 'x-forwarded-for': '127.0.0.1' },
      body: JSON.stringify({ businessName: 'محل', password: 'Strong-Local-Password-2026' }),
    });
    assert.equal(forged.status, 403);

    // Direct loopback setup succeeds
    const local = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'محل محلي', password: 'Strong-Local-Password-2026' }),
    });
    assert.equal(local.status, 200);
  }, { env: { TRUST_PROXY: 'true' } });
});

test('setup requires SETUP_TOKEN when configured and applies exponential backoff on wrong tokens', async () => {
  await withServer(async ({ base }) => {
    const info = await (await fetch(`${base}/api/session`)).json();
    assert.equal(info.setupTokenRequired, true);
    assert.equal(info.setupLocalOnly, false);

    for (let i = 0; i < 4; i++) {
      const bad = await fetch(`${base}/api/setup`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ businessName: 'X', password: 'Strong-Password-2026', setupToken: 'wrong' }),
      });
      assert.equal(bad.status, 403);
    }
    const fifth = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'X', password: 'Strong-Password-2026', setupToken: 'wrong' }),
    });
    assert.equal(fifth.status, 403);
    assert.ok(Number(fifth.headers.get('retry-after')) >= 1);

    const blocked = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'X', password: 'Strong-Password-2026', setupToken: 'secret-token-2026' }),
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  }, { setupToken: 'secret-token-2026' });
});

test('per-username exponential backoff locks only the targeted account with no global lockout', async () => {
  const b = new BackoffLimiter({ freeAttempts: 3, baseDelayMs: 1000, maxDelayMs: 10_000 });
  const t0 = 1_000_000;
  assert.equal(b.record('u:alice', t0), 0);
  assert.equal(b.record('u:alice', t0 + 1), 0);
  const d1 = b.record('u:alice', t0 + 2);
  assert.equal(d1, 1000);
  const d2 = b.record('u:alice', t0 + 2000);
  assert.equal(d2, 2000);
  const d3 = b.record('u:alice', t0 + 5000);
  assert.equal(d3, 4000);
  b.reset('u:alice');
  assert.equal(b.blocked('u:alice', t0 + 5001), false);

  await withServer(async ({ base }) => {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'متجر', password: 'Owner-Strong-Password-2026' }),
    });
    const ownerCookie = setup.headers.get('set-cookie').split(';')[0];
    const emp = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ name: 'سارة', pin: '246810', role: 'cashier' }),
    });
    assert.equal(emp.status, 201);

    // Exhaust owner login budget -> owner gets 429 with Retry-After
    for (let i = 0; i < 10; i++) {
      const r = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ username: 'owner', password: 'bad' }),
      });
      assert.equal(r.status, 401);
    }
    const lockedOwner = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'owner', password: 'Owner-Strong-Password-2026' }),
    });
    assert.equal(lockedOwner.status, 429);
    assert.ok(Number(lockedOwner.headers.get('retry-after')) >= 1);

    // Other users are NOT locked out globally
    const empLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'سارة', password: '246810' }),
    });
    assert.equal(empLogin.status, 200);
  });
});

test('server-side sessions table stores only hashed tokens and revokes on logout, role/perm/PIN change, and disable', async () => {
  await withServer(async ({ app, base }) => {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'متجر الجلسات', password: 'Owner-Session-Pass-2026' }),
    });
    const ownerCookie = setup.headers.get('set-cookie').split(';')[0];
    const rawOwnerToken = ownerCookie.split('=')[1];
    const secretPart = rawOwnerToken.split('.')[1];
    assert.ok(app.data.sessions.length >= 1);
    assert.equal(JSON.stringify(app.data.sessions).includes(secretPart), false, 'raw session secret must never be stored');

    // Create employee and log them in
    const createEmp = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ name: 'طارق', pin: '135790', role: 'cashier' }),
    });
    const empId = (await createEmp.json()).user.id;
    const empLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'طارق', password: '135790' }),
    });
    assert.equal(empLogin.status, 200);
    let empCookie = empLogin.headers.get('set-cookie').split(';')[0];

    // Logout revokes single session immediately
    const empLogout = await fetch(`${base}/api/logout`, { method: 'POST', headers: { cookie: empCookie } });
    assert.equal(empLogout.status, 200);
    const afterLogout = await (await fetch(`${base}/api/session`, { headers: { cookie: empCookie } })).json();
    assert.equal(afterLogout.authed, false);

    // Log back in, then change role -> immediately revokes session
    const empLogin2 = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'طارق', password: '135790' }),
    });
    empCookie = empLogin2.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await fetch(`${base}/api/session`, { headers: { cookie: empCookie } })).json()).authed, true);

    const roleUpdate = await fetch(`${base}/api/users/${empId}`, {
      method: 'PUT',
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ role: 'manager' }),
    });
    assert.equal(roleUpdate.status, 200);
    assert.equal((await roleUpdate.json()).sessionsRevoked, true);
    assert.equal((await (await fetch(`${base}/api/session`, { headers: { cookie: empCookie } })).json()).authed, false);

    // Log back in, then disable user -> immediately revokes session
    const empLogin3 = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'طارق', password: '135790' }),
    });
    empCookie = empLogin3.headers.get('set-cookie').split(';')[0];
    const disableRes = await fetch(`${base}/api/users/${empId}`, {
      method: 'DELETE',
      headers: { ...json, cookie: ownerCookie },
    });
    assert.equal(disableRes.status, 200);
    assert.equal((await (await fetch(`${base}/api/session`, { headers: { cookie: empCookie } })).json()).authed, false);

    // Shared staff PIN rotation revokes existing staff session
    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ settings: { staffPin: '554433' } }),
    });
    const staffLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'staff', password: '554433' }),
    });
    const staffCookie = staffLogin.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await fetch(`${base}/api/session`, { headers: { cookie: staffCookie } })).json()).authed, true);
    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ settings: { staffPin: '667788' } }),
    });
    assert.equal((await (await fetch(`${base}/api/session`, { headers: { cookie: staffCookie } })).json()).authed, false);
  });
});

test('license seal uses per-install random secret with no hardcoded literal fallback', () => {
  const data = { meta: { createdAt: '2026-12-01T00:00:00.000Z' }, settings: {} };
  ensureLicenseMeta(data, Date.parse('2026-12-05T00:00:00.000Z'), {});
  assert.ok(data.meta.licenseSealSecret && data.meta.licenseSealSecret.length === 64);
  assert.equal(licenseState(data, Date.parse('2026-12-05T01:00:00.000Z'), {}).hardening.sealValid, true);

  // Removing both env secret and per-install secret must not fall back to a hardcoded string
  const stripped = { meta: { createdAt: crypto.randomUUID(), licenseSeal: 'a'.repeat(64) }, settings: {} };
  assert.equal(computeLicenseSeal(stripped, {}), null);
  assert.equal(licenseState(stripped, Date.now(), {}).hardening.sealValid, false);
});
