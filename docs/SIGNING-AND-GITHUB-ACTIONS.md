# دليل التوقيع الإلكتروني وGitHub Actions — Dukkan ERP

كل ملفات البناء والتوقيع والنشر داخل `.github/workflows/` جاهزة وتعمل تلقائيًا بمجرد رفع المشروع إلى مستودع **GitHub الخاص**.

## 1. مسارات GitHub Actions الجاهزة
| الملف | الوظيفة | متى يعمل |
|---|---|---|
| `.github/workflows/ci.yml` | فحص TypeScript وESLint، تدقيق السكربتات وحماية `.gitignore`، تشغيل جميع اختبارات الوحدة، ثم تشغيل اختبارات المتصفح **Playwright Chromium** (بما فيها `commercial-readiness.spec.mjs`). | عند كل `push` / `pull_request` أو يدويًا |
| `.github/workflows/build-windows-exe.yml` | بناء مثبّت Windows `DukkanERP-Setup-1.9.0.exe` مع فحص خادم Node 22 المدمج، وتوقيع **Authenticode** تلقائيًا عند توفر الأسرار، وإصدار بصمة `SHA256SUMS-windows.txt`. | عند وسوم `v*` أو يدويًا |
| `.github/workflows/build-rep-apk.yml` | بناء وتوقيع تطبيقي الأندرويد (`dukkan-rep.apk` و`dukkan-server.apk`) والتحقق عبر `apksigner` وإصدار `SHA256SUMS-android.txt`. | عند كل `push` على `main`/`master` أو يدويًا |
| `.github/workflows/release.yml` | زر واحد (**Release everything**): يختبر المشروع، يبني Windows وAndroid، وينشرهما مع بصمات SHA-256 وملاحظات الإصدار تلقائيًا. | يدويًا من تبويب **Actions** |

## 2. أسرار التوقيع المطلوبة في GitHub
ادخل إلى مستودعك في GitHub:
**Settings → Secrets and variables → Actions → New repository secret**

### أ) توقيع تطبيقي الأندرويد (APK)
لتوليد مفتاح توقيع رسمي على جهازك (يحتاج Java JDK):
```bash
node scripts/prepare-signing.mjs --generate-android
```
سيحفظ المفتاح بأمان داخل `owner-secrets/` (محظور من الرفع لـ Git تلقائيًا via `.gitignore`). أضف هذه الأسرار في GitHub:
- `ANDROID_KEYSTORE_BASE64` — محتوى ملف `owner-secrets/ANDROID_KEYSTORE_BASE64.txt`
- `ANDROID_KEYSTORE_PASSWORD` — كلمة المرور من `owner-secrets/android-github-secrets.txt`
- `ANDROID_KEYSTORE_ALIAS` — الاسم المستعار (الافتراضي: `dukkan`)

### ب) توقيع مثبّت Windows EXE (Authenticode)
بعد شراء شهادة **Code Signing** (`.pfx` / `.p12`) من مزوّد معتمد (مثل DigiCert أو Sectigo أو SSL.com أو Azure Trusted Signing)، شغّل:
```bash
node scripts/prepare-signing.mjs --encode-pfx path/to/certificate.pfx
```
ثم أضف هذه الأسرار في GitHub:
- `WIN_CSC_LINK` — محتوى ملف `owner-secrets/WIN_CSC_LINK.txt`
- `WIN_CSC_KEY_PASSWORD` — كلمة مرور الشهادة

### ج) توقيع تراخيص التجار (Ed25519 — أوفلاين)
المفتاح العام فقط موجود داخل `src/license.js`. لتوليد زوج المفاتيح وإصدار مفاتيح التجار أوفلاين على جهاز المالك:
```bash
node scripts/license-keygen.mjs keypair --out ./owner-secrets
```

### د) الفحص السريع في أي وقت
```bash
npm run check:signing
```

## 3. إصدار نسخة كاملة بضغطة زر
1. افتح تبويب **Actions** في GitHub واختر **Release everything**.
2. اضغط **Run workflow**:
   - اترك `require_signing: true` للإصدارات التجارية الموقّعة (الافتراضي).
   - أو غيّرها إلى `false` لو أردت تجربة بناء غير موقّع قبل إضافة الشهادات.
3. بعد الانتهاء ستجد المثبّتات وملفات الـ APK وملفات `SHA256SUMS-*.txt` جاهزة للتحميل داخل صفحة **Releases**.
