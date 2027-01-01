import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../src/app.js';
import { getLanAddresses, isLoopbackHost, resolveNetworkInfo } from '../src/lan.js';

async function withApp(fn, extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-lan-'));
  const app = createApp({ dataDir: dir, env: { ...process.env, ...extraEnv } });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'محل متعددة الأجهزة', password: 'Strong-Password-2026', lang: 'ar' }),
    });
    assert.equal(setup.status, 200);
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    await fn({ app, base, port, cookie });
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('src/lan.js ranks private Wi-Fi/Ethernet IPv4 ahead of virtual interfaces and detects loopback hosts', () => {
  assert.equal(isLoopbackHost('127.0.0.1:3000'), true);
  assert.equal(isLoopbackHost('localhost:3000'), true);
  assert.equal(isLoopbackHost('[::1]:3000'), true);
  assert.equal(isLoopbackHost('192.168.1.25:3000'), false);

  const ranked = getLanAddresses(3000, {
    interfaces: {
      lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
      'vEthernet (WSL)': [{ family: 'IPv4', address: '172.24.0.1', internal: false }],
      'Wi-Fi': [
        { family: 'IPv4', address: '192.168.1.50', internal: false },
        { family: 'IPv4', address: '169.254.10.2', internal: false },
      ],
      Ethernet: [{ family: 'IPv4', address: '10.0.0.12', internal: false }],
    },
  });
  assert.equal(ranked[0].ip, '192.168.1.50');
  assert.equal(ranked[0].url, 'http://192.168.1.50:3000');
  assert.equal(ranked.some((x) => x.ip.startsWith('169.254.')), false);

  const info = resolveNetworkInfo(
    { headers: { host: '127.0.0.1:3000' }, socket: { localPort: 3000, encrypted: false } },
    { HOST: '127.0.0.1' }
  );
  assert.equal(info.lanEnabled, false);
  assert.deepEqual(info.urls, []);
  assert.equal(info.primaryUrl, 'http://127.0.0.1:3000');
});

test('GET /api/system/network and POST /api/sync/pair/code expose valid multi-device URLs and QR SVG', async () => {
  await withApp(async ({ base, cookie }) => {
    const netRes = await fetch(`${base}/api/system/network`, { headers: { cookie } });
    assert.equal(netRes.status, 200);
    const net = await netRes.json();
    assert.equal(net.lanEnabled, true);
    assert.ok(net.joinUrl.startsWith('http://'));
    assert.match(net.qrSvg, /^<svg/);

    const pairRes = await fetch(`${base}/api/sync/pair/code`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'كاشير 2', role: 'cashier' }),
    });
    assert.equal(pairRes.status, 201);
    const pair = await pairRes.json();
    assert.match(pair.code, /^\d{6}$/);
    assert.match(pair.pairingUrl, /\?pair=\d{6}#cloud$/);
    assert.match(pair.qrSvg, /^<svg/);
    if (net.urls.length > 0) {
      assert.equal(pair.pairingUrl.startsWith(net.urls[0].url), true, 'QR pairing URL must use LAN IP instead of 127.0.0.1');
    }
  }, { HOST: '0.0.0.0', APP_URL: '', PUBLIC_APP_URL: '' });
});

test('standalone server boots and passes /health with zero node_modules directory (desktop sidecar simulation)', async () => {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sidecar-'));
  try {
    for (const file of ['server.js', 'package.json', 'firebase-applet-config.json']) {
      fs.copyFileSync(path.resolve(file), path.join(stage, file));
    }
    fs.cpSync(path.resolve('src'), path.join(stage, 'src'), { recursive: true });
    fs.cpSync(path.resolve('public'), path.join(stage, 'public'), { recursive: true });

    const out = execFileSync(process.execPath, [
      '--input-type=module',
      '-e',
      `import { createApp } from './src/app.js';
       const app = createApp({ dataDir: './data', env: { ...process.env, HOST: '0.0.0.0' } });
       const port = await app.start(0);
       const res = await fetch('http://127.0.0.1:' + port + '/health');
       const body = await res.json();
       const cfg = await fetch('http://127.0.0.1:' + port + '/firebase-applet-config.json');
       await app.stop();
       if (!body.ok || cfg.status !== 200) process.exit(1);
       console.log(JSON.stringify({ ok: body.ok, storage: body.storage, cfgStatus: cfg.status }));`,
    ], { cwd: stage, encoding: 'utf8', timeout: 15_000 });
    const parsed = JSON.parse(out.trim().split('\n').pop());
    assert.equal(parsed.ok, true);
    assert.equal(parsed.cfgStatus, 200);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
});

test('desktop one-click installer config, LAN toggle, icon.ico resource, and UI wiring are intact', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('desktop/package.json'), 'utf8'));
  assert.equal(pkg.build.nsis.oneClick, true);
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
  assert.ok(pkg.build.extraResources.some((r) => r.from === 'build/icon.ico' && r.to === 'icon.ico'));

  const mainCjs = fs.readFileSync(path.resolve('desktop/main.cjs'), 'utf8');
  assert.match(mainCjs, /LAN_BIND_HOST = '0\.0\.0\.0'/);
  assert.match(mainCjs, /desktop:get-lan-config/);
  assert.match(mainCjs, /desktop:set-lan-config/);
  assert.match(mainCjs, /isSameServerOrigin/);

  const preloadCjs = fs.readFileSync(path.resolve('desktop/preload.cjs'), 'utf8');
  assert.match(preloadCjs, /getLanConfig/);
  assert.match(preloadCjs, /setLanConfig/);

  const cloudJs = fs.readFileSync(path.resolve('public/pages-commerce-cloud.js'), 'utf8');
  assert.match(cloudJs, /localSync\.pendingCount/);
  assert.doesNotMatch(cloudJs, /localSync\.pending\b/);
  assert.match(cloudJs, /\/api\/system\/network/);
  assert.match(cloudJs, /lan-primary-url/);

  const sysJs = fs.readFileSync(path.resolve('public/pages-sys.js'), 'utf8');
  assert.match(sysJs, /dk-lan-toggle/);

  const geminiJs = fs.readFileSync(path.resolve('src/gemini.js'), 'utf8');
  assert.doesNotMatch(geminiJs, /^import\s+.*@google\/genai/m);
  assert.match(geminiJs, /await import\('@google\/genai'\)/);

  const wf = fs.readFileSync(path.resolve('.github/workflows/build-windows-exe.yml'), 'utf8');
  assert.match(wf, /Smoke-test bundled Node 22 sidecar without node_modules/);

  assert.ok(pkg.build.extraResources.some((r) => r.from === 'scripts/allow-firewall.bat' && r.to === 'allow-firewall.bat'));
  assert.ok(fs.existsSync(path.resolve('desktop/scripts/allow-firewall.bat')));
  assert.ok(fs.existsSync(path.resolve('docs/SHOP_SETUP_GUIDE.md')));

  const guideHtml = fs.readFileSync(path.resolve('public/guide.html'), 'utf8');
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(guideHtml), false, 'guide.html must not have inline scripts');
  assert.match(guideHtml, /src="\/guide\.js"/);

  const uxJs = fs.readFileSync(path.resolve('public/ux.js'), 'utf8');
  assert.match(uxJs, /window\.DKCopyText/);
  assert.match(uxJs, /execCommand\('copy'\)/);
});
