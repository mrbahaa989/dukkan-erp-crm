#!/usr/bin/env node
// Secret-free signing & GitHub Actions readiness tool for Dukkan ERP.
//
// Usage:
//   node scripts/prepare-signing.mjs                    # Print full signing readiness report
//   node scripts/prepare-signing.mjs --ci-check         # Verify .gitignore & workflows (no secrets required)
//   node scripts/prepare-signing.mjs --generate-android # Create Android release keystore in ./owner-secrets (requires JDK keytool)
//   node scripts/prepare-signing.mjs --encode-pfx <path># Base64-encode a Windows .pfx/.p12 certificate into ./owner-secrets/WIN_CSC_LINK.txt
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(name);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : '';
};

const REQUIRED_GITIGNORE_RULES = [
  'owner-secrets/',
  '*.p12',
  '*.jks',
  '*.keystore',
  '*.pfx',
  '*.pem',
  '*.key',
  '.env*',
];

const WORKFLOW_FILES = [
  '.github/workflows/ci.yml',
  '.github/workflows/build-windows-exe.yml',
  '.github/workflows/build-rep-apk.yml',
  '.github/workflows/release.yml',
];

function checkGitignore() {
  if (!fs.existsSync('.gitignore')) {
    return { ok: false, missing: REQUIRED_GITIGNORE_RULES };
  }
  const content = fs.readFileSync('.gitignore', 'utf8');
  const lines = new Set(content.split(/\r?\n/).map((l) => l.trim()));
  const missing = REQUIRED_GITIGNORE_RULES.filter((r) => !lines.has(r));
  return { ok: missing.length === 0, missing };
}

function checkWorkflows() {
  const missing = WORKFLOW_FILES.filter((f) => !fs.existsSync(f));
  const problems = [];
  if (fs.existsSync('.github/workflows/build-windows-exe.yml')) {
    const win = fs.readFileSync('.github/workflows/build-windows-exe.yml', 'utf8');
    if (!win.includes('WIN_CSC_LINK') || !win.includes('WIN_CSC_KEY_PASSWORD')) {
      problems.push('build-windows-exe.yml missing WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD signing hooks');
    }
    if (!win.includes('Get-AuthenticodeSignature')) {
      problems.push('build-windows-exe.yml missing Authenticode verification step');
    }
  }
  if (fs.existsSync('.github/workflows/release.yml')) {
    const rel = fs.readFileSync('.github/workflows/release.yml', 'utf8');
    if (!rel.includes('secrets: inherit')) {
      problems.push('release.yml missing secrets: inherit');
    }
  }
  return { ok: missing.length === 0 && problems.length === 0, missing, problems };
}

function scanLeakedSigningFiles(dir = '.') {
  const badExt = /\.(p12|jks|keystore|pfx)$/i;
  const skip = new Set(['node_modules', '.git', 'owner-secrets', 'dist', 'build', '.aistudio', 'data']);
  const found = [];
  function walk(cur) {
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (skip.has(e.name)) continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) walk(full);
      else if (badExt.test(e.name)) found.push(full);
    }
  }
  walk(dir);
  return found;
}

function generateAndroidKeystore() {
  const outDir = path.resolve('owner-secrets');
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const ksPath = path.join(outDir, 'dukkan-release.p12');
  if (fs.existsSync(ksPath)) {
    throw new Error(`Keystore already exists at ${ksPath}. Refusing to overwrite.`);
  }
  const alias = process.env.ANDROID_KEYSTORE_ALIAS || 'dukkan';
  const pass = process.env.ANDROID_KEYSTORE_PASSWORD || crypto.randomBytes(18).toString('base64url');
  const dname = 'CN=Dukkan ERP, OU=Mobile, O=Dukkan, L=Cairo, C=EG';
  execFileSync(
    'keytool',
    [
      '-genkeypair',
      '-v',
      '-storetype', 'PKCS12',
      '-keystore', ksPath,
      '-alias', alias,
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', '10000',
      '-storepass', pass,
      '-keypass', pass,
      '-dname', dname,
    ],
    { stdio: 'inherit' },
  );
  const b64 = fs.readFileSync(ksPath).toString('base64');
  const b64Path = path.join(outDir, 'ANDROID_KEYSTORE_BASE64.txt');
  const infoPath = path.join(outDir, 'android-github-secrets.txt');
  fs.writeFileSync(b64Path, b64 + '\n', { mode: 0o600 });
  fs.writeFileSync(
    infoPath,
    [
      'Add these GitHub Actions Repository Secrets (Settings -> Secrets and variables -> Actions):',
      `ANDROID_KEYSTORE_ALIAS=${alias}`,
      `ANDROID_KEYSTORE_PASSWORD=${pass}`,
      `ANDROID_KEYSTORE_BASE64=<paste contents of ${b64Path}>`,
      '',
      'IMPORTANT: Back up owner-secrets/dukkan-release.p12 offline. Never commit it to Git.',
    ].join('\n') + '\n',
    { mode: 0o600 },
  );
  fs.chmodSync(ksPath, 0o600);
  console.log(`Android keystore created: ${ksPath}`);
  console.log(`Base64 secret written to: ${b64Path}`);
  console.log(`Secret setup checklist written to: ${infoPath}`);
}

