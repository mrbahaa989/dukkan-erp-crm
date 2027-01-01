import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

async function withApp(extraEnv, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-essentials-'));
  const app = createApp({ dataDir: dir, env: { ...process.env, ...extraEnv } });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'متجر الأساسيات', password: 'Strong-Password-2026', lang: 'ar' }),
    });
    assert.equal(setup.status, 200);
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    await fn({ app, base, cookie });
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('GET /api/public/desktop-release validates HTTPS URLs and falls back cleanly when unset', async () => {
  await withApp({ DESKTOP_DOWNLOAD_URL: '' }, async ({ base }) => {
    const res = await fetch(`${base}/api/public/desktop-release`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.configured, false);
    assert.equal(body.url, '');
    assert.ok(body.version);
  });

  await withApp({ DESKTOP_DOWNLOAD_URL: 'https://github.com/example/dukkan/releases/latest/download/DukkanERP-Setup.exe' }, async ({ base }) => {
    const res = await fetch(`${base}/api/public/desktop-release`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.configured, true);
    assert.equal(body.url, 'https://github.com/example/dukkan/releases/latest/download/DukkanERP-Setup.exe');
  });

  for (const badUrl of ['http://example.com/setup.exe', 'javascript:alert(1)', 'https://user:pass@example.com/setup.exe']) {
    await withApp({ DESKTOP_DOWNLOAD_URL: badUrl }, async ({ base }) => {
      const res = await fetch(`${base}/api/public/desktop-release`);
      const body = await res.json();
      assert.equal(body.configured, false, `Should reject unsafe URL: ${badUrl}`);
      assert.equal(body.url, '');
    });
  }
});

test('POST /api/public/loyalty/lookup requires matching verification code, masks fields, and enforces rate limiting', async () => {
  await withApp({}, async ({ base, cookie }) => {
    const createParty = await fetch(`${base}/api/parties`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'customer',
        name: 'أحمد محمود حسن',
        phone: '01012345678',
        address: 'شارع النيل 15',
        balance: 450,
      }),
    });
    assert.equal(createParty.status, 201);
    const created = (await createParty.json()).party;
    const cardRes = await fetch(`${base}/api/loyalty/card/${created.id}`, { headers: { cookie } });
    assert.equal(cardRes.status, 200);
    const memberCode = (await cardRes.json()).card.code;
    assert.ok(memberCode && memberCode.length >= 4);

    const badPhone = await fetch(`${base}/api/public/loyalty/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '123', code: memberCode }),
    });
    assert.equal(badPhone.status, 400);

    const missingCode = await fetch(`${base}/api/public/loyalty/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '01012345678' }),
    });
    assert.equal(missingCode.status, 400);

    const wrongCode = await fetch(`${base}/api/public/loyalty/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '01012345678', code: 'LY-000000' }),
    });
    assert.equal(wrongCode.status, 404);
    const wrongMsg = (await wrongCode.json()).error;

    const miss = await fetch(`${base}/api/public/loyalty/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '01999999999', code: 'LY-000000' }),
    });
    assert.equal(miss.status, 404);
    assert.equal((await miss.json()).error, wrongMsg, 'wrong code and unknown phone must return identical message');

    const hit = await fetch(`${base}/api/public/loyalty/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '+201012345678', code: memberCode.toLowerCase() }),
    });
    assert.equal(hit.status, 200);
    const body = await hit.json();
    assert.equal(body.ok, true);
    assert.equal(body.card.displayName, 'أحمد م.');
    assert.equal(body.card.phone, undefined);
    assert.equal(body.card.partyId, undefined);
    assert.equal(body.card.balance, undefined);
    assert.equal(body.card.address, undefined);
    assert.equal(body.card.email, undefined);

    // Exhaust remaining limiter slots (15 total per 5 minutes)
    let hit429 = false;
    for (let i = 0; i < 15; i += 1) {
      const r = await fetch(`${base}/api/public/loyalty/lookup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: '01012345678', code: 'LY-BAD123' }),
      });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'Loyalty lookup must rate-limit repeated requests');
  });
});

