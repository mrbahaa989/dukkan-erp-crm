// Small HTTP helpers shared by the tenant and agency handlers.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { isPrivateAddress } from './net-safety.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PUBLIC_DIR = path.resolve(here, '..', 'public');
export const VERSION = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8')).version;
const MAX_BODY = 12 * 1024 * 1024; // room for base64 images in the library
const GZIP_MIN_BYTES = 1024;
const COMPRESSIBLE_EXT = new Set(['.html', '.js', '.css', '.svg', '.json', '.webmanifest', '.txt', '.xml']);
const staticCache = new Map();
const MAX_CACHE_ENTRIES = 120;

const acceptsGzip = (res) => /\bgzip\b/i.test(String(res.req?.headers?.['accept-encoding'] || ''));

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.wav': 'audio/wav',
};

// Pages are served from this origin only. Inline <script> is not allowed (all scripts are files), which
// is what makes a stray unescaped string in the UI unable to run code. Product images may come from any
// https host the owner pastes in, hence img-src https:.
const PAGE_CSP_BASE = [
  "default-src 'self'",
  "script-src 'self' https://www.gstatic.com https://apis.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://www.gstatic.com wss://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
];
const isProdStandalone = (env = process.env) =>
  env.NODE_ENV !== 'development'
  && env.ALLOW_IFRAME !== '1'
  && String(env.COOKIE_SAMESITE || '').toLowerCase() !== 'none';
export function pageCsp() {
  const frameAncestors = process.env.FRAME_ANCESTORS || (isProdStandalone() ? "'self'" : '*');
  return [...PAGE_CSP_BASE, `frame-ancestors ${frameAncestors}`].join('; ');
}
export const PAGE_CSP = pageCsp();
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

export const SAVE_FAILED_MESSAGE = 'تعذر حفظ العملية على القرص. راجع القائمة قبل ما تعيدها، واتأكد من مساحة الجهاز.';

export function send(res, status, body, headers = {}) {
  // Set by the app on requests that change data: the change must be on disk before we answer "done".
  if (res.beforeReply && status < 400) {
    const commit = res.beforeReply;
    res.beforeReply = null;
    try {
      commit();
    } catch (error) {
      console.error('[store] could not save before replying', error.message);
      return send(res, 500, { error: SAVE_FAILED_MESSAGE, code: 'storage' });
    }
  }
  const isObj = typeof body === 'object' && !(body instanceof Buffer);
  const raw = isObj ? Buffer.from(JSON.stringify(body), 'utf8') : (body instanceof Buffer ? body : Buffer.from(String(body ?? ''), 'utf8'));
  const baseHeaders = {
    'content-type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'cache-control': 'no-store',
    'content-security-policy': API_CSP,
    ...headers,
  };
  const ct = String(baseHeaders['content-type'] || '').toLowerCase();
  const canGzip = !baseHeaders['content-encoding']
    && raw.length >= GZIP_MIN_BYTES
    && (ct.includes('json') || ct.includes('text/') || ct.includes('svg'))
    && acceptsGzip(res);
  const isHead = String(res.req?.method || '').toUpperCase() === 'HEAD';
  if (canGzip) {
    // Level 1 is several times cheaper than 6 and only slightly larger: right for per-request data.
    const gz = zlib.gzipSync(raw, { level: 1 });
    baseHeaders['content-encoding'] = 'gzip';
    baseHeaders['vary'] = 'Accept-Encoding';
    baseHeaders['content-length'] = String(gz.length);
    res.writeHead(status, baseHeaders);
    res.end(isHead ? undefined : gz);
    return;
  }
  baseHeaders['content-length'] = String(raw.length);
  res.writeHead(status, baseHeaders);
  res.end(isHead ? undefined : raw);
}

