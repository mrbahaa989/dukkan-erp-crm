#!/usr/bin/env node
// One-click launcher for Dukkan ERP on Windows (and macOS/Linux/Termux).
// Double-click START-DUKKAN.bat on Windows:
//   1. Installs runtime dependencies if node_modules/ is missing.
//   2. Starts Dukkan ERP (server.js) locally with TRUST_PROXY=true.
//   3. Auto-downloads official cloudflared into tools/ (once) and starts a free HTTPS tunnel.
//      - Set CLOUDFLARE_TUNNEL_TOKEN (and optional SHOP_PUBLIC_DOMAIN) in .env.shop for a permanent fixed URL.
//      - Otherwise opens an instant free https://*.trycloudflare.com link for testing.
//   4. Prints clear LAN + HTTPS links, saves the URL to tools/last-url.txt, and opens the dashboard.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS_DIR = path.join(ROOT, 'tools');
const ENV_SHOP_FILE = path.join(ROOT, '.env.shop');
const LAST_URL_FILE = path.join(TOOLS_DIR, 'last-url.txt');

function loadEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    out[key] = val;
  }
  return out;
}

const fileEnv = loadEnvFile(ENV_SHOP_FILE);
const cfg = (key, fallback = '') => process.env[key] ?? fileEnv[key] ?? fallback;

const PORT = Number(cfg('PORT', '3000')) || 3000;
const TUNNEL_TOKEN = String(cfg('CLOUDFLARE_TUNNEL_TOKEN', '')).trim();
const PUBLIC_DOMAIN = String(cfg('SHOP_PUBLIC_DOMAIN', '')).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
const DISABLE_TUNNEL = cfg('DISABLE_TUNNEL', '') === '1' || process.argv.includes('--no-tunnel');
const NO_OPEN = cfg('NO_OPEN', '') === '1' || process.argv.includes('--no-open');

const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const CF_BIN = path.join(TOOLS_DIR, IS_WIN ? 'cloudflared.exe' : 'cloudflared');

function ensureNodeVersion() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 5)) {
    console.error(`\n[!] Node.js ${process.versions.node} قديم. يرجى تثبيت Node.js 22.5 أو أحدث من https://nodejs.org\n`);
    process.exit(1);
  }
}

function getLanUrl() {
  try {
    const nets = os.networkInterfaces();
    for (const list of Object.values(nets)) {
      for (const addr of list || []) {
        if (addr.family === 'IPv4' && !addr.internal) {
          return `http://${addr.address}:${PORT}`;
        }
      }
    }
  } catch { /* ignore */ }
  return `http://127.0.0.1:${PORT}`;
}

