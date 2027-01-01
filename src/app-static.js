// Static public page routing and cached gzip+ETag storefront catalog responder.
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { sendFile, serveStatic, PUBLIC_DIR, API_CSP } from './http.js';
import { round2 } from './money.js';
import { decorateProductPricing } from './growth-suite.js';
import { getPaymobConfig } from './saas-paymob.js';

const STATIC_PAGES = {
  '/landing': 'landing.html',
  '/landing/': 'landing.html',
  '/privacy': 'privacy.html',
  '/privacy/': 'privacy.html',
  '/terms': 'terms.html',
  '/terms/': 'terms.html',
  '/refund': 'refund.html',
  '/refund/': 'refund.html',
  '/portal': 'portal.html',
  '/portal/': 'portal.html',
  '/store': 'store.html',
  '/store/': 'store.html',
  '/track': 'track.html',
  '/track/': 'track.html',
  '/receipt': 'receipt.html',
  '/receipt/': 'receipt.html',
  '/loyalty': 'loyalty.html',
  '/loyalty/': 'loyalty.html',
  '/guide': 'guide.html',
  '/guide/': 'guide.html',
  '/handover-kit': 'handover-kit.html',
  '/handover-kit/': 'handover-kit.html',
  '/handover-kit.html': 'handover-kit.html',
  '/inbox': 'inbox.html',
  '/inbox/': 'inbox.html',
  '/': 'index.html',
  '/index.html': 'index.html',
};

export function tryServePublicStatic(res, p) {
  if (STATIC_PAGES[p]) {
    serveStatic(res, STATIC_PAGES[p]);
    return true;
  }
  if (p === '/robots.txt' || p === '/sitemap.xml') {
    serveStatic(res, p.slice(1));
    return true;
  }
  if (p === '/firebase-applet-config.json') {
    sendFile(res, path.resolve(PUBLIC_DIR, '..', 'firebase-applet-config.json'));
    return true;
  }
  if (/^\/[\w.-]+\.(js|css|svg|png|jpg|jpeg|webp|ico|json|webmanifest)$/.test(p)) {
    serveStatic(res, p.slice(1));
    return true;
  }
  if (/^\/fonts\/[\w.-]+\.woff2$/.test(p)) {
    serveStatic(res, p.slice(1), { 'cache-control': 'public, max-age=31536000, immutable' });
    return true;
  }
  if (/^\/icons\/[\w.-]+\.(png|svg)$/.test(p)) {
    serveStatic(res, p.slice(1));
    return true;
  }
  if (/^\/images\/[\w.-]+\.(png|jpg|jpeg|webp|svg)$/.test(p)) {
    serveStatic(res, p.slice(1));
    return true;
  }
  return false;
}

export function createPublicCatalogHandler({ data, env, catalogIndex }) {
  let cache = null;
  return function handlePublicCatalog(req, res, method) {
    const paymobEnabled = getPaymobConfig(env).configured;
    const showStock = Boolean(data.settings.storefrontShowStock);
    const ver = showStock ? catalogIndex.getVersion() : catalogIndex.getCatalogVersion();
    const cacheKey = `${ver}:${paymobEnabled ? 1 : 0}:${showStock ? 1 : 0}`;
    if (!cache || cache.key !== cacheKey) {
      const phone = String(data.settings.whatsappNumber || data.settings.phone || '').replace(/[^0-9]/g, '');
      const products =
        data.settings.storefrontEnabled === false
          ? []
          : data.products
              .filter((x) => x.active !== false && x.public !== false)
              .map((x) => ({
                id: x.id,
                name: x.name,
                sku: x.sku,
                category: x.category,
                unit: x.unit,
                ...decorateProductPricing(x),
                stock: showStock ? x.stock : undefined,
                description: x.description || '',
                imageUrl: x.imageUrl || '',
              }));
      const deliveryZones = (data.deliveryZones || [])
        .filter((z) => z.active !== false)
        .map((z) => ({
          id: z.id,
          name: z.name,
          fee: round2(z.fee),
          etaMinutes: Number(z.etaMinutes) || 45,
          freeOver: round2(z.freeOver || 0),
        }));
      const payload = {
        businessName: data.settings.businessName || 'متجري',
        brandLogo: data.settings.brandLogo || '',
        brandColor: /^#[0-9a-fA-F]{6}$/.test(data.settings.brandColor || '') ? data.settings.brandColor : '#059669',
        title: data.settings.storefrontTitle || 'منتجاتنا',
        description: data.settings.storefrontDescription || 'تصفح المنتجات واطلب مباشرة بضغطة واحدة',
        currency: data.settings.currency || 'جنيه',
        deliveryFee: data.settings.deliveryFee || 0,
        deliveryZones,
        paymentHint: String(data.settings.receiptTemplate?.paymentHint || ''),
        paymobEnabled,
        phone,
        products,
      };
      const raw = Buffer.from(JSON.stringify(payload), 'utf8');
      const gz = raw.length >= 1024 ? zlib.gzipSync(raw, { level: 1 }) : null;
      const hash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
      cache = { key: cacheKey, etag: `W/"${hash}"`, raw, gz };
    }
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'cache-control': 'no-cache',
      'content-security-policy': API_CSP,
      etag: cache.etag,
      vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === cache.etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const useGz = Boolean(cache.gz && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || '')));
    const buf = useGz ? cache.gz : cache.raw;
    if (useGz) headers['content-encoding'] = 'gzip';
    headers['content-length'] = String(buf.length);
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : buf);
  };
}
