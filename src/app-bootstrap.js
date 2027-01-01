// Default shop state, business-type category/unit presets, and shared sanitization helpers.
import crypto from 'node:crypto';

export const clean = (s, n = 200) =>
  String(s ?? '')
    .trim()
    .slice(0, n);
export const normDigits = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export const PROFILE_DEFAULTS = {
  pharmacy: {
    categories: ['أدوية', 'مستلزمات طبية', 'عناية شخصية', 'أطفال', 'مكملات'],
    units: ['علبة', 'شريط', 'زجاجة', 'أمبول', 'قطعة'],
  },
  clothing: {
    categories: ['رجالي', 'حريمي', 'أطفال', 'أحذية', 'إكسسوارات'],
    units: ['قطعة', 'طقم', 'زوج', 'دستة'],
  },
  electronics: {
    categories: ['موبايلات', 'إكسسوارات', 'أجهزة منزلية', 'قطع غيار', 'صيانة'],
    units: ['قطعة', 'علبة', 'طقم'],
  },
  hardware: {
    categories: ['أدوات', 'سباكة', 'كهرباء', 'دهانات', 'مواد بناء'],
    units: ['قطعة', 'علبة', 'متر', 'كيلو', 'شوال', 'لفة'],
  },
  bookshop: {
    categories: ['أدوات مدرسية', 'كتب', 'أدوات مكتبية', 'ألعاب', 'هدايا'],
    units: ['قطعة', 'دستة', 'علبة', 'رزمة'],
  },
  auto_parts: {
    categories: ['موتور', 'فرامل', 'كهرباء', 'زيوت وفلاتر', 'إكسسوارات'],
    units: ['قطعة', 'طقم', 'علبة', 'لتر'],
  },
  spice_shop: {
    categories: ['بهارات', 'أعشاب', 'حبوب وبقول', 'مكسرات', 'زيوت', 'عطارة متنوعة'],
    units: ['جرام', 'كيلو', 'نصف كيلو', 'ربع كيلو', 'عبوة', 'قطعة'],
  },
  mini_market: {
    categories: ['بقالة', 'مشروبات', 'ألبان', 'منظفات', 'سناكس', 'معلبات'],
    units: ['قطعة', 'عبوة', 'كرتونة', 'كيلو', 'لتر'],
  },
  supermarket: {
    categories: ['بقالة', 'خضروات وفاكهة', 'لحوم ودواجن', 'ألبان', 'مجمدات', 'منظفات', 'مشروبات', 'عناية شخصية'],
    units: ['قطعة', 'عبوة', 'كرتونة', 'كيلو', 'جرام', 'لتر'],
  },
  hypermarket: {
    categories: ['مواد غذائية', 'خضروات وفاكهة', 'لحوم', 'أجهزة', 'ملابس', 'منزل', 'منظفات', 'عناية شخصية'],
    units: ['قطعة', 'عبوة', 'كرتونة', 'كيلو', 'جرام', 'لتر', 'متر'],
  },
  wholesale: {
    categories: ['جملة مواد غذائية', 'توزيع', 'مخزون', 'عبوات'],
    units: ['قطعة', 'دستة', 'كرتونة', 'شوال', 'كيلو', 'طن'],
  },
  retail_wholesale: {
    categories: ['قطاعي', 'جملة', 'مواد غذائية', 'متنوع'],
    units: ['قطعة', 'دستة', 'كرتونة', 'كيلو', 'جرام', 'لتر'],
  },
  restaurant: {
    categories: ['وجبات', 'مقبلات', 'مشروبات', 'حلويات', 'إضافات'],
    units: ['طبق', 'وجبة', 'قطعة', 'كوب', 'لتر', 'جرام'],
  },
  cafe: {
    categories: ['قهوة', 'مشروبات ساخنة', 'مشروبات باردة', 'حلويات', 'مخبوزات', 'إضافات'],
    units: ['كوب', 'حجم صغير', 'حجم وسط', 'حجم كبير', 'قطعة', 'جرام'],
  },
};

export function passwordProblem(pw) {
  const s = String(pw || '');
  if (s.length < 8) return 'Password must be at least 8 characters';
  if (/^(.)\1+$/.test(s) || ['password', 'qwertyui', 'qwerty123'].includes(s.toLowerCase())) {
    return 'Password is too easy to guess';
  }
  return '';
}

export function defaultData(lang = 'ar') {
  return {
    version: 1,
    meta: { secret: crypto.randomBytes(32).toString('hex'), createdAt: new Date().toISOString() },
    admin: null,
    settings: {
      businessName: '',
      businessType: 'general',
      businessSize: 'single_large',
      salesModes: ['piece', 'weight', 'wholesale'],
      phone: '',
      address: '',
      lang,
      currency: lang === 'ar' ? 'جنيه' : 'USD',
      timezone: '',
      taxRate: 0,
      taxIncluded: true,
      footer:
        lang === 'ar'
          ? 'شكراً لزيارتكم 🌟 الاستبدال خلال 14 يوم بالفاتورة.'
          : 'Thank you for shopping with us 🌟 Exchanges within 14 days with this receipt.',
      categories: lang === 'ar' ? ['عام'] : ['General'],
      units: lang === 'ar' ? ['قطعة', 'كيلو', 'علبة', 'كرتونة'] : ['piece', 'kg', 'box', 'carton'],
      nextSale: 1,
      staffPin: '',
      allowNegative: false,
      webhookUrl: '',
      whatsappNumber: '',
      storefrontTitle: '',
      storefrontDescription: '',
      storefrontEnabled: true,
      storefrontShowStock: false,
      brandLogo: '',
      brandColor: '#059669',
      hookKey: crypto.randomBytes(12).toString('hex'),
    },
    products: [],
    sales: [],
    moves: [],
    processedOrders: [],
    auditLogs: [],
    shifts: [],
    warehouses: [],
    transfers: [],
    parties: [],
    ledgerEntries: [],
    batches: [],
    syncEvents: [],
    syncDevices: [],
    syncCursor: 0,
    whatsappMessages: [],
    etaQueue: [],
    etaMeta: { lastUuid: '', lastSubmissionAt: null, mode: 'sandbox' },
    sessions: [],
  };
}
