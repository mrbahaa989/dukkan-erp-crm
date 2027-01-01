// Admin, team/users, backup/restore, licensing, settings, AI, notifications,
// sync transport, and hardware diagnostic routes extracted from app.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { send, readJson } from './http.js';
import { hashPasswordAsync, verifyPassword, verifyPasswordAsync } from './auth.js';
import { licenseState, readKey, ensureLicenseMeta, verifyRemoteLicense } from './license.js';
import { PERMS, ROLES } from './permissions.js';
import { ensureAuditAndShifts, recordAudit } from './audit-shifts.js';
import {
  ensureSyncState, acceptSyncBatch, pullSyncEvents, applyPendingSyncEvents,
  registerSyncDevice, listSyncDevices, revokeSyncDevice,
  createPairingCode, listActivePairingCodes, revokePairingCode,
  listSyncQueue, resolveSyncConflict, computeBranchesSummary,
} from './sync-protocol.js';
import { qrSvg } from './qr-svg.js';
import { resolveNetworkInfo } from './lan.js';
import { forecast, anomalies, actions, ruleAnswer, snapshot } from './insights.js';
import { askGemini, isGeminiConfigured } from './gemini.js';
import { normalizeWhatsAppRecipient, buildWhatsAppTextPayload } from './whatsapp.js';
import { DEFAULT_SCALE_CONFIG, parseScaleBarcode } from './scale-barcode.js';
import { buildEscPosTestTicket } from './escpos.js';
import { round2 } from './money.js';
import { getRepByActor } from './field-reps.js';
import { assertRepDeviceAllowed } from './rep-security.js';
import { verifySnapshot, resolveSafeBackupPath, BACKUP_RETENTION_DAYS } from './backups-helper.js';