test('public loyalty portal, robots.txt, sitemap.xml, and landing SEO tags are served properly', async () => {
  await withApp({}, async ({ base }) => {
    const loy = await fetch(`${base}/loyalty`);
    assert.equal(loy.status, 200);
    assert.match(loy.headers.get('content-type') || '', /text\/html/);

    const robots = await fetch(`${base}/robots.txt`);
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type') || '', /text\/plain/);
    const robotsTxt = await robots.text();
    assert.match(robotsTxt, /Disallow:\s*\/api\//);
    assert.match(robotsTxt, /Sitemap:\s*\/sitemap\.xml/);

    const sitemap = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type') || '', /xml/);
    const sitemapTxt = await sitemap.text();
    assert.match(sitemapTxt, /<loc>\/loyalty<\/loc>/);
    assert.match(sitemapTxt, /<loc>\/landing<\/loc>/);

    const landing = await (await fetch(`${base}/landing`)).text();
    assert.match(landing, /property="og:title"/);
    assert.match(landing, /name="twitter:card"/);
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(landing), false, 'landing must not have inline scripts');
    assert.match(landing, /id="desktop"/);
    assert.match(landing, /href="\/loyalty"/);
    assert.doesNotMatch(landing, /`One-Click EXE`/);

    const schemaRes = await fetch(`${base}/landing-schema.json`);
    assert.equal(schemaRes.status, 200);
    const schema = await schemaRes.json();
    assert.equal(schema['@type'], 'SoftwareApplication');
  });
});

test('desktop startup/update IPC, Z-report 58/80/A4 modes, and branch transfer preview are wired', () => {
  const mainCjs = fs.readFileSync(path.resolve('desktop/main.cjs'), 'utf8');
  assert.match(mainCjs, /desktop:get-startup/);
  assert.match(mainCjs, /desktop:set-startup/);
  assert.match(mainCjs, /desktop:check-updates/);
  assert.match(mainCjs, /DESKTOP_UPDATE_REPO/);

  const preloadCjs = fs.readFileSync(path.resolve('desktop/preload.cjs'), 'utf8');
  assert.match(preloadCjs, /getStartup/);
  assert.match(preloadCjs, /setStartup/);
  assert.match(preloadCjs, /checkUpdates/);

  const sysJs = fs.readFileSync(path.resolve('public/pages-sys.js'), 'utf8');
  assert.match(sysJs, /dk-startup-toggle/);
  assert.match(sysJs, /dk-check-update/);

  const launchJs = fs.readFileSync(path.resolve('public/pages-launch.js'), 'utf8');
  assert.match(launchJs, /zp58/);
  assert.match(launchJs, /zp80/);
  assert.match(launchJs, /zpa4/);
  assert.match(launchJs, /thermal58/);

  const finJs = fs.readFileSync(path.resolve('public/pages-fin.js'), 'utf8');
  assert.match(finJs, /tf-preview/);
  assert.match(finJs, /whStock/);
  assert.match(finJs, /data-pr/);
  assert.match(finJs, /سند تحويل مخزني/);
});

test('loyalty QR/copy/print, share meta on track/receipt, PWA shortcuts, and txt/xml compression are configured', () => {
  const loyaltyHtml = fs.readFileSync(path.resolve('public/loyalty.html'), 'utf8');
  assert.match(loyaltyHtml, /id="memberQr"/);
  assert.match(loyaltyHtml, /id="copyCodeBtn"/);
  assert.match(loyaltyHtml, /id="printCardBtn"/);
  assert.match(loyaltyHtml, /no-print/);

  const loyaltyJs = fs.readFileSync(path.resolve('public/loyalty.js'), 'utf8');
  assert.match(loyaltyJs, /\/api\/public\/qr\.svg/);
  assert.match(loyaltyJs, /copyCodeBtn/);
  assert.match(loyaltyJs, /printCardBtn/);

  for (const page of ['public/track.html', 'public/receipt.html']) {
    const html = fs.readFileSync(path.resolve(page), 'utf8');
    assert.match(html, /property="og:title"/);
    assert.match(html, /name="twitter:card"/);
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, `${page} must not have inline scripts`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.resolve('public/manifest.json'), 'utf8'));
  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 4);
  const urls = manifest.shortcuts.map((s) => s.url);
  for (const expected of ['/#pos', '/#orders', '/#customers', '/#accounting']) {
    assert.ok(urls.includes(expected), `manifest shortcut missing: ${expected}`);
  }

  const httpJs = fs.readFileSync(path.resolve('src/http.js'), 'utf8');
  assert.match(httpJs, /'\.txt'/);
  assert.match(httpJs, /'\.xml'/);
});
