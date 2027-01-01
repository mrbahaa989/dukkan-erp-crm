// Safe private storage for manual transfer proof images (InstaPay / Vodafone Cash / Bank).
// Validates actual magic bytes (PNG/JPEG/WebP only), enforces 3 MB max, stores outside public/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MAX_PROOF_BYTES = 3 * 1024 * 1024;

export function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF'
    && buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export function createProofStore(dataDir) {
  const rootDir = path.resolve(dataDir, 'saas-proofs');

  function safePath(filename) {
    const clean = path.basename(String(filename || ''));
    if (!/^[a-f0-9-]{16,40}\.(png|jpg|webp)$/i.test(clean)) return null;
    const resolved = path.resolve(rootDir, clean);
    if (!resolved.startsWith(rootDir + path.sep)) return null;
    return { filename: clean, resolved };
  }

  return {
    rootDir,

    saveBase64(dataUrlOrBase64) {
      const raw = String(dataUrlOrBase64 || '').trim();
      if (!raw) return { ok: false, error: 'صورة الإيصال مطلوبة.' };
      const b64 = raw.includes(',') ? raw.split(',')[1] : raw;
      if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) {
        return { ok: false, error: 'صيغة الصورة غير صالحة.' };
      }
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length) return { ok: false, error: 'ملف الصورة فارغ.' };
      if (buf.length > MAX_PROOF_BYTES) {
        return { ok: false, error: 'حجم صورة الإيصال يجب ألا يتجاوز 3 ميجابايت.' };
      }
      const detected = detectImageType(buf);
      if (!detected) {
        return { ok: false, error: 'يُقبل فقط صور PNG أو JPG أو WebP حقيقية.' };
      }
      fs.mkdirSync(rootDir, { recursive: true });
      const filename = `${crypto.randomUUID()}.${detected.ext}`;
      const target = safePath(filename);
      fs.writeFileSync(target.resolved, buf, { mode: 0o600 });
      return { ok: true, filename: target.filename, mime: detected.mime, size: buf.length };
    },

    read(filename) {
      const target = safePath(filename);
      if (!target || !fs.existsSync(target.resolved)) return null;
      const ext = path.extname(target.filename).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return { buf: fs.readFileSync(target.resolved), mime, filename: target.filename };
    },

    remove(filename) {
      const target = safePath(filename);
      if (!target) return false;
      try { fs.rmSync(target.resolved, { force: true }); return true; } catch { return false; }
    },
  };
}