export function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJson(req, limit = MAX_BODY) {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

// TRUST_PROXY=true     forwarded headers are honoured when the peer is a proxy on loopback or a private network.
// TRUST_PROXY=loopback only a proxy on this same computer is trusted (the Cloudflare tunnel launcher).
export const trustProxyMode = (env = process.env) =>
  (env.TRUST_PROXY === 'true' ? true : env.TRUST_PROXY === 'loopback' ? 'loopback' : false);

/** @param {any} req @param {boolean | 'loopback'} [trustProxy] */
export const clientIp = (req, trustProxy = false) => {
  const peer = req.socket?.remoteAddress || '';
  const trusted = trustProxy === 'loopback'
    ? isLoopbackAddress(peer)
    : Boolean(trustProxy) && (isLoopbackAddress(peer) || isPrivateAddress(peer));
  if (trusted) {
    const forwarded = req.headers['x-forwarded-for'];
    // A proxy APPENDS the address it saw. Everything before the last entry is whatever the client typed.
    const last = typeof forwarded === 'string' ? (forwarded.split(',').pop() || '').trim() : '';
    if (last) return last;
  }
  return peer;
};

/** True only for a browser on this computer talking to it directly: no proxy, tunnel or DNS-rebound name. */
export function isDirectLocalRequest(req) {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) return false;
  const h = req.headers;
  if (['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'cf-ray'].some((k) => h[k] !== undefined)) return false;
  return /^(localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?$/i.test(String(h.host || ''));
}

export const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
export const originOf = (req) => `${isHttps(req) ? 'https' : 'http'}://${req.headers['x-forwarded-host'] || req.headers.host}`;

const STATIC_STAT_TTL_MS = 5000;

function loadStaticEntry(full, ext, stat) {
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const cached = staticCache.get(full);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    cached.checkedAt = Date.now();
    // Refresh insertion order for true LRU eviction.
    staticCache.delete(full);
    staticCache.set(full, cached);
    return cached;
  }
  const raw = fs.readFileSync(full);
  const gz = COMPRESSIBLE_EXT.has(ext) && raw.length >= GZIP_MIN_BYTES ? zlib.gzipSync(raw, { level: 6 }) : null;
  const entry = { mtimeMs: stat.mtimeMs, size: stat.size, etag, raw, gz, checkedAt: Date.now() };
  if (staticCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = staticCache.keys().next().value;
    if (oldestKey !== undefined) staticCache.delete(oldestKey);
  }
  staticCache.set(full, entry);
  return entry;
}

export function sendFile(res, full, headers = {}) {
  if (!full) return send(res, 404, 'Not found');
  const ext = path.extname(full).toLowerCase();
  const isHead = String(res.req?.method || '').toUpperCase() === 'HEAD';
  /** @type {Record<string, any>} */
  const baseHeaders = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    // Pictures rarely change; code and pages are revalidated with their ETag.
    'cache-control': /\.(png|jpe?g|webp|ico)$/.test(ext) ? 'public, max-age=86400' : 'no-cache',
    ...(ext === '.html' ? { 'content-security-policy': pageCsp() } : {}),
    ...headers,
  };
  const hot = staticCache.get(full);
  /** @type {any} */
  let entry = null;
  /** @type {import('node:fs').Stats | null} */
  let stat = null;
  if (hot && Date.now() - hot.checkedAt < STATIC_STAT_TTL_MS) {
    entry = hot;
  } else {
    if (!fs.existsSync(full)) { staticCache.delete(full); return send(res, 404, 'Not found'); }
    stat = fs.statSync(full);
    if (stat.isDirectory()) return send(res, 404, 'Not found');
    if (stat.size <= 2 * 1024 * 1024) entry = loadStaticEntry(full, ext, stat);
  }
  if (entry) {
    baseHeaders.etag = entry.etag;
    const inm = String(res.req?.headers?.['if-none-match'] || '');
    if (inm && inm.split(',').map((s) => s.trim()).includes(entry.etag)) {
      res.writeHead(304, baseHeaders);
      res.end();
      return;
    }
    if (entry.gz && acceptsGzip(res)) {
      baseHeaders['content-encoding'] = 'gzip';
      baseHeaders['vary'] = 'Accept-Encoding';
      baseHeaders['content-length'] = String(entry.gz.length);
      res.writeHead(200, baseHeaders);
      res.end(isHead ? undefined : entry.gz);
      return;
    }
    baseHeaders['content-length'] = String(entry.raw.length);
    res.writeHead(200, baseHeaders);
    res.end(isHead ? undefined : entry.raw);
    return;
  }
  baseHeaders['content-length'] = String(stat ? stat.size : 0);
  res.writeHead(200, baseHeaders);
  if (isHead) { res.end(); return; }
  fs.createReadStream(full).pipe(res);
}

export function serveStatic(res, file, headers = {}) {
  const cleanFile = String(file || '').replace(/^[/\\]+/, '');
  const full = path.resolve(PUBLIC_DIR, cleanFile);
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, 'Not found');
  return sendFile(res, full, headers);
}

export const cookie = (req, name, value, maxAge, cookiePath = '/', env = process.env) => {
  const override = String(env.COOKIE_SAMESITE || '').toLowerCase();
  const sameSite = override === 'strict'
    ? 'Strict'
    : override === 'lax'
      ? 'Lax'
      : override === 'none'
        ? 'None'
        : isProdStandalone(env) ? 'Lax' : 'None';
  const https = isHttps(req);
  const attrs = https ? `${sameSite}; Secure${sameSite === 'None' ? '; Partitioned' : ''}` : 'Lax';
  return `${name}=${value}; Path=${cookiePath}; HttpOnly; SameSite=${attrs}; Max-Age=${maxAge}`;
};

export function isLoopbackAddress(ip) {
  const clean = String(ip || '').trim().toLowerCase();
  if (!clean) return false;
  if (clean === '127.0.0.1' || clean === '::1' || clean === 'localhost') return true;
  if (clean.startsWith('::ffff:')) {
    return clean.slice(7).startsWith('127.');
  }
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(clean);
}
