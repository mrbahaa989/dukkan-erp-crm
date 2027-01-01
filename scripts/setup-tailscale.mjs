#!/usr/bin/env node
// One-time FREE permanent HTTPS setup using Tailscale Funnel (no domain purchase, no credit card).
// 1. Installs Tailscale automatically (via winget on Windows) if missing.
// 2. Signs in with Google/Microsoft/GitHub (1 click in browser).
// 3. Enables permanent background Funnel on port 3000.
// 4. Detects the permanent https://<machine>.ts.net URL automatically.
// 5. Saves .env.shop, enables Windows auto-start, copies domain to clipboard, and starts Dukkan ERP.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn, spawnSync } from 'node:child_process';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_SHOP_FILE = path.join(ROOT, '.env.shop');
const TOOLS_DIR = path.join(ROOT, 'tools');
const LAST_URL_FILE = path.join(TOOLS_DIR, 'last-url.txt');
const IS_WIN = process.platform === 'win32';
const PORT = 3000;

function findTailscale() {
  const candidates = IS_WIN
    ? [
        'tailscale.exe',
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Tailscale', 'tailscale.exe'),
      ]
    : ['tailscale'];

  for (const bin of candidates) {
    const check = spawnSync(bin, ['version'], { encoding: 'utf8', stdio: 'ignore', windowsHide: true });
    if (check.status === 0) return bin;
  }
  return null;
}

