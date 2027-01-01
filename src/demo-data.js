// Realistic Arabic Demo Data Studio for Dukkan ERP (4 complete industry profiles)
import crypto from 'node:crypto';
import { ensureCommerce } from './commerce.js';
import { round2 as r2, computeItemsCost } from './money.js';
import { todayIn } from './day.js';
const daysAgoIso = (days, hour = 13) => {
  const d = new Date(Date.now() - days * 864e5);
  d.setHours(hour, Math.floor(Math.random() * 55), 0, 0);
  return d.toISOString();
};
const currentMonthDayIso = (ratio = 0.5) => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1, 10, 0, 0, 0).getTime();
  const end = Math.max(start, now.getTime());
  return new Date(Math.round(start + (end - start) * Math.min(1, Math.max(0, ratio)))).toISOString();
};
const makeLoyaltyCode = (prefix = 'LY') => `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

const PROFILES = {
  supermarket: {
    businessName: 'هايبر النور — عرض تجريبي',
    businessType: 'supermarket',
    businessSize: 'single_large',
    salesModes: ['piece', 'weight', 'retail', 'wholesale', 'delivery'],
    currency: 'جنيه',
    brandColor: '#059669',
    storefrontTitle: 'تسوق احتياجات بيتك اليومية',
    storefrontDescription: 'توصيل سريع خلال ساعة وعروض أسبوعية متجددة.',
    categories: ['بقالة', 'ألبان وأجبان', 'مشروبات', 'خضار وفاكهة', 'منظفات', 'سناكس'],
    units: ['قطعة', 'كيلو', 'عبوة', 'كرتونة', 'لتر'],
    products: [
      {
        name: 'زيت ذرة عافية 1.6 لتر',
        cat: 'بقالة',
        unit: 'عبوة',
        price: 148,
        cost: 126,
        stock: 34,
        min: 12,
        barcode: '6221001001',
      },
      {
        name: 'أرز مصري الضحى 1 كيلو',
        cat: 'بقالة',
        unit: 'قطعة',
        price: 42,
        cost: 34,
        stock: 68,
        min: 20,
        barcode: '6221001002',
      },
      {
        name: 'سكر أبيض الأسرة 1 كيلو',
        cat: 'بقالة',
        unit: 'قطعة',
        price: 38,
        cost: 31,
        stock: 9,
        min: 25,
        barcode: '6221001003',
      },
      {
        name: 'لبن كامل الدسم جهينة 1 لتر',
        cat: 'ألبان وأجبان',
        unit: 'لتر',
        price: 46,
        cost: 38,
        stock: 18,
        min: 15,
        barcode: '6221001004',
      },
      {
        name: 'جبنة بيضاء فيتا 500 جرام',
        cat: 'ألبان وأجبان',
        unit: 'عبوة',
        price: 54,
        cost: 43,
        stock: 22,
        min: 10,
        barcode: '6221001005',
      },
      {
        name: 'شاي ليبتون ناعم 250 جرام',
        cat: 'مشروبات',
        unit: 'عبوة',
        price: 66,
        cost: 54,
        stock: 6,
        min: 15,
        barcode: '6221001006',
      },
      {
        name: 'نسكافيه كلاسيك 200 جرام',
        cat: 'مشروبات',
        unit: 'عبوة',
        price: 185,
        cost: 154,
        stock: 14,
        min: 6,
        barcode: '6221001007',
      },
      {
        name: 'مسحوق أريال أتوماتيك 3 كيلو',
        cat: 'منظفات',
        unit: 'عبوة',
        price: 245,
        cost: 206,
        stock: 16,
        min: 8,
        barcode: '6221001008',
      },
      {
        name: 'تفاح أحمر مستورد',
        cat: 'خضار وفاكهة',
        unit: 'كيلو',
        price: 85,
        cost: 68,
        stock: 28,
        min: 10,
        barcode: '6221001009',
      },
      {
        name: 'مكرونة روجينا 400 جرام',
        cat: 'بقالة',
        unit: 'قطعة',
        price: 24,
        cost: 18,
        stock: 95,
        min: 30,
        barcode: '6221001010',
      },
      {
        name: 'مياه معدنية 1.5 لتر',
        cat: 'مشروبات',
        unit: 'قطعة',
        price: 12,
        cost: 7.5,
        stock: 120,
        min: 40,
        barcode: '6221001011',
      },
      {
        name: 'شيبسي عائلي متنوع',
        cat: 'سناكس',
        unit: 'قطعة',
        price: 20,
        cost: 15,
        stock: 42,
        min: 15,
        barcode: '6221001012',
      },
    ],
    customers: [
      { name: 'أحمد محمود', phone: '01012345601', points: 240, balance: 0 },
      { name: 'سارة علي', phone: '01012345602', points: 115, balance: 420 },
      { name: 'محمد إبراهيم', phone: '01012345603', points: 380, balance: 0 },
      { name: 'منى حسن', phone: '01012345604', points: 45, balance: 185 },
      { name: 'خالد يوسف', phone: '01012345605', points: 90, balance: 0 },
    ],
    suppliers: [
      { name: 'شركة الدلتا للتوزيع', phone: '01122334401' },
      { name: 'مؤسسة الفجر للمواد الغذائية', phone: '01122334402' },
      { name: 'تجار الجملة المتحدة', phone: '01122334403' },
    ],
    bundleTitle: 'باقة البيت التوفيرية',
    bundleDesc: 'زيت ذرة + 2 كيلو أرز + 2 كيلو سكر + مكرونة بسعر خاص',
    bundlePick: [0, 1, 2, 9],
    bundlePrice: 299,
    couponCode: 'WELCOME10',
    couponTitle: 'خصم ترحيبي 10% للعملاء الجدد',
  },
  restaurant: {
    businessName: 'كافيه ومطعم سما — عرض تجريبي',
    businessType: 'restaurant',
    businessSize: 'single_medium',
    salesModes: ['dine_in', 'takeaway', 'delivery'],
    currency: 'جنيه',
    brandColor: '#047857',
    storefrontTitle: 'قائمة الطعام والمشروبات الطازجة',
    storefrontDescription: 'اطلب وجبتك أو قهوتك المفضلة الآن للاستلام أو التوصيل.',
    categories: ['مشروبات ساخنة', 'مشروبات باردة', 'وجبات رئيسية', 'ساندوتشات', 'حلويات'],
    units: ['وجبة', 'كوب', 'قطعة', 'كيلو', 'لتر'],
    products: [
      {
        name: 'لاتيه إسبريسو ساخن',
        cat: 'مشروبات ساخنة',
        unit: 'كوب',
        price: 75,
        cost: 28,
        stock: 90,
        min: 20,
        barcode: '7221002001',
      },
      {
        name: 'كابتشينو إيطالي',
        cat: 'مشروبات ساخنة',
        unit: 'كوب',
        price: 70,
        cost: 25,
        stock: 80,
        min: 20,
        barcode: '7221002002',
      },
      {
        name: 'آيس سبانش لاتيه',
        cat: 'مشروبات باردة',
        unit: 'كوب',
        price: 95,
        cost: 34,
        stock: 65,
        min: 15,
        barcode: '7221002003',
      },
      {
        name: 'برجر لحم مشوي دبل',
        cat: 'وجبات رئيسية',
        unit: 'وجبة',
        price: 185,
        cost: 92,
        stock: 40,
        min: 12,
        barcode: '7221002004',
      },
      {
        name: 'باستا ألفريدو دجاج',
        cat: 'وجبات رئيسية',
        unit: 'وجبة',
        price: 165,
        cost: 74,
        stock: 30,
        min: 10,
        barcode: '7221002005',
      },
      {
        name: 'كلوب ساندوتش مشوي',
        cat: 'ساندوتشات',
        unit: 'قطعة',
        price: 110,
        cost: 48,
        stock: 45,
        min: 10,
        barcode: '7221002006',
      },
      {
        name: 'تشيز كيك لوتس',
        cat: 'حلويات',
        unit: 'قطعة',
        price: 90,
        cost: 38,
        stock: 7,
        min: 10,
        barcode: '7221002007',
      },
      {
        name: 'موهيتو ليمون نعناع',
        cat: 'مشروبات باردة',
        unit: 'كوب',
        price: 65,
        cost: 18,
        stock: 70,
        min: 15,
        barcode: '7221002008',
      },
      {
        name: 'بن محمص مختص',
        cat: 'مشروبات ساخنة',
        unit: 'كيلو',
        price: 680,
        cost: 490,
        stock: 5,
        min: 8,
        barcode: '7221002009',
      },
      {
        name: 'بطاطس كرسبي متبلة',
        cat: 'ساندوتشات',
        unit: 'وجبة',
        price: 55,
        cost: 20,
        stock: 60,
        min: 15,
        barcode: '7221002010',
      },
    ],
    customers: [
      { name: 'عمر طارق', phone: '01212345601', points: 320, balance: 0 },
      { name: 'ندى سمير', phone: '01212345602', points: 140, balance: 0 },
      { name: 'ياسر كمال', phone: '01212345603', points: 75, balance: 250 },
      { name: 'هبة مصطفى', phone: '01212345604', points: 210, balance: 0 },
    ],
    suppliers: [
      { name: 'محمصة الأرابيكا المختصة', phone: '01222334401' },
      { name: 'شركة المراعي للحوم والألبان', phone: '01222334402' },
    ],
    bundleTitle: 'كومبو الغداء المميز',
    bundleDesc: 'برجر لحم دبل + بطاطس كرسبي + موهيتو منعش',
    bundlePick: [3, 9, 7],
    bundlePrice: 265,
    couponCode: 'CAFE15',
    couponTitle: 'خصم 15% على طلبات الكافيه',
    restaurant: true,
  },
  spice_shop: {
    businessName: 'عطارة البركة — عرض تجريبي',
    businessType: 'spice_shop',
    businessSize: 'single_medium',
    salesModes: ['weight', 'piece', 'wholesale', 'retail'],
    currency: 'جنيه',
    brandColor: '#0f766e',
    storefrontTitle: 'توابل طبيعية وعسل ومكسرات طازجة',
    storefrontDescription: 'أجود أنواع البهارات المطحونة طازجًا بالوزن والعبوة.',
    categories: ['بهارات', 'أعشاب', 'مكسرات', 'عسل وزيوت', 'حبوب وبقول'],
    units: ['كيلو', 'نصف كيلو', 'ربع كيلو', 'جرام', 'عبوة'],
    products: [
      {
        name: 'حبهان هندي فاخر',
        cat: 'بهارات',
        unit: 'كيلو',
        price: 1450,
        cost: 1180,
        stock: 3.5,
        min: 2,
        barcode: '8221003001',
      },
      {
        name: 'كمون بلدي مطحون طازج',
        cat: 'بهارات',
        unit: 'كيلو',
        price: 380,
        cost: 295,
        stock: 12.5,
        min: 5,
        barcode: '8221003002',
      },
      {
        name: 'كركم هندي أصلي',
        cat: 'بهارات',
        unit: 'كيلو',
        price: 260,
        cost: 190,
        stock: 8,
        min: 4,
        barcode: '8221003003',
      },
      {
        name: 'لوز أمريكي ني',
        cat: 'مكسرات',
        unit: 'كيلو',
        price: 540,
        cost: 440,
        stock: 6.25,
        min: 4,
        barcode: '8221003004',
      },
      {
        name: 'عين جمل فاخر',
        cat: 'مكسرات',
        unit: 'كيلو',
        price: 620,
        cost: 510,
        stock: 2.5,
        min: 4,
        barcode: '8221003005',
      },
      {
        name: 'عسل نحل سدر جبلي 500 جم',
        cat: 'عسل وزيوت',
        unit: 'عبوة',
        price: 420,
        cost: 310,
        stock: 14,
        min: 5,
        barcode: '8221003006',
      },
      {
        name: 'زيت زيتون بكر ممتاز 500 مل',
        cat: 'عسل وزيوت',
        unit: 'عبوة',
        price: 290,
        cost: 225,
        stock: 11,
        min: 5,
        barcode: '8221003007',
      },
      {
        name: 'زعفران إيراني أصلي (جرام)',
        cat: 'بهارات',
        unit: 'جرام',
        price: 145,
        cost: 105,
        stock: 40,
        min: 15,
        barcode: '8221003008',
      },
      {
        name: 'ينسون وكراوية عضوي',
        cat: 'أعشاب',
        unit: 'كيلو',
        price: 190,
        cost: 135,
        stock: 16,
        min: 5,
        barcode: '8221003009',
      },
      {
        name: 'فلفل أسود حب فيتنامي',
        cat: 'بهارات',
        unit: 'كيلو',
        price: 460,
        cost: 370,
        stock: 4,
        min: 5,
        barcode: '8221003010',
      },
    ],
    customers: [
      { name: 'الحاج سيد عبد الله', phone: '01512345601', points: 420, balance: 0 },
      { name: 'أمل فؤاد', phone: '01512345602', points: 185, balance: 310 },
      { name: 'مطعم النخيل (جملة)', phone: '01512345603', points: 510, balance: 1450 },
    ],
    suppliers: [
      { name: 'مستوردو الشرق للعطارة', phone: '01522334401' },
      { name: 'مناحل الواحة الطبيعية', phone: '01522334402' },
    ],
    bundleTitle: 'باقة توابل المطبخ الملكية',
    bundleDesc: 'كمون بلدي + كركم هندي + فلفل أسود + ينسون عضوي',
    bundlePick: [1, 2, 9, 8],
    bundlePrice: 1120,
    couponCode: 'SPICE50',
    couponTitle: 'خصم 50 جنيه على الطلبات فوق 500',
  },
  retail_electronics: {
    businessName: 'تيك آند ستايل — عرض تجريبي',
    businessType: 'hypermarket',
    businessSize: 'single_large',
    salesModes: ['piece', 'retail', 'wholesale', 'delivery'],
    currency: 'جنيه',
    brandColor: '#059669',
    storefrontTitle: 'إكسسوارات أصلية وملابس عصرية بضمان',
    storefrontDescription: 'منتجات مختارة بعناية مع استبدال مرن وشحن سريع.',
    categories: ['سماعات وصوت', 'شواحن وكابلات', 'أزياء رجالي', 'أزياء حريمي', 'ساعات ذكية'],
    units: ['قطعة', 'علبة', 'طقم'],
    products: [
      {
        name: 'سماعة لاسلكية ANC Pro',
        cat: 'سماعات وصوت',
        unit: 'علبة',
        price: 1850,
        cost: 1320,
        stock: 12,
        min: 4,
        barcode: '9221004001',
      },
      {
        name: 'شاحن سريع GaN 65W',
        cat: 'شواحن وكابلات',
        unit: 'علبة',
        price: 920,
        cost: 640,
        stock: 19,
        min: 6,
        barcode: '9221004002',
      },
      {
        name: 'كابل Type-C مجدول 2 متر',
        cat: 'شواحن وكابلات',
        unit: 'قطعة',
        price: 240,
        cost: 130,
        stock: 45,
        min: 15,
        barcode: '9221004003',
      },
      {
        name: 'باور بانك 20,000mAh',
        cat: 'شواحن وكابلات',
        unit: 'علبة',
        price: 1450,
        cost: 1080,
        stock: 5,
        min: 6,
        barcode: '9221004004',
      },
      {
        name: 'ساعة ذكية Series Fit',
        cat: 'ساعات ذكية',
        unit: 'علبة',
        price: 2650,
        cost: 1980,
        stock: 8,
        min: 3,
        barcode: '9221004005',
      },
      {
        name: 'تيشيرت قطن أوفر سايز',
        cat: 'أزياء رجالي',
        unit: 'قطعة',
        price: 480,
        cost: 290,
        stock: 34,
        min: 10,
        barcode: '9221004006',
      },
      {
        name: 'هودي شتوي مبطن',
        cat: 'أزياء رجالي',
        unit: 'قطعة',
        price: 890,
        cost: 560,
        stock: 14,
        min: 8,
        barcode: '9221004007',
      },
      {
        name: 'شنطة يد جلد عملية',
        cat: 'أزياء حريمي',
        unit: 'قطعة',
        price: 1150,
        cost: 740,
        stock: 9,
        min: 4,
        barcode: '9221004008',
      },
    ],
    customers: [
      { name: 'كريم عادل', phone: '01099887701', points: 450, balance: 0 },
      { name: 'ريم ناصر', phone: '01099887702', points: 260, balance: 600 },
      { name: 'طارق شريف', phone: '01099887703', points: 120, balance: 0 },
    ],
    suppliers: [
      { name: 'موزع إكسسوارات التكنولوجيا الحديثة', phone: '01022334401' },
      { name: 'مصنع النيل للملابس الجاهزة', phone: '01022334402' },
    ],
    bundleTitle: 'باقة الطاقة الكاملة',
    bundleDesc: 'شاحن GaN 65W + كابل Type-C + باور بانك 20,000mAh',
    bundlePick: [1, 2, 3],
    bundlePrice: 2299,
    couponCode: 'TECH200',
    couponTitle: 'خصم 200 جنيه على الطلبات فوق 2000',
  },
};

export function loadDemoProfile(data, profileKey = 'supermarket') {
  const tpl = PROFILES[profileKey] || PROFILES.supermarket;
  ensureCommerce(data);

  // Preserve admin & meta secrets so session never logs out
  data.settings.businessName = tpl.businessName;
  data.settings.businessType = tpl.businessType;
  data.settings.businessSize = tpl.businessSize;
  data.settings.salesModes = [...tpl.salesModes];
  data.settings.currency = tpl.currency;
  data.settings.brandColor = tpl.brandColor;
  data.settings.storefrontTitle = tpl.storefrontTitle;
  data.settings.storefrontDescription = tpl.storefrontDescription;
  data.settings.storefrontEnabled = true;
  data.settings.storefrontShowStock = true;
  data.settings.whatsappNumber = '201000000000';
  data.settings.phone = '01000000000';
  data.settings.address = 'القاهرة — شارع التحرير، الدور الأرضي';
  data.settings.taxId = '482-910-335';
  data.settings.taxRate = 14;
  data.settings.taxIncluded = true;
  data.settings.loyaltyOn = true;
  data.settings.loyaltyEarnEvery = 20;
  data.settings.loyaltyPointValue = 0.5;
  data.settings.categories = [...tpl.categories];
  data.settings.units = [...tpl.units];
  data.settings.nextSale = 1001;
  data.settings.nextPo = 2001;
  data.settings.nextOrderNo = 3001;

  // Fresh realistic collections
  data.products = tpl.products.map((p, i) => ({
    id: crypto.randomUUID(),
    name: p.name,
    sku: `SKU-${100 + i}`,
    barcode: p.barcode,
    category: p.cat,
    unit: p.unit,
    price: p.price,
    cost: p.cost,
    stock: p.stock,
    minStock: p.min,
    active: true,
    public: true,
    description: `${p.name} — جودة عالية وسعر منافس ومتاح للتسليم الفوري.`,
    imageUrl: '',
    createdAt: daysAgoIso(45),
  }));

  const customers = tpl.customers.map((c, idx) => ({
    id: crypto.randomUUID(),
    code: `CUS-${idx + 1}`,
    loyaltyCode: makeLoyaltyCode('LY'),
    type: 'customer',
    name: c.name,
    phone: c.phone,
    email: '',
    address: 'القاهرة',
    openingBalance: c.balance,
    balance: c.balance,
    points: c.points,
    creditLimit: 5000,
    active: true,
    createdAt: daysAgoIso(idx === 0 ? 55 : 15 + idx * 8),
  }));
  const suppliers = tpl.suppliers.map((s, idx) => ({
    id: crypto.randomUUID(),
    code: `SUP-${idx + 1}`,
    type: 'supplier',
    name: s.name,
    phone: s.phone,
    email: '',
    address: 'المنطقة الصناعية',
    openingBalance: idx === 0 ? 1800 : 0,
    balance: idx === 0 ? 1800 : 0,
    creditLimit: 0,
    active: true,
    createdAt: daysAgoIso(60),
  }));
  data.parties = [...customers, ...suppliers];
  data.moves = [];
  data.sales = [];
  data.expenses = [];
  data.orders = [];
  data.ratings = [];
  data.purchaseOrders = [];
  data.purchaseBills = [];
  data.journalEntries = [];
  data.ledgerEntries = [];
  data.accounts = [];
  data.interactions = [];
  data.seq = { party_customer: customers.length, party_supplier: suppliers.length };

  // 30 days of realistic sales
  const methods = ['cash', 'cash', 'card', 'wallet'];
  for (let d = 29; d >= 0; d--) {
    const count = d === 0 ? 6 : 2 + Math.floor(Math.random() * 4);
    for (let k = 0; k < count; k++) {
      const cust = Math.random() < 0.65 ? customers[Math.floor(Math.random() * customers.length)] : null;
      const numLines = 1 + Math.floor(Math.random() * 3);
      const lines = [];
      for (let l = 0; l < numLines; l++) {
        const pr = data.products[Math.floor(Math.random() * data.products.length)];
        const qty = pr.unit === 'كيلو' ? (Math.random() < 0.5 ? 0.5 : 1) : 1 + Math.floor(Math.random() * 2);
        lines.push({ productId: pr.id, name: pr.name, qty, price: pr.price, cost: pr.cost });
      }
      const subtotal = r2(lines.reduce((s, i) => s + i.qty * i.price, 0));
      const discount = Math.random() < 0.25 ? r2(subtotal * 0.05) : 0;
      const base = subtotal - discount;
      const tax = r2(base - base / 1.14);
      const method = methods[Math.floor(Math.random() * methods.length)];
      const sale = {
        id: crypto.randomUUID(),
        no: data.settings.nextSale++,
        items: lines,
        subtotal,
        discount,
        tax,
        total: r2(base),
        method,
        paid: r2(base),
        change: 0,
        creditAmount: 0,
        partyId: cust?.id || null,
        customer: cust?.name || '',
        by: k % 3 === 0 ? 'كاشير 1' : 'owner',
        at: daysAgoIso(d, 10 + Math.floor(Math.random() * 11)),
        refunded: false,
        refundedAt: null,
        receiptToken: crypto.randomBytes(12).toString('base64url'),
      };
      data.sales.push(sale);
    }
  }

  // Expenses mapped to real chart-of-accounts codes within current month for realistic P&L
  const expCats = [
    ['5120', 'إيجار', 4500],
    ['5140', 'كهرباء ومياه وغاز', 1250],
    ['5130', 'رواتب وأجور', 8500],
    ['5150', 'نقل ومواصلات', 640],
  ];
  data.expenses = expCats.map(([code, name, amount], i) => ({
    id: crypto.randomUUID(),
    no: i + 1,
    category: code,
    categoryName: name,
    amount,
    payee: '',
    note: `مصروف ${name} — الشهر الحالي`,
    method: 'cash',
    at: currentMonthDayIso((i + 1) / (expCats.length + 1)),
    by: 'owner',
    voided: false,
  }));
  data.seq.expense = data.expenses.length;

  // Coupons & Bundles
  data.coupons = [
    {
      id: crypto.randomUUID(),
      code: tpl.couponCode,
      title: tpl.couponTitle,
      type: tpl.couponCode.includes('10') || tpl.couponCode.includes('15') ? 'percent' : 'fixed',
      value: tpl.couponCode.includes('10')
        ? 10
        : tpl.couponCode.includes('15')
          ? 15
          : tpl.couponCode.includes('200')
            ? 200
            : 50,
      minOrder: tpl.couponCode.includes('200') ? 2000 : tpl.couponCode.includes('50') ? 500 : 0,
      maxDiscount: 0,
      maxUses: 100,
      usedCount: 7,
      expiresAt: todayIn(undefined, 30),
      active: true,
      createdAt: daysAgoIso(10),
    },
    {
      id: crypto.randomUUID(),
      code: 'VIP20',
      title: 'خصم خاص لعملاء VIP',
      type: 'percent',
      value: 20,
      minOrder: 300,
      maxDiscount: 250,
      maxUses: 50,
      usedCount: 3,
      expiresAt: todayIn(undefined, 60),
      active: true,
      createdAt: daysAgoIso(7),
    },
  ];

  const bundleItems = tpl.bundlePick
    .map((idx) => data.products[idx])
    .filter(Boolean)
    .map((pr) => ({ productId: pr.id, qty: 1 }));
  data.bundles = bundleItems.length
    ? [
        {
          id: crypto.randomUUID(),
          name: tpl.bundleTitle,
          description: tpl.bundleDesc,
          price: tpl.bundlePrice,
          items: bundleItems,
          active: true,
          createdAt: daysAgoIso(5),
        },
      ]
    : [];

  // Multi-supplier Purchase Orders so price comparison shines immediately!
  const p0 = data.products[0],
    p1 = data.products[1],
    p2 = data.products[2] || data.products[0];
  suppliers.forEach((sup, idx) => {
    const items = [p0, p1, p2].map((pr) => ({
      productId: pr.id,
      name: pr.name,
      qty: 10 + idx * 5,
      receivedQty: 10 + idx * 5,
      unitCost: r2(pr.cost * (idx === 0 ? 0.94 : idx === 1 ? 1.03 : 0.99)),
    }));
    data.purchaseOrders.push({
      id: crypto.randomUUID(),
      no: data.settings.nextPo++,
      supplierId: sup.id,
      supplierName: sup.name,
      supplierPhone: sup.phone,
      status: 'received',
      note: 'توريد تجريبي لمقارنة الأسعار',
      expectedDate: daysAgoIso(12 - idx * 3).slice(0, 10),
      items,
      total: r2(items.reduce((s, i) => s + i.qty * i.unitCost, 0)),
      createdAt: daysAgoIso(14 - idx * 3),
      receivedAt: daysAgoIso(12 - idx * 3),
      by: 'owner',
    });
  });

  // One open PO ready to receive!
  data.purchaseOrders.unshift({
    id: crypto.randomUUID(),
    no: data.settings.nextPo++,
    supplierId: suppliers[0].id,
    supplierName: suppliers[0].name,
    supplierPhone: suppliers[0].phone,
    status: 'sent',
    note: 'طلب إعادة تموين الأصناف التي قاربت على النفاد',
    expectedDate: todayIn(undefined, 2),
    items: [
      { productId: p0.id, name: p0.name, qty: 20, receivedQty: 0, unitCost: r2(p0.cost * 0.95) },
      { productId: p2.id, name: p2.name, qty: 25, receivedQty: 0, unitCost: r2(p2.cost * 0.96) },
    ],
    total: r2(20 * p0.cost * 0.95 + 25 * p2.cost * 0.96),
    createdAt: daysAgoIso(1),
    receivedAt: null,
    by: 'owner',
  });

  // Sample online storefront order with tracking link
  data.orders = [
    {
      id: crypto.randomUUID(),
      no: data.settings.nextOrderNo++,
      trackingCode: 'DK-DEMO1',
      trackingToken: 'demo-track-token-01',
      source: 'storefront',
      status: 'preparing',
      customerName: customers[0].name,
      phone: customers[0].phone,
      address: 'المعادي — شارع 9، عمارة 14',
      note: 'الاتصال قبل الوصول بـ 10 دقائق',
      items: [
        { productId: p0.id, name: p0.name, qty: 1, price: p0.price },
        { productId: p1.id, name: p1.name, qty: 2, price: p1.price },
      ],
      subtotal: r2(p0.price + 2 * p1.price),
      discount: 0,
      couponCode: '',
      deliveryFee: 25,
      total: r2(p0.price + 2 * p1.price + 25),
      createdAt: daysAgoIso(0, 12),
      history: [
        { status: 'new', at: daysAgoIso(0, 11), note: 'تم استلام الطلب من المتجر الإلكتروني' },
        { status: 'preparing', at: daysAgoIso(0, 12), note: 'جارٍ تجهيز الطلب وتغليفه' },
      ],
    },
  ];

  // Sample customer ratings
  const latestSales = data.sales.slice(-5);
  const sampleComments = [
    'خدمة ممتازة وسرعة في الكاشير!',
    'جودة المنتجات رائعة جدًا وتغليف مرتب.',
    'أسعار ممتازة وموظفون متعاونون.',
    'تجربة سهلة وإيصال رقمي واضح.',
  ];
  data.ratings = latestSales.slice(0, 4).map((s, i) => ({
    id: crypto.randomUUID(),
    saleId: s.id,
    saleNo: s.no,
    customer: s.customer || customers[i % customers.length].name,
    stars: i === 2 ? 4 : 5,
    comment: sampleComments[i],
    at: s.at,
  }));

  // Sample restaurant tables/menu if restaurant profile
  if (tpl.restaurant) {
    data.restaurant ||= { tables: [], menu: [], recipes: [], orders: [], nextOrderNumber: 1 };
    data.restaurant.tables = [
      {
        id: crypto.randomUUID(),
        name: 'طاولة 1',
        seats: 4,
        zone: 'الصالة الرئيسية',
        active: true,
        status: 'available',
      },
      { id: crypto.randomUUID(), name: 'طاولة 2', seats: 2, zone: 'الواجهة', active: true, status: 'occupied' },
      { id: crypto.randomUUID(), name: 'طاولة 3', seats: 6, zone: 'العائلات', active: true, status: 'available' },
      { id: crypto.randomUUID(), name: 'طاولة 4', seats: 4, zone: 'الحديقة', active: true, status: 'available' },
    ];
    data.restaurant.menu = data.products.slice(0, 8).map((pr) => ({
      id: crypto.randomUUID(),
      name: pr.name,
      category: pr.category,
      price: pr.price,
      active: true,
    }));
  }

  return {
    profile: profileKey,
    businessName: tpl.businessName,
    products: data.products.length,
    sales: data.sales.length,
    customers: customers.length,
    suppliers: suppliers.length,
    coupons: data.coupons.length,
    bundles: data.bundles.length,
    purchaseOrders: data.purchaseOrders.length,
  };
}

/**
 * Rebuild balanced double-entry accounting books for a freshly loaded demo profile
 * so dashboard KPIs (month sales, net profit, treasury, AR/AP, inventory) match sales & expenses.
 */
export function syncDemoBooks(data, books) {
  data.journalEntries = [];
  data.ledgerEntries = [];
  data.accounts = [];
  data.booksEnabledAt = new Date().toISOString();
  data.seq = {
    ...(data.seq || {}),
    journal: 0,
    expense: data.expenses.length,
    party_customer: data.parties.filter((p) => p.type === 'customer').length,
    party_supplier: data.parties.filter((p) => p.type === 'supplier').length,
  };
  books.ensure();

  const endingInvValue = r2(data.products.reduce((s, p) => s + (Number(p.stock) || 0) * (Number(p.cost) || 0), 0));
  const totalSalesCogs = r2(
    data.sales.reduce((s, sale) => s + (sale.refunded ? 0 : computeItemsCost(sale.items || [])), 0)
  );
  const openingInvValue = r2(endingInvValue + totalSalesCogs);
  const openingAr = r2(
    data.parties.filter((p) => p.type === 'customer').reduce((s, p) => s + (Number(p.balance) || 0), 0)
  );
  const openingAp = r2(
    data.parties.filter((p) => p.type === 'supplier').reduce((s, p) => s + (Number(p.balance) || 0), 0)
  );
  const openingCash = 25000;
  const openingBank = 15000;

  /** @type {Array<{ accountCode: string, debit?: number, credit?: number }>} */
  const openingLines = [
    { accountCode: '1010', debit: openingCash },
    { accountCode: '1020', debit: openingBank },
  ];
  if (openingInvValue > 0) openingLines.push({ accountCode: '1140', debit: openingInvValue });
  if (openingAr > 0) openingLines.push({ accountCode: '1120', debit: openingAr });
  if (openingAp > 0) openingLines.push({ accountCode: '2010', credit: openingAp });
  const totalDebits = r2(openingLines.reduce((s, l) => s + (l.debit || 0), 0));
  const totalCredits = r2(openingLines.reduce((s, l) => s + (l.credit || 0), 0));
  const capital = r2(totalDebits - totalCredits);
  if (capital > 0) openingLines.push({ accountCode: '3010', credit: capital });
  else if (capital < 0) openingLines.push({ accountCode: '3010', debit: -capital });

  const openDate = daysAgoIso(35, 9);
  const openJournal = books.post({
    ref: 'demo:opening',
    type: 'opening',
    memo: 'أرصدة افتتاحية — بيانات تجريبية',
    at: openDate,
    by: 'system',
    lines: openingLines,
  });

  // Record matching sub-ledger opening entries without altering party.balance
  for (const p of data.parties) {
    const bal = r2(Number(p.balance) || 0);
    if (!bal) continue;
    data.ledgerEntries.unshift({
      id: crypto.randomUUID(),
      partyId: p.id,
      kind: 'opening',
      amount: Math.abs(bal),
      delta: bal,
      balanceAfter: bal,
      ref: p.code || '',
      note: 'رصيد افتتاحي',
      by: 'system',
      at: openDate,
      journalNo: openJournal?.no || null,
    });
  }

  for (const sale of data.sales) {
    if (!sale.refunded) books.postSale(sale, sale.by || 'owner');
  }

  for (const ex of data.expenses) {
    if (ex.voided) continue;
    const j = books.post({
      ref: 'exp:' + ex.id,
      type: 'expense',
      memo: `مصروف: ${ex.categoryName || ex.category}`,
      docNo: ex.no || null,
      by: ex.by || 'owner',
      at: ex.at,
      lines: [
        { accountCode: ex.category, debit: ex.amount },
        { accountCode: ex.method === 'bank' ? '1020' : '1010', credit: ex.amount },
      ],
    });
    if (j) ex.journalNo = j.no;
  }

  return books.health();
}