export function createAdminHandlers(ctx) {
  const {
    data, dataDir, store, env, clean, normDigits, isUrl, save, flush,
    newSession, currentSession, actorInfo, pruneSessions, revokeUserSessions, revokeAllSessions,
    today, notify, books, writeBackup, backupDirPath, listBackups,
  } = ctx;

  const pinProblem = (pin, selfId = null) => {
    if (!/^\d{4,8}$/.test(pin)) return 'الرقم السري لازم يكون من 4 لـ 8 أرقام';
    if (verifyPassword(pin, data.admin) || (data.meta.staffPinHash && verifyPassword(pin, data.meta.staffPinHash))) return 'الرقم ده مستخدم، اختار رقم تاني';
    if (data.users.some((u) => u.id !== selfId && u.active !== false && verifyPassword(pin, u.pin))) return 'الرقم ده مستخدم عند موظف تاني';
    return null;
  };

  const publicUser = (u) => ({
    id: u.id, name: u.name, role: u.role, roleLabel: ROLES[u.role]?.label || 'مخصص',
    perms: u.perms, warehouseId: u.warehouseId || '', active: u.active !== false, createdAt: u.createdAt,
  });

  return async function handleAdmin(req, res, url, p, method, who) {
    const owner = who === 'owner';
    const ownerOnly = () => send(res, 403, { error: 'Only the owner can do this' });
    const s = data.settings;
    let m;

    // ---- WhatsApp outbound inbox routes ----
    if (p === '/api/whatsapp/messages' && method === 'GET') {
      if (!owner) return send(res, 403, { error: 'Owner access required' });
      const messages = [...data.whatsappMessages].sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
      return send(res, 200, {
        messages,
        optOutCount: Array.isArray(data.whatsappOptOuts) ? data.whatsappOptOuts.length : 0,
        configured: Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.META_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN),
      });
    }
    if (p === '/api/whatsapp/send' && method === 'POST') {
      if (!owner) return send(res, 403, { error: 'Owner access required' });
      if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_GRAPH_API_VERSION) {
        return send(res, 503, { error: 'اضبط WHATSAPP_ACCESS_TOKEN وWHATSAPP_PHONE_NUMBER_ID وWHATSAPP_GRAPH_API_VERSION على الخادم أولاً.' });
      }
      const body = await readJson(req);
      const to = normalizeWhatsAppRecipient(body.to);
      const text = String(body.text || '').trim();
      if (!to) return send(res, 400, { error: 'رقم العميل غير صحيح. استخدم الصيغة الدولية بدون +.' });
      if (!text || text.length > 4096) return send(res, 400, { error: 'الرسالة مطلوبة وبحد أقصى 4096 حرفًا.' });
      const optedOut = Array.isArray(data.whatsappOptOuts) && data.whatsappOptOuts.some((x) => normalizeWhatsAppRecipient(x) === to);
      if (optedOut) {
        return send(res, 403, { error: 'هذا الرقم ألغى الاشتراك في رسائل واتساب ولا يمكن مراسلته.', code: 'whatsapp_opted_out' });
      }
      const endpoint = `https://graph.facebook.com/${encodeURIComponent(env.WHATSAPP_GRAPH_API_VERSION)}/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify(buildWhatsAppTextPayload(to, text)),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return send(res, 502, { error: 'تعذر إرسال رسالة واتساب من Meta.', details: result.error?.message || `HTTP ${response.status}` });
      const messageId = result.messages?.[0]?.id || crypto.randomUUID();
      data.whatsappMessages.push({ id: messageId, to, text, direction: 'outbound', status: 'accepted', createdAt: new Date().toISOString() });
      save();
      return send(res, 200, { ok: true, messageId, status: 'accepted' });
    }

    // ---- Multi-device & Cashier sync transport ----
    if (p.startsWith('/api/sync/')) {
      const perms = Array.isArray(req.perms) ? req.perms : (owner ? Object.keys(PERMS) : []);
      // A verified rep phone may push its own offline queue (checked below), nothing else.
      const canSync = owner || perms.includes('sell') || Boolean(req.repDevice && p === '/api/sync/push');

      if (p === '/api/sync/devices' && method === 'GET') {
        if (!owner) return ownerOnly();
        return send(res, 200, { devices: listSyncDevices(data) });
      }
      if (p === '/api/sync/devices' && method === 'POST') {
        if (!owner) return ownerOnly();
        const body = await readJson(req);
        const role = ROLES[body.role] ? body.role : 'cashier';
        const devPerms = Array.isArray(body.perms)
          ? body.perms.filter((x) => PERMS[x])
          : ROLES[role].perms;
        const created = registerSyncDevice(data, {
          deviceId: body.deviceId,
          label: body.label,
          role,
          perms: devPerms,
          warehouseId: body.warehouseId || '',
          createdBy: req.actor || 'owner',
        });
        if (!created.ok) return send(res, 400, { error: created.error });
        recordAudit(data, { action: 'sync.device.pair', entity: 'syncDevice', entityId: created.device.id, actor: req.actor || 'owner', after: { label: created.device.label, role, warehouseId: created.device.warehouseId || null, perms: created.device.perms } });
        save();
        return send(res, 201, created);
      }
      if (p === '/api/sync/pair/codes' && method === 'GET') {
        if (!owner) return ownerOnly();
        return send(res, 200, { codes: listActivePairingCodes(data) });
      }
      if (p === '/api/sync/pair/code' && method === 'POST') {
        if (!owner) return ownerOnly();
        const body = await readJson(req);
        const role = ROLES[body.role] ? body.role : 'cashier';
        const devPerms = Array.isArray(body.perms)
          ? body.perms.filter((x) => PERMS[x])
          : ROLES[role].perms;
        const created = createPairingCode(data, {
          label: body.label,
          role,
          perms: devPerms,
          warehouseId: body.warehouseId || '',
          createdBy: req.actor || 'owner',
        });
        const netInfo = resolveNetworkInfo(req, env);
        const basePath = req.saasTenant?.slug ? `/t/${req.saasTenant.slug}` : '';
        const pairingUrl = `${netInfo.primaryUrl}${basePath}/?pair=${created.code}#cloud`;
        let qr = '';
        try { qr = qrSvg(pairingUrl, { size: 176 }); } catch { qr = ''; }
        recordAudit(data, { action: 'sync.pair_code.create', entity: 'syncPairingCode', entityId: created.id, actor: req.actor || 'owner', after: { label: created.label, role, warehouseId: created.warehouseId || null, expiresAt: created.expiresAt } });
        save();
        return send(res, 201, { ...created, pairingUrl, qrSvg: qr, lanEnabled: netInfo.lanEnabled, lanUrls: netInfo.urls });
      }
      if ((m = p.match(/^\/api\/sync\/pair\/codes\/(pair-[\w-]+)$/)) && method === 'DELETE') {
        if (!owner) return ownerOnly();
        const removed = revokePairingCode(data, m[1]);
        if (!removed) return send(res, 404, { error: 'رمز الإقران غير موجود أو مستخدم بالفعل.' });
        save();
        return send(res, 200, { ok: true });
      }
      if ((m = p.match(/^\/api\/sync\/devices\/([a-zA-Z0-9_-]{8,80})$/)) && method === 'DELETE') {
        if (!owner) return ownerOnly();
        const revoked = revokeSyncDevice(data, m[1]);
        if (!revoked) return send(res, 404, { error: 'الجهاز غير موجود.' });
        recordAudit(data, { action: 'sync.device.revoke', entity: 'syncDevice', entityId: m[1], actor: req.actor || 'owner', after: revoked });
        save();
        return send(res, 200, { ok: true, device: revoked });
      }

      if (!canSync) {
        return send(res, 403, { error: 'مزامنة الكاشير تتطلب صلاحية البيع أو حساب المالك.' });
      }
      if (p === '/api/sync/push' && method === 'POST') {
        const body = await readJson(req);
        // Rep phones queue offline events under a browser-generated id: bind them to the verified
        // device and its own rep, and accept rep events only.
        if (req.repDevice && Array.isArray(body.events)) {
          if (body.events.some((e) => !String(e?.entity || '').startsWith('rep-'))) return send(res, 403, { error: 'جهاز المندوب يزامن عمليات المندوب فقط.' });
          body.deviceId = req.syncDevice.id;
          body.events = body.events.map((e) => ({ ...e, deviceId: req.syncDevice.id, payload: { ...e.payload, repId: req.repId } }));
        }
        // A rep signed in from a browser gets the same rights as on /api/rep/*: own profile, rep events only.
        let repId = req.repDevice ? req.repId : '';
        if (!repId && !owner && perms.includes('rep_sell') && !perms.includes('reps') && !perms.includes('accounting')) {
          const rep = getRepByActor(data, { userId: req.userId || '', actorName: req.actor || '' });
          if (!rep) return send(res, 403, { error: 'لا يوجد ملف مندوب لهذا الحساب.' });
          try { assertRepDeviceAllowed(data, req, rep); } catch (err) { save(); return send(res, err.status || 403, { error: err.message, code: err.code }); }
          if ((body.events || []).some((e) => !String(e?.entity || '').startsWith('rep-'))) return send(res, 403, { error: 'حساب المندوب يزامن عمليات المندوب فقط.' });
          repId = rep.id;
          if (Array.isArray(body.events)) body.events = body.events.map((e) => ({ ...e, payload: { ...e.payload, repId } }));
        }
        // Never queue rep events from ordinary staff: an owner's bulk retry would apply them.
        if (!owner && !repId && !perms.includes('reps') && (body.events || []).some((e) => String(e?.entity || '').startsWith('rep-'))) {
          return send(res, 403, { error: 'حركات المندوب لازم تيجي من حساب المندوب.' });
        }
        const devId = req.syncDevice?.id || body.deviceId;
        if (req.syncDevice && body.deviceId && body.deviceId !== req.syncDevice.id) {
          return send(res, 403, { error: 'معرّف الجهاز لا يطابق رمز المزامنة.' });
        }
        const result = acceptSyncBatch(data, devId, body.events, {
          books,
          isOwner: owner,
          perms,
          userId: req.userId || '',
          repId,
          warehouseId: req.syncDevice?.warehouseId || '',
          actorName: req.actor || (owner ? 'owner' : 'cashier'),
        });
        if (result.status === 200) save();
        return send(res, result.status, result);
      }
      if (p === '/api/sync/pull' && method === 'GET') {
        const includeCost = owner || perms.includes('cost');
        const result = pullSyncEvents(data, url.searchParams.get('after') ?? '0', url.searchParams.get('limit') ?? '100', { includeCost });
        return send(res, result.status, result);
      }
      if (p === '/api/sync/queue' && method === 'GET') {
        const includeCost = owner || perms.includes('cost');
        return send(res, 200, listSyncQueue(data, { includeCost, limit: url.searchParams.get('limit') ?? '50' }));
      }
      if ((m = p.match(/^\/api\/sync\/conflicts\/([0-9a-f-]{36})\/resolve$/i)) && method === 'POST') {
        if (!owner) return ownerOnly();
        const body = await readJson(req);
        const out = resolveSyncConflict(data, m[1], String(body.resolution || ''), {
          books,
          actorName: req.actor || 'owner',
        });
        if (!out.ok) return send(res, out.status || 400, { error: out.error });
        recordAudit(data, {
          action: `sync.conflict.${body.resolution}`,
          entity: 'syncEvent',
          entityId: m[1],
          actor: req.actor || 'owner',
          after: { productId: out.event.entityId, resolution: body.resolution },
        });
        save();
        return send(res, 200, { ok: true, event: out.event });
      }
      if (p === '/api/sync/apply-pending' && method === 'POST') {
        if (!owner) return ownerOnly();
        const result = applyPendingSyncEvents(data, { books, isOwner: true });
        if (result.applied > 0) save();
        return send(res, 200, { ok: true, ...result });
      }
      if (p === '/api/sync/status' && method === 'GET') {
        return send(res, 200, {
          ok: true,
          cursor: data.syncCursor,
          applied: data.syncEvents.filter((e) => e.status === 'applied').length,
          queued: data.syncEvents.filter((e) => e.status === 'pending_review').length,
          conflicts: data.syncEvents.filter((e) => e.status === 'conflict').length,
          devices: data.syncDevices.length,
          pairedDevices: data.syncDevices.filter((d) => Boolean(d.tokenHash) && !d.revoked).length,
          role: owner ? 'owner' : 'cashier',
          actor: req.actor || (owner ? 'owner' : 'staff'),
          mode: 'active-sync',
        });
      }
      return send(res, 404, { error: 'مسار المزامنة غير موجود.' });
    }

    if (p === '/api/branches/summary' && method === 'GET') {
      const perms = Array.isArray(req.perms) ? req.perms : (owner ? Object.keys(PERMS) : []);
      if (!owner && !perms.includes('reports')) {
        return send(res, 403, { error: 'ملخص الفروع يتطلب صلاحية التقارير أو المالك.' });
      }
      return send(res, 200, computeBranchesSummary(data, {
        from: url.searchParams.get('from') || '',
        to: url.searchParams.get('to') || '',
        branchId: url.searchParams.get('branchId') || '',
      }));
    }

    if (p === '/api/system/network' && method === 'GET') {
      const netInfo = resolveNetworkInfo(req, env);
      const basePath = req.saasTenant?.slug ? `/t/${req.saasTenant.slug}` : '';
      const joinUrl = `${netInfo.primaryUrl}${basePath}/`;
      let qr = '';
      try { qr = qrSvg(joinUrl, { size: 176 }); } catch { qr = ''; }
      return send(res, 200, {
        ...netInfo,
        joinUrl,
        urls: netInfo.urls.map((u) => ({ ...u, joinUrl: `${u.url}${basePath}/` })),
        qrSvg: qr,
      });
    }

    // ---- Hardware Test Studio & Weighted Scale Barcode API ----
    if (p === '/api/hardware/config' && method === 'GET') {
      return send(res, 200, {
        scaleBarcode: { ...DEFAULT_SCALE_CONFIG, ...(s.scaleBarcode || {}) },
        printerMode: s.printerMode || 'thermal',
      });
    }
    if (p === '/api/hardware/config' && method === 'PUT') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      if (b.scaleBarcode && typeof b.scaleBarcode === 'object') {
        const sb = b.scaleBarcode;
        const prefixes = Array.isArray(sb.prefixes)
          ? sb.prefixes.map((x) => clean(x, 3)).filter((x) => /^\d{2}$/.test(x)).slice(0, 6)
          : String(sb.prefixes || '20,21,22').split(',').map((x) => x.trim()).filter((x) => /^\d{2}$/.test(x)).slice(0, 6);
        s.scaleBarcode = {
          enabled: sb.enabled !== false,
          prefixes: prefixes.length ? prefixes : DEFAULT_SCALE_CONFIG.prefixes,
          mode: sb.mode === 'price' ? 'price' : 'weight',
          codeLength: Math.max(3, Math.min(7, Number(sb.codeLength) || 5)),
          valueLength: Math.max(3, Math.min(7, Number(sb.valueLength) || 5)),
          weightDivisor: Math.max(1, Number(sb.weightDivisor) || 1000),
          priceDivisor: Math.max(1, Number(sb.priceDivisor) || 100),
        };
      }
      if (['thermal', 'thermal58', 'a4'].includes(b.printerMode)) s.printerMode = b.printerMode;
      save();
      return send(res, 200, { ok: true, scaleBarcode: s.scaleBarcode, printerMode: s.printerMode });
    }
    if (p === '/api/hardware/parse-barcode' && method === 'POST') {
      const b = await readJson(req);
      const cfg = { ...DEFAULT_SCALE_CONFIG, ...(s.scaleBarcode || {}), ...(b.config || {}) };
      const parsed = parseScaleBarcode(b.code, cfg);
      if (!parsed.matched) return send(res, 200, { parsed, matchedProduct: null });
      const pr = data.products.find((x) =>
        x.active !== false && (
          x.sku === parsed.itemCode ||
          x.sku === parsed.itemCodeTrimmed ||
          x.barcode === parsed.itemCode ||
          x.barcode === parsed.itemCodeTrimmed
        )
      );
      return send(res, 200, {
        parsed,
        matchedProduct: pr ? { id: pr.id, name: pr.name, price: pr.price, unit: pr.unit, sku: pr.sku, barcode: pr.barcode } : null,
      });
    }

    if (p === '/api/hardware/escpos-test' && method === 'POST') {
      const b = await readJson(req);
      const mode = b.printerMode === 'thermal58' ? 'thermal58' : 'thermal';
      const ticket = buildEscPosTestTicket({
        businessName: s.businessName || 'DUKKAN ERP',
        printerMode: mode,
        openDrawer: Boolean(b.openDrawer),
        qrText: clean(b.qrText || `DUKKAN-HW-TEST:${mode}`, 160),
      });
      return send(res, 200, {
        ok: true,
        printerMode: ticket.printerMode,
        lineWidth: ticket.lineWidth,
        bytes: ticket.bytes,
        commands: ticket.commands,
        base64: ticket.base64,
        filename: `dukkan-escpos-test-${ticket.printerMode}.bin`,
      });
    }

    // ---- Licensing ----
    if (p === '/api/license' && method === 'GET') {
      return send(res, 200, { license: licenseState(data, Date.now(), env) });
    }
    if (p === '/api/license/activate' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const k = readKey(b.key);
      if (!k) return send(res, 400, { error: 'كود التفعيل غلط. اتأكد إنك نسخته كامل.' });
      const prevLic = data.license;
      data.license = { key: String(b.key).trim(), activatedAt: new Date().toISOString() };
      const st = licenseState(data, Date.now(), env);
      if (st.status === 'expired') {
        if (prevLic) data.license = prevLic; else delete data.license;
        return send(res, 400, { error: st.reason || 'كود التفعيل ده منتهي أو غير مطابق لهذا المحل.' });
      }
      ensureLicenseMeta(data, Date.now(), env);
      recordAudit(data, { action: 'license.activate', entity: 'license', entityId: k.id, actor: req.actor, after: { customer: k.customer, plan: k.plan, storeCode: st.storeCode, supportExpires: k.supportExpires || null } });
      save();
      return send(res, 200, { license: st });
    }
    if (p === '/api/license/verify-remote' && method === 'POST') {
      if (!owner) return ownerOnly();
      const st = licenseState(data, Date.now(), env);
      const key = data.license?.key || '';
      if (!key) return send(res, 400, { ok: false, error: 'لا يوجد مفتاح ترخيص مفعّل للتحقق عن بُعد.' });
      const result = await verifyRemoteLicense({ key, storeCode: st.storeCode, env });
      if (result.revoked) {
        const parsed = readKey(key);
        if (parsed?.id && !data.revokedLicenseIds.includes(parsed.id)) {
          data.revokedLicenseIds.push(parsed.id);
          ensureLicenseMeta(data, Date.now(), env);
          save();
        }
      }
      return send(res, 200, { ...result, license: licenseState(data, Date.now(), env) });
    }

    // ---- Team / Users ----
    if (p === '/api/users' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { users: data.users.map(publicUser), perms: PERMS, roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, v])) });
    }
    if (p === '/api/users' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const name = clean(b.name, 40);
      const pin = String(normDigits(b.pin || ''));
      if (name.length < 2 || ['owner', 'staff'].includes(name.toLowerCase())) return send(res, 400, { error: 'اكتب اسم الموظف (حرفين على الأقل)' });
      if (data.users.some((u) => u.name === name)) return send(res, 409, { error: 'فيه موظف بنفس الاسم' });
      const err = pinProblem(pin);
      if (err) return send(res, 400, { error: err });
      const role = ROLES[b.role] ? b.role : 'cashier';
      const perms = Array.isArray(b.perms) ? b.perms.filter((x) => PERMS[x]) : ROLES[role].perms;
      const warehouseId = typeof b.warehouseId === 'string' && b.warehouseId.trim() ? clean(b.warehouseId, 80) : '';
      const u = { id: crypto.randomUUID(), name, role, perms, warehouseId, pin: await hashPasswordAsync(pin), active: true, createdAt: new Date().toISOString() };
      data.users.push(u);
      recordAudit(data, { action: 'user.create', entity: 'user', entityId: u.id, actor: req.actor, after: { name, role, perms, warehouseId: warehouseId || null } });
      save();
      return send(res, 201, { user: publicUser(u) });
    }
    if ((m = p.match(/^\/api\/users\/([\w-]+)$/)) && (method === 'PUT' || method === 'DELETE')) {
      if (!owner) return ownerOnly();
      const u = data.users.find((x) => x.id === m[1]);
      if (!u) return send(res, 404, { error: 'مش موجود' });
      if (method === 'DELETE') {
        u.active = false;
        revokeUserSessions(data.sessions, u.id);
        recordAudit(data, { action: 'user.disable', entity: 'user', entityId: u.id, actor: req.actor, after: { name: u.name } });
        flush();
        return send(res, 200, { user: publicUser(u) });
      }
      const b = await readJson(req);
      let mustRevoke = false;
      if (b.name !== undefined) {
        const name = clean(b.name, 40);
        if (name.length < 2 || data.users.some((x) => x.id !== u.id && x.name === name) || ['owner', 'staff'].includes(name.toLowerCase())) {
          return send(res, 400, { error: 'الاسم غير صالح أو مكرر' });
        }
        u.name = name;
      }
      if (b.role !== undefined && ROLES[b.role] && b.role !== u.role) {
        u.role = b.role;
        if (!Array.isArray(b.perms)) u.perms = ROLES[b.role].perms;
        mustRevoke = true;
      }
      if (Array.isArray(b.perms)) {
        const nextPerms = b.perms.filter((x) => PERMS[x]);
        if (JSON.stringify([...nextPerms].sort()) !== JSON.stringify([...(u.perms || [])].sort())) mustRevoke = true;
        u.perms = nextPerms;
      }
      if (b.active !== undefined && Boolean(b.active) !== Boolean(u.active)) {
        u.active = Boolean(b.active);
        if (!u.active) mustRevoke = true;
      }
      if (b.pin) {
        const pin = String(normDigits(b.pin));
        const err = pinProblem(pin, u.id);
        if (err) return send(res, 400, { error: err });
        u.pin = await hashPasswordAsync(pin);
        mustRevoke = true;
      }
      if (typeof b.warehouseId === 'string' && b.warehouseId !== (u.warehouseId || '')) {
        u.warehouseId = clean(b.warehouseId, 80);
        mustRevoke = true;
      }
      if (mustRevoke) revokeUserSessions(data.sessions, u.id);
      recordAudit(data, { action: 'user.update', entity: 'user', entityId: u.id, actor: req.actor, after: { name: u.name, role: u.role, perms: u.perms, warehouseId: u.warehouseId || null, active: u.active } });
      flush();
      return send(res, 200, { user: publicUser(u), sessionsRevoked: mustRevoke });
    }

    // ---- Backup & tamper-safe Restore ----
    const backupDir = backupDirPath();
    if (p === '/api/backup' && method === 'GET') {
      if (!owner) return ownerOnly();
      flush();
      return send(res, 200, JSON.stringify(data), {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="dukkan-backup-${today()}.json"`,
      });
    }
    if (p === '/api/backup.db' && method === 'GET') {
      if (!owner) return ownerOnly();
      if (store.kind !== 'sqlite') return send(res, 404, { error: 'Not available: this installation uses the JSON store' });
      flush();
      const tmpFile = path.join(dataDir, `.snapshot-${crypto.randomUUID()}.db`);
      try {
        store.snapshotTo(tmpFile);
        return send(res, 200, fs.readFileSync(tmpFile), {
          'content-type': 'application/vnd.sqlite3',
          'content-disposition': `attachment; filename="dukkan-backup-${today()}.db"`,
        });
      } finally {
        fs.rmSync(tmpFile, { force: true });
      }
    }
    if (p === '/api/backups' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { backups: listBackups(), retentionDays: BACKUP_RETENTION_DAYS });
    }
    if (p === '/api/backups' && method === 'POST') {
      if (!owner) return ownerOnly();
      flush();
      const f = writeBackup('manual');
      return send(res, 201, { file: f, backups: listBackups() });
    }
    if ((m = p.match(/^\/api\/backups\/([^/]+)\/verify$/)) && method === 'POST') {
      if (!owner) return ownerOnly();
      let decoded = m[1];
      try { decoded = decodeURIComponent(m[1]); } catch { /* keep raw */ }
      const v = verifySnapshot(backupDir, decoded);
      if (!v.ok) return send(res, v.status || 400, { ok: false, tampered: Boolean(v.tampered), error: v.error });
      return send(res, 200, {
        ok: true,
        file: v.file,
        size: v.size,
        sha256: v.sha256,
        verifiedManifest: v.verifiedManifest,
        origin: v.origin,
        products: v.products,
        sales: v.sales,
      });
    }
    if ((m = p.match(/^\/api\/backups\/([^/]+)$/)) && method === 'GET') {
      if (!owner) return ownerOnly();
      let decoded = m[1];
      try { decoded = decodeURIComponent(m[1]); } catch { /* keep raw */ }
      const safe = resolveSafeBackupPath(backupDir, decoded);
      if (!safe || !fs.existsSync(safe.path)) return send(res, 404, { error: 'النسخة مش موجودة' });
      return send(res, 200, fs.readFileSync(safe.path), {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${safe.file.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      });
    }
    if (p === '/api/restore' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      let snap = b.data;
      if (b.file) {
        const checked = verifySnapshot(backupDir, b.file);
        if (!checked.ok) {
          return send(res, checked.status || 400, { error: checked.error, tampered: Boolean(checked.tampered) });
        }
        snap = checked.data;
      }
      if (!snap || typeof snap !== 'object' || !snap.admin || !snap.meta?.secret || !Array.isArray(snap.products) || !Array.isArray(snap.sales)) {
        return send(res, 400, { error: 'الملف ده مش نسخة احتياطية صالحة من دكان' });
      }
      const safetyFile = writeBackup('before-restore');
      const prevSettings = { ...data.settings };
      // Protect trial start timestamp & active signed license against rollback via modified backup
      const prevCreatedAt = data.meta?.createdAt || '';
      const prevLicense = data.license && readKey(data.license.key) ? data.license : null;
      for (const k of Object.keys(data)) delete data[k];
      Object.assign(data, snap);
      if (prevCreatedAt) {
        const prevMs = Date.parse(prevCreatedAt);
        const snapMs = Date.parse(data.meta?.createdAt || '');
        if (!Number.isNaN(prevMs) && (Number.isNaN(snapMs) || prevMs < snapMs)) {
          data.meta = { ...(data.meta || {}), createdAt: prevCreatedAt };
        }
      }
      if (prevLicense && !(data.license && readKey(data.license.key))) {
        data.license = prevLicense;
      }
      if (!Array.isArray(data.users)) data.users = [];
      data.sessions = [];
      // An older or partial backup may lack keys the server needs (e.g. hookKey); keep the current ones.
      data.settings = { ...prevSettings, ...(data.settings || {}) };
      if (!data.settings.hookKey) data.settings.hookKey = prevSettings.hookKey;
      for (const k of ['moves', 'processedOrders', 'whatsappMessages']) if (!Array.isArray(data[k])) data[k] = [];
      ensureSyncState(data);
      ensureAuditAndShifts(data);
      books.ensure();
      flush();
      store.checkpoint?.();
      return send(res, 200, { ok: true, safetyFile, products: data.products.length, sales: data.sales.length, relogin: true });
    }

    // ---- Notifications, insights, AI ----
    if (p.startsWith('/api/notify') || p.startsWith('/api/insights') || p.startsWith('/api/ai/')) {
      if (!owner) return ownerOnly();
      if (p === '/api/notify/settings' && method === 'GET') return send(res, 200, { settings: notify.publicSettings() });
      if (p === '/api/notify/settings' && method === 'PUT') { notify.updateSettings(await readJson(req)); save(); return send(res, 200, { settings: notify.publicSettings() }); }
      if (p === '/api/notify/inbox' && method === 'GET') return send(res, 200, { inbox: notify.inbox().slice(0, 100), pending: notify.inbox().filter((n) => n.status !== 'sent' && !n.done).length });
      if ((m = p.match(/^\/api\/notify\/inbox\/([\w-]+)\/done$/)) && method === 'POST') {
        const n = notify.inbox().find((x) => x.id === m[1]);
        if (n) { n.done = true; save(); }
        return send(res, 200, { ok: true });
      }
      if (p === '/api/notify/test' && method === 'POST') {
        const n = await notify.push('test', 'رسالة تجربة', 'لو وصلتك الرسالة دي يبقى التنبيهات شغالة ✓');
        return send(res, 200, { notification: n, apiReady: notify.apiReady() });
      }
      if (p === '/api/notify/report' && method === 'POST') {
        const b = await readJson(req);
        const n = await notify.sendReport(['daily', 'weekly', 'monthly'].includes(b.kind) ? b.kind : 'weekly');
        return send(res, 200, { notification: n });
      }
      if (p === '/api/insights' && method === 'GET') {
        return send(res, 200, { forecast: forecast(data).slice(0, 30), anomalies: anomalies(data), actions: actions(data) });
      }
      if (p === '/api/ai/ask' && method === 'POST') {
        const b = await readJson(req);
        const q = clean(b.question, 500);
        if (!q) return send(res, 400, { error: 'اكتب سؤالك' });
        if (b.mode !== 'local' && isGeminiConfigured(env)) {
          try {
            const answer = await askGemini({ question: q, snap: snapshot(data), env });
            return send(res, 200, { answer, via: 'gemini' });
          } catch (e) {
            return send(res, e.status || 502, { error: `تعذر الحصول على رد من الذكاء الاصطناعي: ${e.message}` });
          }
        }
        const r = ruleAnswer(data, q);
        return send(res, 200, { answer: r || 'لم أجد إجابة مطابقة في البيانات السريعة. جرّب أسئلة مثل: أكتر عميل، أكتر منتج، إيه اللي هيخلص، الديون، الربح، أو المبيعات.', via: 'local' });
      }
    }

    // ---- Settings & Security ----
    if (p === '/api/settings' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { settings: { ...s, staffPin: '', hasStaffPin: Boolean(data.meta.staffPinHash) } });
    }
    if (p === '/api/settings' && method === 'PUT') {
      if (!owner) return ownerOnly();
      const b = (await readJson(req)).settings || {};
      const strKeys = ['businessName', 'taxId', 'etaActivityCode', 'etaGovernate', 'etaCity', 'etaBuilding', 'etaBranchId', 'etaDeviceSerial', 'phone', 'currency', 'timezone', 'whatsappNumber', 'storefrontTitle'];
      for (const k of strKeys) if (typeof b[k] === 'string') s[k] = clean(b[k], 100);
      if (typeof b.businessType === 'string' && ['general', 'spice_shop', 'mini_market', 'supermarket', 'hypermarket', 'wholesale', 'retail_wholesale', 'restaurant', 'cafe', 'pharmacy', 'clothing', 'electronics', 'hardware', 'bookshop', 'auto_parts'].includes(b.businessType)) s.businessType = b.businessType;
      if (typeof b.businessSize === 'string' && ['single_small', 'single_medium', 'single_large'].includes(b.businessSize)) s.businessSize = b.businessSize;
      if (Array.isArray(b.salesModes)) {
        const allowed = ['piece', 'weight', 'volume', 'wholesale', 'retail', 'dine_in', 'takeaway', 'delivery'];
        s.salesModes = [...new Set(b.salesModes.filter((x) => allowed.includes(x)))];
      }
      if (typeof b.storefrontDescription === 'string') s.storefrontDescription = clean(b.storefrontDescription, 500);
      if (typeof b.loyaltyOn === 'boolean') s.loyaltyOn = b.loyaltyOn;
      for (const k of ['loyaltyEarnEvery', 'loyaltyPointValue']) {
        if (b[k] !== undefined && b[k] !== '') {
          const v = Number(normDigits(b[k]));
          if (v > 0 && v <= 100000) s[k] = round2(v);
        }
      }
      for (const k of ['storefrontEnabled', 'storefrontShowStock']) if (typeof b[k] === 'boolean') s[k] = b[k];
      if (typeof b.brandLogo === 'string') {
        const logo = b.brandLogo.trim();
        if (!logo || /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(logo)) {
          if (logo.length <= 2_000_000) s.brandLogo = logo;
          else return send(res, 413, { error: 'حجم الشعار أكبر من 1.5 ميجابايت' });
        } else {
          return send(res, 400, { error: 'صيغة الشعار غير مدعومة؛ استخدم PNG أو JPG أو WebP' });
        }
      }
      if (typeof b.brandColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.brandColor)) s.brandColor = b.brandColor;
      for (const k of ['address', 'footer']) if (typeof b[k] === 'string') s[k] = clean(b[k], 400);
      if (b.lang === 'ar' || b.lang === 'en') s.lang = b.lang;
      if (b.taxRate != null) s.taxRate = Math.min(50, Math.max(0, Number(b.taxRate) || 0));
      if (b.deliveryFee != null && b.deliveryFee !== '') s.deliveryFee = Math.max(0, round2(normDigits(b.deliveryFee)));
      for (const k of ['taxIncluded', 'allowNegative']) if (typeof b[k] === 'boolean') s[k] = b[k];
      for (const k of ['categories', 'units']) {
        if (Array.isArray(b[k])) {
          const list = [...new Set(b[k].map((x) => clean(x, 40)).filter(Boolean))].slice(0, 60);
          if (list.length) s[k] = list;
        }
      }
      if (b.clearStaffPin === true) {
        data.meta.staffPinHash = null;
        s.staffPin = '';
        revokeUserSessions(data.sessions, 'staff');
      } else if (b.staffPin !== undefined) {
        const pin = String(b.staffPin || '');
        if (pin) {
          if (!/^\d{4,8}$/.test(pin)) return send(res, 400, { error: 'Cashier PIN must be 4 to 8 digits' });
          if (verifyPassword(pin, data.admin) || data.users.some((u) => u.active !== false && verifyPassword(pin, u.pin))) {
            return send(res, 400, { error: 'الرقم ده مستخدم، اختار رقم تاني' });
          }
          data.meta.staffPinHash = await hashPasswordAsync(pin);
          s.staffPin = '';
          revokeUserSessions(data.sessions, 'staff');
        }
      }
      if (typeof b.webhookUrl === 'string') s.webhookUrl = isUrl(b.webhookUrl) ? b.webhookUrl.trim() : '';
      flush();
      return send(res, 200, { settings: { ...s, staffPin: '', hasStaffPin: Boolean(data.meta.staffPinHash) } });
    }
    if (p === '/api/sessions' && method === 'GET') {
      if (!owner) return ownerOnly();
      pruneSessions(data.sessions);
      const curId = currentSession?.(req)?.session?.id || '';
      const sessions = [...(data.sessions || [])]
        .sort((a, b) => (Number(b.lastSeenAt || b.createdAt) || 0) - (Number(a.lastSeenAt || a.createdAt) || 0))
        .map((sess) => {
          const info = actorInfo?.(sess.uid) || { name: sess.uid, label: sess.role || '—' };
          return {
            id: sess.id,
            uid: sess.uid,
            name: info.name,
            label: info.label,
            role: sess.role || '',
            ua: sess.ua || '',
            createdAt: new Date(sess.createdAt).toISOString(),
            lastSeenAt: new Date(sess.lastSeenAt || sess.createdAt).toISOString(),
            expiresAt: new Date(sess.expiresAt).toISOString(),
            current: sess.id === curId,
          };
        });
      return send(res, 200, { sessions });
    }
    if ((m = p.match(/^\/api\/sessions\/([A-Za-z0-9_-]{6,40})$/)) && method === 'DELETE') {
      if (!owner) return ownerOnly();
      const targetId = m[1];
      const idx = (data.sessions || []).findIndex((x) => x && x.id === targetId);
      if (idx < 0) return send(res, 404, { error: 'الجلسة غير موجودة' });
      const curId = currentSession?.(req)?.session?.id || '';
      const target = data.sessions[idx];
      data.sessions.splice(idx, 1);
      recordAudit(data, { action: 'session.revoke', entity: 'session', entityId: targetId, actor: req.actor, after: { uid: target.uid } });
      flush();
      return send(res, 200, { ok: true, revokedCurrent: targetId === curId });
    }
    if (p === '/api/ops/health' && method === 'GET') {
      if (!owner) return ownerOnly();
      pruneSessions(data.sessions);
      const backups = listBackups();
      const lastBackup = backups[0] || null;
      let dbBytes = 0;
      for (const f of ['dukkan.db', 'dukkan.json']) {
        const fp = path.join(dataDir, f);
        if (fs.existsSync(fp)) dbBytes += fs.statSync(fp).size;
      }
      const lic = licenseState(data, Date.now(), env);
      const etaConfigured = Boolean(String(env.ETA_CLIENT_ID || '').trim() && String(env.ETA_CLIENT_SECRET || '').trim());
      const whatsappConfigured = Boolean(String(env.WHATSAPP_ACCESS_TOKEN || '').trim() && String(env.WHATSAPP_PHONE_NUMBER_ID || '').trim());
      const geminiConfigured = isGeminiConfigured(env);
      const backupAgeHours = lastBackup ? Math.round((Date.now() - Date.parse(lastBackup.at)) / 36e5) : null;
      return send(res, 200, {
        storage: store.kind,
        dbBytes,
        productsCount: (data.products || []).filter((x) => x.active !== false).length,
        salesCount: (data.sales || []).length,
        activeSessions: (data.sessions || []).length,
        backupsCount: backups.length,
        lastBackupAt: lastBackup ? lastBackup.at : null,
        backupAgeHours,
        backupStale: backupAgeHours === null || backupAgeHours > 48,
        etaConfigured,
        whatsappConfigured,
        geminiConfigured,
        licenseStatus: lic.status,
        licenseDaysLeft: lic.daysLeft ?? null,
        licenseRemoteConfigured: Boolean(lic.remoteConfigured),
        uptimeSec: Math.round(process.uptime()),
      });
    }
    if (p === '/api/logout-all' && method === 'POST') {
      if (!owner) return ownerOnly();
      revokeAllSessions(data.sessions);
      data.meta.sessionEpoch = (Number(data.meta.sessionEpoch) || 0) + 1;
      recordAudit(data, { action: 'session.logout_all', entity: 'session', entityId: 'all', actor: req.actor, after: { epoch: data.meta.sessionEpoch } });
      return send(res, 200, { ok: true }, { 'set-cookie': newSession(req, 'owner') });
    }
    if (p === '/api/password' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      if (!await verifyPasswordAsync(String(b.current || ''), data.admin)) return send(res, 401, { error: 'Current password is wrong' });
      const next = String(b.next || '');
      if (next.length < 8) return send(res, 400, { error: 'New password must be at least 8 characters' });
      if (/^(.)\1+$/.test(next) || ['password', 'qwertyui', 'qwerty123'].includes(next.toLowerCase())) return send(res, 400, { error: 'Password is too easy to guess' });
      data.admin = await hashPasswordAsync(String(b.next));
      revokeAllSessions(data.sessions);
      return send(res, 200, { ok: true }, { 'set-cookie': newSession(req, 'owner') });
    }

    return false;
  };
}
