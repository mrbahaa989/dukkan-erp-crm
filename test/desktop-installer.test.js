import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('desktop packaging config is a hardened one-click NSIS installer with Node 22 sidecar', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('desktop/package.json'), 'utf8'));
  assert.equal(pkg.main, 'main.cjs');
  assert.equal(pkg.build?.nsis?.oneClick, true);
  assert.equal(pkg.build?.nsis?.createDesktopShortcut, true);
  assert.equal(pkg.build?.nsis?.createStartMenuShortcut, true);
  assert.equal(pkg.build?.nsis?.deleteAppDataOnUninstall, false);
  assert.equal(pkg.build?.win?.icon, 'build/icon.ico');

  const resourceTargets = (pkg.build?.extraResources || []).map((r) => r.to);
  for (const target of ['app/server.js', 'app/src', 'app/public', 'node']) {
    assert.ok(resourceTargets.includes(target), `Missing extraResource target: ${target}`);
  }
});

test('desktop Electron main enforces sandboxing, local UI origin, optional LAN binding, single instance, tray, and graceful shutdown', () => {
  const mainSrc = fs.readFileSync(path.resolve('desktop/main.cjs'), 'utf8');
  assert.match(mainSrc, /requestSingleInstanceLock\(\)/);
  assert.match(mainSrc, /LOCAL_HOST = '127\.0\.0\.1'/);
  assert.match(mainSrc, /LAN_BIND_HOST = '0\.0\.0\.0'/);
  assert.match(mainSrc, /contextIsolation:\s*true/);
  assert.match(mainSrc, /nodeIntegration:\s*false/);
  assert.match(mainSrc, /sandbox:\s*true/);
  assert.match(mainSrc, /new Tray\(/);
  assert.match(mainSrc, /createSplashWindow\(/);
  assert.match(mainSrc, /DUKKAN_DESKTOP_STDIN_SHUTDOWN:\s*'1'/);
  assert.match(mainSrc, /desktop:print-silent/);
  assert.match(mainSrc, /isTrustedSender\(event\)/);

  const serverSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  assert.match(serverSrc, /DUKKAN_DESKTOP_STDIN_SHUTDOWN === '1'/);
});

test('desktop Windows icon.ico is valid multi-entry ICO and printer picker is wired into system settings', () => {
  const icoPath = path.resolve('desktop/build/icon.ico');
  if (!fs.existsSync(icoPath)) {
    execFileSync(process.execPath, [path.resolve('desktop/scripts/make-ico.mjs')], { stdio: 'inherit' });
  }
  assert.ok(fs.existsSync(icoPath), 'desktop/build/icon.ico must exist');
  const buf = fs.readFileSync(icoPath);
  assert.ok(buf.length > 1000, 'icon.ico should be non-empty');
  assert.equal(buf.readUInt16LE(0), 0, 'ICO reserved header must be 0');
  assert.equal(buf.readUInt16LE(2), 1, 'ICO type must be 1 (icon)');
  assert.ok(buf.readUInt16LE(4) >= 2, 'ICO should contain multiple icon entries');

  const sysJs = fs.readFileSync(path.resolve('public/pages-sys.js'), 'utf8');
  assert.match(sysJs, /window\.DKDesktop\?\.isDesktop/);
  assert.match(sysJs, /getPrinters\(\)/);
  assert.match(sysJs, /dk_thermal_printer/);
  assert.match(sysJs, /openDataDir/);

  const posJs = fs.readFileSync(path.resolve('public/pos-ui.js'), 'utf8');
  assert.match(posJs, /printReceiptSilent/);
});
