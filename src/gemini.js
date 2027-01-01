// Server-side Gemini AI assistant client for Dukkan ERP (uses Interactions API).
// @google/genai is imported lazily so standalone desktop builds run with zero external npm dependencies.

let cachedClient = null;
let cachedKey = '';

async function getAiClient(env = process.env) {
  const apiKey = env.GEMINI_API_KEY || '';
  if (!apiKey) return null;
  if (!cachedClient || cachedKey !== apiKey) {
    let GoogleGenAI;
    try {
      ({ GoogleGenAI } = await import('@google/genai'));
    } catch {
      throw Object.assign(new Error('حزمة @google/genai غير متوفرة في هذا الإصدار المحلي'), { status: 503, code: 'no_sdk' });
    }
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

export function isGeminiConfigured(env = process.env) {
  return Boolean(env.GEMINI_API_KEY);
}

export async function askGemini({ question, snap, env = process.env }) {
  const ai = await getAiClient(env);
  if (!ai) {
    throw Object.assign(new Error('GEMINI_API_KEY is not configured on the server'), { status: 503, code: 'no_key' });
  }
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    store: false,
    system_instruction: [
      'أنت مستشار أعمال ذكي وعملي لصاحب محل ونشاط تجاري يستخدم نظام دكان ERP.',
      'أجب باللغة العربية الواضحة والمبسطة، وباختصار منظم في نقاط عملية قصيرة.',
      'اعتمد فقط على بيانات المتجر المرفقة في الرسالة ولا تخترع أرقامًا غير موجودة.',
      'عند تقديم توصيات، اذكر الرقم أو الصنف أو العميل المحدد والخطوة العملية التالية (مثل كمية الشراء المقترحة أو نوع العرض).',
      'إذا كانت المعلومة غير موجودة في البيانات، صرّح بذلك بوضوح.',
    ].join('\n'),
    input: `ملخص بيانات المتجر (JSON):\n${JSON.stringify(snap)}\n\nسؤال المالك:\n${String(question || '').slice(0, 600)}`,
  });
  const text = interaction.output_text?.trim();
  if (!text) {
    throw Object.assign(new Error('لم يُرجع نموذج الذكاء الاصطناعي نصًا'), { status: 502 });
  }
  return text;
}
