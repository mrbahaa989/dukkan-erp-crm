import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../src/app.js';
import { buildProductionEnvContent } from '../scripts/init-production-env.mjs';
import { runGoLiveAudit } from '../scripts/go-live-audit.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function parseEnv(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return out;
}

test('buildProductionEnvContent generates safe isolated shop and saas configs', () => {
  const shopText = buildProductionEnvContent({ mode: 'shop', domain: 'shop1.example.com' });
  const shopEnv = parseEnv(shopText);
  assert.equal(shopEnv.NODE_ENV, 'production');
  assert.equal(shopEnv.TRUST_PROXY, 'true');
  assert.equal(shopEnv.ALLOW_IFRAME, '0');
  assert.equal(shopEnv.DEMO_MODE, 'false');
  assert.equal(shopEnv.APP_URL, 'https://shop1.example.com');
  assert.match(shopEnv.SETUP_TOKEN, /^[0-9a-f]{64}$/);
  assert.match(shopEnv.DUKKAN_VAULT_KEY, /^[0-9a-f]{64}$/);
  assert.match(shopEnv.LICENSE_INTEGRITY_SECRET, /^[0-9a-f]{64}$/);
  assert.equal(shopEnv.SAAS_MODE, '');
  assert.equal(shopEnv.SAAS_ADMIN_KEY, '');

  const saasText = buildProductionEnvContent({ mode: 'saas', domain: 'erp.example.com' });
  const saasEnv = parseEnv(saasText);
  assert.equal(saasEnv.SAAS_MODE, 'true');
  assert.ok(saasEnv.SAAS_ADMIN_KEY.length >= 24);
  assert.notEqual(shopEnv.SETUP_TOKEN, saasEnv.SETUP_TOKEN);
  assert.notEqual(shopEnv.DUKKAN_VAULT_KEY, saasEnv.DUKKAN_VAULT_KEY);
});

test('init-production-env CLI writes mode 0600, blocks overwrite, and never prints secrets', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-env-'));
  const target = path.join(tmp, 'prod.env');
  const script = path.join(ROOT, 'scripts', 'init-production-env.mjs');
  try {
    const stdout = execFileSync(process.execPath, [script, '--mode', 'saas', '--domain', 'cloud.example.com', '--out', target], {
      encoding: 'utf8',
    });
    const content = fs.readFileSync(target, 'utf8');
    const env = parseEnv(content);
    const mode = fs.statSync(target).mode & 0o777;
    assert.equal(mode, 0o600);
    assert.ok(!stdout.includes(env.SETUP_TOKEN), 'must not print SETUP_TOKEN');
    assert.ok(!stdout.includes(env.DUKKAN_VAULT_KEY), 'must not print DUKKAN_VAULT_KEY');
    assert.ok(!stdout.includes(env.SAAS_ADMIN_KEY), 'must not print SAAS_ADMIN_KEY');

    assert.throws(() => {
      execFileSync(process.execPath, [script, '--mode', 'shop', '--out', target], { stdio: 'pipe' });
    }, /--force|موجود بالفعل/);

    const dryOut = execFileSync(process.execPath, [script, '--dry-run', '--mode', 'shop'], { encoding: 'utf8' });
    assert.match(dryOut, /dry-run/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runGoLiveAudit passes packaging check and full backup-wipe-restore drill', async () => {
  const res = await runGoLiveAudit({});
  assert.equal(res.ok, true);
  assert.equal(res.packaging.ok, true);
  assert.equal(res.packaging.missing.length, 0);
  assert.equal(res.disasterRecovery.ok, true);
  assert.ok(res.disasterRecovery.snapshotBytes > 0);
  assert.equal(res.disasterRecovery.integrityScore, 100);
  assert.equal(res.integrations.totalCount, 6);
});

test('printable handover kit routes serve CSP-safe RTL HTML and external JS', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-kit-'));
  const app = createApp({ dataDir: tmp, env: {} });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    for (const route of ['/handover-kit', '/handover-kit.html']) {
      const r = await fetch(base + route);
      assert.equal(r.status, 200, `${route} should return 200`);
      const html = await r.text();
      assert.match(html, /dir="rtl"/);
      assert.match(html, /viewport-fit=cover/);
      assert.match(html, /@media print/);
      assert.match(html, /src="\/handover-kit\.js"/);
      assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'must not contain inline script tags');
    }

    const jsRes = await fetch(`${base}/handover-kit.js`);
    assert.equal(jsRes.status, 200);
    const js = await jsRes.text();
    assert.match(js, /ACTIVITY_CHECKLISTS/);

    const guideRes = await fetch(`${base}/guide`);
    assert.equal(guideRes.status, 200);
    const guideHtml = await guideRes.text();
    assert.match(guideHtml, /href="\/handover-kit"/);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