function copyClipboard(text) {
  if (!IS_WIN) return;
  try {
    spawnSync('clip', [], { input: text, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  } catch { /* ignore */ }
}

function openBrowser(url) {
  if (NO_OPEN) return;
  try {
    if (IS_WIN) {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch { /* ignore */ }
}

function ensureDependencies() {
  if (fs.existsSync(path.join(ROOT, 'node_modules'))) return;
  console.log('[1/3] جاري تثبيت ملفات التشغيل لأول مرة...');
  // A shell is required: Windows refuses to spawn npm.cmd directly (EINVAL).
  const res = spawnSync('npm install --omit=dev --no-audit --no-fund', {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true,
  });
  if (res.status !== 0) {
    throw new Error('فشل تثبيت الحزم (npm install). تأكد من اتصال الإنترنت وحاول مرة أخرى.');
  }
}

function cloudflaredDownloadUrl() {
  const arch = process.arch;
  if (IS_WIN) {
    return arch === 'arm64'
      ? null
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
  }
  if (IS_LINUX) {
    if (arch === 'arm64') return 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64';
    if (arch === 'x64') return 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64';
  }
  return null;
}

function resolveCloudflared() {
  if (fs.existsSync(CF_BIN)) return CF_BIN;
  const check = spawnSync(IS_WIN ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8' });
  if (check.status === 0 && check.stdout.trim()) {
    return check.stdout.trim().split(/\r?\n/)[0].trim();
  }
  return null;
}

async function ensureCloudflared() {
  const dlUrl = cloudflaredDownloadUrl();
  const pinnedVersion = String(cfg('CLOUDFLARED_VERSION', '')).trim();
  const pinnedSha256 = String(cfg('CLOUDFLARED_SHA256', '')).trim().toLowerCase();
  if (!dlUrl) throw new Error('cloudflared غير متاح تلقائيًا لهذا النظام. ثبّته يدويًا أو شغّل مع --no-tunnel.');
  if (!pinnedVersion || !/^[a-f0-9]{64}$/.test(pinnedSha256)) {
    throw new Error('يجب تثبيت cloudflared بإصدار ثابت وبصمة SHA-256 في CLOUDFLARED_VERSION وCLOUDFLARED_SHA256، أو شغّل مع --no-tunnel.');
  }
  const existing = resolveCloudflared();
  if (existing) {
    try {
      const existingSha = crypto.createHash('sha256').update(fs.readFileSync(existing)).digest('hex');
      if (existingSha === pinnedSha256) return existing;
      throw new Error('بصمة cloudflared المثبتة لا تطابق الإصدار المعتمد.');
    } catch (err) {
      throw new Error(`تعذر اعتماد cloudflared المثبت: ${err.message}`);
    }
  }
  const assetName = IS_WIN ? 'cloudflared-windows-amd64.exe' : (process.arch === 'arm64' ? 'cloudflared-linux-arm64' : 'cloudflared-linux-amd64');
  const pinnedUrl = `https://github.com/cloudflare/cloudflared/releases/download/${pinnedVersion}/${assetName}`;
  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  console.log('[2/3] جاري تحميل أداة الرابط الآمن (Cloudflare Tunnel) لمرة واحدة فقط...');
  const res = await fetch(pinnedUrl, { redirect: 'follow' });
  if (!res.ok) throw new Error(`فشل تحميل cloudflared (HTTP ${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  const actualSha256 = crypto.createHash('sha256').update(buf).digest('hex');
  if (actualSha256 !== pinnedSha256) {
    throw new Error(`فشل التحقق من بصمة cloudflared. المتوقع ${pinnedSha256.slice(0, 12)}… والموجود ${actualSha256.slice(0, 12)}…`);
  }
  const tmp = `${CF_BIN}.tmp`;
  fs.writeFileSync(tmp, buf);
  if (!IS_WIN) fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, CF_BIN);
  return CF_BIN;
}

async function waitForHealth(timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (res.ok) return true;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function printBanner({ localUrl, lanUrl, publicUrl, fixed }) {
  console.log('\n==============================================================');
  console.log('   دكان ERP يعمل الآن بنجاح!');
  console.log('==============================================================');
  console.log(`   على هذا الكمبيوتر : ${localUrl}`);
  console.log(`   داخل شبكة المحل   : ${lanUrl}`);
  if (publicUrl) {
    console.log(`   رابط الإنترنت     : ${publicUrl}`);
    console.log(`   صفحة المندوبات    : ${publicUrl}/#rep`);
    if (fixed) {
      console.log('   النوع             : رابط ثابت دائم (مناسب لبناء الـ APK النهائي)');
    } else {
      console.log('   ملاحظة            : رابط مجاني مؤقت يتغير عند إعادة التشغيل.');
      console.log('                       تم نسخ الرابط إلى الحافظة (Paste).');
      console.log('                       لرابط ثابت لا يتغير، أضف CLOUDFLARE_TUNNEL_TOKEN في .env.shop');
    }
  }
  console.log('--------------------------------------------------------------');
  console.log('   اترك هذه النافذة مفتوحة أثناء العمل. للإغلاق اضغط Ctrl+C.');
  console.log('==============================================================\n');
}

async function main() {
  ensureNodeVersion();
  ensureDependencies();
  fs.mkdirSync(TOOLS_DIR, { recursive: true });

  console.log(`[1/3] جاري تشغيل سيرفر دكان ERP على المنفذ ${PORT}...`);
  const serverEnv = {
    ...process.env,
    ...fileEnv,
    NODE_ENV: cfg('NODE_ENV', 'production'),
    PORT: String(PORT),
    TRUST_PROXY: DISABLE_TUNNEL ? '' : 'loopback',
  };
  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: serverEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (d) => process.stdout.write(d));
  serverProc.stderr.on('data', (d) => process.stderr.write(d));

  let cfProc = null;
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    console.log('\nجاري إيقاف الخادم وحفظ البيانات بأمان...');
    if (cfProc && !cfProc.killed) cfProc.kill('SIGTERM');
    if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
    setTimeout(() => process.exit(0), 2500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  serverProc.on('exit', (code) => {
    if (!stopping) {
      if (cfProc && !cfProc.killed) cfProc.kill('SIGTERM');
      process.exit(code ?? 1);
    }
  });

  const healthy = await waitForHealth();
  if (!healthy) {
    shutdown();
    throw new Error('لم يستجب الخادم على المنفذ ' + PORT + '. تأكد أن المنفذ غير مستخدم من برنامج آخر.');
  }

  const localUrl = `http://127.0.0.1:${PORT}`;
  const lanUrl = getLanUrl();

  if (DISABLE_TUNNEL) {
    const fixedUrl = PUBLIC_DOMAIN ? `https://${PUBLIC_DOMAIN}` : '';
    printBanner({ localUrl, lanUrl, publicUrl: fixedUrl, fixed: Boolean(fixedUrl) });
    openBrowser(localUrl);
    return;
  }

  let cfBin;
  try {
    cfBin = await ensureCloudflared();
  } catch (err) {
    console.error(`[!] تعذر تشغيل النفق السحابي: ${err.message}`);
    printBanner({ localUrl, lanUrl, publicUrl: '', fixed: false });
    openBrowser(localUrl);
    return;
  }

  console.log('[3/3] جاري فتح رابط HTTPS آمن من الإنترنت...');
  const cfArgs = TUNNEL_TOKEN
    ? ['tunnel', '--no-autoupdate', 'run', '--token', TUNNEL_TOKEN]
    : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`];

  cfProc = spawn(cfBin, cfArgs, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let announced = false;

  if (TUNNEL_TOKEN) {
    announced = true;
    const fixedUrl = PUBLIC_DOMAIN ? `https://${PUBLIC_DOMAIN}` : '';
    if (fixedUrl) {
      try { fs.writeFileSync(LAST_URL_FILE, `${fixedUrl}\n`, 'utf8'); } catch { /* ignore */ }
      copyClipboard(fixedUrl);
    }
    printBanner({ localUrl, lanUrl, publicUrl: fixedUrl || 'راجع رابط النفق في Cloudflare Zero Trust', fixed: true });
    openBrowser(localUrl);
  }

  const onCfData = (chunk) => {
    const text = String(chunk || '');
    if (!announced) {
      const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m) {
        announced = true;
        const pubUrl = m[0];
        try { fs.writeFileSync(LAST_URL_FILE, `${pubUrl}\n`, 'utf8'); } catch { /* ignore */ }
        copyClipboard(pubUrl);
        printBanner({ localUrl, lanUrl, publicUrl: pubUrl, fixed: false });
        openBrowser(localUrl);
      }
    }
    if (/ERR|failed/i.test(text) && !/Cannot determine default origin certificate/i.test(text)) {
      process.stderr.write(`[tunnel] ${text}`);
    }
  };
  cfProc.stdout.on('data', onCfData);
  cfProc.stderr.on('data', onCfData);
  cfProc.on('exit', (code) => {
    if (!stopping && code !== 0) {
      console.error(`[!] توقف نفق Cloudflare (code ${code}). الخادم المحلي ما زال يعمل على ${localUrl}`);
    }
  });
}

main().catch((err) => {
  console.error(`\n[ERROR] ${err.message}\n`);
  process.exit(1);
});
