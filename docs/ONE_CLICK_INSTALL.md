# التثبيت بضغطة واحدة (ويندوز 10/11 - 64 بت)

1. فك الملف على جهاز المحل ودوس مرتين على `INSTALL-ONE-CLICK.bat` ووافق على صلاحية المدير.
2. اعمل كلمة سر المالك **فوراً** من نفس الجهاز.

- **تحديث:** شغّل نفس الملف من النسخة الجديدة. البيانات بتتنسخ قبل التحديث.
- **نسخة احتياطية تانية (مهم):** `INSTALL-ONE-CLICK.bat -BackupDir D:\DukkanBackup` (هارد تاني أو فلاشة، مش مجلد OneDrive للمستخدم). الملفات دي فيها بيانات حساسة.
- **الجهاز ده بس من غير الموبايلات:** أضف `-LocalOnly`.
- **من غير إنترنت:** حط `node.exe` (22.13 أو أحدث) في مجلد `runtime` جنب المشروع.
- **البيانات:** `C:\ProgramData\DukkanERP\data` ، السجل: `...\logs\server.log`.
- **قاعدة البيانات باظت:** من PowerShell كمدير: أوقف المهمة `Stop-ScheduledTask DukkanERP` ثم
  `& "C:\Program Files\DukkanERP\runtime\node.exe" "C:\Program Files\DukkanERP\app\scripts\recover.mjs" C:\ProgramData\DukkanERP\data`
  ثم `Start-ScheduledTask DukkanERP`.
- **إزالة:** `install\uninstall.ps1` (البيانات بتفضل).

## حدود لازم تعرفها
- على شبكة المحل الاتصال HTTP غير مشفّر: استخدم Wi-Fi خاص بكلمة سر ومنفصل عن الزباين.
- من غير `PUBLIC_URL` المناديب بيتربطوا على شبكة المحل بس.

## المناديب من بره المحل

### مرة واحدة ليك كمطور
1. اشتري دومين وضيفه على حساب Cloudflare.
2. ابني تطبيق المندوب من GitHub Actions ‏(Build Android APKs) وخد `dukkan-rep.apk`. نفس الملف لكل المحلات. خلي المستودع خاص.

### لكل محل
1. في Cloudflare: ‏Networking ثم Tunnels ثم Create Tunnel. ضيف عنوان مثل `shop1.yourdomain.com` على `http://localhost:3000` وانسخ التوكن.
2. جنب `INSTALL-ONE-CLICK.bat` حط `dukkan-rep.apk` وملف `shop.txt`:

```
PUBLIC_URL=https://shop1.yourdomain.com
TUNNEL_TOKEN=eyJ...
BACKUP_DIR=D:\DukkanBackup
```

3. دوس على ملف التثبيت. (`shop.txt` بيتمسح بعد تركيب النفق.)

### لكل مندوب
1. في صفحة المناديب اعمل حساب المندوب بـ PIN من 6 أرقام على الأقل.
2. دوس «ربط موبايل (QR)»: يمسح الرمز الأول ينزل التطبيق، وبعدين من جوه التطبيق يمسح التاني ويكتب الـ PIN.

- لو جهاز المحل مقفول أو النت فاصل، المندوب بيكمل من البيانات المحفوظة والعمليات بتتزامن لما الاتصال يرجع.
- للشركات الكبيرة: السيرفر يبقى على VPS (مجلد `deploy`) مش على جهاز في المحل.
- `SETUP-FREE-LINK.bat` (Tailscale) خطته المجانية للاستخدام غير التجاري: ما تستخدمهاش للزبائن.
