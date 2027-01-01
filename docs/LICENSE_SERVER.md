# دليل خادم التحقق من الترخيص عن بُعد

يوفّر `scripts/license-server-example.mjs` خادم تحقق بسيط ومستقل (بدون اعتماديات خارجية) متوافق مع دالة `verifyRemoteLicense()` في `src/license.js`، لتفعيل وضع التحقق القوي عبر الإنترنت بدل الاعتماد على الفحص المحلي فقط.

## متغيرات البيئة

| المتغير | الغرض |
| --- | --- |
| `PORT` | المنفذ (الافتراضي: `4040`) |
| `HOST` | عنوان الاستماع (الافتراضي: `127.0.0.1` خلف Reverse Proxy بـ HTTPS) |
| `LICENSE_PUBLIC_KEY` | مفتاح التحقق العام Ed25519 بصيغة SPKI Base64 (مضبوط افتراضيًا ليطابق `src/license.js`) |
| `REVOCATION_FILE` | مسار ملف JSON يحتوي على قائمة معرّفات التراخيص الملغاة |

> لا تضع المفتاح الخاص (Private Key) على هذا الخادم إطلاقًا؛ المفتاح الخاص يبقى لديك فقط لتوقيع المفاتيح الجديدة.

## تشغيل الخادم

```bash
PORT=4040 HOST=127.0.0.1 REVOCATION_FILE=/var/lib/dukkan-license/revoked.json node scripts/license-server-example.mjs
```

ضعه خلف خادم HTTPS (مثل Nginx أو Caddy أو Cloudflare Tunnel)، ثم اضبط في بيئة تشغيل `Dukkan ERP`:

```bash
LICENSE_SERVER_URL=https://license.yourdomain.example
```

## واجهات الخادم

- `GET /health` — فحص جاهزية الخادم.
- `POST /verify` — يستقبل `{ "key": "...", "storeCode": "STR-XXXXXX" }` ويعيد:
  - `{ "valid": true, "revoked": false, "payload": { ... } }` للتراخيص الصالحة.
  - `{ "valid": false, "revoked": true, "payload": { ... } }` للتراخيص الملغاة.
  - `{ "valid": false, "revoked": false, "error": "...", "payload": null }` للمفاتيح المزوّرة أو منتهية الصلاحية أو غير المطابقة لكود المحل.

## إلغاء ترخيص

أضف معرّف الترخيص (`id`) إلى ملف `REVOCATION_FILE` كالتالي (يُقرأ تلقائيًا عند كل طلب بدون إعادة تشغيل):

```json
["lic-2026-0001", "lic-2026-0002"]
```

أو بصيغة كائن:

```json
{
  "revokedIds": ["lic-2026-0001"]
}
```