function encodeWindowsPfx(pfxFile) {
  const abs = path.resolve(pfxFile);
  if (!fs.existsSync(abs)) {
    throw new Error(`Certificate file not found: ${abs}`);
  }
  const outDir = path.resolve('owner-secrets');
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const outFile = path.join(outDir, 'WIN_CSC_LINK.txt');
  const b64 = fs.readFileSync(abs).toString('base64');
  fs.writeFileSync(outFile, b64 + '\n', { mode: 0o600 });
  console.log(`Windows certificate encoded cleanly (chmod 600): ${outFile}`);
  console.log('Add WIN_CSC_LINK (contents of that file) and WIN_CSC_KEY_PASSWORD in GitHub Actions Secrets.');
}

function printReport() {
  const gi = checkGitignore();
  const wf = checkWorkflows();
  const leaked = scanLeakedSigningFiles('.');
  const hasWin = Boolean(process.env.WIN_CSC_LINK && process.env.WIN_CSC_KEY_PASSWORD);
  const hasAndroid = Boolean(process.env.ANDROID_KEYSTORE_BASE64 && process.env.ANDROID_KEYSTORE_PASSWORD);
  const hasEtaSigner = Boolean(
    process.env.ETA_SIGNER_URL
    || process.env.ETA_CLOUD_HSM_URL
    || (process.env.ETA_ESEAL_CERT_PATH && process.env.ETA_ESEAL_KEY_PATH),
  );

  console.log('=== فحص جاهزية التوقيع وGitHub Actions — Dukkan ERP ===');
  console.log(`.gitignore حماية المفاتيح: ${gi.ok ? 'سليم' : 'ناقص (' + gi.missing.join(', ') + ')'}`);
  console.log(`ملفات GitHub Actions (4 مسارات): ${wf.ok ? 'جاهزة' : 'تحتاج مراجعة'}`);
  if (wf.missing.length) console.log('  ملفات ناقصة:', wf.missing.join(', '));
  if (wf.problems.length) console.log('  ملاحظات:', wf.problems.join(' | '));
  console.log(`ملفات شهادات/مفاتيح خارج owner-secrets: ${leaked.length === 0 ? 'لا توجد (آمن)' : leaked.join(', ')}`);
  console.log(`توقيع Windows EXE (WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD): ${hasWin ? 'مضبوط في البيئة' : 'يُضاف في GitHub Secrets'}`);
  console.log(`توقيع Android APK (ANDROID_KEYSTORE_*): ${hasAndroid ? 'مضبوط في البيئة' : 'يُضاف في GitHub Secrets'}`);
  console.log(`توقيع الفاتورة الإلكترونية ETA (eSeal / HSM): ${hasEtaSigner ? 'مضبوط في البيئة' : 'يُضاف على السيرفر عند التفعيل'}`);
  console.log('توقيع التراخيص (Ed25519): وضع أوفلاين الآمن via scripts/license-keygen.mjs');

  if (!gi.ok || !wf.ok || leaked.length > 0) {
    process.exitCode = 1;
  }
}

try {
  if (hasFlag('--generate-android')) {
    generateAndroidKeystore();
  } else if (flagValue('--encode-pfx')) {
    encodeWindowsPfx(flagValue('--encode-pfx'));
  } else {
    printReport();
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
