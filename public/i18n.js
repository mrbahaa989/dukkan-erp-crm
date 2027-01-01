/* Dukkan bilingual AR/EN i18n helper (zero-build, dynamic RTL/LTR switching) */
(function () {
  'use strict';

  var STORAGE_KEY = 'dk_lang';

  var DICT = {
    ar: {
      // Common & nav
      langToggle: 'EN',
      langToggleTitle: 'Switch to English',
      close: 'إغلاق',
      save: 'حفظ',
      cancel: 'إلغاء',
      delete: 'حذف',
      loading: 'جاري التحميل...',
      search: 'بحث',
      all: 'الكل',
      errorGeneric: 'حدث خطأ، حاول مرة أخرى.',
      offlineErr: 'لا يوجد اتصال بالخادم حاليًا.',
      copy: 'نسخ',
      copied: 'تم النسخ بنجاح.',

      // Storefront nav & hero
      storeNavLoyalty: 'نقاط الولاء',
      storeNavTrack: 'تتبع طلب',
      storeNavAccount: 'حسابي',
      storeDefaultTitle: 'منتجاتنا',
      storeDefaultDesc: 'تصفح المنتجات والباقات واطلب مباشرة مع رابط تتبع فوري',
      storeSearchPh: 'ابحث عن منتج أو قسم أو كود...',
      storeBundlesTitle: 'باقات وعروض التوفير',
      storeAllProducts: 'كل المنتجات',
      storeAddToCart: 'أضف للسلة',
      storeAddBundle: 'أضف الباقة للسلة',
      storeWhatsapp: 'واتساب',
      storeInStock: 'المتاح',
      storeClearance: 'تصفية',
      storeSaveAmount: 'وفر',
      storeViewCart: 'عرض السلة وإتمام الطلب',
      storeCartTitle: 'سلة التسوق',
      storeCartEmpty: 'سلة التسوق فارغة حاليًا.',
      storeCouponLabel: 'كوبون خصم (اختياري)',
      storeCouponApply: 'تطبيق',
      storeSubtotal: 'المجموع الفرعي',
      storeDiscount: 'خصم كوبون',
      storeDelivery: 'رسوم التوصيل',
      storeDeliveryFree: 'مجاني',
      storeTotal: 'الإجمالي',
      storeOrderInfo: 'بيانات التوصيل والطلب',
      storeNameLabel: 'الاسم الكامل',
      storeNamePh: 'مثال: محمد علي',
      storePhoneLabel: 'رقم الهاتف / واتساب',
      storeZoneLabel: 'منطقة التوصيل (لحساب الشحن والوقت)',
      storePickupOption: 'استلام من المحل / منطقة أخرى',
      storeAddressLabel: 'العنوان (اختياري للاستلام من المحل)',
      storeAddressPh: 'الحي، الشارع، رقم العقار',
      storePayMethodLabel: 'طريقة الدفع',
      storePayCod: 'كاش عند الاستلام',
      storePayInstapay: 'تحويل إنستاباي (InstaPay)',
      storePayWallet: 'محفظة إلكترونية (فودافون كاش وغيرها)',
      storePayCard: 'بطاقة عند الاستلام',
      storePayPaymob: 'دفع إلكتروني آمن (بطاقة / محفظة عبر Paymob)',
      storePayRefLabel: 'رقم المرجع / آخر 4 أرقام من رقم التحويل',
      storePayRefPh: 'مثال: 4829',
      storePayRefHint: 'أكمل التحويل ثم أدخل رقم المرجع لتأكيد طلبك بسرعة.',
      storeNoteLabel: 'ملاحظات للطلب (اختياري)',
      storeNotePh: 'وقت التوصيل المفضل أو أي تفاصيل...',
      storeSubmitOrder: 'تأكيد الطلب مباشرة',
      storeSubmitPaymob: 'المتابعة للدفع الإلكتروني الآمن',
      storeSubmitWa: 'إرسال الطلب عبر واتساب',
      storeSavedAddrPick: 'استخدام عنوان محفوظ',
      storeNoSavedAddr: '— اختر عنوانًا محفوظًا —',
      storeOrderOkTitle: 'تم تسجيل طلبك بنجاح',
      storeTrackNow: 'متابعة حالة الطلب الآن',
      storeCopyTrack: 'نسخ رابط التتبع',
      storeBackToShop: 'العودة للتسوق',

      // Customer account
      acctTitle: 'حساب العميل',
      acctLoginTab: 'تسجيل الدخول',
      acctRegTab: 'حساب جديد',
      acctLogout: 'تسجيل الخروج',
      acctOrdersTab: 'طلباتي',
      acctAddrTab: 'العناوين المحفوظة',
      acctProfileTab: 'البيانات الشخصية',
      acctEmailLabel: 'البريد الإلكتروني (اختياري)',
      acctPasswordLabel: 'كلمة المرور',
      acctPasswordHint: '6 أحرف على الأقل',
      acctIdentifierLabel: 'رقم الهاتف أو البريد الإلكتروني',
      acctLoginBtn: 'دخول',
      acctRegBtn: 'إنشاء حساب',
      acctProfileSaved: 'تم حفظ بياناتك بنجاح.',
      acctNoOrders: 'لا توجد طلبات مسجلة في حسابك بعد.',
      acctReorderBtn: 'إعادة الطلب',
      acctTrackBtn: 'تتبع',
      acctAddrLabel: 'تسمية العنوان',
      acctAddrLabelPh: 'مثال: المنزل / العمل',
      acctAddrDetail: 'تفاصيل العنوان',
      acctAddrAddBtn: 'إضافة العنوان',
      acctAddrDefault: 'الافتراضي',
      acctAddrSetDefault: 'تعيين كافتراضي',
      acctAddrUse: 'استخدام عند الطلب',
      acctNoAddr: 'لم تقم بحفظ أي عناوين بعد.',
      acctWelcome: 'مرحبًا',
      acctDeleteTitle: 'حذف الحساب نهائيًا',
      acctDeleteHint: 'سيتم حذف بيانات الدخول والعناوين المحفوظة وإخفاء بياناتك الشخصية من الطلبات السابقة مع الاحتفاظ بسجلات الفواتير المحاسبية.',
      acctDeletePassPh: 'أدخل كلمة المرور للتأكيد',
      acctDeleteBtn: 'تأكيد حذف الحساب',

      // Tracking page
      trackTitle: 'تتبع حالة طلبك',
      trackLead: 'أدخل كود الطلب ورمز التتبع المرسل لك بعد تأكيد الطلب.',
      trackBackStore: 'العودة للمتجر',
      trackCodeLabel: 'كود الطلب',
      trackTokenLabel: 'رمز التتبع',
      trackSubmit: 'عرض حالة الطلب',
      trackOrderNo: 'طلب رقم',
      trackRefresh: 'تحديث الحالة',
      trackWaSupport: 'تواصل عبر واتساب',
      trackDetails: 'تفاصيل الطلب',
      trackHistory: 'سجل التحديثات',
      trackItemCol: 'الصنف',
      trackQtyCol: 'الكمية',
      trackTotalCol: 'الإجمالي',
      trackCancelled: 'تم إلغاء هذا الطلب.',
      trackZone: 'منطقة التوصيل',
      trackEta: 'الوقت المتوقع',
      trackMinutes: 'دقيقة',
      trackPayLabel: 'حالة الدفع',
      payStatus_paid: 'مدفوع إلكترونيًا',
      payStatus_pending_payment: 'بانتظار الدفع',
      payStatus_failed: 'لم يكتمل الدفع',
      payStatus_cod: 'عند الاستلام',
      payStatus_pending_verification: 'بانتظار مراجعة التحويل',
      payMethod_cod: 'كاش عند الاستلام',
      payMethod_instapay: 'إنستاباي',
      payMethod_wallet: 'محفظة إلكترونية',
      payMethod_card: 'بطاقة عند الاستلام',
      payMethod_paymob: 'دفع إلكتروني (Paymob)',
      step_received: 'تم الاستلام',
      step_preparing: 'قيد التجهيز',
      step_shipping: 'جاهز / مع المندوب',
      step_delivered: 'تم التسليم',
      status_new: 'تم استلام الطلب',
      status_confirmed: 'قيد التجهيز',
      status_preparing: 'قيد التجهيز',
      status_packing: 'قيد التجهيز',
      status_ready: 'جاهز / مع المندوب',
      status_shipping: 'جاهز / مع المندوب',
      status_shipped: 'جاهز / مع المندوب',
      status_out_for_delivery: 'جاهز / مع المندوب',
      status_delivered: 'تم التسليم',
      status_done: 'تم التسليم',
      status_completed: 'تم التسليم',
      status_cancelled: 'ملغي',

      // ERP shell & sidebar
      erpSearchPh: 'بحث سريع عن منتج، عميل، فاتورة أو صفحة...',
      erpQuickSale: 'بيع سريع',
      erpSignOut: 'تسجيل الخروج',
      erpMore: 'المزيد',
      erpAllPages: 'كل الصفحات',
      erpOwner: 'المالك',
      erpStaff: 'موظف',
      erpStorefront: 'المتجر العام',
      erpGuide: 'دليل التثبيت',
      erpHandover: 'العقد والتسليم',
      erpInbox: 'واتساب',
      erpAdmin: 'إدارة المنصة',
      erpCollapse: 'طي القائمة',
      erpTheme: 'تبديل المظهر',
      navGrp_sales: 'البيع والنمو',
      navGrp_food: 'المطعم والكافيه',
      navGrp_inv: 'المخزون والمشتريات',
      navGrp_fin: 'المالية والتقارير',
      navGrp_ai: 'الذكاء والسحابة',
      navGrp_sys: 'النظام',
      nav_home: 'الرئيسية',
      nav_owner: 'لوحة المالك',
      nav_pos: 'الكاشير',
      nav_reps: 'المناديب والعهدة',
      nav_rep: 'واجهة المندوب',
      nav_orders: 'الطلبات',
      nav_dispatch: 'مناطق التوصيل والطيارين',
      nav_sales: 'فواتير المبيعات',
      nav_promotions: 'العروض والكوبونات',
      nav_flyer: 'بوستر العروض وQR',
      nav_campaigns: 'حملات واتساب والتقييمات',
      nav_customers: 'العملاء والولاء',
      nav_quotes: 'عروض الأسعار',
      nav_deals: 'فرص البيع',
      nav_floor: 'صالة الطاولات',
      nav_kitchen: 'شاشة المطبخ',
      nav_products: 'المنتجات',
      nav_expiry: 'منبّه الصلاحية والتصفية',
      nav_po: 'أوامر الشراء والمقارنة',
      nav_purchases: 'فواتير الشراء',
      nav_suppliers: 'الموردون',
      nav_warehouses: 'المخازن والتحويلات',
      nav_command: 'مركز القرار الذكي',
      nav_expenses: 'المصروفات',
      nav_accounting: 'الحسابات والمالية',
      nav_taxpack: 'الحزمة الضريبية والمحاسبية',
      nav_eta: 'الفاتورة الإلكترونية ETA',
      nav_report: 'تحليل المبيعات',
      nav_profit: 'تقارير الأرباح',
      nav_audit: 'الورديات والمراجعة',
      nav_assistant: 'المساعد الذكي',
      nav_notify: 'التنبيهات والواتساب',
      nav_cloud: 'السحابة والتجربة السريعة',
      nav_launch: 'تجهيز المحل',
      nav_receipts: 'مصمم الفواتير والإيصالات',
      nav_hardware: 'اختبار الطابعات والميزان',
      nav_settings: 'الإعدادات',
      nav_team: 'الموظفون والصلاحيات',
      nav_system: 'النسخ الاحتياطي والترخيص',
      nav_help: 'المساعدة',
      nav_restaurant: 'المطعم والكافيه',

      // Operational screens, reports, hardware, onboarding & legal
      op_add: 'إضافة',
      op_edit: 'تعديل',
      op_exportCsv: 'تصدير CSV',
      op_importCsv: 'استيراد CSV',
      op_print: 'طباعة',
      op_refresh: 'تحديث',
      op_filter: 'تصفية',
      op_from: 'من تاريخ',
      op_to: 'إلى تاريخ',
      op_status: 'الحالة',
      op_actions: 'إجراءات',
      op_noData: 'لا توجد بيانات مطابقة حاليًا.',
      op_saved: 'تم الحفظ بنجاح.',
      op_confirmDelete: 'هل أنت متأكد من الحذف؟',
      rpt_revenue: 'الإيرادات',
      rpt_cogs: 'تكلفة البضاعة المباعة',
      rpt_grossProfit: 'إجمالي الربح',
      rpt_expenses: 'المصروفات',
      rpt_netProfit: 'صافي الربح',
      rpt_trialBalance: 'ميزان المراجعة',
      rpt_balanceSheet: 'الميزانية العمومية',
      rpt_vatOutput: 'ضريبة المخرجات',
      rpt_vatInput: 'ضريبة المدخلات',
      rpt_vatNet: 'صافي الضريبة المستحقة',
      rpt_periodLocked: 'الفترة المحاسبية مقفلة ولا يمكن التعديل عليها.',
      hw_printerTest: 'اختبار الطابعة الحرارية',
      hw_scaleTest: 'اختبار باركود الميزان',
      hw_labelPrint: 'طباعة ملصقات الباركود',
      hw_drawerKick: 'فتح درج الكاشير',
      hw_offlineQueue: 'عمليات بانتظار المزامنة',
      onb_title: 'معالج الإعداد السريع للمتجر',
      onb_step1: 'بيانات النشاط والعلامة التجارية',
      onb_step2: 'العملة والضريبة والمخزن الرئيسي',
      onb_step3: 'إضافة أو استيراد الأصناف',
      onb_step4: 'اختبار الطابعة والباركود والميزان',
      onb_step5: 'معاينة المتجر الإلكتروني والانطلاق',
      onb_next: 'التالي',
      onb_prev: 'السابق',
      onb_finish: 'إنهاء الإعداد وبدء البيع',
      legal_privacy: 'سياسة الخصوصية',
      legal_terms: 'شروط الاستخدام',
      legal_refund: 'سياسة الاسترداد',
      sys_backupHealthy: 'النسخ الاحتياطي سليم ومحدّث',
      sys_backupStale: 'تنبيه: آخر نسخة احتياطية قديمة',
      sys_backupMissing: 'لم يتم إنشاء نسخة احتياطية بعد',
      sys_offsiteReady: 'الرفع السحابي الخارجي مفعّل',
      sys_offsiteLocal: 'نسخ محلي فقط — فعّل الرفع الخارجي للإنتاج',
    },
    en: {
      // Common & nav
      langToggle: 'عربي',
      langToggleTitle: 'التبديل للعربية',
      close: 'Close',
      save: 'Save',
      cancel: 'Cancel',
      delete: 'Delete',
      loading: 'Loading...',
      search: 'Search',
      all: 'All',
      errorGeneric: 'Something went wrong. Please try again.',
      offlineErr: 'Could not reach the server right now.',
      copy: 'Copy',
      copied: 'Copied successfully.',

      // Storefront nav & hero
      storeNavLoyalty: 'Loyalty',
      storeNavTrack: 'Track Order',
      storeNavAccount: 'Account',
      storeDefaultTitle: 'Our Products',
      storeDefaultDesc: 'Browse products & bundles and order directly with live tracking',
      storeSearchPh: 'Search product, category, or SKU...',
      storeBundlesTitle: 'Savings Bundles',
      storeAllProducts: 'All Products',
      storeAddToCart: 'Add to cart',
      storeAddBundle: 'Add bundle',
      storeWhatsapp: 'WhatsApp',
      storeInStock: 'In stock',
      storeClearance: 'Clearance',
      storeSaveAmount: 'Save',
      storeViewCart: 'View cart & checkout',
      storeCartTitle: 'Shopping Cart',
      storeCartEmpty: 'Your cart is currently empty.',
      storeCouponLabel: 'Coupon code (optional)',
      storeCouponApply: 'Apply',
      storeSubtotal: 'Subtotal',
      storeDiscount: 'Coupon discount',
      storeDelivery: 'Delivery fee',
      storeDeliveryFree: 'Free',
      storeTotal: 'Total',
      storeOrderInfo: 'Delivery & Order Details',
      storeNameLabel: 'Full name',
      storeNamePh: 'e.g. Mohamed Ali',
      storePhoneLabel: 'Phone / WhatsApp',
      storeZoneLabel: 'Delivery zone (fee & ETA)',
      storePickupOption: 'Store pickup / other area',
      storeAddressLabel: 'Address (optional for store pickup)',
      storeAddressPh: 'District, street, building no.',
      storePayMethodLabel: 'Payment method',
      storePayCod: 'Cash on delivery',
      storePayInstapay: 'InstaPay transfer',
      storePayWallet: 'Mobile wallet (Vodafone Cash, etc.)',
      storePayCard: 'Card on delivery',
      storePayPaymob: 'Online payment (Card / Wallet via Paymob)',
      storePayRefLabel: 'Reference / last 4 digits of transfer',
      storePayRefPh: 'e.g. 4829',
      storePayRefHint: 'Complete your transfer, then enter the reference number for quick verification.',
      storeNoteLabel: 'Order notes (optional)',
      storeNotePh: 'Preferred delivery time or extra details...',
      storeSubmitOrder: 'Place order now',
      storeSubmitPaymob: 'Continue to secure online payment',
      storeSubmitWa: 'Send order via WhatsApp',
      storeSavedAddrPick: 'Use a saved address',
      storeNoSavedAddr: '— Choose a saved address —',
      storeOrderOkTitle: 'Order placed successfully',
      storeTrackNow: 'Track your order now',
      storeCopyTrack: 'Copy tracking link',
      storeBackToShop: 'Continue shopping',

      // Customer account
      acctTitle: 'Customer Account',
      acctLoginTab: 'Sign in',
      acctRegTab: 'Create account',
      acctLogout: 'Sign out',
      acctOrdersTab: 'My orders',
      acctAddrTab: 'Saved addresses',
      acctProfileTab: 'Profile',
      acctEmailLabel: 'Email (optional)',
      acctPasswordLabel: 'Password',
      acctPasswordHint: 'At least 6 characters',
      acctIdentifierLabel: 'Phone number or email',
      acctLoginBtn: 'Sign in',
      acctRegBtn: 'Create account',
      acctProfileSaved: 'Profile saved successfully.',
      acctNoOrders: 'No orders placed under this account yet.',
      acctReorderBtn: 'Reorder',
      acctTrackBtn: 'Track',
      acctAddrLabel: 'Address label',
      acctAddrLabelPh: 'e.g. Home / Work',
      acctAddrDetail: 'Address details',
      acctAddrAddBtn: 'Save address',
      acctAddrDefault: 'Default',
      acctAddrSetDefault: 'Set default',
      acctAddrUse: 'Use at checkout',
      acctNoAddr: 'You have not saved any addresses yet.',
      acctWelcome: 'Welcome',
      acctDeleteTitle: 'Delete account permanently',
      acctDeleteHint: 'Your login credentials and saved addresses will be removed and personal data anonymized on past orders, while financial invoice totals are retained.',
      acctDeletePassPh: 'Enter password to confirm',
      acctDeleteBtn: 'Confirm delete account',

      // Tracking page
      trackTitle: 'Track your order',
      trackLead: 'Enter the order code and tracking token sent after placing your order.',
      trackBackStore: 'Back to store',
      trackCodeLabel: 'Order code',
      trackTokenLabel: 'Tracking token',
      trackSubmit: 'Show order status',
      trackOrderNo: 'Order no.',
      trackRefresh: 'Refresh',
      trackWaSupport: 'Contact via WhatsApp',
      trackDetails: 'Order details',
      trackHistory: 'Status updates',
      trackItemCol: 'Item',
      trackQtyCol: 'Qty',
      trackTotalCol: 'Total',
      trackCancelled: 'This order has been cancelled.',
      trackZone: 'Delivery zone',
      trackEta: 'Estimated time',
      trackMinutes: 'min',
      trackPayLabel: 'Payment status',
      payStatus_paid: 'Paid online',
      payStatus_pending_payment: 'Awaiting payment',
      payStatus_failed: 'Payment failed',
      payStatus_cod: 'Cash on delivery',
      payStatus_pending_verification: 'Awaiting transfer check',
      payMethod_cod: 'Cash on delivery',
      payMethod_instapay: 'InstaPay',
      payMethod_wallet: 'Mobile wallet',
      payMethod_card: 'Card on delivery',
      payMethod_paymob: 'Online (Paymob)',
      step_received: 'Received',
      step_preparing: 'Preparing',
      step_shipping: 'Ready / Out',
      step_delivered: 'Delivered',
      status_new: 'Order received',
      status_confirmed: 'Preparing',
      status_preparing: 'Preparing',
      status_packing: 'Preparing',
      status_ready: 'Ready / Out for delivery',
      status_shipping: 'Ready / Out for delivery',
      status_shipped: 'Ready / Out for delivery',
      status_out_for_delivery: 'Ready / Out for delivery',
      status_delivered: 'Delivered',
      status_done: 'Delivered',
      status_completed: 'Delivered',
      status_cancelled: 'Cancelled',

      // ERP shell & sidebar
      erpSearchPh: 'Quick search products, customers, invoices, or pages...',
      erpQuickSale: 'Quick sale',
      erpSignOut: 'Sign out',
      erpMore: 'More',
      erpAllPages: 'All pages',
      erpOwner: 'Owner',
      erpStaff: 'Staff',
      erpStorefront: 'Storefront',
      erpGuide: 'Install guide',
      erpHandover: 'Handover kit',
      erpInbox: 'WhatsApp',
      erpAdmin: 'Platform admin',
      erpCollapse: 'Collapse menu',
      erpTheme: 'Toggle theme',
      navGrp_sales: 'Sales & Growth',
      navGrp_food: 'Restaurant & Cafe',
      navGrp_inv: 'Inventory & Purchasing',
      navGrp_fin: 'Finance & Reports',
      navGrp_ai: 'AI & Cloud',
      navGrp_sys: 'System',
      nav_home: 'Home',
      nav_owner: 'Owner Dashboard',
      nav_pos: 'POS Checkout',
      nav_reps: 'Field Reps',
      nav_rep: 'Rep View',
      nav_orders: 'Orders',
      nav_dispatch: 'Delivery Zones & Drivers',
      nav_sales: 'Sales Invoices',
      nav_promotions: 'Offers & Coupons',
      nav_flyer: 'Promo Flyer & QR',
      nav_campaigns: 'WhatsApp & Ratings',
      nav_customers: 'Customers & Loyalty',
      nav_quotes: 'Quotes',
      nav_deals: 'Deals',
      nav_floor: 'Dining Floor',
      nav_kitchen: 'Kitchen Screen',
      nav_products: 'Products',
      nav_expiry: 'Expiry & Clearance',
      nav_po: 'Purchase Orders',
      nav_purchases: 'Purchase Bills',
      nav_suppliers: 'Suppliers',
      nav_warehouses: 'Warehouses',
      nav_command: 'Decision Center',
      nav_expenses: 'Expenses',
      nav_accounting: 'Accounting',
      nav_taxpack: 'Tax Pack',
      nav_eta: 'ETA e-Invoicing',
      nav_report: 'Sales Analytics',
      nav_profit: 'Profit Reports',
      nav_audit: 'Shifts & Audit',
      nav_assistant: 'Smart Assistant',
      nav_notify: 'Alerts & WhatsApp',
      nav_cloud: 'Cloud Sync',
      nav_launch: 'Launch Checklist',
      nav_receipts: 'Receipt Designer',
      nav_hardware: 'Printers & Scale Test',
      nav_settings: 'Settings',
      nav_team: 'Team & Roles',
      nav_system: 'Backup & License',
      nav_help: 'Help',
      nav_restaurant: 'Restaurant Setup',

      // Operational screens, reports, hardware, onboarding & legal
      op_add: 'Add',
      op_edit: 'Edit',
      op_exportCsv: 'Export CSV',
      op_importCsv: 'Import CSV',
      op_print: 'Print',
      op_refresh: 'Refresh',
      op_filter: 'Filter',
      op_from: 'From date',
      op_to: 'To date',
      op_status: 'Status',
      op_actions: 'Actions',
      op_noData: 'No matching records found.',
      op_saved: 'Saved successfully.',
      op_confirmDelete: 'Are you sure you want to delete this record?',
      rpt_revenue: 'Revenue',
      rpt_cogs: 'Cost of Goods Sold',
      rpt_grossProfit: 'Gross Profit',
      rpt_expenses: 'Expenses',
      rpt_netProfit: 'Net Profit',
      rpt_trialBalance: 'Trial Balance',
      rpt_balanceSheet: 'Balance Sheet',
      rpt_vatOutput: 'Output VAT',
      rpt_vatInput: 'Input VAT',
      rpt_vatNet: 'Net VAT Due',
      rpt_periodLocked: 'This accounting period is locked and cannot be modified.',
      hw_printerTest: 'Test Thermal Printer',
      hw_scaleTest: 'Test Scale Barcode',
      hw_labelPrint: 'Print Barcode Labels',
      hw_drawerKick: 'Open Cash Drawer',
      hw_offlineQueue: 'Pending Sync Operations',
      onb_title: 'Quick Merchant Setup Wizard',
      onb_step1: 'Business Profile & Branding',
      onb_step2: 'Currency, Tax & Main Warehouse',
      onb_step3: 'Add or Import Products',
      onb_step4: 'Test Printer, Barcode & Scale',
      onb_step5: 'Preview Storefront & Launch',
      onb_next: 'Next',
      onb_prev: 'Back',
      onb_finish: 'Finish Setup & Start Selling',
      legal_privacy: 'Privacy Policy',
      legal_terms: 'Terms of Service',
      legal_refund: 'Refund Policy',
      sys_backupHealthy: 'Backups are healthy and up to date',
      sys_backupStale: 'Warning: Latest backup is overdue',
      sys_backupMissing: 'No backups created yet',
      sys_offsiteReady: 'Offsite cloud backup enabled',
      sys_offsiteLocal: 'Local backups only — enable offsite remote for production',
    },
  };

  function getLang() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'ar') return saved;
    } catch { /* ignore */ }
    return document.documentElement.lang === 'en' ? 'en' : 'ar';
  }

  function applyDir(lang) {
    var l = lang === 'en' ? 'en' : 'ar';
    document.documentElement.lang = l;
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
    return l;
  }

  function t(key, fallback) {
    var l = getLang();
    var table = DICT[l] || DICT.ar;
    if (Object.prototype.hasOwnProperty.call(table, key)) return table[key];
    if (Object.prototype.hasOwnProperty.call(DICT.ar, key)) return DICT.ar[key];
    return fallback !== undefined ? fallback : key;
  }

  function applyDom(root) {
    var scope = root || document;
    scope.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'), el.textContent);
    });
    scope.querySelectorAll('[data-i18n-ph]').forEach(function (el) {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph'), el.getAttribute('placeholder') || ''));
    });
    scope.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'), el.getAttribute('aria-label') || ''));
    });
    scope.querySelectorAll('[data-i18n-title]').forEach(function (el) {
      el.setAttribute('title', t(el.getAttribute('data-i18n-title'), el.getAttribute('title') || ''));
    });
  }

  function setLang(lang) {
    var l = applyDir(lang);
    try { localStorage.setItem(STORAGE_KEY, l); } catch { /* ignore */ }
    applyDom(document);
    try {
      window.dispatchEvent(new CustomEvent('dk:langchange', { detail: { lang: l } }));
    } catch { /* ignore */ }
    return l;
  }

  function toggleLang() {
    return setLang(getLang() === 'ar' ? 'en' : 'ar');
  }

  applyDir(getLang());
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { applyDom(document); });
  } else {
    applyDom(document);
  }

  function localeTag() {
    return getLang() === 'en' ? 'en-US' : 'ar-EG';
  }

  function formatNumber(value, digits) {
    var n = Number(value);
    if (!Number.isFinite(n)) return '0';
    var opts = typeof digits === 'number'
      ? { minimumFractionDigits: digits, maximumFractionDigits: digits }
      : { maximumFractionDigits: 3 };
    try {
      return new Intl.NumberFormat(localeTag(), opts).format(n);
    } catch {
      return typeof digits === 'number' ? n.toFixed(digits) : String(n);
    }
  }

  function formatMoney(value, currency) {
    var cur = currency || (getLang() === 'en' ? 'EGP' : 'جنيه');
    return formatNumber(value, 2) + ' ' + cur;
  }

  function formatDate(iso, withTime) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    try {
      return new Intl.DateTimeFormat(
        localeTag(),
        withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }
      ).format(d);
    } catch {
      return String(iso).slice(0, withTime ? 16 : 10);
    }
  }

  window.DK_I18N = {
    dict: DICT,
    getLang: getLang,
    setLang: setLang,
    toggleLang: toggleLang,
    applyDir: applyDir,
    applyDom: applyDom,
    t: t,
    formatNumber: formatNumber,
    formatMoney: formatMoney,
    formatDate: formatDate,
  };
})();
