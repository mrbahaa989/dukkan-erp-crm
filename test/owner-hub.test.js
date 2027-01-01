import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

async function setupShop(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-owner-hub-'));
  const app = createApp({ dataDir: dir, env });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const pw = `Owner-${crypto.randomBytes(6).toString('hex')}`;
  const r = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ businessName: 'محل اختبار المالك', businessType: 'supermarket', password: pw, lang: 'ar' }),
  });
  assert.equal(r.status, 200);
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return {
    dir,
    base,
    cookie,
    async close() {
      await app.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('basics exposes non-secret saasAdminAvailable flag to owner only', async () => {
  const shopOff = await setupShop({});
  try {
    const b1 = await (await fetch(`${shopOff.base}/api/basics`, { headers: { cookie: shopOff.cookie } })).json();
    assert.equal(b1.saasAdminAvailable, false);
  } finally {
    await shopOff.close();
  }

  const randKey = crypto.randomBytes(16).toString('hex');
  const shopOn = await setupShop({ SAAS_ADMIN_KEY: randKey });
  try {
    const bOwner = await (await fetch(`${shopOn.base}/api/basics`, { headers: { cookie: shopOn.cookie } })).json();
    assert.equal(bOwner.saasAdminAvailable, true);

    const userRes = await fetch(`${shopOn.base}/api/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: shopOn.cookie },
      body: JSON.stringify({ name: 'كاشير اختبار', pin: '4829', role: 'cashier', perms: ['sell'] }),
    });
    assert.equal(userRes.status, 201);

    const loginRes = await fetch(`${shopOn.base}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'كاشير اختبار', password: '4829' }),
    });
    assert.equal(loginRes.status, 200);
    const staffCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    const bStaff = await (await fetch(`${shopOn.base}/api/basics`, { headers: { cookie: staffCookie } })).json();
    assert.equal(bStaff.saasAdminAvailable, false);
  } finally {
    await shopOn.close();
  }
});

test('settings saves previously hidden etaDeviceSerial and lang fields', async () => {
  const shop = await setupShop({});
  try {
    const put = await fetch(`${shop.base}/api/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: shop.cookie },
      body: JSON.stringify({ settings: { etaDeviceSerial: 'POS-EG-99', lang: 'en' } }),
    });
    assert.equal(put.status, 200);
    const got = await (await fetch(`${shop.base}/api/settings`, { headers: { cookie: shop.cookie } })).json();
    assert.equal(got.settings.etaDeviceSerial, 'POS-EG-99');
    assert.equal(got.settings.lang, 'en');

    const jsRes = await fetch(`${shop.base}/pages-owner.js`);
    assert.equal(jsRes.status, 200);
    const js = await jsRes.text();
    for (const target of ['/admin', '/handover-kit', '/guide', '/inbox', '/store', '/track', '/loyalty', '/portal', '/landing', '/signup']) {
      assert.ok(js.includes(target), `pages-owner.js should link to ${target}`);
    }
  } finally {
    await shop.close();
  }
});

test('owner UI files expose owner hub, hidden settings fields, and official SaaS pricing', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  assert.match(appJs, /\['owner',\s*'لوحة المالك',\s*'shield'\]/);
  const permsBlock = appJs.match(/const PAGE_PERMS = \{([^}]+)\};/)?.[1] || '';
  assert.ok(!/\bowner\s*:/.test(permsBlock), 'owner hub must not be granted to staff via PAGE_PERMS');
  assert.ok(appJs.split('\n').length <= 400, 'public/app.js must stay within line cap');

  const sysJs = fs.readFileSync(path.join(ROOT, 'public/pages-sys.js'), 'utf8');
  assert.match(sysJs, /name="etaDeviceSerial"/);

  const coreJs = fs.readFileSync(path.join(ROOT, 'public/core-pages.js'), 'utf8');
  assert.match(coreJs, /name="lang"/);
  assert.ok(coreJs.split('\n').length <= 320, 'public/core-pages.js must stay within line cap');

  const saasJs = fs.readFileSync(path.join(ROOT, 'public/pages-saas.js'), 'utf8');
  assert.match(saasJs, /id:\s*'scale'/);
  assert.match(saasJs, /monthly:\s*750/);
  assert.match(saasJs, /monthly:\s*2900/);
  assert.match(saasJs, /monthly:\s*7900/);

  const idx = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.match(idx, /pages-owner\.js/);

  const portal = fs.readFileSync(path.join(ROOT, 'public/portal.html'), 'utf8');
  assert.match(portal, /\/fonts\.css/);
  assert.match(portal, /style\.css\?v=6/);
});