function openBrowser(url) {
  try {
    if (IS_WIN) {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch { /* ignore */ }
}

function copyClipboard(text) {
  if (!IS_WIN) return;
  try {
    spawnSync('clip', [], { input: text, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  } catch { /* ignore */ }
}

function enableWindowsAutostart() {
  if (!IS_WIN) return false;
  const target = path.join(ROOT, 'START-DUKKAN.bat');
  const ps = [
    '$ws = New-Object -ComObject WScript.Shell;',
    '$startup = [Environment]::GetFolderPath("Startup");',
    '$s = $ws.CreateShortcut((Join-Path $startup "Dukkan-ERP.lnk"));',
    `$s.TargetPath = '${target.replace(/'/g, "''")}';`,
    `$s.WorkingDirectory = '${ROOT.replace(/'/g, "''")}';`,
    '$s.Save();',
  ].join(' ');
  const res = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
    stdio: 'ignore',
    windowsHide: true,
  });
  return res.status === 0;
}

function installTailscaleWindows() {
  console.log('[1/4] جاري تثبيت Tailscale تلقائيًا (مجاني)...');
  const res = spawnSync(
    'winget',
    ['install', '--id', 'Tailscale.Tailscale', '-e', '--accept-source-agreements', '--accept-package-agreements'],
    { stdio: 'inherit' }
  );
  if (res.status !== 0) {
    openBrowser('https://tailscale.com/download/windows');
    throw new Error('لم يكتمل التثبيت التلقائي. تم فتح صفحة التحميل — ثبّت Tailscale ثم أعد تشغيل SETUP-FREE-LINK.bat.');
  }
}

function getDnsName(tsBin) {
  const res = spawnSync(tsBin, ['status', '--json'], { encoding: 'utf8', windowsHide: true });
  if (res.status !== 0 || !res.stdout) return '';
  try {
    const parsed = JSON.parse(res.stdout);
    const dns = String(parsed?.Self?.DNSName || '').trim().replace(/\.$/, '').toLowerCase();
    return dns;
  } catch {
    return '';
  }
}

function runFunnel(tsBin) {
  const res = spawnSync(tsBin, ['funnel', '--bg', String(PORT)], { encoding: 'utf8', windowsHide: true });
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  return { ok: res.status === 0, output: combined };
}

async function main() {
  console.log('\n==============================================================');
  console.log('   تجهيز رابط ثابت مجاني للأبد (بدون شراء دومين ولا كارت)');
  console.log('==============================================================\n');

  let tsBin = findTailscale();
  if (!tsBin) {
    if (IS_WIN) {
      installTailscaleWindows();
      tsBin = findTailscale();
    }
    if (!tsBin) {
      openBrowser('https://tailscale.com/download');
      throw new Error('ثبّت Tailscale أولًا ثم أعد تشغيل SETUP-FREE-LINK.bat.');
    }
  }

  console.log('[2/4] جاري ربط جهازك بحساب Tailscale (سجّل بجوجل مرة واحدة فقط)...');
  let dnsName = getDnsName(tsBin);
  if (!dnsName) {
    const up = spawnSync(tsBin, ['up'], { stdio: 'inherit' });
    if (up.status !== 0) {
      throw new Error('لم يكتمل تسجيل الدخول في Tailscale. حاول مرة أخرى.');
    }
    dnsName = getDnsName(tsBin);
  }
  if (!dnsName) {
    throw new Error('تعذر قراءة اسم الرابط الثابت من Tailscale. تأكد من اتصالك ثم أعد المحاولة.');
  }

  console.log(`[3/4] جاري تفعيل الرابط العام الثابت على المنفذ ${PORT}...`);
  let funnel = runFunnel(tsBin);
  if (!funnel.ok) {
    const enableUrl = funnel.output.match(/https:\/\/login\.tailscale\.com\/[^\s]+/i)?.[0];
    if (enableUrl) {
      console.log('\nاضغط زر Enable في الصفحة التي فُتحت الآن لتفعيل الرابط العام المجاني (مرة واحدة فقط)...');
      openBrowser(enableUrl);
      const rl = readline.createInterface({ input, output });
      try {
        await rl.question('بعد الضغط على Enable في المتصفح، اضغط Enter هنا للمتابعة... ');
      } finally {
        rl.close();
      }
      funnel = runFunnel(tsBin);
    }
  }
  if (!funnel.ok) {
    console.error(funnel.output || '[!] تعذر تفعيل Funnel تلقائيًا.');
    throw new Error('تأكد من تفعيل Funnel من حساب Tailscale ثم أعد تشغيل SETUP-FREE-LINK.bat.');
  }

  console.log('[4/4] جاري حفظ الإعدادات وتفعيل التشغيل التلقائي مع Windows...');
  const content = [
    '# Auto-generated by SETUP-FREE-LINK.bat (free permanent Tailscale Funnel)',
    `PORT=${PORT}`,
    `SHOP_PUBLIC_DOMAIN=${dnsName}`,
    'DISABLE_TUNNEL=1',
    'NO_OPEN=0',
    '',
  ].join('\n');
  fs.writeFileSync(ENV_SHOP_FILE, content, { encoding: 'utf8', mode: 0o600 });

  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  fs.writeFileSync(LAST_URL_FILE, `https://${dnsName}\n`, 'utf8');
  copyClipboard(dnsName);

  if (IS_WIN) {
    const autoOk = enableWindowsAutostart();
    console.log(autoOk
      ? '[OK] تم تفعيل التشغيل التلقائي مع بداية Windows.'
      : '[!] يمكنك لاحقًا الضغط على ENABLE-AUTOSTART.bat لتشغيل النظام تلقائيًا.');
  }

  console.log('\n==============================================================');
  console.log('   تم! رابطك الثابت المجاني جاهز للأبد:');
  console.log(`   https://${dnsName}`);
  console.log(`   صفحة المندوبات: https://${dnsName}/#rep`);
  console.log('--------------------------------------------------------------');
  console.log('   تم نسخ الدومين إلى الحافظة (Paste)!');
  console.log('   لبناء ملف APK للمندوبات (مرة واحدة فقط):');
  console.log('   GitHub → Actions → Build Rep Android APK → Run workflow');
  console.log(`   الصق في app_domain : ${dnsName}`);
  console.log('==============================================================\n');

  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'start-shop.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error(`\n[ERROR] ${err.message}\n`);
  process.exit(1);
});
