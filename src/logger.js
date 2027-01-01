// Zero-dependency structured JSON logger with request-ID correlation and PII/secret redaction.
import crypto from 'node:crypto';

const REDACTED = '[REDACTED]';
const SENSITIVE_KEY_RE =
  /pass(word|code|phrase)?|secret|token|cookie|authorization|api[-_]?key|hmac|signature|credential|private[-_]?key|pinhash/i;
const PHONE_KEY_RE = /^(phone|mobile|whatsapp|from|to|ownerphone|customerphone)$/i;
const EGYPT_PHONE_RE = /(?:\+?20|0020|0)1[0125]\d{8}/g;
const INTL_PHONE_RE = /\+\d{9,15}/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;

export function maskPhone(raw) {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  if (digits.length < 6) return REDACTED;
  return `***${digits.slice(-4)}`;
}

export function sanitizeString(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(BEARER_RE, `Bearer ${REDACTED}`)
    .replace(EGYPT_PHONE_RE, (m) => maskPhone(m))
    .replace(INTL_PHONE_RE, (m) => maskPhone(m));
}

export function redactSensitive(input, depth = 0, seen = new WeakSet()) {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return sanitizeString(input);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (input instanceof Error) {
    const code = /** @type {{ code?: unknown }} */ (input).code;
    return {
      name: input.name,
      message: sanitizeString(input.message),
      ...(code ? { code } : {}),
    };
  }
  if (typeof input !== 'object') return String(input);
  if (depth >= 4) return '[TRUNCATED]';
  if (seen.has(input)) return '[CIRCULAR]';
  seen.add(input);

  if (Array.isArray(input)) {
    return input.slice(0, 50).map((item) => redactSensitive(item, depth + 1, seen));
  }

  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = REDACTED;
    } else if (PHONE_KEY_RE.test(k) && typeof v === 'string') {
      out[k] = maskPhone(v);
    } else {
      out[k] = redactSensitive(v, depth + 1, seen);
    }
  }
  return out;
}

export function generateRequestId(headerValue) {
  const raw = String(headerValue || '').trim();
  if (raw && /^[A-Za-z0-9._-]{6,64}$/.test(raw)) return raw;
  return crypto.randomUUID();
}

export function createLogger({ service = 'dukkan-erp', write = (line) => console.log(line) } = {}) {
  function emit(level, event, fields = {}) {
    const safeFields = redactSensitive(fields);
    const entry = {
      ts: new Date().toISOString(),
      level,
      service,
      event: String(event || 'log'),
      ...(safeFields && typeof safeFields === 'object' && !Array.isArray(safeFields)
        ? safeFields
        : { data: safeFields }),
    };
    write(JSON.stringify(entry));
    return entry;
  }

  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
}
