#!/usr/bin/env node
// Offline Ed25519 license key generator & inspector for Dukkan ERP.
// NEVER commit or share the generated private key file (.pem).
//
// Usage:
//   node scripts/license-keygen.mjs keypair --out ./owner-secrets
//   node scripts/license-keygen.mjs sign --key ./owner-secrets/dukkan-license-private.pem \
//     --shop "سوبر ماركت النور" --store-code "STR-123456" --plan enterprise --days 365
//   node scripts/license-keygen.mjs inspect --license "<payload.sig>" --pub ./owner-secrets/dukkan-license-public.pem
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VALID_PLANS = new Set(['trial', 'starter', 'pro', 'business', 'scale', 'enterprise']);

export function generateEd25519Keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const publicPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const publicDerBase64 = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  return { privatePem, publicPem, publicDerBase64 };
}

export function buildLicensePayload({
  id = '',
  shop = '',
  storeCode = '',
  plan = 'enterprise',
  days = 365,
  expires = '',
  maxBranches = null,
  maxUsers = null,
  note = '',
} = {}) {
  const cleanShop = String(shop || '').trim().slice(0, 120);
  const cleanStoreCode = String(storeCode || '').trim().toUpperCase().slice(0, 40);
  const cleanPlan = VALID_PLANS.has(String(plan || '').toLowerCase()) ? String(plan).toLowerCase() : 'enterprise';
  const now = new Date();
  const expDate = expires && !Number.isNaN(Date.parse(expires))
    ? new Date(expires)
    : new Date(now.getTime() + Math.max(1, Number(days) || 365) * 86400 * 1000);
  return {
    id: String(id || `LIC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`),
    shop: cleanShop || 'Dukkan Client',
    ...(cleanStoreCode ? { storeCode: cleanStoreCode } : {}),
    plan: cleanPlan,
    issuedAt: now.toISOString(),
    expires: expDate.toISOString(),
    ...(maxBranches != null && Number(maxBranches) > 0 ? { maxBranches: Math.floor(Number(maxBranches)) } : {}),
    ...(maxUsers != null && Number(maxUsers) > 0 ? { maxUsers: Math.floor(Number(maxUsers)) } : {}),
    ...(note ? { note: String(note).trim().slice(0, 160) } : {}),
  };
}

export function signLicensePayload(payload, privateKeyPem) {
  const keyObj = crypto.createPrivateKey(String(privateKeyPem || '').trim());
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), keyObj).toString('base64url');
  return `${payloadB64}.${sigB64}`;
}

export function verifyLicenseKey(key, publicKeyPemOrDerB64) {
  try {
    const [payloadB64, sigB64] = String(key || '').trim().split('.');
    if (!payloadB4Ok(payloadB64) || !sigB64) return null;
    const raw = String(publicKeyPemOrDerB64 || '').trim();
    const pub = raw.includes('BEGIN PUBLIC KEY')
      ? crypto.createPublicKey(raw)
      : crypto.createPublicKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'spki' });
    const ok = crypto.verify(null, Buffer.from(payloadB64, 'utf8'), pub, Buffer.from(sigB64, 'base64url'));
    if (!ok) return null;
    return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function payloadB4Ok(v) {
  return typeof v === 'string' && v.length > 0;
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) args[k] = true;
      else {
        args[k] = next;
        i += 1;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || '';

  if (cmd === 'keypair') {
    const outDir = path.resolve(String(args.out || './owner-secrets'));
    fs.mkdirSync(outDir, { recursive: true });
    const { privatePem, publicPem, publicDerBase64 } = generateEd25519Keypair();
    const privPath = path.join(outDir, 'dukkan-license-private.pem');
    const pubPath = path.join(outDir, 'dukkan-license-public.pem');
    fs.writeFileSync(privPath, privatePem, { mode: 0o600 });
    fs.writeFileSync(pubPath, publicPem, { mode: 0o644 });
    console.log('Generated Ed25519 keypair:');
    console.log('  Private key (KEEP OFFLINE & SECRET):', privPath);
    console.log('  Public key PEM:', pubPath);
    console.log('  PUBLIC_KEY (SPKI DER base64 for src/license.js):');
    console.log(' ', publicDerBase64);
    return;
  }

  if (cmd === 'sign') {
    const keyPath = args.key ? path.resolve(String(args.key)) : '';
    const pem = keyPath && fs.existsSync(keyPath)
      ? fs.readFileSync(keyPath, 'utf8')
      : String(process.env.LICENSE_PRIVATE_KEY_PEM || '').replace(/\\n/g, '\n');
    if (!pem.includes('BEGIN PRIVATE KEY')) {
      console.error('Error: provide --key <private.pem> or LICENSE_PRIVATE_KEY_PEM env var.');
      process.exit(1);
    }
    const payload = buildLicensePayload({
      id: args.id || '',
      shop: args.shop || '',
      storeCode: args['store-code'] || args.storeCode || '',
      plan: args.plan || 'enterprise',
      days: Number(args.days || 365),
      expires: args.expires || '',
      maxBranches: args['max-branches'] ? Number(args['max-branches']) : null,
      maxUsers: args['max-users'] ? Number(args['max-users']) : null,
      note: args.note || '',
    });
    const licenseKey = signLicensePayload(payload, pem);
    if (args.json) {
      console.log(JSON.stringify({ payload, licenseKey }, null, 2));
    } else {
      console.log('License ID:', payload.id);
      console.log('Shop:', payload.shop);
      console.log('Store Code:', payload.storeCode || '(unbound)');
      console.log('Plan:', payload.plan);
      console.log('Expires:', payload.expires);
      console.log('\n--- LICENSE KEY ---');
      console.log(licenseKey);
      console.log('-------------------');
    }
    return;
  }

  if (cmd === 'inspect') {
    const lic = String(args.license || '').trim();
    if (!lic) {
      console.error('Error: provide --license "<payload.signature>".');
      process.exit(1);
    }
    const pubRaw = args.pub
      ? fs.readFileSync(path.resolve(String(args.pub)), 'utf8')
      : String(args['pub-b64'] || '');
    if (pubRaw) {
      const verified = verifyLicenseKey(lic, pubRaw);
      console.log(JSON.stringify({ valid: Boolean(verified), payload: verified }, null, 2));
      process.exit(verified ? 0 : 1);
    }
    const [pB64] = lic.split('.');
    try {
      const payload = JSON.parse(Buffer.from(pB64, 'base64url').toString('utf8'));
      console.log(JSON.stringify({ valid: null, note: 'Unverified decode (pass --pub to verify signature)', payload }, null, 2));
    } catch {
      console.error('Invalid license format.');
      process.exit(1);
    }
    return;
  }

  console.log(`Dukkan ERP License Keygen (Offline Ed25519)
Commands:
  keypair --out <dir>
  sign --key <private.pem> --shop "Name" --store-code "STR-XXXX" --plan enterprise --days 365 [--max-branches N] [--max-users N] [--json]
  inspect --license "<key>" [--pub <public.pem>]`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
