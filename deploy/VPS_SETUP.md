# دليل تشغيل السيرفر الثابت (VPS + دومين خاص + HTTPS تلقائي + نسخ احتياطي)

هذا الدليل يجهّز سيرفر المحل الثابت الذي يتصل به **تطبيق المندوبات (APK)** ولوحة صاحب المحل على مدار 24 ساعة.

## المطلوب من صاحب المحل
- [ ] استئجار سيرفر سحابي **VPS** (Ubuntu 22.04 أو 24.04، 1–2GB RAM تكفي للبداية).
- [ ] شراء **دومين خاص** وربط سجل `A` بالـ IP الخاص بالسيرفر.
- [ ] تجهيز حساب تخزين خارجي (Google Drive / S3 / Backblaze) للنسخ الاحتياطي خارج الجهاز.

## خطوات التشغيل السريع
1. ثبّت Docker وDocker Compose على السيرفر:
   ```bash
   curl -fsSL https://get.docker.com | sh
   ```
2. ارفع المشروع إلى السيرفر (مثال `/opt/dukkan`) ثم جهّز ملف الإعدادات:
   ```bash
   cd /opt/dukkan
   cp deploy/.env.vps.example deploy/.env.vps
   nano deploy/.env.vps
   ```
   اضبط على الأقل:
   - `DOMAIN=pos.myshop.com`
   - `SETUP_TOKEN=...` (كلمة طويلة عشوائية لأول تشغيل؛ يمكنك توليدها بأمر `openssl rand -hex 24`)
   - `TRUST_PROXY=true` (مضبوط افتراضيًا ليقرأ النظام IP العميل الحقيقي خلف Caddy)
3. شغّل السيرفر وخدمة HTTPS التلقائية (Caddy):
   ```bash
   docker compose -f deploy/docker-compose.yml --env-file deploy/.env.vps up -d --build
   ```
   Caddy سيصدر شهادة SSL (HTTPS) تلقائيًا ويجددها بدون تدخل.

## اختبار التحقق (شرط المرحلة الأولى)
1. افتح `https://pos.myshop.com/health` من نت الموبايل — يجب أن ترى `ok`.
2. أعد تشغيل السيرفر (`sudo reboot`) وتأكد بعد دقيقة أن الرابط يفتح تلقائيًا من نت الموبايل.

## النسخ الاحتياطي اليومي (مع نسخة خارج السيرفر)
النظام يأخذ تلقائيًا نسخة ذرية مُتحقَّق منها بـ SHA-256 داخل `/app/data/backups` كل 24 ساعة (دون إيقاف الخادم). لنسخها يوميًا وأرشفتها خارج السيرفر:
1. أعطِ السكربت صلاحية التنفيذ:
   ```bash
   chmod +x /opt/dukkan/deploy/backup-offsite.sh
   ```
2. (اختياري لكن موصى به بشدة) ثبّت `rclone` واضبط `BACKUP_RCLONE_REMOTE` داخل `deploy/.env.vps` لرفع نسخة يومية خارج السيرفر.
3. أضفه إلى `crontab -e` ليعمل يوميًا الساعة 3 صباحًا:
   ```cron
   0 3 * * * BACKUP_RCLONE_REMOTE="" /opt/dukkan/deploy/backup-offsite.sh >> /var/log/dukkan-backup.log 2>&1
   ```
   (لو ضبطت `rclone`، مرّر قيمة `BACKUP_RCLONE_REMOTE` الفعلية بدل النص الفارغ.)

## استعادة نسخة احتياطية
1. الأسهل والأكثر أمانًا: من داخل لوحة المالك ← **الإعدادات ← النسخ الاحتياطي ← استعادة**.
2. أو يدويًا: أوقف الخدمة (`docker compose -f deploy/docker-compose.yml stop dukkan`)، فك ضغط الأرشيف، واستعد أحدث ملف `.json` باستخدام `node scripts/backup-tool.js restore <file>` داخل حاوية `dukkan` ثم أعد التشغيل.
