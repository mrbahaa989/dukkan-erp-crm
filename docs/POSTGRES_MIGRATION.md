# خطة التوسع المستقبلية والانتقال إلى PostgreSQL (`POSTGRES_MIGRATION`)

> **ملاحظة:** هذه الوثيقة مرجع معماري مستقبلي فقط. يعمل الإصدار الحالي بكفاءة عالية على **SQLite (وضع WAL مضبوط الأداء)** مع عزل كامل بقاعدة بيانات مستقلة لكل متجر (`database-per-tenant`). لا يلزم تفعيل PostgreSQL إلا عند تجاوز عتبات التوسع أدناه.

## 1. محفزات الانتقال (متى ننتقل؟)
- تجاوز **250 متجرًا نشطًا متزامنًا** على خادم واحد أو تضخم حجم القرص المحلي.
- الحاجة إلى **توسيع أفقي** (أكثر من حاوية Node.js واحدة خلف Load Balancer).
- تشغيل **استعلامات تحليلية ثقيلة عبر جميع الفروع/المتاجر** دون التأثير على سرعة شاشة الكاشير.
- متطلبات امتثال أو نسخ متماثل جغرافي مستمر (Streaming Replication / Point-in-Time Recovery).

## 2. تحسينات SQLite الحالية (مطبقة الآن)
- `PRAGMA journal_mode = WAL`
- `PRAGMA busy_timeout = 5000`
- `PRAGMA wal_autocheckpoint = 1000`
- `PRAGMA temp_store = MEMORY`
- `PRAGMA cache_size = -16000` (~16 MB لكل اتصال)
- استدعاء `store.checkpoint()` (`PRAGMA wal_checkpoint(PASSIVE)`) بعد عمليات الاستعادة واللقطات الكبيرة.
- نسخ احتياطية موثقة ببصمة **SHA-256** وسياسة احتفاظ 14 يومًا (مع الإبقاء على أحدث 3 نسخ لكل نوع).

## 3. مخطط الجداول المقترح في PostgreSQL (مع عزل Multi-Tenant)
تعتمد جميع الجداول التشغيلية على مفتاح `tenant_id UUID NOT NULL` مع **Row-Level Security (RLS)** لضمان استحالة تسرب البيانات بين المتاجر، وتُحفظ المبالغ المالية كوحدات صغرى صحيحة **`BIGINT`** (قرش / هللة) بدل الأعداد العشرية:

| الجدول الحالي (SQLite JSON) | الجدول المستهدف (PostgreSQL) | أهم الأعمدة والفهارس |
|---|---|---|
| SaaS registry | `tenants` | `id UUID PK`, `slug UNIQUE`, `plan`, `status`, `period_end`, `created_at` |
| `data.users` + `admin` | `users` | `id`, `tenant_id`, `username`, `role`, `password_hash`, `active` — فهرس `(tenant_id, username)` |
| `data.sessions` | `sessions` | `token_hash PK`, `tenant_id`, `user_id`, `expires_at` |
| `data.warehouses` | `warehouses` | `id`, `tenant_id`, `code`, `name`, `type`, `active` |
| `data.products` | `products` | `id`, `tenant_id`, `sku`, `barcode`, `price_minor BIGINT`, `cost_minor BIGINT`, `min_stock` |
| `product.stocks[whId]` | `branch_stocks` | `tenant_id`, `product_id`, `warehouse_id`, `qty NUMERIC(14,3)` — مفتاح مركّب |
| `data.sales` | `sales` | `id`, `tenant_id`, `warehouse_id`, `no`, `total_minor BIGINT`, `method`, `issued_at` — فهرس `(tenant_id, issued_at DESC)` |
| `sale.items[]` | `sale_items` | `id`, `tenant_id`, `sale_id`, `product_id`, `qty`, `price_minor BIGINT`, `cost_minor BIGINT` |
| `data.parties` | `parties` | `id`, `tenant_id`, `type`, `name`, `phone`, `balance_minor BIGINT`, `points` |
| `data.journal` | `journal_entries` | `id`, `tenant_id`, `ref_type`, `ref_id`, `lines JSONB`, `entry_date` |
| `data.syncEvents` | `sync_events` | `seq BIGSERIAL`, `id`, `tenant_id`, `device_id`, `kind`, `status`, `payload JSONB`, `client_ts` |
| `backups/manifest.json` | `backups` | `id`, `tenant_id`, `origin`, `sha256`, `size_bytes`, `storage_uri`, `created_at` |

## 4. استراتيجية التحويل بدون توقف (Zero-Downtime Cutover)
1. **إضافة طبقة Repository مزدوجة (`Dual-Store Adapter`):** توحيد واجهة القراءة والكتابة بحيث تعمل على SQLite أو PostgreSQL عبر `DATABASE_URL`.
2. **ترحيل أولي بالدفعات (`Backfill`):** قراءة كل متجر من `<dataDir>/tenants/<slug>` عبر `verifySnapshot` وتحويل المبالغ إلى `BIGINT` (× 100 أو × معامل دقة العملة) وإدراجها في PostgreSQL ضمن معاملات `BEGIN/COMMIT`.
3. **التحقق من المطابقة (`Reconciliation`):** مقارنة عدد الأصناف والفواتير ومجموع الإيرادات وميزان المراجعة بين SQLite وPostgreSQL لكل متجر.
4. **الكتابة المزدوجة المؤقتة (`Shadow Write`):** لمدة 7 أيام، تُكتب الأحداث في SQLite وتُنسخ بشكل غير متزامن إلى PostgreSQL مع تسجيل أي فروقات.
5. **التبديل التدريجي (`Canary Cutover`):** تفعيل القراءة والكتابة على PostgreSQL لمتاجر تجريبية أولًا ثم التوسيع الكامل، مع الاحتفاظ بلقطات SQLite الموثقة بـ SHA-256 كخطة رجوع فورية لمدة 30 يومًا.
