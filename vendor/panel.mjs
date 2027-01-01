#!/usr/bin/env node
// The vendor's private control panel. It runs on YOUR server only and is never shipped to customers.
// Env: PANEL_PASSWORD (12+ chars), VENDOR_PRIVATE_KEY or VENDOR_KEY_FILE, PANEL_DATA, PORT, HOST.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLANS = { monthly: 1, yearly: 12, lifetime: 0 };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

export function createPanel({ password, privateKeyPem, dataFile, expectedPublicKey }) {
  if (String(password || '').length < 12) throw new Error('PANEL_PASSWORD must be at least 12 characters');
  const priv = crypto.createPrivateKey(String(privateKeyPem || '').replace(/\\n/g, '\n'));
  const pub = crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).toString('base64');
  if (expectedPublicKey && pub !== expectedPublicKey) {
    throw new Error(`This private key does not match the public key in src/license.js. Yours is: ${pub}`);
  }
  const db = fs.existsSync(dataFile) ? JSON.parse(fs.readFileSync(dataFile, 'utf8')) : { shops: [] };
  const save = () => {
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    fs.writeFileSync(`${dataFile}.tmp`, JSON.stringify(db), { mode: 0o600 });
    fs.renameSync(`${dataFile}.tmp`, dataFile);
  };
  const sessions = new Map();
  let failures = 0, blockedUntil = 0;

  function issue(shop) {
    if (!shop.storeCode || !shop.plan) return;
    const payload = {
      id: `LIC-${crypto.randomBytes(6).toString('hex')}`,
      customer: shop.name,
      plan: 'pro',
      storeCode: shop.storeCode,
      duration: shop.plan === 'lifetime' ? 'lifetime' : shop.plan,
      expires: shop.expires || null,
    };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    shop.key = `${body}.${crypto.sign(null, Buffer.from(body), priv).toString('base64url')}`;
    shop.keyId = payload.id;
  }

  function setPlan(shop, plan) {
    const months = PLANS[plan];
    if (months === undefined) return false;
    shop.plan = plan;
    if (!months) shop.expires = null;
    else {
      // Renewing early keeps the days already paid for.
      const from = new Date(Math.max(Date.now(), Date.parse(shop.expires || '') || 0));
      from.setUTCMonth(from.getUTCMonth() + months);
      shop.expires = from.toISOString();
    }
    shop.stopped = false;
    issue(shop);
    return true;
  }

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
    res.end(JSON.stringify(body));
  };
  async function body(req) {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 20_000) throw new Error('too large');
    }
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  }
  const loggedIn = (req) => {
    const id = /(?:^|;\s*)panel=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
    return Boolean(id) && sessions.get(id) > Date.now();
  };
  const view = ({ tokenHash, key, ...shop }) => shop;

  async function route(req, res) {
    const url = new URL(req.url, 'http://panel');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY' });
      return res.end(fs.readFileSync(path.join(HERE, 'panel.html')));
    }
    if (req.method === 'POST' && url.pathname === '/beat') {
      const given = sha(String(req.headers.authorization || '').replace(/^Bearer /, '')).toString('hex');
      const shop = db.shops.find((s) => s.tokenHash === given);
      if (!shop) return send(res, 401, { error: 'unknown shop' });
      const b = await body(req);
      const code = String(b.storeCode || '').slice(0, 40).toUpperCase();
      // The first report binds the shop. A different code later means the token was copied.
      if (!shop.storeCode && code) { shop.storeCode = code; issue(shop); }
      if (code !== shop.storeCode) { shop.copyWarning = new Date().toISOString(); save(); return send(res, 409, { error: 'token belongs to another installation' }); }
      shop.lastSeen = new Date().toISOString();
      shop.report = { shopName: b.shopName, version: b.version, uptimeSec: b.uptimeSec, lastBackupAt: b.lastBackupAt, license: b.license, stats: b.stats };
      save();
      return send(res, 200, shop.stopped ? { revokedIds: shop.revoked || [] } : { licenseKey: shop.key || null, revokedIds: shop.revoked || [] });
    }
    // Everything below is for the owner of the panel. JSON only, so other websites cannot submit forms to it.
    if (req.method === 'POST' && !String(req.headers['content-type'] || '').includes('application/json')) return send(res, 415, { error: 'JSON only' });
    if (req.method === 'POST' && url.pathname === '/login') {
      if (Date.now() < blockedUntil) return send(res, 429, { error: 'محاولات كتير. استنى ربع ساعة.' });
      const b = await body(req);
      if (!crypto.timingSafeEqual(sha(b.password), sha(password))) {
        if (++failures >= 10) { blockedUntil = Date.now() + 15 * 60_000; failures = 0; }
        return send(res, 401, { error: 'كلمة السر غلط' });
      }
      failures = 0;
      const id = crypto.randomBytes(32).toString('hex');
      sessions.set(id, Date.now() + 12 * 3600_000);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 200, { ok: true }, { 'set-cookie': `panel=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secure}` });
    }
    if (!loggedIn(req)) return send(res, 401, { error: 'login' });
    if (url.pathname === '/shops' && req.method === 'GET') return send(res, 200, { shops: db.shops.map(view) });
    if (url.pathname === '/shops' && req.method === 'POST') {
      const b = await body(req);
      const name = String(b.name || '').trim().slice(0, 100);
      if (!name) return send(res, 400, { error: 'اكتب اسم المحل' });
      const token = crypto.randomBytes(24).toString('base64url');
      const shop = { id: crypto.randomUUID(), name, tokenHash: sha(token).toString('hex'), revoked: [] };
      if (b.plan && !setPlan(shop, b.plan)) return send(res, 400, { error: 'خطة غير معروفة' });
      db.shops.push(shop);
      save();
      return send(res, 200, { token });
    }
    const m = /^\/shops\/([\w-]+)\/(renew|stop|resume)$/.exec(url.pathname);
    if (m && req.method === 'POST') {
      const shop = db.shops.find((s) => s.id === m[1]);
      if (!shop) return send(res, 404, { error: 'not found' });
      const b = await body(req);
      if (m[2] === 'renew' && !setPlan(shop, b.plan)) return send(res, 400, { error: 'خطة غير معروفة' });
      if (m[2] === 'stop') { shop.stopped = true; if (shop.keyId && !shop.revoked.includes(shop.keyId)) shop.revoked.push(shop.keyId); }
      if (m[2] === 'resume') { shop.stopped = false; issue(shop); }
      save();
      return send(res, 200, { shop: view(shop) });
    }
    return send(res, 404, { error: 'not found' });
  }

  return http.createServer((req, res) => route(req, res).catch(() => { if (!res.headersSent) send(res, 400, { error: 'bad request' }); }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const license = fs.readFileSync(path.join(HERE, '../src/license.js'), 'utf8');
  const server = createPanel({
    password: process.env.PANEL_PASSWORD,
    privateKeyPem: process.env.VENDOR_PRIVATE_KEY || fs.readFileSync(process.env.VENDOR_KEY_FILE || '', 'utf8'),
    dataFile: process.env.PANEL_DATA || path.join(HERE, 'data/panel.json'),
    expectedPublicKey: /PUBLIC_KEY = '([^']+)'/.exec(license)[1],
  });
  const port = Number(process.env.PORT) || 4000;
  server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Panel on port ${port}. Put HTTPS (Caddy) in front of it.`));
}
