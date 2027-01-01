# دليل التسليم والتشغيل الإنتاجي — دكان ERP

يوضح هذا الدليل الخطوات العملية لتشغيل **Dukkan ERP** لدى عميل حقيقي بأمان واستقرار، من إعداد متغيرات البيئة وحتى جدولة النسخ الاحتياطي واختبار الأجهزة.

---

## 1. إعداد متغيرات البيئة الإنتاجية
انسخ `.env.example` إلى `.env` على الخادم الإنتاجي (لا تحفظ `.env` داخل Git)، وولّد مفاتيح عشوائية قوية:

```bash
node -e "console.log('SETUP_TOKEN=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('LICENSE_INTEGRITY_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
```

القيم الأساسية المطلوبة:
- `NODE_ENV=production`
- `TRUST_PROXY=true` (عند التشغيل خلف Nginx / Caddy / Cloud Run مع HTTPS)
- `DATA_DIR=/var/lib/dukkan/data` (مجلد بيانات دائم ومستثنى من Git)
- `SETUP_TOKEN=<قيمة عشوائية من 64 حرف hex>` (يحمي الإعداد الأول `/api/setup` عن بُعد؛ وإن لم يُضبط يُسمح به من `localhost` فقط)
- `LICENSE_INTEGRITY_SECRET=<قيمة عشوائية من 64 حرف hex>`
- `GEMINI_API_KEY=<مفتاح Google Gemini>` (اختياري — لتفعيل المساعد الذكي `/api/ai/ask` من جهة الخادم فقط)

> **ملاحظة:** `ANTHROPIC_API_KEY` خيار قديم ومحدود لملخصات تقارير واتساب التلقائية داخل `src/notify.js` فقط ولا يلزم للمساعد الذكي الأساسي.

---

## 2. جدولة النسخ الاحتياطي اليومي خارج الخادم
استخدم `scripts/scheduled-backup.mjs` لأخذ نسخة `JSON` + لقطة `SQLite` متسقة مع فحص سلامة قاعدة البيانات وتوليد ملف تحقق `SHA-256` وحذف النسخ القديمة تلقائيًا ونسخها لمجلد خارجي (`OFFSITE_DIR`):

### تجربة يدوية
```bash
DATA_DIR=./data \
BACKUP_DIR=./backups-export \
OFFSITE_DIR=/mnt/offsite/dukkan \
RETENTION_COUNT=14 \
node scripts/scheduled-backup.mjs
```

### جدولة يومية عبر `cron` (Linux) — الساعة 3:00 صباحًا
```cron
0 3 * * * cd /opt/dukkan && DATA_DIR=/var/lib/dukkan/data BACKUP_DIR=/var/backups/dukkan OFFSITE_DIR=/mnt/drive/dukkan RETENTION_COUNT=30 /usr/bin/node scripts/scheduled-backup.mjs >> /var/log/dukkan-backup.log 2>&1
```

### جدولة يومية على Windows (Task Scheduler)
- Program: `node.exe`
- Arguments: `scripts\scheduled-backup.mjs`
- Start in: `C:\dukkan`
- Variables: `DATA_DIR`, `BACKUP_DIR`, `OFFSITE_DIR`, `RETENTION_COUNT`

### اختبار الاستعادة دوريًا (شهريًا)
```bash
DATA_DIR=/tmp/restore-test BACKUP_DIR=/var/backups/dukkan node scripts/backup-tool.js restore
DATA_DIR=/tmp/restore-test node scripts/backup-tool.js check
```

---

## 3. فحص ما بعد النشر واختبار المتصفح
1. تشغيل الفحص الدخاني للخادم الحي:
   ```bash
   node scripts/post-deploy-smoke.mjs https://your-domain.example
   ```
2. تشغيل اختبار الكاشير في متصفح حقيقي (Playwright + Chromium):
   ```bash
   npx playwright test test/e2e/cashier.spec.mjs
   ```
   *(يُشغَّل تلقائيًا أيضًا في GitHub Actions داخل `.github/workflows/ci.yml` عند كل `push` أو `pull_request`.)*

---

## 4. قبول الأجهزة الميداني (قبل التسليم للعميل)
افتح شاشة **`#hardware`** داخل التطبيق وتأكد مع العميل من:
- **طابعة الإيصالات الحرارية** (`80mm` / `58mm`) وطباعة فاتورة **A4** من `#receipts`.
- **قارئ الباركود USB/HID** (إضافة منتج ومسح متكرر داخل `#pos` بالبحث فقط).
- **باركود الميزان المتغير EAN-13** (إن كان النشاط عطارة/سوبر ماركت/خضار).
- **اختصارات الكاشير**: `F2`/`/` للبحث، `↑`/`↓` ثم `Enter` للإضافة، `F7`–`F11` لطرق الدفع، و`Ctrl+Enter` للتأكيد.

---

## 5. التكاملات الاختيارية (تُفعَّل عند طلب العميل فقط)
- **WhatsApp Cloud API**: ضبط `META_APP_SECRET`، `WHATSAPP_VERIFY_TOKEN`، `WHATSAPP_ACCESS_TOKEN`، `WHATSAPP_PHONE_NUMBER_ID`، `WHATSAPP_GRAPH_API_VERSION`، ثم الفحص عبر `node scripts/check-whatsapp-live.mjs`.
- **الفاتورة والإيصال الإلكتروني المصري (ETA)**: ضبط `ETA_CLIENT_ID` / `ETA_CLIENT_SECRET`، وربط التوقيع الإلكتروني الفعلي (`ETA_SIGNER_URL` أو `ETA_ESEAL_CERT_PATH` + `ETA_ESEAL_KEY_PATH`) قبل التحويل من `preprod` إلى `production`.
- **خادم الترخيص عن بُعد**: ضبط `LICENSE_SERVER_URL` فقط إذا كنت ترغب بتحقق لحظي ضد النسخ على خوادم العملاء.
