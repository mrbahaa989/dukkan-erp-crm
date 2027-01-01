#!/usr/bin/env node
// Minimal standalone remote license verification server for Dukkan ERP.
// Compatible with verifyRemoteLicense() in src/license.js (POST /verify).
// Zero external dependencies; deploy behind HTTPS (Caddy / Nginx / Cloudflare).
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Default public verification key (matches src/license.js; public by design).
export const DEFAULT_LICENSE_PUBLIC_KEY = 'MCowBQYDK2VwAyEA4x8lQBk9XRSk4DcG4zqiRumbsJ0mL3JMY80BLwuDeKA=';

export function loadPublicKey(spkiBase64 = DEFAULT_LICENSE_PUBLIC_KEY) {
  return crypto.createPublicKey({
    key: Buffer.from(String(spkiBase64).trim(), 'base64'),
    format: 'der',
    type: 'spki',
  });
}

export function loadRevokedSet(revocationFile) {
  if (!revocationFile || !fs.existsSync(revocationFile)) return new Set();
  const parsed = JSON.parse(fs.readFileSync(revocationFile, 'utf8'));
  const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.revokedIds) ? parsed.revokedIds : []);
  return new Set(list.map((x) => String(x).trim()).filter(Boolean));
}

export function verifyLicenseKey({
  key,
  storeCode = '',
  publicKeySpki = DEFAULT_LICENSE_PUBLIC_KEY,
  revokedIds = new Set(),
  now = Date.now(),
}) {
  const raw = String(key || '').trim();
  const parts = raw.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, revoked: false, error: 'Invalid license key format', payload: null };
  }
  const [payloadB64, sigB64] = parts;
  let pubKey;
  try {
    pubKey = loadPublicKey(publicKeySpki);
  } catch {
    return { valid: false, revoked: false, error: 'Invalid server public key configuration', payload: null };
  }
  let okSig = false;
  try {
    okSig = crypto.verify(null, Buffer.from(payloadB64), pubKey, Buffer.from(sigB64, 'base64url'));
  } catch {
    okSig = false;
  }
  if (!okSig) {
    return { valid: false, revoked: false, error: 'Invalid signature', payload: null };
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, revoked: false, error: 'Invalid payload encoding', payload: null };
  }

  const id = String(payload?.id || '').trim();
  const isRevoked = id ? (revokedIds instanceof Set ? revokedIds.has(id) : revokedIds.includes(id)) : false;
  if (isRevoked) {
    return { valid: false, revoked: true, error: 'License revoked', payload };
  }

  const keyStore = String(payload?.storeCode || '').trim().toUpperCase();
  const reqStore = String(storeCode || '').trim().toUpperCase();
  if (keyStore && reqStore && keyStore !== reqStore) {
    return { valid: false, revoked: false, error: 'Store code mismatch', payload };
  }

  const exp = payload?.expires ? Date.parse(payload.expires) : null;
  if (exp && Number.isFinite(exp) && exp <= now) {
    return { valid: false, revoked: false, error: 'License expired', payload };
  }

  return { valid: true, revoked: false, payload };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function createLicenseServer({
  publicKeySpki = process.env.LICENSE_PUBLIC_KEY || DEFAULT_LICENSE_PUBLIC_KEY,
  revocationFile = process.env.REVOCATION_FILE || '',
  revokedIds = null,
  maxBodyBytes = 16 * 1024,
} = {}) {
  const getRevoked = () => {
    if (revokedIds instanceof Set) return revokedIds;
    if (Array.isArray(revokedIds)) return new Set(revokedIds);
    return loadRevokedSet(revocationFile);
  };

  return http.createServer(async (req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    if (pathname === '/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'dukkan-license-server' });
    }
    if (pathname === '/verify' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req, maxBodyBytes);
        const result = verifyLicenseKey({
          key: body.key,
          storeCode: body.storeCode,
          publicKeySpki,
          revokedIds: getRevoked(),
        });
        return sendJson(res, 200, {
          valid: result.valid,
          revoked: result.revoked,
          ...(result.error ? { error: result.error } : {}),
          payload: result.payload,
        });
      } catch (err) {
        return sendJson(res, err.status || 500, { valid: false, revoked: false, error: err.message || 'Server error' });
      }
    }
    return sendJson(res, 404, { error: 'Not found' });
  });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT || 4040);
  const host = process.env.HOST || '127.0.0.1';
  const server = createLicenseServer();
  server.listen(port, host, () => {
    console.log(`Dukkan license verification server listening on http://${host}:${port}`);
  });
}
