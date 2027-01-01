# دليل التوسع للشركات والمحلات الكبيرة — Dukkan ERP Enterprise

دليل عملي لفرق التشغيل والبنية التحتية لتشغيل **Dukkan ERP** بكفاءة عالية من متجر واحد حتى السلاسل الكبيرة (20–50+ فرعًا).

## 1. مراحل النمو والبنية الموصى بها
| المرحلة | حجم النشاط | البنية المقترحة |
|---|---|---|
| **محل / فرع واحد (Smart Core — 750 ج.م)** | حتى 10,000 صنف و50,000 فاتورة | SQLite مع `synchronous=FULL` على خادم واحد أو Windows EXE + نسخ احتياطي يومي مشفّر. |
| **سلاسل وموزعون (Growth — 2,900 ج.م)** | حتى 20 فرعًا و200 موظف | وضع SaaS المعزول (قاعدة SQLite مستقلة لكل متجر) + Caddy HTTPS + نسخ خارجي `rclone` + مراقبة يومية. |
| **مجموعات كبيرة (Enterprise — 7,900 ج.م+)** | 20+ فرعًا أو >150,000 فاتورة/سنة | خادم مخصص (8–16 GB RAM, NVMe) + أرشفة سنوية للفواتير المغلقة + Prometheus/Grafana على `/api/system/metrics` + تخطيط قاعدة PostgreSQL خارجية عند تجاوز العتبات. |

## 2. المراقبة الاحترافية (Prometheus / Grafana)
يوفّر النظام نقطتي مراقبة محميتين بصلاحية **المالك فقط**:
- **`GET /api/system/health-deep`** — تقرير JSON شامل يشمل الذاكرة (`rss`, `heapUsed`, `heapTotal`)، المعالج (`cores`, `loadAvg1m`)، حجم قاعدة البيانات (`db.sizeMb`)، حالة التوسّع (`scale.level`: `healthy` / `monitor` / `scale_recommended`)، طابور الضرائب ETA، وحالة النسخ الاحتياطي.
- **`GET /api/system/metrics`** — مقاييس بصيغة **Prometheus (`text/plain; version=0.0.4`)** جاهزة للربط المباشر مع Grafana وAlertmanager.

## 3. مؤشرات الحاجة للترقية أو الأرشفة التلقائية
| المؤشر | تنبيه مراقبة (`monitor`) | يُوصى بالتوسع (`scale_recommended`) |
|---|---|---|
| عدد الفواتير | ≥ 50,000 فاتورة | ≥ 150,000 فاتورة |
| عدد المنتجات | ≥ 10,000 منتج | ≥ 25,000 منتج |
| ذاكرة العملية (`heapUsed`) | ≥ 512 MB | ≥ 1,024 MB |
| حجم قاعدة البيانات | ≥ 256 MB | ≥ 512 MB |

## 4. أهداف الاستمرارية (SLA / RPO / RTO)
- **التوفر المستهدف:** `99.9%` للخادم السحابي (ومحليًا الكاشير يستمر **100% أوفلاين** حتى عند انقطاع الإنترنت).
- **RPO (أقصى فقدان بيانات محتمل):** لحظي محليًا (`synchronous=FULL` + WAL)، وحتى **24 ساعة** خارج السيرفر (أو ساعة واحدة عند جدولة `backup-offsite.sh` كل ساعة).
- **RTO (زمن الاستعادة):** أقل من **15 دقيقة** باستخدام `scripts/restore-backup.mjs` مع فحص بصمة `SHA-256` ونسخة أمان `before-restore`.
- **الأمان والتدقيق:** سجل مراجعة متسلسل بالهاش (`SHA-256`)، قفل الفترات المحاسبية، صلاحيات مقيّدة بالفروع، توقيع `Ed25519` للتراخيص، وتوقيع `HMAC-SHA256` لجميع Webhooks وPaymob وWhatsApp.

---

## English Executive Summary
- Use **`GET /api/system/health-deep`** (JSON) and **`GET /api/system/metrics`** (Prometheus format, owner-only) for centralized monitoring and Alertmanager alerts.
- Single-node SQLite (`synchronous=FULL`, isolated per tenant in SaaS mode) comfortably supports SMEs and mid-size chains with single-digit millisecond latency.
- When `scale.level` transitions to `scale_recommended` (≥150k invoices, ≥25k SKUs, ≥1 GB heap, or ≥512 MB DB), schedule annual invoice archival or dedicate a vertical/PostgreSQL-backed cluster.
